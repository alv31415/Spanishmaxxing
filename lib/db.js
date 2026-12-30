// SQLite storage. Two files so your data and the rebuildable reference data stay separate:
//   data/user.db       your notes, cards, review log, suggestions, settings  (precious)
//   data/reference.db  dictionary, word origins, conjugations, examples      (rebuilt by `npm run setup`)
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { httpError } from './errors.js';
import { plain } from '../public/shared/spanish.js';
import { DRILLS } from '../public/shared/verbs.js';
import { isLookalike } from './similar.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.SPANISH_DATA_DIR || path.join(ROOT, 'data');
const USER_DB = path.join(DATA_DIR, 'user.db');
// SPANISH_REF_DB lets the sandbox (scripts/sandbox.js) share the real dictionary while keeping its own cards.
const REF_DB = process.env.SPANISH_REF_DB || path.join(DATA_DIR, 'reference.db');

const USER_SCHEMA = `
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY,
  spanish TEXT NOT NULL UNIQUE,
  card_key TEXT NOT NULL UNIQUE,        -- the words only, in lower case; UNIQUE is what forbids "hola" next to "¡Hola!"
  english TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  needs_check INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  direction TEXT NOT NULL,              -- 'es2en' | 'en2es'
  state INTEGER NOT NULL DEFAULT 0,     -- 0 new, 1 learning, 2 review, 3 relearning
  due INTEGER NOT NULL DEFAULT 0,       -- ms since epoch
  stability REAL NOT NULL DEFAULT 0,
  difficulty REAL NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  last_review INTEGER,
  UNIQUE(note_id, direction)
);
CREATE INDEX IF NOT EXISTS cards_due ON cards(state, due);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  rating INTEGER NOT NULL,              -- 1 again, 2 hard, 3 good, 4 easy
  mode TEXT NOT NULL DEFAULT 'flip',    -- 'flip' | 'type'
  duration_ms INTEGER,
  prev TEXT NOT NULL                    -- card state before this review (JSON), used for undo
);
CREATE INDEX IF NOT EXISTS reviews_ts ON reviews(ts);
CREATE INDEX IF NOT EXISTS reviews_card ON reviews(card_id);
CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE   -- NOCASE: "Colours" and "colours" are the same tag
);
CREATE TABLE IF NOT EXISTS note_tags (        -- one row per (card, tag) pair; see lib/tags.js
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (note_id, tag_id)
);
CREATE INDEX IF NOT EXISTS note_tags_tag ON note_tags(tag_id);
CREATE TABLE IF NOT EXISTS suggestions (
  id INTEGER PRIMARY KEY,
  spanish TEXT NOT NULL UNIQUE,
  english TEXT NOT NULL DEFAULT '',
  relation TEXT NOT NULL DEFAULT '',
  related_to TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,                 -- 'ai' | 'offline'
  status TEXT NOT NULL DEFAULT 'new',   -- 'new' | 'added' | 'dismissed'
  tag TEXT NOT NULL DEFAULT '',         -- set when the idea was requested for one tag; given to the card if you add it
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_cache (
  key TEXT PRIMARY KEY,                 -- made from the kind of question and its subject; see askJson in lib/ai.js
  response TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',       -- which model wrote it; '' for an answer saved before this was recorded
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mixups (           -- words you actually typed in place of another; see lib/similar.js
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  word TEXT NOT NULL,                   -- the word you gave instead
  count INTEGER NOT NULL DEFAULT 1,
  last_at INTEGER NOT NULL,
  PRIMARY KEY (note_id, word)
);
CREATE TABLE IF NOT EXISTS drills (           -- one row per grammar pattern you have practised; see lib/practice.js
  key TEXT PRIMARY KEY,                 -- 'present:e-ie', 'choice:por-para'
  state INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0,
  stability REAL NOT NULL DEFAULT 0, difficulty REAL NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0, lapses INTEGER NOT NULL DEFAULT 0, last_review INTEGER,
  first_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS opinions (          -- what you thought of something the AI wrote, and why; see lib/opinions.js
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,                          -- 'suggestion' | 'story' | 'sentence'
  verdict INTEGER NOT NULL,                    -- 1 it helped, -1 it did not
  reason TEXT NOT NULL DEFAULT '',             -- why, in your words
  text TEXT NOT NULL,                          -- what was judged
  context TEXT NOT NULL DEFAULT '',            -- what it was for: the word or the sentence
  created_at INTEGER NOT NULL
);
`;

export const REF_SCHEMA = `
CREATE TABLE IF NOT EXISTS ref.words (        -- dictionary entries; a word has one row per part of speech / origin
  id INTEGER PRIMARY KEY, word TEXT NOT NULL, pos TEXT NOT NULL, gender TEXT NOT NULL, senses TEXT NOT NULL,
  etymology TEXT NOT NULL, rank INTEGER  -- rank: 1 = the most frequent word of Spanish, NULL = not in the top 50,000
);
CREATE INDEX IF NOT EXISTS ref.words_word ON words(word);
CREATE INDEX IF NOT EXISTS ref.words_rank ON words(rank);
CREATE TABLE IF NOT EXISTS ref.forms (        -- casando -> casar, "gerund"
  form TEXT NOT NULL, lemma TEXT NOT NULL, how TEXT NOT NULL, PRIMARY KEY (form, lemma, how)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ref.roots (        -- mano <- Latin manus
  word TEXT NOT NULL, lang TEXT NOT NULL, term TEXT NOT NULL, PRIMARY KEY (word, lang, term)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS ref.roots_term ON roots(term);
CREATE TABLE IF NOT EXISTS ref.links (        -- Spanish words Wiktionary lists as related, in both directions
  word TEXT NOT NULL, other TEXT NOT NULL, PRIMARY KEY (word, other)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ref.conj (verb TEXT PRIMARY KEY, tables TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ref.examples (id INTEGER PRIMARY KEY, word TEXT NOT NULL, spanish TEXT NOT NULL, english TEXT NOT NULL,
  quote INTEGER NOT NULL);                    -- 1: a line from a book or film, 0: written as an example, so usually simpler
CREATE INDEX IF NOT EXISTS ref.examples_word ON examples(word);
`;

// ---------- upgrading an existing user.db ----------
// USER_SCHEMA above always describes the newest shape, and CREATE TABLE IF NOT EXISTS builds it for a
// brand-new file. But it leaves an existing table exactly as it is, so a change to a table that
// people already have must also be written here as a numbered step. SQLite stores one spare
// integer in every file, `user_version`; we use it to remember how many steps that file has had.
//
// To change the schema later: update USER_SCHEMA and append one function here.
//   - Never edit or reorder old steps, because some files have already run them.
//   - A step only ever runs on a file that is older than it. Brand-new files skip all steps
//     (openDb marks them up to date), so a step may assume the change is not there yet.
const hasTable = (db, table) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
const hasColumn = (db, table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
export const MIGRATIONS = [
  // 1. suggestions no longer always come from Claude
  (db) => db.exec("UPDATE suggestions SET source = 'ai' WHERE source = 'claude'"),

  // 2. each saved AI answer records which model wrote it. A very old file had no ai_cache at all; then
  //    USER_SCHEMA has just built it, column included, and there is nothing left to do.
  (db) => { if (hasTable(db, 'ai_cache') && !hasColumn(db, 'ai_cache', 'model')) db.exec("ALTER TABLE ai_cache ADD COLUMN model TEXT NOT NULL DEFAULT ''"); },
];

/** Runs the steps this file has not had yet. Each step and its version bump succeed or fail together. */
export function migrate(db) {
  let version = db.prepare('PRAGMA user_version').get().user_version;
  for (; version < MIGRATIONS.length; version++) {
    tx(db, () => { MIGRATIONS[version](db); db.exec(`PRAGMA user_version = ${version + 1}`); });
  }
  return version;
}

let _db;
export function openDb() {
  if (_db) return _db;
  mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(USER_DB);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  // Teach SQLite two functions of ours, so a query can call them on each row it looks at.
  db.function('plain', { deterministic: true }, plain);                              // text without accents, for searching
  db.function('lookalike', { deterministic: true }, (a, b) => (isLookalike(a, b) ? 1 : 0)); // easy to mix up?
  const isNew = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notes'").get();
  db.exec(USER_SCHEMA);
  // A new file was just built in the newest shape, so it needs no upgrade steps: record that it is
  // up to date. An existing file runs whichever steps it has not had.
  if (isNew) db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`); else migrate(db);
  db.exec(`ATTACH DATABASE '${REF_DB.replaceAll("'", "''")}' AS ref`);
  db.exec(REF_SCHEMA);
  _db = db;
  return db;
}

/**
 * Runs `fn` as one transaction: either everything it changes is saved, or (if it throws) nothing is.
 * When a transaction is already open, `fn` simply joins it. That lets a big operation (adding many
 * cards at once) call smaller ones that are transactions in their own right (creating one card).
 */
export function tx(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

const DEFAULT_SETTINGS = {
  newPerDay: 12,            // new cards introduced per day
  retention: 0.9,           // target probability of recall when a card comes due
  directions: 'both',       // 'both' | 'es2en' | 'en2es'
  stressColors: true,       // colour the stressed syllable by kind of word (aguda, llana, …)
  showSyllables: false,     // show words split into syllables: miér·co·les
  autoSpeak: true,          // say the Spanish out loud when a card's answer is shown
  mixUps: true,             // show the "Easy to mix up" box beside words that resemble another card (lib/similar.js), and meet two such new words a day apart (lib/scheduler.js)
  latinAmerica: false,      // show what a word is called in Latin America (lib/latin-american.js); the app itself teaches the Spanish of Spain
  drills: ['present', 'preterite', 'imperfect', 'ser-estar', 'por-para'], // what the Practice page drills
  breakdownDepth: 'parts',  // how far a breakdown opens at first: 'words' | 'parts' (prefix, root, ending)
  provider: 'anthropic',    // whose AI is asked; the choices are in lib/ai.js
  models: { anthropic: 'claude-opus-5-5', openai: 'gpt-6.2-sol', google: 'gemini-helium' }, // which model, for each provider
  autoExplain: false,       // on: a word's story and a sentence's explanation are asked of the AI as soon as you open one; off: a button asks
  interests: '',            // what you would like to learn about, in your own words; sent when asking for suggestions
  suggestPrompt: '',        // your own instructions for suggestions; '' = the standard ones in lib/prompts.js
};

// One rule per setting: is this value acceptable? The server is the single place that guarantees
// stored settings are sane, whatever sends them (the Settings page, a script, a typo in a request).
const VALID_SETTING = {
  newPerDay: (v) => Number.isInteger(v) && v >= 0 && v <= 500,
  retention: (v) => typeof v === 'number' && v >= 0.7 && v <= 0.97, // outside this range the intervals become absurd
  directions: (v) => ['both', 'es2en', 'en2es'].includes(v),
  stressColors: (v) => typeof v === 'boolean',
  showSyllables: (v) => typeof v === 'boolean',
  autoSpeak: (v) => typeof v === 'boolean',
  mixUps: (v) => typeof v === 'boolean',
  latinAmerica: (v) => typeof v === 'boolean',
  drills: (v) => Array.isArray(v) && v.length > 0 && new Set(v).size === v.length && v.every((t) => Object.hasOwn(DRILLS, t)),
  breakdownDepth: (v) => ['words', 'parts'].includes(v),
  provider: (v) => typeof v === 'string' && Object.hasOwn(DEFAULT_SETTINGS.models, v),
  models: (v) => v !== null && typeof v === 'object' && Object.keys(v).length === Object.keys(DEFAULT_SETTINGS.models).length
    && Object.keys(DEFAULT_SETTINGS.models).every((p) => typeof v[p] === 'string' && /^[\w.:-]{1,80}$/.test(v[p])),
  autoExplain: (v) => typeof v === 'boolean',
  interests: (v) => typeof v === 'string' && v.length <= 1000,
  suggestPrompt: (v) => typeof v === 'string' && v.length <= 6000,
};

export function getSettings(db = openDb()) {
  const out = { ...DEFAULT_SETTINGS };
  for (const { key, value } of db.prepare('SELECT key, value FROM settings').all()) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, key)) continue;
    let v;
    try { v = JSON.parse(value); } catch { continue; }
    if (VALID_SETTING[key](v)) out[key] = v; // a bad value already in the file falls back to the default
  }
  return out;
}

/** Saves the given settings. Unknown keys are ignored; an invalid value rejects the whole request and saves nothing. */
export function setSettings(patch, db = openDb()) {
  const entries = Object.entries(patch && typeof patch === 'object' ? patch : {}).filter(([k]) => Object.hasOwn(DEFAULT_SETTINGS, k));
  // Object.hasOwn, not `in`: `in` also says yes to names every object inherits, such as "toString"
  for (const [k, v] of entries) {
    if (!VALID_SETTING[k](v)) throw httpError(400, `Not a valid value for ${k}.`);
  }
  const stmt = db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  tx(db, () => { for (const [k, v] of entries) stmt.run(k, JSON.stringify(v)); });
  return getSettings(db);
}
