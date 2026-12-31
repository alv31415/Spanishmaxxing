// Ready-made word lists (A1, A2, B1, B2) that you can fetch from the Discover page.
//
// The app does not come with the words. CATALOGUE below only describes each list and says where it
// lives on the internet; pressing "Fetch" downloads it and stores its words in two tables (db.js):
//   word_lists   one row per list you fetched: its tag and its switches
//   list_words   one row per word of the list, most common first, with the list's own meaning for it
// The words are SpanishForge's. lib/spanishforge.js reads their file and says what is changed in it.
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
import { openDb, tx, getSettings } from './db.js';
import { createNote, DIRECTIONS } from './notes.js';
import { addNoteTag, tagIdOf } from './tags.js';
import { lemmasOf } from './dictionary.js';
import { LEVELS, readLevel } from './spanishforge.js';
import { allowances, readyNewNotes, dayStart, wordDirections, setMemory } from './scheduler.js';
import { knownCard, DAY } from './fsrs.js';
import { httpError } from './errors.js';
import { cardKey, wordsOf } from '../public/shared/spanish.js';

const KNOWN_DAYS = 21;   // a word you say you know is first asked after this many days …
const KNOWN_GAP = 3;     // … and its other card this many days later, so that they do not answer each other
const SOLID_DAYS = 21;   // a word counts as "solid" once every card of it you study is expected to last this long
const MORE = 10;         // how many words "More now" adds
const MAX_DOWNLOAD = 10e6; // bytes; the file is 0.4 MB, so anything near this is not the file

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
  if (!entry) throw httpError(404, 'No such word list.');
  return entry;
};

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
    throw httpError(502, 'The list could not be downloaded. Check your internet connection and try again.');
  }
}

const isFetched = (id, db) => Boolean(db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id));

/** Puts `words` (as readLevel() gives them) in place of a list's words. A word that stays keeps what is known of it (`met`). Call inside a transaction. */
function storeWords(id, words, db) {
  const met = new Map(db.prepare('SELECT key, met FROM list_words WHERE list_id = ?').all(id).map((w) => [w.key, w.met]));
  db.prepare('DELETE FROM list_words WHERE list_id = ?').run(id);
  const ins = db.prepare('INSERT INTO list_words(list_id, position, key, also, spanish, english, notes, american, met) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)');
  words.forEach((w, i) => ins.run(id, i, w.key, w.also, w.spanish, w.english, w.notes, w.american ? 1 : 0, met.get(w.key) ?? null));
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
    throw httpError(502, 'The downloaded file is not the word list it should be. The source may have changed its format, so the app may need an update.');
  }
  // The download took a moment. If the same list was fetched meanwhile (a double click), it is there already.
  if (isFetched(id, db)) return listState(id, Date.now(), db);
  tx(db, () => {
    db.prepare('INSERT INTO word_lists(id, title, tag, placement, added_at, etag, checked_at) VALUES(?, ?, ?, ?, ?, ?, ?)')
      .run(id, entry.title, entry.tag, placement ? 1 : 0, Date.now(), etag, Date.now());
    storeWords(id, words, db);
    for (const n of db.prepare(`SELECT DISTINCT n.id FROM list_words w JOIN notes n ON ${IS_CARD_OF} WHERE w.list_id = ?`).all(id)) addNoteTag(n.id, entry.tag, db);
  });
  return listState(id, Date.now(), db);
}

/** Forgets a list. The cards it made stay, with their tag; only the waiting words go. */
export function removeList(id, db = openDb()) {
  db.prepare('DELETE FROM word_lists WHERE id = ?').run(id); // its list_words go with it (ON DELETE CASCADE)
}

/** Switches of a fetched list: { placement, paused }. Only the ones given change. */
export function updateList(id, patch, db = openDb()) {
  fetched(id, db);
  for (const name of ['placement', 'paused']) {
    if (patch?.[name] == null) continue;
    if (typeof patch[name] !== 'boolean') throw httpError(400, `${name} must be true or false.`);
    db.prepare(`UPDATE word_lists SET ${name} = ? WHERE id = ?`).run(patch[name] ? 1 : 0, id);
    if (name === 'placement' && patch[name]) classify(id, db); // switching the check on: go by the deck as it is now
  }
  return listState(id, Date.now(), db);
}

function fetched(id, db) {
  const row = db.prepare('SELECT * FROM word_lists WHERE id = ?').get(id);
  if (!row) throw httpError(404, 'That list has not been fetched.');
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
  return db.prepare(`SELECT w.key, w.spanish, w.english, w.notes FROM offered_words w WHERE w.list_id = ? AND ${WAITING}${GROUP[group]}
    ORDER BY ${group === 'met' ? 'w.met DESC, ' : ''}w.position LIMIT ?`).all(row.id, limit);
}

/** How many words of each list are waiting: Map of list id -> { all, met, unmet }. One pass for all lists, since the page shows them together. */
function waitingCounts(db) {
  return new Map(db.prepare(`SELECT w.list_id AS id, COUNT(*) AS 'all', SUM(w.met > 0) AS met, SUM(w.met = 0) AS unmet
    FROM offered_words w WHERE ${WAITING} GROUP BY w.list_id`).all().map(({ id, ...counts }) => [id, counts]));
}
const waitingCount = (id, db, group) => waitingCounts(db).get(id)?.[group] ?? 0;

/** Makes the card. source 'list' is what puts it in the list pool of new cards (see scheduler.js); the tag is added by createNote. */
const makeCard = (w, db) => createNote({ spanish: w.spanish, english: w.english, notes: w.notes, source: 'list' }, db);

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
      DIRECTIONS.forEach((direction, i) => {
        const card = db.prepare('SELECT id FROM cards WHERE note_id = ? AND direction = ?').get(noteId, direction);
        setMemory(card.id, knownCard(KNOWN_DAYS + KNOWN_GAP * i, now), db);
      });
    }
    return noteId;
  });
  return { noteId, left: waitingCount(id, db, rest ? 'unmet' : 'met') };
}

// ---------- when the source changes a list ----------
// SpanishForge may correct a meaning, add a word or drop one after you fetched a list. The app keeps
// its own copy of the list, so nothing changes by itself. Three steps, each of them visible:
//
//   checkLists()        asks the source whether the file has changed since each list was fetched.
//                       The server does this in the background when the app is opened (server.js).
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
const problems = new Map();         // list id -> why its source could not be read, for the page (kept only while the app runs)
let checking = false;               // one check at a time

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
 *   get     replaceable, so the tests can play the source
 */
export async function checkLists({ get = download, now = Date.now(), force = false } = {}, db = openDb()) {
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
  try {
    for (const { id } of db.prepare('SELECT id FROM word_lists ORDER BY added_at, id').all()) {
      const row = db.prepare('SELECT etag, checked_at, pending FROM word_lists WHERE id = ?').get(id);
      const entry = CATALOGUE.find((e) => e.id === id);
      if (!row || !entry || (!force && now - row.checked_at < CHECK_EVERY)) continue;
      const waiting = row.pending ? JSON.parse(row.pending) : null;
      let answer;
      // the fingerprint sent is that of the newest version seen: the one waiting, if there is one
      try { answer = await ask(entry.url, waiting?.etag || row.etag); } catch {
        // The background check says nothing about a source it cannot reach; a check you asked for says so.
        if (force) problems.set(id, 'The source of this list could not be reached when you last asked, so it was not checked. Check your internet connection and try again.');
        continue;
      }
      db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now, id);
      problems.delete(id);
      if (answer.unchanged) continue;
      let words;
      try { words = readLevel(answer.file, entry.level); } catch (e) {
        // the address answers, but not with a word list: the source has moved or changed its format
        problems.set(id, 'The source of this list no longer answers with a word list, so changes cannot be checked for. The app may need an update.');
        console.error(`Word list ${id}: ${e.message}`);
        continue;
      }
      const diff = diffList(id, words, db);
      if (!diff.length) {
        // the same words as your copy (another level of the file changed, or a change was taken back): nothing waits
        db.prepare("UPDATE word_lists SET etag = ?, pending = '' WHERE id = ?").run(answer.etag, id);
        continue;
      }
      const count = (kind) => diff.filter((d) => d.kind === kind).length;
      const pending = { etag: answer.etag, foundAt: waiting?.foundAt ?? now, added: count('added'), removed: count('removed'), changed: count('changed'), words };
      db.prepare('UPDATE word_lists SET pending = ? WHERE id = ?').run(JSON.stringify(pending), id);
      if (!waiting || waiting.etag !== answer.etag) found++;
    }
  } finally { checking = false; }
  return found;
}

/**
 * What a change of the list does to your card for one word: { noteId, card, cardBefore, cardAfter }.
 *   none     you have no card for it
 *   updated  a card a list made, still as the list gave it: it takes the new meaning
 *   edited   a card a list made that you reworded: yours is kept
 *   own      a card you made yourself: never changed by a list
 *   kept     the word is leaving the list: the card stays as it is
 *   same     the card's text comes out the same
 */
function cardEffect(note, before, after) {
  if (!note) return { noteId: null, card: 'none', cardBefore: '', cardAfter: '' };
  const as = (card, english = note.english) => ({ noteId: note.id, card, cardBefore: note.english, cardAfter: english });
  if (note.source !== 'list') return as('own');
  if (!after) return as('kept');
  if (!before || before.english === after.english) return as('same');
  return note.english === before.english ? as('updated', after.english) : as('edited');
}

/** Every changed word of the version put aside, with what it would do to your card. */
function changeItems(id, words, db) {
  const noteOf = db.prepare('SELECT id, english, source FROM notes WHERE card_key IN (?, ?) ORDER BY card_key = ? DESC LIMIT 1');
  return diffList(id, words, db).map((d) => {
    const w = d.after ?? d.before;
    return {
      kind: d.kind, key: d.key, spanish: w.spanish,
      before: d.before ? entryText(d.before) : '', after: d.after ? entryText(d.after) : '',
      ...cardEffect(noteOf.get(d.key, w.also ?? '', d.key), d.before, d.after),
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
  if (!row.pending) throw httpError(409, 'No change is waiting for this list.');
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
    db.prepare("UPDATE word_lists SET etag = ?, pending = '' WHERE id = ?").run(pending.etag, id);
    return items;
  });
  return { applied: applied ? items.length : 0, list: listState(id, now, db) };
}

/** Takes the waiting version in: your copy of the list becomes the new one, and the cards that follow the list are brought up to date. */
export const applyListUpdate = (id, now = Date.now(), db = openDb()) => settleUpdate(id, now, db, true, (items, words, row) => {
  storeWords(id, words, db);
  for (const i of items) {
    if (i.card === 'updated') db.prepare('UPDATE notes SET english = ? WHERE id = ?').run(i.cardAfter, i.noteId);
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
/** Every list of the catalogue; `fetched` holds the progress of the ones you have, and is null for the others. */
export function listLists(now = Date.now(), db = openDb()) {
  const settings = getSettings(db), waiting = waitingCounts(db);
  return {
    lists: CATALOGUE.map(({ url, level, ...entry }) => ({ ...entry, fetched: isFetched(entry.id, db) ? listState(entry.id, now, db, waiting) : null })),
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

  const { foundAt, added, removed, changed } = row.pending ? JSON.parse(row.pending) : {};
  return {
    tag: row.tag, tagId: tagIdOf(row.tag, db),
    placement: Boolean(row.placement), paused: Boolean(row.paused),
    total: cards + waitingOf(id).all, cards, solid, waiting: waitingOf(id).all, started7, finish,
    toCheck: waitingOf(id).met,      // waiting words you have probably met: what the check asks about
    assumedNew: waitingOf(id).unmet, // waiting words taken to be new
    update: row.pending ? { foundAt, added, removed, changed } : null, // a changed version found at the source, waiting for you (listUpdate() has the words)
    checkedAt: row.checked_at,                 // when the source was last asked for changes
    checkProblem: problems.get(id) ?? null,    // why that could not be done
    changesRecorded: one('SELECT COUNT(*) AS n FROM list_changes WHERE list_id = ?', id),
  };
}
