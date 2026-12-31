// Many cards at once, from a file of your own (the "Add many from a file" part of the Add page).
//
// lib/csv.js reads the file. This file compares its rows with your deck and adds them.
// Nothing is stored before you have seen it: previewFile() says what would happen to every row, and
// importFile() does it, all the cards or none. Both use readCards(), so the preview is what happens.
// The cards made are ordinary cards of your own (notes.source = 'import'): they wait as new cards and
// come in under your daily limit for new cards.
import { openDb, tx } from './db.js';
import { createNote } from './notes.js';
import { readTable } from './csv.js';
import { autoEnglish } from './dictionary.js';
import { httpError } from './errors.js';
import { ASK_ABOVE } from '../public/shared/limits.js';

const SAMPLE = 200, LISTED = 500; // how many rows the preview sends to the page: the first ones, and the ones not added
const ARTICLES = ['el', 'la', 'los', 'las'];

/** The same word with and without its article: "gato" -> "el gato", "la gato"…; "el gato" -> "gato". Longer phrases have none. */
function otherForms(key) {
  const words = key.split(' ');
  if (words.length === 1) return ARTICLES.map((a) => `${a} ${key}`);
  return words.length === 2 && ARTICLES.includes(words[0]) ? [words[1]] : [];
}

/**
 * The file's rows, and what would happen to each:
 *   new    becomes a card. guessed: the file gives no English, so it is the dictionary's.
 *          like: a card you have that differs only by its article (added all the same: "mañana",
 *          tomorrow, and "la mañana", morning, are two words)
 *   have   you already have this card (noteId): it is left alone
 *   twice, bad   as readTable() found them
 */
export function readCards(text, db = openDb()) {
  const { rows, ...file } = readTable(text);
  const cardWith = db.prepare('SELECT id, spanish FROM notes WHERE card_key = ?');
  return { ...file, rows: rows.map((row) => {
    if (row.status !== 'ok') return row;
    const mine = cardWith.get(row.key);
    if (mine) return { ...row, status: 'have', noteId: mine.id };
    const english = row.english || autoEnglish(row.spanish).english;
    // half a card: asked "what is … in Spanish?" with nothing in the question
    if (!english) return { ...row, status: 'bad', why: 'no English, and the dictionary does not know it' };
    const like = otherForms(row.key).map((key) => cardWith.get(key)).find(Boolean);
    return { ...row, status: 'new', english, guessed: !row.english, ...(like ? { like: { ...like } } : {}) };
  }) };
}

const countOf = (rows) => {
  const n = { rows: rows.length, new: 0, have: 0, twice: 0, bad: 0, guessed: 0, like: 0 };
  for (const r of rows) { n[r.status]++; if (r.guessed) n.guessed++; if (r.like) n.like++; }
  return n;
};

/**
 * What adding this file would do, for the page to show before anything is stored: the numbers, the
 * first rows, and the rows that would not be added. (Not every row is sent: a file can have more
 * rows than a page can usefully show.)
 */
export function previewFile(text, db = openDb()) {
  const { rows, ...file } = readCards(text, db);
  return { ...file, counts: countOf(rows), sample: rows.slice(0, SAMPLE), notAdded: rows.filter((r) => r.status !== 'new').slice(0, LISTED) };
}

/**
 * Adds the file's new cards: all of them or, if anything fails, none. Returns the numbers of the preview, plus `added`.
 *   tags  given to every card added, besides the row's own
 *   sure  must be true above ASK_ABOVE new cards: the page has asked
 */
export function importFile(text, { tags = [], sure = false } = {}, db = openDb()) {
  if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string')) throw httpError(400, 'tags must be a list of names.');
  const { rows } = readCards(text, db);
  const fresh = rows.filter((r) => r.status === 'new');
  if (!fresh.length) throw httpError(409, 'The file holds no card you do not already have.');
  if (fresh.length > ASK_ABOVE && sure !== true) throw httpError(409, `The file would add ${fresh.length} cards. Confirm to add that many.`);
  tx(db, () => {
    for (const r of fresh) createNote({ spanish: r.spanish, english: r.english, needsCheck: r.guessed, notes: r.notes, tags: [...tags, ...r.tags], source: 'import' }, db);
  });
  return { ...countOf(rows), added: fresh.length };
}
