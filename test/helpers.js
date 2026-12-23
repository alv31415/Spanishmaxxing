// Shared set-up for the tests. Every test file imports this FIRST.
//
// It points the app at a brand-new temporary data folder (sharing the real dictionary, which nothing writes to), so tests
// never touch your real cards. This has to happen before any file from lib/ is loaded, because
// lib/db.js reads SPANISH_DATA_DIR once, when it is first imported. That is also why this file
// loads lib/ only inside its functions, never at the top.
//
// `node --test` runs each test file as a separate program, so each file gets its own empty deck.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(path.join(tmpdir(), 'spanish-test-'));
process.env.SPANISH_REF_DB = fileURLToPath(new URL('../data/reference.db', import.meta.url));
process.env.SPANISH_DATA_DIR = dir;
// Safety net: no test may reach Claude, even through the server and even with a key in .env.
process.env.SPANISH_NO_AI = '1';
// …and saving an API key in a test writes to the throwaway folder, never to the real .env.
process.env.SPANISH_ENV_FILE = path.join(dir, '.env');

export const DAY = 86400000, MIN = 60000; // milliseconds

/** A card that has never been studied, for tests of the memory model. */
export const fresh = { state: 0, due: 0, stability: 0, difficulty: 0, reps: 0, lapses: 0, last_review: null };

/**
 * Creates the given notes, runs the test body, then deletes them again, so tests do not leave
 * cards behind for each other.   list: [['hola', 'hello'], …]
 * The body receives { ids, db, cardOf(noteId, direction) }.
 */
export async function withNotes(list, fn) {
  const { createNote, deleteNote } = await import('../lib/notes.js');
  const { openDb } = await import('../lib/db.js');
  const db = openDb();
  const ids = list.map(([spanish, english]) => createNote({ spanish, english }));
  const cardOf = (noteId, direction) => db.prepare('SELECT * FROM cards WHERE note_id = ? AND direction = ?').get(noteId, direction);
  try { await fn({ ids, db, cardOf }); } finally { ids.forEach((id) => deleteNote(id)); }
}

/** Noon on a day far in the future, a different one each call, so "today" holds no earlier reviews. */
let week = 0;
export function quietDay() {
  const d = new Date(Date.now() + (1000 + 30 * week++) * DAY);
  d.setHours(12, 0, 0, 0);
  return d.getTime();
}
