// Texts: a passage you want to know by heart (a poem, a song, a dialogue), learned line by line.
//
// A text is not a new kind of thing to review. Each of its lines is an ordinary note, with the
// ordinary cards, so everything else in the app (search, tags, breakdowns, the schedule) works on
// it unchanged. What a text adds is:
//   texts, text_lines   two small tables that remember the title and which note is line 1, 2, 3…
//   a tag               every line carries the title as a tag, so Review can be narrowed to the text
//   a "next" card       per line: you are shown the lines before it and recall this one. Knowing
//                       each line separately is not knowing the text; this card links them up.
//
// Limit: a note has at most one "next" card. A line that occurs twice (a refrain) is asked about
// once, with the lines before its first occurrence as the cue.
import { openDb, tx } from './db.js';
import { createNote } from './notes.js';
import { autoEnglish, lookupWord, withArticle } from './dictionary.js';
import { readingsAt, targetOf } from './examples.js';
import { addNoteTag, cleanTag, dropUnusedTags, tagIdOf } from './tags.js';
import { translateLines } from './prompts.js';
import { httpError } from './errors.js';
import { aiState } from './ai.js';
import { cardKey, hasWord, isArticle, wordsOf } from '../public/shared/spanish.js';
import { linesOf } from '../public/shared/text-split.js';
import { tidyLine } from '../public/shared/tidy.js';
import { ENTER_SPANISH, aiFailed, gone } from '../public/shared/messages.js';

const MAX_LINES = 200;
const MAX_TITLE = 120;
const MAX_TYPED = 300; // letters of a translation you typed that are kept
const CUE_LINES = 2;   // how many earlier lines a "next" card shows
const tidy = (s) => (typeof s === 'string' ? tidyLine(s) : '');

// Words that only join others. Every text is full of them and they make poor cards, so they are not listed as missing.
const SMALL = new Set(('el la los las un una unos unas al del a de en con por para sin y e o u ni que si no pero como muy más '
  + 'yo tú él ella me te se nos os lo le les mi mis tu tus su sus este esta esto ese esa eso qué').split(' '));

/** What the dictionary says about word `i` of a line: the word it is among its neighbours ("vino" can be wine, or "came"), or null. */
function wordAt(words, i) {
  if (SMALL.has(words[i])) return lookupWord(words[i]);
  const [here] = readingsAt(words, i);
  const spoken = words[i].replace(/ao$/, 'ado'); // engañao, cansao: how -ado is often said, and written in songs
  return lookupWord(here ?? words[i], { noun: isArticle(words[i - 1]) }) ?? lookupWord(spoken);
}

/** A line in English without an AI: the meaning of each word, one after the other. Rough, and marked as such on the card. */
function wordByWord(line) {
  const words = wordsOf(line);
  if (words.length < 2) return autoEnglish(line).english;
  return words.map((_, i) => (wordAt(words, i)?.gloss ?? '').replace(/\s*\([^)]*\)/g, '').split(/[;,:]/)[0].trim()).filter(Boolean).join(' · ');
}

/**
 * The words of these lines that you have no card for, in order of first appearance. Spanish words change, so
 * they are counted and shown by their dictionary form: "duermo" and "dormí" are both dormir. A noun comes with its article.
 * A word you only have inside a longer card (or inside this very text) still counts as missing.
 */
function missingWords(lines, db) {
  const have = new Set();
  for (const { spanish } of db.prepare('SELECT spanish FROM notes').all()) {
    const card = targetOf(spanish); // "el gato" -> gato, "guapo/a" -> guapo, "levantarse" -> levantar
    if (card?.words.length === 1) have.add(card.words[0].word).add(card.words[0].lemma);
  }
  const seen = new Map();
  for (const line of lines) {
    const words = wordsOf(line);
    words.forEach((word, i) => {
      if (SMALL.has(word)) return;
      const entry = wordAt(words, i), lemma = entry?.lemma;
      if (!entry?.gloss || ['name', 'intj'].includes(entry.pos) || have.has(lemma) || have.has(word)) return; // no entry: a name, or a word the dictionary cannot explain
      const known = seen.get(lemma);
      if (known) known.count++;
      else seen.set(lemma, { word: lemma, text: withArticle(lemma) || lemma, gloss: entry.gloss, count: 1 });
    });
  }
  return [...seen.values()];
}

/**
 * What saving this text would create, without saving anything: each line with its English filled
 * in, and whether it is already one of your cards.
 * `ai` true asks the AI to translate (one request for the whole text); otherwise, or if the AI is
 * unavailable, the dictionary's word-by-word meanings are used.
 * `typed`: the translations you typed in an earlier preview, one per line ('' where you typed none).
 * They are kept. The AI is shown them: it leaves the right ones as they are and corrects the others.
 * A line of yours comes back with `yours` (what you typed) and, after the AI saw it, `verdict`
 * ('kept' or 'changed') and for a changed one `why`.
 */
export async function previewText({ title = '', text = '', ai = false, typed = [] } = {}, { ask = translateLines, db = openDb() } = {}) {
  const raw = linesOf(typeof text === 'string' ? text : '');
  if (!raw.length) throw httpError(400, ENTER_SPANISH);
  if (raw.length > MAX_LINES) throw httpError(400, `That is ${raw.length} lines; a text can have at most ${MAX_LINES}.`);
  const existing = db.prepare('SELECT id, english FROM notes WHERE card_key = ?');
  const lines = raw.map((spanish) => {
    const note = existing.get(cardKey(spanish));
    return note ? { spanish, english: note.english, noteId: note.id, guessed: false }
      : { spanish, english: wordByWord(spanish), noteId: null, guessed: true };
  });
  // What you typed yourself stands, whatever else happens below: with no AI, or if the AI fails,
  // the line shows your wording. (`yours` also tells the page which lines these are.)
  const mine = lines.map((line, i) => (line.noteId ? '' : tidy(Array.isArray(typed) ? typed[i] : '').slice(0, MAX_TYPED)));
  lines.forEach((line, i) => {
    if (mine[i]) Object.assign(line, { english: mine[i], guessed: false, yours: mine[i] });
  });
  let aiError = null;
  if (ai) {
    const res = await ask(tidy(title).slice(0, MAX_TITLE), raw, mine);
    if (!res.ok) aiError = res.reason;
    else if (res.data.lines.length !== lines.length) aiError = aiFailed(aiState().aiName);
    else {
      lines.forEach((line, i) => {
        const english = tidy(res.data.lines[i].english);
        if (line.noteId || !english) return; // your own card's wording wins
        line.english = english;
        line.guessed = false;
        if (!mine[i]) return;
        // The AI was shown your translation. It either left it alone or replaced it; which of the
        // two is said on the line, with its reason, so that nothing of yours changes unseen.
        line.verdict = english === mine[i] ? 'kept' : 'changed';
        if (line.verdict === 'changed') line.why = tidy(res.data.lines[i].changed).slice(0, 200);
      });
    }
  }
  return { lines, missing: missingWords(raw, db), aiError };
}

/**
 * Saves a text: one note per line (an existing card with the same words is reused), the title as a
 * tag on each, and a "next" card for each.  lines: [{ spanish, english }]
 * Notes are created in order, which is also the order new cards are introduced in, so the text
 * is learned from its first line onwards.
 */
export function createText({ title, lines } = {}, db = openDb()) {
  // A tag cannot have a comma in it or be long, but the title of a poem can: "Caminante, no hay camino". So the two are kept apart.
  const name = tidy(title).slice(0, MAX_TITLE), tag = cleanTag(name);
  if (!tag) throw httpError(400, 'Give the text a title.');
  if (!Array.isArray(lines) || !lines.length) throw httpError(400, 'The text has no lines.');
  if (lines.length > MAX_LINES) throw httpError(400, `A text can have at most ${MAX_LINES} lines.`);
  for (const line of lines) {
    if (typeof line?.spanish !== 'string' || !hasWord(line.spanish)) throw httpError(400, 'Every line needs at least one Spanish word.');
  }
  return tx(db, () => {
    const now = Date.now();
    const textId = Number(db.prepare('INSERT INTO texts(title, tag, created_at) VALUES(?, ?, ?)').run(name, tag, now).lastInsertRowid);
    const find = db.prepare('SELECT id FROM notes WHERE card_key = ?');
    const place = db.prepare('INSERT INTO text_lines(text_id, position, note_id) VALUES(?, ?, ?)');
    const link = db.prepare("INSERT OR IGNORE INTO cards(note_id, direction, due) VALUES(?, 'next', ?)");
    let created = 0;
    lines.forEach((line, i) => {
      let noteId = find.get(cardKey(line.spanish))?.id;
      if (noteId) addNoteTag(noteId, tag, db);
      else {
        // an empty English is filled from the dictionary and flagged for checking, as for any card
        noteId = createNote({ spanish: line.spanish, english: line.english, needsCheck: line.guessed === true, tags: [tag], source: 'text' }, db);
        created++;
      }
      place.run(textId, i, noteId);
      link.run(noteId, now);
    });
    return { id: textId, created };
  });
}

/** Every text, newest first, with how many of its lines you can already continue from memory. */
export function listTexts(db = openDb()) {
  return db.prepare(`
    SELECT t.id, t.title, t.created_at, COUNT(l.note_id) AS lines,
           COALESCE(SUM((SELECT c.state = 2 FROM cards c WHERE c.note_id = l.note_id AND c.direction = 'next')), 0) AS linked
    FROM texts t LEFT JOIN text_lines l ON l.text_id = t.id
    GROUP BY t.id ORDER BY t.created_at DESC, t.id DESC`).all();
}

/** One text with its lines in order, the words in it you have no card for, and its tag (to review just this text). */
export function getText(id, db = openDb()) {
  const found = db.prepare('SELECT id, title, tag, created_at FROM texts WHERE id = ?').get(id);
  if (!found) return null;
  const lines = db.prepare(`
    SELECT l.note_id, n.spanish, n.english, n.needs_check,
           (SELECT c.state FROM cards c WHERE c.note_id = l.note_id AND c.direction = 'next') AS next_state
    FROM text_lines l JOIN notes n ON n.id = l.note_id WHERE l.text_id = ? ORDER BY l.position`).all(id);
  // The tag is looked up by the name the text keeps for it (texts.tag), which follows a rename of
  // the tag; the title does not change. '' once the tag has been deleted.
  return { ...found, lines, missing: missingWords(lines.map((l) => l.spanish), db), tagId: found.tag ? tagIdOf(found.tag, db) : null };
}

/**
 * Deletes a text. Its "next" cards go with it, since they have no meaning without the text.
 * The line cards stay unless `cards` is true; then the lines this text created are deleted too,
 * except any that another text also uses. Cards you had before the text are never deleted.
 */
export function deleteText(id, { cards = false } = {}, db = openDb()) {
  const text = db.prepare('SELECT tag FROM texts WHERE id = ?').get(id);
  if (!text) throw httpError(404, gone('text'));
  tx(db, () => {
    const notes = db.prepare('SELECT DISTINCT note_id FROM text_lines WHERE text_id = ?').all(id).map((r) => r.note_id);
    db.prepare('DELETE FROM texts WHERE id = ?').run(id); // its text_lines rows go with it (ON DELETE CASCADE)
    // Kept cards keep the title as their tag, so they stay together as a group. When the cards
    // go, the tag comes off the ones that survive (cards you had before the text).
    const untag = db.prepare('DELETE FROM note_tags WHERE note_id = ? AND tag_id = (SELECT id FROM tags WHERE name = ?)');
    const elsewhere = db.prepare('SELECT 1 FROM text_lines WHERE note_id = ?');
    for (const noteId of notes) {
      if (elsewhere.get(noteId)) continue;
      db.prepare("DELETE FROM cards WHERE note_id = ? AND direction = 'next'").run(noteId);
      if (!cards) continue;
      untag.run(noteId, text.tag);
      db.prepare("DELETE FROM notes WHERE id = ? AND source = 'text'").run(noteId);
    }
    dropUnusedTags(db);
  });
}

/**
 * What a "next" card shows as its question: the text's title, where the line sits, and the
 * one or two lines before it. Null if the note is not a line of any text.
 *
 * After a refrain those lines are not enough: it ends the same way each time, and a different verse
 * follows. When the same lines come up in several places, `since` is the last line before them that
 * the text has only once, which tells the places apart ('' when it is not needed, or there is none).
 * `skipped` is how many lines lie between it and the lines before (0 when it comes right before them).
 */
export function cueFor(noteId, db = openDb()) {
  const at = db.prepare(`SELECT l.text_id, l.position, t.title FROM text_lines l JOIN texts t ON t.id = l.text_id
    WHERE l.note_id = ? ORDER BY l.text_id, l.position LIMIT 1`).get(noteId);
  if (!at) return null;
  const all = db.prepare('SELECT l.note_id AS id, l.position, n.spanish FROM text_lines l JOIN notes n ON n.id = l.note_id WHERE l.text_id = ? ORDER BY l.position').all(at.text_id);
  const here = all.findIndex((l) => l.position === at.position); // its place in the list, not `position`: deleting the card of line 2 leaves a gap
  const from = Math.max(0, here - CUE_LINES), before = all.slice(from, here);
  // `end` is a place in the text with the same lines right before it
  const sameBefore = (end) => before.length > 0 && end >= before.length && before.every((l, k) => all[end - before.length + k].id === l.id);
  const elsewhere = all.some((l, end) => end !== here && l.id !== noteId && sameBefore(end));
  const once = (l) => all.filter((o) => o.id === l.id).length === 1;
  const sinceAt = elsewhere ? all.slice(0, from).findLastIndex(once) : -1; // -1: not needed, or no such line
  const since = all[sinceAt]?.spanish ?? '';
  const skipped = since ? from - sinceAt - 1 : 0; // the lines between it and the ones shown, so the page can mark the gap
  return { textId: at.text_id, title: at.title, line: here + 1, of: all.length, since, skipped, before: before.map((l) => l.spanish) };
}
