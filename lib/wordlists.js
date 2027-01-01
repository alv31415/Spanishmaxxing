// The word lists you have: ready-made ones (A1, A2, B1, B2) added on the Discover page, and lists
// from a link of your own. Adding and removing them, and turning their words into cards.
//
// The word lists are three files, each building on the ones before it (an import only points back along this row):
//   list-sources.js   the catalogue, downloading a list, reading its file, the sites you allowed
//   wordlists.js      this file
//   list-updates.js   when the source changes a list: finding the change, showing it, taking it in
//
// The app does not come with the words. CATALOGUE (list-sources.js) only describes each list and says where
// it lives on the internet; pressing "Add" downloads it and stores its words in two tables (db.js):
//   word_lists   one row per list you fetched: its tag and its switches
//   list_words   one row per word of the list, with the list's own meaning for it, in the order they arrive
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
// A list its source has corrected is taken in only when you say so (list-updates.js).
import { openDb, tx, getSettings, DIRECTION_ORDER } from './db.js';
import { createNote } from './notes.js';
import { addNoteTag, cleanTag, tagIdOf } from './tags.js';
import { lemmasOf } from './dictionary.js';
import { readLevel } from './spanishforge.js';
import { allowances, readyNewNotes, dayStart, wordDirections, setMemory } from './scheduler.js';
import { knownCard, DAY } from './fsrs.js';
import { httpError } from './errors.js';
import { cardKey, wordsOf } from '../public/shared/spanish.js';
import { ASK_ABOVE } from '../public/shared/limits.js';
import { tidyLine } from '../public/shared/tidy.js';
import { LIST_UNREADABLE, gone, notAllowed } from '../public/shared/messages.js';
import {
  CATALOGUE, MAX_NAME, entryOf, download, downloadLink, readLinkListGently, linkId, hostOf, nameFrom, fileAddress,
  siteAllowed, askFirst, saidYes, remember, problems, redirects, forgetProblems,
} from './list-sources.js';

const KNOWN_DAYS = 21;   // a word you say you know is first asked after this many days …
const KNOWN_GAP = 3;     // … and each other card of it this many days after the one before, so that they do not answer each other
const SOLID_DAYS = 21;   // a word counts as "solid" once every card of it you study is expected to last this long
const MORE = 10;         // how many words "More now" adds
const SAMPLE = 50, LISTED = 200; // how many rows the preview sends to the page: the first ones, and the ones left out

// ---------- adding a list ----------
const isFetched = (id, db) => Boolean(db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id));

/** Puts `words` (as readLevel() gives them) in place of a list's words. A word that stays keeps what is known of it (`met`). Call inside a transaction. */
export function storeWords(id, words, db) {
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
  // The list's tag must be its own. A ready-made list cannot be given another name, so the tag in its way has to be renamed.
  const rename = 'Rename that tag on the Cards page, then add this list.';
  const inTheWay = sharedTag(entry.tag, db, rename) ?? tagProblem(entry.tag, words, db, rename);
  if (inTheWay) throw httpError(409, inTheWay);
  tx(db, () => {
    storeList({ id, title: entry.title, tag: entry.tag, placement, etag, words }, db);
    replaceGuesses(id, db);
  });
  return listState(id, Date.now(), db);
}

// A card a list made with the dictionary's translation, which you have not touched: saving a card yourself takes the "check" mark off.
export const IS_GUESS = "n.source = 'list' AND n.needs_check = 1";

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

// ---------- looking at a linked list, and adding it ----------
/** Why a list cannot be called this, as a sentence for the page, or null. The name is also the tag of its cards. */
function nameProblem(title, db) {
  const taken = (other) => other.toLowerCase() === title.toLowerCase();
  return CATALOGUE.some((e) => taken(e.tag)) || db.prepare('SELECT title, tag FROM word_lists').all().some((l) => taken(l.tag) || taken(l.title))
    ? `You already have a word list called “${title}”. Choose another name.` : null;
}
/** The same when another list of yours puts this tag on its cards (its tag can be renamed, so it need not be the list's name). */
function sharedTag(tag, db, whatToDo) {
  const other = db.prepare('SELECT title FROM word_lists WHERE tag = ? COLLATE NOCASE').get(tag);
  return other ? `The word list ${other.title} already uses the tag “${tag}”. ${whatToDo}` : null;
}
/**
 * The same for a tag of yours: the list's cards would join it. Cards that are on the list do not
 * count: they are what a list you removed leaves behind, and adding it again under its old name is fine.
 */
function tagProblem(title, words, db, whatToDo = 'Choose another name.') {
  const keys = new Set(words.flatMap((w) => [w.key, w.also]));
  const tagged = db.prepare(`SELECT n.card_key AS key FROM tags t JOIN note_tags nt ON nt.tag_id = t.id JOIN notes n ON n.id = nt.note_id
    WHERE t.name = ? AND n.source != 'list'`).all(title);
  return tagged.some((n) => !keys.has(n.key)) ? `You already use the tag “${title}” for other cards. ${whatToDo}` : null;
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
    counts: { ...counts, have: have.size }, columns: list.columns, headerless: list.headerless, extra: list.extra,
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

export function fetched(id, db) {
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
export const readyMade = (w, db) => (w.guessed ? db.prepare("SELECT english, notes FROM list_words WHERE (key = ? OR also = ?) AND list_id NOT LIKE 'link-%' LIMIT 1").get(w.key, w.key) : undefined);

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
export function listState(id, now, db, waiting = waitingCounts(db)) {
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
