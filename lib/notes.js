// Notes (one word, phrase or line of a text you are learning) and their cards (one per way of being asked).
import { openDb, tx, getSettings, DIRECTION_ORDER } from './db.js';
import { autoEnglish } from './dictionary.js';
import { cardKey, hasWord, plain, tidySpanish } from '../public/shared/spanish.js';
import { visible } from '../public/shared/tidy.js';
import { setNoteTags, tagsOf, dropUnusedTags } from './tags.js';
import { httpError } from './errors.js';
import { ENTER_SPANISH, HAVE_CARD, gone } from '../public/shared/messages.js';

// The cards every note has. There can be two more: 'listen' (hear it, type it) while listening cards are switched
// on in Settings, and for a line of a text 'next' ("what comes next?"), which lib/texts.js makes.
const DIRECTIONS = ['es2en', 'en2es'];

/**
 * The id of a card that counts as "the same card" as this text, or undefined.
 * Two cards are the same when their words and numbers match (cardKey); capitals and punctuation are
 * ignored, so "hola" and "¡Hola!" cannot both exist, while "tengo 3 gatos" and "tengo 5 gatos" can. Each note stores that key in notes.card_key, which
 * has a UNIQUE index: the database guarantees the rule and this lookup is instant at any deck size.
 */
function sameCardId(spanish, exceptId, db) {
  return db.prepare('SELECT id FROM notes WHERE card_key = ? AND id IS NOT ?').get(cardKey(spanish), exceptId)?.id;
}

/** A text field from a request: must be a string if present. Anything else is the sender's mistake (400), not a crash. */
function text(value, name, fallback = '') {
  if (value == null) return fallback;
  if (typeof value !== 'string') throw httpError(400, `${name} must be text.`);
  return visible(value).trim(); // characters nobody can see (public/shared/tidy.js) never reach the database
}

export function createNote(input, db = openDb()) {
  if (!input || typeof input !== 'object') throw httpError(400, ENTER_SPANISH);
  const spanish = tidySpanish(text(input.spanish, 'spanish'));
  if (!hasWord(spanish)) throw httpError(400, ENTER_SPANISH);
  const existing = sameCardId(spanish, null, db);
  if (existing) throw httpError(409, HAVE_CARD, { noteId: existing });
  let english = text(input.english, 'english');
  let needsCheck = input.needsCheck ? 1 : 0;
  if (!english) { english = autoEnglish(spanish).english; needsCheck = 1; } // a guess: flag it for checking
  const notes = text(input.notes, 'notes');
  const source = text(input.source, 'source', 'manual') || 'manual';
  return tx(db, () => {
    const now = Date.now();
    const { lastInsertRowid: id } = db.prepare(
      'INSERT INTO notes(spanish, card_key, english, notes, source, needs_check, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)')
      .run(spanish, cardKey(spanish), english, notes, source, needsCheck, now);
    const ins = db.prepare('INSERT INTO cards(note_id, direction, due) VALUES(?, ?, ?)');
    for (const d of [...DIRECTIONS, ...(getSettings(db).listening ? ['listen'] : [])]) ins.run(id, d, now);
    // A word that belongs to a list you fetched carries that list's tag, however the card was made.
    // (`also` is the word without its article: a card "gato" is the list's "el gato"; see lib/wordlists.js.)
    const listTags = db.prepare('SELECT l.tag FROM list_words w JOIN word_lists l ON l.id = w.list_id WHERE w.key = :key OR w.also = :key')
      .all({ key: cardKey(spanish) }).map((r) => r.tag);
    setNoteTags(Number(id), [...(Array.isArray(input.tags) ? input.tags : []), ...listTags], db);
    markSuggestionAdded(spanish, db);
    return Number(id);
  });
}

/** A waiting suggestion for this card (same words, whatever the punctuation) is no longer "new". */
function markSuggestionAdded(spanish, db) {
  const key = cardKey(spanish);
  const mark = db.prepare("UPDATE suggestions SET status = 'added' WHERE id = ?");
  for (const s of db.prepare("SELECT id, spanish FROM suggestions WHERE status = 'new'").all()) {
    if (cardKey(s.spanish) === key) mark.run(s.id);
  }
}

export function updateNote(id, patch, db = openDb()) {
  if (!patch || typeof patch !== 'object') throw httpError(400, 'Nothing to change.');
  const cur = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
  if (!cur) throw httpError(404, gone('card'));
  const spanish = tidySpanish(text(patch.spanish, 'spanish', cur.spanish));
  if (!hasWord(spanish)) throw httpError(400, ENTER_SPANISH);
  // Only a change to the words can create a duplicate.
  let key = cur.card_key;
  if (cardKey(spanish) !== cur.card_key) {
    const clash = sameCardId(spanish, id, db);
    if (clash) throw httpError(409, HAVE_CARD, { noteId: clash });
    key = cardKey(spanish);
  }
  // Emptied English is filled in again from the dictionary, as when creating a card,
  // so a card can never end up with a blank side.
  let english = text(patch.english, 'english', cur.english);
  let needsCheck = patch.needs_check ? 1 : 0; // saving normally clears the "check this" flag
  if (!english) { english = autoEnglish(spanish).english; needsCheck = 1; }
  const notes = text(patch.notes, 'notes', cur.notes);
  tx(db, () => {
    db.prepare('UPDATE notes SET spanish = ?, card_key = ?, english = ?, notes = ?, needs_check = ? WHERE id = ?')
      .run(spanish, key, english, notes, needsCheck, id);
    if (Array.isArray(patch.tags)) setNoteTags(id, patch.tags, db); // tags left out of the request stay as they are
  });
  return getNote(id, db);
}

export function deleteNote(id, db = openDb()) {
  tx(db, () => {
    db.prepare('DELETE FROM notes WHERE id = ?').run(id); // its cards, reviews and tag links go with it (ON DELETE CASCADE)
    dropUnusedTags(db);
  });
}

export function getNote(id, db = openDb()) {
  const note = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
  if (!note) return null;
  note.cards = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM reviews r WHERE r.card_id = c.id) AS attempts,
           (SELECT COUNT(*) FROM reviews r WHERE r.card_id = c.id AND r.rating = 1) AS failures
    FROM cards c WHERE note_id = ? ORDER BY ${DIRECTION_ORDER}`).all(id);
  note.tags = tagsOf(id, db);
  return note;
}

/**
 * Notes matching a search, optionally only those carrying one tag. Each comes with its tag names.
 * Accents are ignored on both sides (plain, set up in db.js), so "manana" finds mañana.
 */
export function listNotes(q = '', tagId = null, db = openDb()) {
  const wanted = plain(q.trim());
  return db.prepare(`
    SELECT n.id, n.spanish, n.english, n.needs_check, n.created_at,
           MIN(c.state) AS min_state, MAX(c.state) AS max_state, MIN(c.due) AS next_due,
           SUM(c.reps) AS reps, SUM(c.lapses) AS lapses,
           (SELECT group_concat(t.name, ',') FROM note_tags nt JOIN tags t ON t.id = nt.tag_id WHERE nt.note_id = n.id) AS tags
    FROM notes n JOIN cards c ON c.note_id = n.id
    WHERE (:wanted = '' OR instr(plain(n.spanish), :wanted) > 0 OR instr(plain(n.english), :wanted) > 0)
      AND (:tag IS NULL OR EXISTS (SELECT 1 FROM note_tags x WHERE x.note_id = n.id AND x.tag_id = :tag))
    GROUP BY n.id ORDER BY n.created_at DESC, n.id DESC`).all({ wanted, tag: tagId })
    .map((n) => ({ ...n, tags: n.tags ? n.tags.split(',').sort((a, b) => a.localeCompare(b)) : [] }));
}
