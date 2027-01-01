// Word lists on the Discover page: ready-made ones (A1, A2, B1, B2), and any list of your own from a link.
//
// The app does not come with the words. CATALOGUE below only describes each list and says where it
// lives on the internet; pressing "Add" downloads it and stores its words in two tables (db.js):
//   word_lists   one row per list you fetched: its tag and its switches
//   list_words   one row per word of the list, with the list's own meaning for it, in the order they arrive
// The ready-made words are SpanishForge's. lib/spanishforge.js reads their file and says what is changed in it.
// A list from a link is somebody's CSV file: see "a list from a link of your own" below.
//
// A list word is not a card yet. It becomes one (a note with its two cards, like any other) in three ways:
//   feedLists()  a few each day, as many as the daily limit for list cards allows (lib/scheduler.js)
//   moreNow()    ten at once, when you ask
//   judgeWord()  one at a time in "check what I already know": a word you knew comes back once in
//                about three weeks, a word you did not know becomes an ordinary new card.
//                The check only asks about words you have probably met (classify()); the rest are
//                taken to be new and arrive through feedLists() without asking.
// Nothing records which words became cards: a word is "waiting" exactly while no note has its key
// (list_words.key = notes.card_key). So a card you made yourself counts for the list too, and
// deleting a card makes its word wait again.
//
// Queries that count or hand out words read `offered_words`, not list_words: the same words, without
// the American ones unless you asked for them in Settings (a view, explained in db.js).
//
// The source corrects its lists now and then. checkLists() asks it whether the file has changed, which
// downloads nothing while it has not, and puts a changed version aside. Nothing is taken in until you
// press "Update the list" (applyListUpdate()), after seeing what it would do to each card (listUpdate()).
// Every changed word is then written to the table list_changes, with the card's text before and after.
import { createHash } from 'node:crypto';
import { openDb, tx, getSettings, setSettings, DIRECTION_ORDER } from './db.js';
import { createNote } from './notes.js';
import { addNoteTag, cleanTag, tagIdOf } from './tags.js';
import { autoEnglish, lemmasOf, withArticle } from './dictionary.js';
import { LEVELS, TWO_WORDS, readLevel } from './spanishforge.js';
import { readTable } from './csv.js';
import { download as downloadFrom, checkLink } from './link.js';
import { allowances, readyNewNotes, dayStart, wordDirections, setMemory } from './scheduler.js';
import { knownCard, DAY } from './fsrs.js';
import { httpError } from './errors.js';
import { bareWord, cardKey, isSentence, wordsOf } from '../public/shared/spanish.js';
import { ASK_ABOVE } from '../public/shared/limits.js';
import { textOf } from '../public/shared/text-of.js';
import { tidyLine } from '../public/shared/tidy.js';
import { LIST_UNREADABLE, gone, notAllowed, offline } from '../public/shared/messages.js';

const KNOWN_DAYS = 21;   // a word you say you know is first asked after this many days …
const KNOWN_GAP = 3;     // … and each other card of it this many days after the one before, so that they do not answer each other
const SOLID_DAYS = 21;   // a word counts as "solid" once every card of it you study is expected to last this long
const MORE = 10;         // how many words "More now" adds
const MAX_DOWNLOAD = 10e6; // bytes; the ready-made file is 0.4 MB, so anything near this is not a word list

// ---------- the catalogue ----------
const SOURCE = {
  source: 'SpanishForge', sourceUrl: 'https://github.com/SpanishForge/phrases-data',
  licence: 'CC BY-SA 4.0', licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
};
// One file holds all four levels; fetching a list downloads it and keeps that level's words.
const FILE_URL = 'https://raw.githubusercontent.com/SpanishForge/phrases-data/main/releases/phrases.json.zip';
const DESCRIPTIONS = {
  A1: 'The first words: people, food, time, everyday verbs and set phrases such as ¿Cómo estás?',
  A2: 'Everyday life beyond the basics: work, travel, health, feelings.',
  B1: 'Enough to follow most conversations, stories and news about familiar things.',
  B2: 'Less common and more precise words, for films, newspapers and discussions.',
};
// `words` is how many the level has today; the real number is known once the list is fetched.
const WORDS = { A1: 690, A2: 980, B1: 1980, B2: 1000 };
export const CATALOGUE = LEVELS.map((level) => ({ id: level.toLowerCase(), title: level, tag: level, level, words: WORDS[level], description: DESCRIPTIONS[level], url: FILE_URL, ...SOURCE }));
const entryOf = (id) => {
  const entry = CATALOGUE.find((e) => e.id === id);
  if (!entry) throw httpError(404, gone('word list'));
  return entry;
};
/** A list from a link of your own has an id that starts with "link-" (linkId() below). */
const isLink = (id) => String(id).startsWith('link-');
/** Where a list you have comes from, whichever kind it is: the catalogue's entry, or { id, url, source, link: true }. */
function sourceOf(id, db) {
  const entry = CATALOGUE.find((e) => e.id === id);
  if (entry) return entry;
  const row = isLink(id) ? db.prepare('SELECT url FROM word_lists WHERE id = ?').get(id) : null;
  return row?.url ? { id, url: row.url, source: hostOf(row.url), link: true } : null;
}

// ---------- fetching ----------
/**
 * Gets the file from the internet: { file, etag }. The etag is a fingerprint the server gives each
 * version of a file. Sent back on a later request ("If-None-Match"), it makes the server answer
 * "not modified" with no file at all while the file is still that version; then this gives
 * { unchanged: true }. That is how the app asks "has the list changed?" without downloading it.
 */
async function download(url, etag = '') {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000), headers: etag ? { 'if-none-match': etag } : {} });
    if (res.status === 304) return { unchanged: true };
    if (!res.ok) throw new Error(`status ${res.status}`);
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) { // piece by piece, to stop at once if it is far too big
      size += chunk.length;
      if (size > MAX_DOWNLOAD) throw new Error('too large');
      chunks.push(chunk);
    }
    return { file: Buffer.concat(chunks), etag: res.headers.get('etag') ?? '' };
  } catch {
    throw httpError(502, offline(SOURCE.source));
  }
}

const isFetched = (id, db) => Boolean(db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id));

/** Puts `words` (as readLevel() gives them) in place of a list's words. A word that stays keeps what is known of it (`met`). Call inside a transaction. */
function storeWords(id, words, db) {
  const met = new Map(db.prepare('SELECT key, met FROM list_words WHERE list_id = ?').all(id).map((w) => [w.key, w.met]));
  db.prepare('DELETE FROM list_words WHERE list_id = ?').run(id);
  const ins = db.prepare('INSERT INTO list_words(list_id, position, key, also, spanish, english, notes, american, met, guessed) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  words.forEach((w, i) => ins.run(id, i, w.key, w.also, w.spanish, w.english, w.notes, w.american ? 1 : 0, met.get(w.key) ?? null, w.guessed ? 1 : 0));
  classify(id, db, { onlyMissing: true });
}

// "This note is a card for this list word": it has the same key, or the word's other key ("gato" for "el gato").
const IS_CARD_OF = 'n.card_key IN (w.key, w.also)';

/**
 * Downloads a list and stores it. Cards you already have that are on the list get its tag at once.
 * `get` is replaceable, so the tests can hand over a file without touching the internet.
 */
export async function fetchList(id, { placement = false, get = download } = {}, db = openDb()) {
  const entry = entryOf(id);
  if (isFetched(id, db)) return listState(id, Date.now(), db);
  const { file, etag } = await get(entry.url);
  let words;
  try { words = readLevel(file, entry.level); } catch (e) {
    console.error(`Word list ${id}: ${e.message}`);
    throw httpError(502, LIST_UNREADABLE);
  }
  // The download took a moment. If the same list was fetched meanwhile (a double click), it is there already.
  if (isFetched(id, db)) return listState(id, Date.now(), db);
  tx(db, () => {
    storeList({ id, title: entry.title, tag: entry.tag, placement, etag, words }, db);
    replaceGuesses(id, db);
  });
  return listState(id, Date.now(), db);
}

// A card a list made with the dictionary's translation, which you have not touched: saving a card yourself takes the "check" mark off.
const IS_GUESS = "n.source = 'list' AND n.needs_check = 1";

/**
 * Adding a list never rewords a card, with this one exception: where a linked list had no English, the
 * card has a guess from the dictionary, and a ready-made list that has the word knows better. The card
 * takes its translation (and its note, if the card has none), and the "check" mark goes. Which cards
 * they were is kept in word_lists.notice, for the page to show until you press "Got it".
 */
function replaceGuesses(id, db) {
  const better = db.prepare(`SELECT n.id, n.spanish, n.english AS before, w.english, w.notes FROM list_words w JOIN notes n ON ${IS_CARD_OF} WHERE w.list_id = ? AND ${IS_GUESS}`).all(id);
  const set = db.prepare("UPDATE notes SET english = ?, notes = CASE WHEN notes = '' THEN ? ELSE notes END, needs_check = 0 WHERE id = ?");
  for (const b of better) set.run(b.english, b.notes, b.id);
  if (better.length) db.prepare('UPDATE word_lists SET notice = ? WHERE id = ?').run(JSON.stringify(better.map((b) => ({ noteId: b.id, spanish: b.spanish, before: b.before, after: b.english }))), id);
}

/** Stores a downloaded list, whichever kind it is, and gives its tag to the cards you already have for its words. */
function storeList({ id, title, tag, placement, etag, modified = '', url = '', words }, db) {
  tx(db, () => {
    db.prepare('INSERT INTO word_lists(id, title, tag, placement, added_at, etag, checked_at, url, modified) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, title, tag, placement ? 1 : 0, Date.now(), etag, Date.now(), url, modified);
    storeWords(id, words, db);
    for (const n of db.prepare(`SELECT DISTINCT n.id FROM list_words w JOIN notes n ON ${IS_CARD_OF} WHERE w.list_id = ?`).all(id)) addNoteTag(n.id, tag, db);
  });
}

// ---------- a list from a link of your own ----------
// Any CSV file on the internet can be a word list: a spreadsheet of yours, a teacher's list, a
// textbook's. It then behaves like a list of the catalogue in every way: a few words a day, the check,
// the tag, and the question "has it changed?" each time the app is opened. Two things differ:
//
//   where it comes from   is your choice, not the app's. So the download is careful about where it goes
//                         (lib/link.js), and no site is contacted before you have allowed it.
//   what is in it         is read by the reader of the Add page's file import (lib/csv.js), which takes the
//                         column names and separators people really use. The words stay in the file's order.

const MAX_NAME = 40;             // characters of a list's name; it is also its tag
const SAMPLE = 50, LISTED = 200; // how many rows the preview sends to the page: the first ones, and the ones left out
const MAX_ROWS = 50000;          // lines of a linked file. Above ASK_ABOVE words (20,000) you are asked; above this it is not a word list

/** The id of the list at this address: the same address always gives the same id, so a list cannot be added twice. */
const linkId = (url) => 'link-' + createHash('sha256').update(url).digest('hex').slice(0, 12);
/** The site of an address, as shown and as remembered: "docs.google.com". Refuses an address the app would not go to, whoever stored it. */
const hostOf = (url) => checkLink(url).hostname.toLowerCase();

/**
 * The address to download from, for a link as people copy it. The link of a Google Sheet opens the
 * spreadsheet program, which is a web page; the same sheet as a CSV file has an address of its own.
 */
function fileAddress(typed) {
  const url = checkLink(typed), gid = /gid=(\d+)/.exec(String(typed))?.[1]; // which of its sheets
  if (url.hostname === 'docs.google.com') {
    const published = /^\/spreadsheets\/d\/e\/([\w-]+)\/pubhtml$/.exec(url.pathname);
    const shared = /^\/spreadsheets\/d\/([\w-]{20,})(\/(edit|view|preview|htmlview)?)?$/.exec(url.pathname);
    if (published) return `https://docs.google.com/spreadsheets/d/e/${published[1]}/pub?output=csv${gid ? `&single=true&gid=${gid}` : ''}`;
    if (shared) return `https://docs.google.com/spreadsheets/d/${shared[1]}/export?format=csv${gid ? `&gid=${gid}` : ''}`;
  }
  return url.href;
}

/** The careful download of lib/link.js, as text: { text, etag, modified, from, sites } or { unchanged: true }. */
async function downloadLink(url, etag = '', modified = '', mayGo = (site) => siteAllowed(site)) {
  const got = await downloadFrom(url, { etag, modified, max: MAX_DOWNLOAD, mayGo });
  return got.unchanged ? got : { text: textOf(got.bytes), etag: got.etag, modified: got.modified, from: got.from, sites: got.sites };
}

/**
 * The other spelling that is the same word, as in the ready-made lists: "gato" for "el gato", and "el gato"
 * for "gato". '' when there is none: "la mañana" (morning) is not "mañana" (tomorrow).
 */
function otherSpelling(key) {
  const bare = bareWord(key);
  if (bare.includes(' ') || Object.hasOwn(TWO_WORDS, bare)) return '';
  const full = withArticle(bare);
  return key === bare ? full : key === full ? bare : '';
}

/**
 * Turns a file from a link into the words we store, in the file's own order, and says what was left out:
 * { words, counts: { rows, words, twice, bad, guessed }, notUsed: [{ line, spanish, english, status, why }], columns, headerless }.
 * A word without English gets the dictionary's (`guessed`: its card is marked to be checked).
 * Notes and tags in the file are not used: every card of a list carries the list's own tag.
 */
export function readLinkList(text) {
  const steps = readLinkSteps(text);
  for (;;) { const step = steps.next(); if (step.done) return step.value; }
}
/**
 * The same, letting the rest of the app breathe. JavaScript does one thing at a time: while a long list is
 * read in one go, no page is answered. So the reading stops every few hundred words and lets whatever
 * else is waiting go first. Used wherever a list is read while the app runs.
 */
async function readLinkListGently(text) {
  const steps = readLinkSteps(text);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    await new Promise((go) => setImmediate(go)); // to the back of the queue: requests that arrived meanwhile are answered now
  }
}
/** The reading itself, as a generator: a function that can pause (at each `yield`) and be carried on later. */
function* readLinkSteps(text) {
  const refuse = (message) => httpError(502, message); // 502: the fault is in what was downloaded
  // What the address answers with may be anything. Things that are plainly not a table of words are
  // refused by what they begin with: a web page (any markup), a data file of another kind (JSON), Markdown.
  const start = text.replace(/^\uFEFF/, '').trimStart();
  if (start.startsWith('<')) throw refuse('This link opens a web page, not a CSV file. Look for a link called “Raw” or “Download” on that page.');
  const notCsv = 'This isn’t a CSV file. A word list needs one word per line, with commas between the columns.';
  if (/^[{[]/.test(start)) { let json = true; try { JSON.parse(start); } catch { json = false; } if (json || /^\{\s*"/.test(start)) throw refuse(notCsv); }
  if (/^(#{1,6} |\||```|---\s*\n)/.test(start)) throw refuse(notCsv);
  let lines = 0; // counted before anything is read row by row, which takes time
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) lines++;
  if (lines > MAX_ROWS) throw refuse(`This file is too long for a word list. The limit is ${MAX_ROWS.toLocaleString('en')} lines.`);
  let table;
  try { table = readTable(text); } catch (e) { throw refuse(e.message); }

  const words = [], notUsed = [], seen = new Set();
  let guessed = 0, odd = 0; // odd: rows that look like writing, or like another language
  for (const [i, row] of table.rows.entries()) {
    if (i % 300 === 299) yield; // a pause, for whoever is driving (see readLinkListGently)
    const leaveOut = (status, why) => notUsed.push({ line: row.line, spanish: row.spanish, english: row.english, status, why });
    if (table.headerless && (row.status === 'bad' || isSentence(row.spanish) || !wordsOf(row.spanish).every((w) => lemmasOf(w).size))) odd++;
    if (row.status !== 'ok') { leaveOut(row.status, row.why); continue; }
    const also = otherSpelling(row.key);
    if (also && seen.has(also)) { leaveOut('twice'); continue; } // "gato" further down a list that has "el gato"
    const english = row.english || autoEnglish(row.spanish).english;
    if (!english) { leaveOut('bad', 'no English, and the dictionary does not know it'); continue; }
    if (!row.english) guessed++;
    seen.add(row.key);
    words.push({ key: row.key, also, spanish: row.spanish, english, notes: '', american: false, guessed: !row.english });
  }
  // A file that names its columns is taken at its word. One that does not could be anything with letters
  // in it: an article, an error message, a list whose first column is English.
  if (odd * 2 > table.rows.length) {
    throw refuse('This doesn’t look like a list of Spanish words. If it is one, name the columns in its first line (Spanish,English).');
  }
  if (!words.length) throw refuse('This file has no words the app can use.');
  const count = (status) => notUsed.filter((r) => r.status === status).length;
  return { words, notUsed, columns: table.columns, headerless: table.headerless,
    counts: { rows: table.rows.length, words: words.length, twice: count('twice'), bad: count('bad'), guessed } };
}

/** A name for the list, suggested from the address: ".../my-words.csv" -> "my words". */
function nameFrom(url) {
  let last = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
  try { last = decodeURIComponent(last); } catch { /* a stray "%" in the name ("100%.csv"): taken as it is written */ }
  last = cleanTag(last.replace(/\.(csv|tsv|txt)$/i, '').replace(/[-_]+/g, ' '));
  // a last part that every file of that site shares (a Google Sheet's ends in "/export") names nothing
  return last && !/^(pub|export|download|raw|main|master|index|file|view|edit|gviz|tq)$/i.test(last) ? last : 'My list';
}

// ---------- the sites you allow ----------
// Contacting a site already tells it your internet address, so the page asks first, once per site.
// The answer is kept in the setting linkHosts. Taking it back also stops the check for updates.

/**
 * May the app contact this site? `yes`: sites you allowed in this very request.
 * Google hands out a sheet's file from a second address of its own, "doc-08-4o-sheets.googleusercontent.com",
 * another one for other sheets. Allowing Google Docs covers those: asking about each would only puzzle.
 */
function siteAllowed(site, db = openDb(), yes = []) {
  const allowed = [...getSettings(db).linkHosts, ...yes];
  return allowed.includes(site) || (allowed.includes('docs.google.com') && /^doc-[a-z0-9-]+-sheets\.googleusercontent\.com$/.test(site));
}
function askFirst(site, yes, db) {
  if (!siteAllowed(site, db, yes)) throw httpError(409, `You haven’t allowed ${site} yet.`, { askTrust: site });
}
/** `trust` as it arrives from the page, as a list of site names: true means the site of the address itself. */
const saidYes = (trust, site) => (trust === true ? [site] : Array.isArray(trust) ? trust.filter((t) => typeof t === 'string').map((t) => t.toLowerCase()) : []);
/** Remembers the sites a list really came from, and only those: a mistyped name that gave nothing is not kept. */
function remember(sites, db) {
  const fresh = [...new Set(sites)].filter((site) => !siteAllowed(site, db));
  if (fresh.length) setSettings({ linkHosts: [...getSettings(db).linkHosts, ...fresh].slice(-200) }, db);
}

/** Takes a yes back: the site is not contacted again, not for a new list and not for updates, until you allow it. */
export function forgetSite(site, db = openDb()) {
  setSettings({ linkHosts: getSettings(db).linkHosts.filter((known) => known !== site) }, db);
  return { sites: getSettings(db).linkHosts };
}

/** Allows a site that one of your lists needs (askSite in listState), and no other. */
export function allowSite(site, db = openDb()) {
  const lists = db.prepare("SELECT id, url FROM word_lists WHERE url != ''").all().filter((l) => hostOf(l.url) === site || redirects.get(l.id) === site);
  if (!lists.length) throw httpError(404, 'None of your word lists come from that site.');
  remember([site], db);
  lists.forEach((l) => forgetProblems(l.id));
  return { sites: getSettings(db).linkHosts };
}

// ---------- looking at a linked list, and adding it ----------
/** Why a list cannot be called this, as a sentence for the page, or null. The name is also the tag of its cards. */
function nameProblem(title, db) {
  const taken = (other) => other.toLowerCase() === title.toLowerCase();
  return CATALOGUE.some((e) => taken(e.tag)) || db.prepare('SELECT title, tag FROM word_lists').all().some((l) => taken(l.tag) || taken(l.title))
    ? `You already have a word list called “${title}”. Choose another name.` : null;
}
/**
 * The same for a tag of yours: the list's cards would join it. Cards that are on the list do not
 * count: they are what a list you removed leaves behind, and adding it again under its old name is fine.
 */
function tagProblem(title, words, db) {
  const keys = new Set(words.flatMap((w) => [w.key, w.also]));
  const tagged = db.prepare(`SELECT n.card_key AS key FROM tags t JOIN note_tags nt ON nt.tag_id = t.id JOIN notes n ON n.id = nt.note_id
    WHERE t.name = ? AND n.source != 'list'`).all(title);
  return tagged.some((n) => !keys.has(n.key)) ? `You already use the tag “${title}” for other cards. Choose another name.` : null;
}

/** Downloads and reads the list at `url`, having asked about its site, and about any it redirects to. */
async function readFrom(url, trust, getLink, db) {
  const site = hostOf(url), yes = saidYes(trust, site);
  askFirst(site, yes, db);
  const file = { etag: '', modified: '', ...await getLink(url, '', '', (other) => siteAllowed(other, db, yes)) };
  return { site, file, sites: [site, ...(file.sites ?? [])], ...await readLinkListGently(file.text) };
}

/**
 * What adding the list at this link would do, for the page to show before anything is stored.
 *   trust     the sites you allowed in this request: a list of names, or true for the link's own site
 *   have      (in counts) words of the list you already have a card for: those are left as they are
 *   askSure   more than ASK_ABOVE words: the page asks once more
 *   already   you have this very list already
 */
export async function previewLink(typed, { trust = false, getLink = downloadLink } = {}, db = openDb()) {
  const url = fileAddress(typed), { site, sites, words, counts, ...list } = await readFrom(url, trust, getLink, db);
  remember(sites, db); // only now: the site exists, and answered with a list
  const card = db.prepare('SELECT 1 FROM notes WHERE card_key IN (?, ?)');
  const have = new Set(words.filter((w) => card.get(w.key, w.also)));
  const shown = (w) => ({ spanish: w.spanish, english: w.english, guessed: w.guessed, have: have.has(w) });
  const base = nameFrom(url); // a name nothing else has: "My list", then "My list 2"
  let name = base;
  for (let n = 2; (nameProblem(name, db) || tagProblem(name, words, db)) && n < 100; n++) name = `${base.slice(0, MAX_NAME - 3)} ${n}`;
  return {
    url, site, name, already: isFetched(linkId(url), db), askSure: words.length > ASK_ABOVE,
    counts: { ...counts, have: have.size }, columns: list.columns, headerless: list.headerless,
    sample: words.slice(0, SAMPLE).map(shown), notUsed: list.notUsed.slice(0, LISTED), guesses: words.filter((w) => w.guessed).slice(0, LISTED).map(shown),
  };
}

/**
 * Adds the list at this link. The file is downloaded and read again, as for the preview: what is
 * stored is what the source says now.
 *   name    what the list is called here; also the tag its cards carry
 *   trust   the sites you allowed (see previewLink)
 *   sure    you have said yes to more than ASK_ABOVE words
 */
export async function addLink(typed, { name = '', placement = false, trust = false, sure = false, getLink = downloadLink } = {}, db = openDb()) {
  const url = fileAddress(typed), id = linkId(url), title = typeof name === 'string' ? cleanTag(tidyLine(name)) : '';
  if (isFetched(id, db)) throw httpError(409, 'You already have this list.');
  if (!title) throw httpError(400, 'Give the list a name.');
  const refuse = (problem) => { if (problem) throw httpError(409, problem); };
  refuse(nameProblem(title, db));
  const { file, sites, words } = await readFrom(url, trust, getLink, db);
  if (words.length > ASK_ABOVE && sure !== true) throw httpError(409, `This list has ${words.length.toLocaleString('en')} words. Confirm to add that many.`, { askSure: words.length });
  // The download took a moment, and the same list may have been added meanwhile (a double click), or another one with this name.
  if (!isFetched(id, db)) {
    refuse(nameProblem(title, db) ?? tagProblem(title, words, db));
    storeList({ id, title, tag: title, placement: placement === true, etag: file.etag, modified: file.modified, url, words }, db);
    remember(sites, db);
  }
  return { id, title: fetched(id, db).title, ...listState(id, Date.now(), db) }; // the page needs the id to start the check, and the name as stored
}

/** Forgets a list. The cards it made stay, with their tag; only the waiting words go. */
export function removeList(id, db = openDb()) {
  db.prepare('DELETE FROM word_lists WHERE id = ?').run(id); // its list_words go with it (ON DELETE CASCADE)
  forgetProblems(id);
}

/** Switches of a fetched list: { placement, paused }, and `seen` once you have read its notice. Only the ones given change. */
export function updateList(id, patch, db = openDb()) {
  fetched(id, db);
  for (const name of ['placement', 'paused']) {
    if (patch?.[name] == null) continue;
    if (typeof patch[name] !== 'boolean') throw httpError(400, `${name} must be true or false.`);
    db.prepare(`UPDATE word_lists SET ${name} = ? WHERE id = ?`).run(patch[name] ? 1 : 0, id);
    if (name === 'placement' && patch[name]) classify(id, db); // switching the check on: go by the deck as it is now
  }
  if (patch?.seen === true) db.prepare("UPDATE word_lists SET notice = '' WHERE id = ?").run(id);
  return listState(id, Date.now(), db);
}

function fetched(id, db) {
  const row = db.prepare('SELECT * FROM word_lists WHERE id = ?').get(id);
  if (!row) throw httpError(404, gone('word list'));
  return row;
}

// ---------- which words you have probably met ----------
// The check would be tedious if it asked about every word. Your deck already says a lot:
//   2  the word is in one of your cards, in any form (cansado, when you have "estoy cansada")
//   1  it is not, but a relative of it is, going by Wiktionary (la comida, when you have comer)
//   0  neither: taken to be new, and not asked about
// "Your cards" are the ones you made yourself, plus cards of lists and texts you have started studying or
// said you knew. One of those that is still waiting to be studied tells nothing about what you know.
// The answer is stored (list_words.met) rather than worked out each time, so that the questions
// do not shift under you as the list's own new cards arrive.
const TOO_COMMON = 60; // de, que, ser, …: they are related to everything, so that says nothing (as in lib/suggest.js)
function classify(id, db, { onlyMissing = false } = {}) {
  const known = db.prepare(`SELECT n.spanish FROM notes n
    WHERE n.source NOT IN ('list', 'text') OR EXISTS (SELECT 1 FROM cards c WHERE c.note_id = n.id AND c.state != 0)`).all().map((r) => r.spanish);
  const have = new Set(known.flatMap(wordsOf).flatMap((w) => [w, ...lemmasOf(w)])); // every word of your cards, and its dictionary form
  const relatives = db.prepare(`SELECT l.other FROM ref.links l
    WHERE l.word = ? AND (SELECT MIN(rank) FROM ref.words WHERE word = l.word) > ${TOO_COMMON}`);
  const related = new Set([...have].flatMap((w) => relatives.all(w).map((r) => r.other)));
  // a verb learned as levantarse is in your cards as levantar: "me levanto" is a form of that
  const inDeck = (word) => have.has(word) || (/[aeií]rse$/.test(word) && have.has(word.slice(0, -2)));
  const set = db.prepare('UPDATE list_words SET met = ? WHERE list_id = ? AND key = ?');
  tx(db, () => {
    for (const w of db.prepare(`SELECT key, also FROM list_words WHERE list_id = ?${onlyMissing ? ' AND met IS NULL' : ''}`).all(id)) {
      // the word itself, without the article: "el gato" is judged by gato. A phrase is met when all its words are.
      const words = wordsOf(w.key).filter((word, i, all) => all.length === 1 || i > 0 || !['el', 'la', 'los', 'las'].includes(word));
      set.run(words.every(inDeck) ? 2 : words.some((word) => word.length > 3 && related.has(word)) ? 1 : 0, id, w.key);
    }
  });
}

// ---------- from word to card ----------
const WAITING = `NOT EXISTS (SELECT 1 FROM notes n WHERE ${IS_CARD_OF})`;
// Which waiting words: all of them, the ones the check asks about, or the ones it leaves alone.
const GROUP = { all: '', met: ' AND w.met > 0', unmet: ' AND w.met = 0' };
/** The words a list hands out by itself: all of them, or with the check on only those it does not ask about. */
const fedGroup = (row) => (row.placement ? 'unmet' : 'all');

/** The next words of a list that are not cards yet: with the check on the most likely met first, and always the most common first. */
function waitingWords(row, limit, db, group = 'all') {
  return db.prepare(`SELECT w.key, w.spanish, w.english, w.notes, w.guessed FROM offered_words w WHERE w.list_id = ? AND ${WAITING}${GROUP[group]}
    ORDER BY ${group === 'met' ? 'w.met DESC, ' : ''}w.position LIMIT ?`).all(row.id, limit);
}

/** How many words of each list are waiting: Map of list id -> { all, met, unmet }. One pass for all lists, since the page shows them together. */
function waitingCounts(db) {
  return new Map(db.prepare(`SELECT w.list_id AS id, COUNT(*) AS 'all', SUM(w.met > 0) AS met, SUM(w.met = 0) AS unmet
    FROM offered_words w WHERE ${WAITING} GROUP BY w.list_id`).all().map(({ id, ...counts }) => [id, counts]));
}
const waitingCount = (id, db, group) => waitingCounts(db).get(id)?.[group] ?? 0;

/** What a ready-made list you have says about a word a linked list gives no English for: { english, notes }, or undefined. */
const readyMade = (w, db) => (w.guessed ? db.prepare("SELECT english, notes FROM list_words WHERE (key = ? OR also = ?) AND list_id NOT LIKE 'link-%' LIMIT 1").get(w.key, w.key) : undefined);

/**
 * Makes the card. source 'list' is what puts it in the list pool of new cards (see scheduler.js); the tag is added by createNote.
 * A word whose English is only the dictionary's guess takes it from a ready-made list you have, if one has the word.
 */
function makeCard(w, db) {
  const better = readyMade(w, db);
  return createNote({ spanish: w.spanish, english: w.english, notes: w.notes, needsCheck: w.guessed, ...(better && { ...better, needsCheck: false }), source: 'list' }, db);
}

/**
 * Tops up the new cards from word lists: turns just enough waiting words into cards for today's
 * limit to be usable, and no more, so a list of 2,000 words never lands in your deck at once.
 * Called before the review queue is read. A paused list is left alone, and so are the words a list's
 * check will ask about. Returns how many words became cards.
 */
export function feedLists(now = Date.now(), db = openDb()) {
  const lists = db.prepare('SELECT id, placement FROM word_lists WHERE paused = 0 ORDER BY added_at, id').all();
  if (!lists.length) return 0;
  const left = allowances(now, db);
  // With one shared limit, your own new cards fill it first; list words only take what is left.
  let need = Math.min(500, left.list - readyNewNotes(now, db, { listOnly: !left.shared, atMost: left.list }));
  if (need <= 0) return 0;
  // with several lists going, each new word comes from the one that gave the fewest today
  const today = db.prepare(`SELECT COUNT(DISTINCT n.id) AS n FROM list_words w JOIN notes n ON ${IS_CARD_OF}
    WHERE w.list_id = ? AND n.source = 'list' AND n.created_at >= ?`);
  for (const l of lists) l.today = today.get(l.id, dayStart(now)).n;
  let made = 0;
  tx(db, () => {
    while (need > 0 && lists.length) {
      lists.sort((a, b) => a.today - b.today);
      const [word] = waitingWords(lists[0], 1, db, fedGroup(lists[0]));
      if (!word) { lists.shift(); continue; }
      makeCard(word, db);
      lists[0].today++; need--; made++;
    }
  });
  return made;
}

/** "More now": the next ten words become cards straight away, and today's limit grows to fit them. */
export function moreNow(id, now = Date.now(), db = openDb()) {
  const row = fetched(id, db), start = dayStart(now);
  const added = tx(db, () => {
    const words = waitingWords(row, MORE, db, fedGroup(row)); // with the check on, never the words it will ask about
    words.forEach((w) => makeCard(w, db));
    // one new card per word can be studied on the day it arrives, so the limit grows by that many
    db.prepare('UPDATE word_lists SET extra_day = ?, extra_cards = ? WHERE id = ?')
      .run(start, (row.extra_day === start ? row.extra_cards : 0) + words.length, id);
    return words.length;
  });
  return { added, list: listState(id, now, db) };
}

// ---------- check what I already know ----------
/**
 * The next words to check, and how many are left in this pass. The ordinary pass asks about the
 * words you have probably met. `rest`: the optional second pass, over the words taken to be new.
 */
export function checkWords(id, { limit = 20, rest = false } = {}, db = openDb()) {
  const row = fetched(id, db), group = rest ? 'unmet' : 'met', waiting = waitingCounts(db).get(id);
  return {
    id, title: row.title, rest,
    words: waitingWords(row, limit, db, group),
    left: waiting?.[group] ?? 0,
    restLeft: waiting?.unmet ?? 0, // for offering the second pass when the first is done
  };
}

/**
 * Your verdict on one word of the check. Either way it becomes a card:
 *   knew    its cards skip learning and come up once, about three weeks from now
 *   did not it is an ordinary new card, arriving at the daily pace
 * Returns the note's id, so the page can undo the verdict by deleting the card.
 */
export function judgeWord(id, spanish, knew, now = Date.now(), db = openDb(), { rest = false } = {}) {
  fetched(id, db);
  if (typeof spanish !== 'string' || typeof knew !== 'boolean') throw httpError(400, 'A word and whether you knew it are needed.');
  const word = db.prepare('SELECT * FROM offered_words WHERE list_id = ? AND key = ?').get(id, cardKey(spanish));
  if (!word) throw httpError(404, 'That word is not on this list.');
  const noteId = tx(db, () => {
    const noteId = makeCard(word, db); // refuses (409) if the word is a card already
    if (knew) {
      const cards = db.prepare(`SELECT id FROM cards WHERE note_id = ? ORDER BY ${DIRECTION_ORDER}`).all(noteId);
      cards.forEach((card, i) => setMemory(card.id, knownCard(KNOWN_DAYS + KNOWN_GAP * i, now), db));
    }
    return noteId;
  });
  return { noteId, left: waitingCount(id, db, rest ? 'unmet' : 'met') };
}

// ---------- when the source changes a list ----------
// The author may correct a meaning, add a word or drop one after you fetched a list. The app keeps
// its own copy of the list, so nothing changes by itself. Three steps, each of them visible:
//
//   checkLists()        asks the source whether the file has changed since each list was fetched.
//                       The server does this in the background when the app is opened (server.js).
//                       A site you have not allowed (or no longer allow) is not asked.
//                       A changed file is downloaded and compared word by word with your copy; if
//                       they differ, the new version is put aside in word_lists.pending. Nothing
//                       else is touched: not your copy of the list, not a card.
//   listUpdate()        what taking that version in would do, word by word and card by card, for
//                       the page to show before you decide.
//   applyListUpdate()   takes it in (or ignoreListUpdate() sets it aside), and writes one row per
//                       changed word into list_changes: what the list said before and after, which
//                       card was affected, and what the card said before and after.
//
// What a change does to a card: a card a list made, still saying exactly what the list gave it, is
// brought up to date; a card you made or reworded yourself is never overwritten, and a card is never
// deleted. Schedules are not touched.

const CHECK_EVERY = 10 * 60 * 1000; // the source is asked at most this often, however often the app is opened
const problems = new Map();         // list id -> why its source could not be read, for the page (kept only while the app runs, like the next two)
const failedAt = new Map();         // list id -> when its source last failed, so that a dead link is not tried again at every click
const redirects = new Map();        // list id -> a site its address now leads to, which you have not allowed
let checking = false;               // one check at a time
let deckNo = 0;                     // goes up when the deck is replaced by a backup: a check that was under way then stops

/** Forgets what was wrong with a list's source: the list is gone, or was just read. Without an id: with every list's (the deck was replaced). */
export function forgetProblems(id = null) {
  for (const about of [problems, failedAt, redirects]) { if (id === null) about.clear(); else about.delete(id); }
  if (id === null) deckNo++;
}

/** What a list says about a word, as one line for showing and for the record. */
const entryText = (w) => w.english + (w.notes ? ` (${w.notes})` : '');

/** How `words` differs from your copy of the list: [{ kind, key, before, after }]. */
function diffList(id, words, db) {
  const mine = new Map(db.prepare('SELECT key, spanish, english, notes FROM list_words WHERE list_id = ?').all(id).map((w) => [w.key, w]));
  const out = [];
  for (const after of words) {
    const before = mine.get(after.key);
    if (!before) out.push({ kind: 'added', key: after.key, before: null, after });
    else if (before.spanish !== after.spanish || entryText(before) !== entryText(after)) out.push({ kind: 'changed', key: after.key, before, after });
    mine.delete(after.key);
  }
  for (const [key, before] of mine) out.push({ kind: 'removed', key, before, after: null });
  return out;
}

/**
 * Asks the source whether its file has changed since each of your lists was fetched, and puts a changed
 * version aside. Returns how many lists have a change waiting that was found just now. Never throws for
 * a source that cannot be reached: being offline is ordinary, and the next check tries again.
 *   force   ask now, even if it was asked a moment ago (the page's "Check for changes now" button)
 *   get, getLink   replaceable, so the tests can play the source of the ready-made lists, and that of a linked one
 */
export async function checkLists({ get = download, getLink = downloadLink, now = Date.now(), force = false } = {}, db = openDb()) {
  if (checking) return 0;
  checking = true;
  // All levels come from one file, so lists that have the same version of it share one question, and one download.
  const answers = new Map();
  const ask = (url, etag) => {
    const question = `${url} ${etag}`;
    if (!answers.has(question)) answers.set(question, get(url, etag));
    return answers.get(question);
  };
  let found = 0;
  // If a backup replaces the deck while a source is being waited for, its answer was about the lists there
  // were. So after every wait the check looks whether the deck is still the same one, and ends if it is not.
  const deck = deckNo;
  try {
    for (const { id } of db.prepare('SELECT id FROM word_lists ORDER BY added_at, id').all()) {
      const row = db.prepare('SELECT etag, modified, checked_at, pending FROM word_lists WHERE id = ?').get(id);
      const entry = sourceOf(id, db);
      if (!row || !entry || (!force && now - Math.max(row.checked_at, failedAt.get(id) ?? 0) < CHECK_EVERY)) continue;
      if (entry.link && !siteAllowed(entry.source, db)) continue; // listState() says so on the list
      const waiting = row.pending ? JSON.parse(row.pending) : null;
      // What the source said about the newest version seen: the one waiting, if there is one.
      const { etag, modified = '' } = waiting ?? row;
      // A source that says nothing about its versions can only be asked by downloading the whole file and
      // comparing it. That is done once a day at most, and when you press "Check for updates now".
      if (entry.link && !etag && !modified && !force && now - row.checked_at < DAY) continue;
      let answer;
      try { answer = await (entry.link ? getLink(entry.url, etag, modified) : ask(entry.url, etag)); } catch (e) {
        if (deck !== deckNo) break;
        failedAt.set(id, now);
        // It now leads to a site you never allowed: not followed, and the page offers to allow it.
        if (e.askTrust) { redirects.set(id, e.askTrust); problems.set(id, `Couldn’t check for updates. ${e.message}`); }
        // The source answered, only not with the file (it is gone, too large, behind a sign-in now), or its address is no longer one the app goes to.
        else if (e.answered || e.tooLarge || e.status === 400) problems.set(id, `Couldn’t check for updates. ${e.message}`);
        // Unreachable. The background check says nothing, being offline is ordinary; a check you asked for says so.
        else if (force) problems.set(id, offline(entry.source));
        continue;
      }
      if (deck !== deckNo) break;
      forgetProblems(id);
      db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now, id);
      if (answer.unchanged) continue;
      let words;
      try { words = entry.link ? (await readLinkListGently(answer.text)).words : readLevel(answer.file, entry.level); } catch (e) {
        if (deck !== deckNo) break;
        // the address answers, but not with a word list: the source has moved or changed its format
        problems.set(id, entry.link ? `Couldn’t check for updates. ${e.message}` : LIST_UNREADABLE);
        console.error(`Word list ${id}: ${e.message}`);
        continue;
      }
      if (deck !== deckNo) break;
      // Above ASK_ABOVE words you are asked before adding a list, so one that has grown past it is not simply
      // offered as an update: an address that once held a word list may hold something else now.
      const had = db.prepare('SELECT COUNT(*) AS n FROM list_words WHERE list_id = ?').get(id).n;
      if (entry.link && words.length > ASK_ABOVE && had <= ASK_ABOVE) {
        problems.set(id, `This list has grown to ${words.length.toLocaleString('en')} words, so the update wasn’t offered. If you want it, remove the list and add it again.`);
        continue;
      }
      const diff = diffList(id, words, db);
      if (!diff.length) {
        // The same words as your copy (another level of the file changed, or a change was taken back): nothing waits.
        // A linked list keeps its author's order, so if only that changed, your copy follows: no word or card changes.
        const order = db.prepare('SELECT key FROM list_words WHERE list_id = ? ORDER BY position').all(id);
        if (entry.link && order.some((w, i) => w.key !== words[i].key)) tx(db, () => storeWords(id, words, db));
        db.prepare("UPDATE word_lists SET etag = ?, modified = ?, pending = '' WHERE id = ?").run(answer.etag, answer.modified ?? '', id);
        continue;
      }
      const count = (kind) => diff.filter((d) => d.kind === kind).length;
      const pending = { etag: answer.etag, modified: answer.modified ?? '', foundAt: waiting?.foundAt ?? now, added: count('added'), removed: count('removed'), changed: count('changed'), words };
      db.prepare('UPDATE word_lists SET pending = ? WHERE id = ?').run(JSON.stringify(pending), id);
      // (a source that gives no fingerprint: a new version is one with other words than the one waiting)
      if (!waiting || (answer.etag ? waiting.etag !== answer.etag : JSON.stringify(waiting.words) !== JSON.stringify(words))) found++;
    }
  } finally { checking = false; }
  return found;
}

/**
 * What a change of the list does to your card for one word: { noteId, card, cardBefore, cardAfter }.
 *   none     you have no card for it
 *   updated  a card a list made, still as the list gave it: it takes the new meaning. So does one with the
 *            dictionary's guess, when a ready-made list gains the word (`guess`)
 *   edited   a card a list made that says something else (you reworded it, or it is from another list): it is kept
 *   own      a card you made yourself: never changed by a list
 *   kept     the word is leaving the list, or another of your lists gives the card its text: the card stays as it is
 *   same     the card's text comes out the same
 */
function cardEffect(note, before, after, { elsewhere, guess }) {
  if (!note) return { noteId: null, card: 'none', cardBefore: '', cardAfter: '' };
  const as = (card, english = note.english) => ({ noteId: note.id, card, cardBefore: note.english, cardAfter: english });
  if (note.source !== 'list') return as('own');
  if (!after) return as('kept');
  if (!before && guess && note.english !== after.english) return as('updated', after.english);
  if (!before || before.english === after.english) return as('same');
  if (note.english !== before.english) return as('edited');
  return elsewhere ? as('kept') : as('updated', after.english);
}

/** Every changed word of the version put aside, with what it would do to your card. */
function changeItems(id, words, db) {
  const noteOf = db.prepare(`SELECT n.id, n.card_key AS key, n.english, n.source, ${IS_GUESS} AS guess FROM notes n WHERE card_key IN (?, ?) ORDER BY card_key = ? DESC LIMIT 1`);
  // A link is somebody's file, so it never rewords a card that says what another of your lists says: that card is the other list's.
  const said = db.prepare(`SELECT 1 FROM list_words w WHERE w.list_id != ? AND ? IN (w.key, w.also) AND w.english = ?`);
  return diffList(id, words, db).map((d) => {
    // as for a new card: where the list gives no English (any more), a ready-made list's goes before the dictionary's guess
    const better = d.after && isLink(id) ? readyMade(d.after, db) : undefined;
    const w = d.after ?? d.before, note = noteOf.get(d.key, w.also ?? '', d.key);
    return {
      kind: d.kind, key: d.key, spanish: w.spanish,
      before: d.before ? entryText(d.before) : '', after: d.after ? entryText(d.after) : '',
      guessed: Boolean(d.after?.guessed && !better), // the card would say "check"
      ...cardEffect(note, d.before, better ? { ...d.after, english: better.english } : d.after, {
        elsewhere: Boolean(note && isLink(id) && said.get(id, note.key, note.english)), guess: Boolean(note?.guess) && !isLink(id),
      }),
    };
  });
}

/** The change waiting for a list, for the page: { foundAt, items } (see cardEffect for an item's `card`), or null. */
export function listUpdate(id, db = openDb()) {
  const row = fetched(id, db);
  if (!row.pending) return null;
  const pending = JSON.parse(row.pending);
  return { foundAt: pending.foundAt, items: changeItems(id, pending.words, db) };
}

/** What taking the waiting version in and setting it aside have in common: both write every changed word to the record, and then nothing waits any more. */
function settleUpdate(id, now, db, applied, work) {
  const row = fetched(id, db);
  if (!row.pending) throw httpError(409, 'No update is waiting for this list.');
  const pending = JSON.parse(row.pending);
  const items = tx(db, () => { // all of it or none of it
    const items = changeItems(id, pending.words, db); // worked out before anything is written
    work(items, pending.words, row);
    const ins = db.prepare(`INSERT INTO list_changes(list_id, ts, applied, kind, key, spanish, before, after, note_id, card, card_before, card_after)
                            VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const i of items) {
      const [card, cardAfter] = applied ? [i.card, i.cardAfter] : [i.noteId ? 'kept' : 'none', i.cardBefore];
      ins.run(id, now, applied ? 1 : 0, i.kind, i.key, i.spanish, i.before, i.after, i.noteId, card, i.cardBefore, cardAfter);
    }
    db.prepare("UPDATE word_lists SET etag = ?, modified = ?, pending = '' WHERE id = ?").run(pending.etag, pending.modified ?? '', id);
    return items;
  });
  return { applied: applied ? items.length : 0, list: listState(id, now, db) };
}

/** Takes the waiting version in: your copy of the list becomes the new one, and the cards that follow the list are brought up to date. */
export const applyListUpdate = (id, now = Date.now(), db = openDb()) => settleUpdate(id, now, db, true, (items, words, row) => {
  storeWords(id, words, db);
  for (const i of items) {
    // the "check" mark follows the meaning: it goes when the list gives a real one in place of the dictionary's
    if (i.card === 'updated') db.prepare('UPDATE notes SET english = ?, needs_check = ? WHERE id = ?').run(i.cardAfter, i.guessed ? 1 : 0, i.noteId);
    if (i.kind === 'added' && i.noteId) addNoteTag(i.noteId, row.tag, db); // a card you had for a word the list gained joins the list
  }
});

/**
 * Sets the waiting version aside: your copy and your cards stay as they are. If the source changes again
 * later, the comparison is with your copy, so what you set aside is offered again together with the new change.
 */
export const ignoreListUpdate = (id, now = Date.now(), db = openDb()) => settleUpdate(id, now, db, false, () => {});

/** The record of a list's changes, newest first. `noteId` is only given while that card still exists. */
export const listChanges = (id, db = openDb()) => db.prepare(`
  SELECT c.id, c.ts, c.applied, c.kind, c.spanish, c.before, c.after, c.card, c.card_before AS cardBefore, c.card_after AS cardAfter,
         (SELECT n.id FROM notes n WHERE n.id = c.note_id) AS noteId,
         -- a word that was no card when the change was recorded may have become one since: the record links to it
         CASE WHEN c.note_id IS NULL THEN (SELECT n.id FROM notes n WHERE n.card_key = c.key) END AS cardSince
  FROM list_changes c WHERE c.list_id = ? ORDER BY c.id DESC LIMIT 1000`).all(id).map((c) => ({ ...c, applied: Boolean(c.applied) }));

// ---------- what the page shows ----------
/** Every list of the catalogue, then your lists from links; `fetched` holds the progress of the ones you have, and is null for the others. */
export function listLists(now = Date.now(), db = openDb()) {
  const settings = getSettings(db), waiting = waitingCounts(db);
  return {
    lists: [
      ...CATALOGUE.map(({ url, level, ...entry }) => ({ ...entry, fetched: isFetched(entry.id, db) ? listState(entry.id, now, db, waiting) : null })),
      ...db.prepare("SELECT id, title, url FROM word_lists WHERE url != '' ORDER BY added_at, id").all()
        .map((l) => ({ id: l.id, title: l.title, link: true, source: hostOf(l.url), sourceUrl: l.url, fetched: listState(l.id, now, db, waiting) })),
    ],
    sites: settings.linkHosts, // the sites you allowed, for the page to show
    pace: settings.oneNewLimit ? settings.newPerDay : settings.listNewPerDay,
    shared: settings.oneNewLimit,
    cardsPerWord: wordDirections(settings).length, // a word has this many cards to get through
  };
}

/** Progress of one fetched list. `waiting` can be given, so that listLists() counts it once for all lists. */
function listState(id, now, db, waiting = waitingCounts(db)) {
  const row = fetched(id, db), settings = getSettings(db);
  const directions = wordDirections(settings), STUDIED = `c.direction IN (${directions.map((d) => `'${d}'`).join(', ')})`; // names from a fixed list, never from user text
  const waitingOf = (listId) => waiting.get(listId) ?? { all: 0, met: 0, unmet: 0 };
  const one = (sql, ...args) => db.prepare(sql).get(...args).n;
  // the words of this list that are cards. DISTINCT: you may have both "gato" and "el gato", which is one word
  const cardsWhere = (extra, ...args) => one(`SELECT COUNT(DISTINCT w.key) AS n FROM offered_words w JOIN notes n ON ${IS_CARD_OF} WHERE w.list_id = ?${extra}`, id, ...args);
  const cards = cardsWhere('');
  // solid: every card of the word that you study has been answered and is expected to last three weeks
  const solid = cardsWhere(` AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.note_id = n.id AND ${STUDIED} AND NOT (c.state = 2 AND c.reps > 0 AND c.stability >= ${SOLID_DAYS}))`);
  // started: the first time any card of the word was met as a new card (a word you said you knew is never "started")
  const started7 = cardsWhere(` AND (SELECT MIN(r.ts) FROM reviews r JOIN cards c ON c.id = r.card_id
    WHERE c.note_id = n.id AND json_extract(r.prev, '$.state') = 0) >= ?`, now - 7 * DAY);

  // When it would be finished: every card still to be met, divided by the daily pace. Lists that
  // are taking new cards at the moment share that pace. Words waiting for your check are not
  // counted until you check them: nobody knows yet how many of them you know.
  // (CROSS JOIN is an ordinary join that SQLite must do in the order written: from the list's words to their
  // cards. Left to itself it started from every new card of the deck, which took twenty times as long.)
  const unmet = (l) => one(`SELECT COUNT(DISTINCT c.id) AS n FROM offered_words w CROSS JOIN notes n ON ${IS_CARD_OF} CROSS JOIN cards c ON c.note_id = n.id
    WHERE w.list_id = ? AND c.state = 0 AND ${STUDIED}`, l.id) + waitingOf(l.id)[fedGroup(l)] * directions.length;
  const pace = settings.oneNewLimit ? settings.newPerDay : settings.listNewPerDay;
  const cardsLeft = unmet(row);
  const going = db.prepare('SELECT id, placement FROM word_lists WHERE paused = 0').all().filter((l) => unmet(l) > 0).length;
  const finish = row.paused || !pace || !cardsLeft ? null : now + Math.ceil(cardsLeft / (pace / Math.max(1, going))) * DAY;

  // a site the page can offer to allow: the list's own, or one its address now leads to
  const site = row.url ? hostOf(row.url) : '';
  const askSite = !site ? null : !siteAllowed(site, db) ? site : redirects.get(id) ?? null;
  const { foundAt, added, removed, changed } = row.pending ? JSON.parse(row.pending) : {};
  return {
    tag: row.tag, tagId: tagIdOf(row.tag, db),
    placement: Boolean(row.placement), paused: Boolean(row.paused),
    total: cards + waitingOf(id).all, cards, solid, waiting: waitingOf(id).all, started7, finish,
    toCheck: waitingOf(id).met,      // waiting words you have probably met: what the check asks about
    assumedNew: waitingOf(id).unmet, // waiting words taken to be new
    update: row.pending ? { foundAt, added, removed, changed } : null, // a changed version found at the source, waiting for you (listUpdate() has the words)
    checkedAt: row.checked_at,                 // when the source was last asked for changes
    checkProblem: askSite && askSite === site ? notAllowed(site) : problems.get(id) ?? null, // why that could not be done
    askSite,
    replaced: row.notice ? JSON.parse(row.notice).filter((r) => db.prepare('SELECT 1 FROM notes WHERE id = ?').get(r.noteId)) : [], // automatic translations this list replaced
    changesRecorded: one('SELECT COUNT(*) AS n FROM list_changes WHERE list_id = ?', id),
  };
}
