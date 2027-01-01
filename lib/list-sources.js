// Where word lists come from, and how a downloaded file becomes words.
//
// This file knows about the internet and about files; it knows nothing about cards. In it:
//   the catalogue     CATALOGUE describes each ready-made list (A1, A2, B1, B2) and says where it lives
//   downloading       download() for the ready-made lists, downloadLink() for a list from a link of your
//                     own (through the careful download of lib/link.js), with a limit on the size
//   reading           readLinkList() for anybody's CSV file. The ready-made lists' file has a reader of
//                     its own, lib/spanishforge.js, which also says what is changed in their words
//   links             the id of a linked list, the address a Google Sheet is downloaded from, a name
//                     suggested from the address
//   allowed sites     the question asked once per site, and what is remembered about the answer
//   problems          what went wrong the last time a list's source was asked, kept only while the app runs
//
// The other two files of the word lists build on this one, each on the ones before it:
//   wordlists.js      the lists you have: adding and removing them, turning their words into cards
//   list-updates.js   when the source changes a list: finding the change, showing it, taking it in
// An import only ever points back along that row (list-updates.js may import from both, this file
// from neither), so no two of the files depend on each other.
import { createHash } from 'node:crypto';
import { openDb, getSettings, setSettings } from './db.js';
import { cleanTag } from './tags.js';
import { autoEnglish, lemmasOf, withArticle } from './dictionary.js';
import { LEVELS, TWO_WORDS } from './spanishforge.js';
import { readTable } from './csv.js';
import { download as downloadFrom, checkLink } from './link.js';
import { httpError } from './errors.js';
import { bareWord, isSentence, wordsOf } from '../public/shared/spanish.js';
import { textOf } from '../public/shared/text-of.js';
import { LIST_MOVED, LIST_UNREADABLE, gone, offline } from '../public/shared/messages.js';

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
export const entryOf = (id) => {
  const entry = CATALOGUE.find((e) => e.id === id);
  if (!entry) throw httpError(404, gone('word list'));
  return entry;
};
/** A list from a link of your own has an id that starts with "link-" (linkId() below). */
export const isLink = (id) => String(id).startsWith('link-');
/** Where a list you have comes from, whichever kind it is: the catalogue's entry, or { id, url, source, link: true }. */
export function sourceOf(id, db) {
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
 *
 * What goes wrong is said as it is. A source that did answer, only not with the list, is not "no internet":
 * those errors carry `answered: true`, as the ones of a list from a link do (lib/link.js), so that the
 * check for changes reports them and does not take them for being offline.
 */
export async function download(url, etag = '') {
  const answered = (message) => httpError(502, message, { answered: true });
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000), headers: etag ? { 'if-none-match': etag } : {} });
    if (res.status === 304) return { unchanged: true };
    if ([404, 410].includes(res.status)) throw answered(LIST_MOVED); // "not found" and "gone": the file is no longer there
    if (!res.ok) throw answered(`${SOURCE.source} didn’t send the list (error ${res.status}). Please try again later.`);
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) { // piece by piece, to stop at once if it is far too big
      size += chunk.length;
      if (size > MAX_DOWNLOAD) throw answered(LIST_UNREADABLE); // not the list the app knows
      chunks.push(chunk);
    }
    return { file: Buffer.concat(chunks), etag: res.headers.get('etag') ?? '' };
  } catch (e) {
    if (e.answered) throw e;
    throw httpError(502, offline(SOURCE.source)); // no answer at all: no connection, or it took too long
  }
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

export const MAX_NAME = 40;             // characters of a list's name; it is also its tag
const MAX_ROWS = 50000;          // lines of a linked file. Above ASK_ABOVE words (20,000) you are asked; above this it is not a word list

/** The id of the list at this address: the same address always gives the same id, so a list cannot be added twice. */
export const linkId = (url) => 'link-' + createHash('sha256').update(url).digest('hex').slice(0, 12);
/** The site of an address, as shown and as remembered: "docs.google.com". Refuses an address the app would not go to, whoever stored it. */
export const hostOf = (url) => checkLink(url).hostname.toLowerCase();

/**
 * The address to download from, for a link as people copy it. The link of a Google Sheet opens the
 * spreadsheet program, which is a web page; the same sheet as a CSV file has an address of its own.
 */
export function fileAddress(typed) {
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
export async function downloadLink(url, etag = '', modified = '', mayGo = (site) => siteAllowed(site)) {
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
 * { words, counts: { rows, words, twice, bad, guessed }, notUsed: [{ line, spanish, english, status, why }], columns, headerless, extra }.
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
export async function readLinkListGently(text) {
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
  return { words, notUsed, columns: table.columns, headerless: table.headerless, extra: table.extra,
    counts: { rows: table.rows.length, words: words.length, twice: count('twice'), bad: count('bad'), guessed } };
}

/** A name for the list, suggested from the address: ".../my-words.csv" -> "my words". */
export function nameFrom(url) {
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
export function siteAllowed(site, db = openDb(), yes = []) {
  const allowed = [...getSettings(db).linkHosts, ...yes];
  return allowed.includes(site) || (allowed.includes('docs.google.com') && /^doc-[a-z0-9-]+-sheets\.googleusercontent\.com$/.test(site));
}
export function askFirst(site, yes, db) {
  if (!siteAllowed(site, db, yes)) throw httpError(409, `You haven’t allowed ${site} yet.`, { askTrust: site });
}
/** `trust` as it arrives from the page, as a list of site names: true means the site of the address itself. */
export const saidYes = (trust, site) => (trust === true ? [site] : Array.isArray(trust) ? trust.filter((t) => typeof t === 'string').map((t) => t.toLowerCase()) : []);
/** Remembers the sites a list really came from, and only those: a mistyped name that gave nothing is not kept. */
export function remember(sites, db) {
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

// ---------- what went wrong at a source ----------
export const problems = new Map();         // list id -> why its source could not be read, for the page (kept only while the app runs, like the next two)
export const failedAt = new Map();         // list id -> when its source last failed, so that a dead link is not tried again at every click
export const redirects = new Map();        // list id -> a site its address now leads to, which you have not allowed
let deckNo = 0;                     // goes up when the deck is replaced by a backup: a check that was under way then stops
/** The number of the deck there is now (see deckNo): a check for changes remembers it when it starts, and stops when it is no longer the same. */
export const deckNumber = () => deckNo;

/** Forgets what was wrong with a list's source: the list is gone, or was just read. Without an id: with every list's (the deck was replaced). */
export function forgetProblems(id = null) {
  for (const about of [problems, failedAt, redirects]) { if (id === null) about.clear(); else about.delete(id); }
  if (id === null) deckNo++;
}
