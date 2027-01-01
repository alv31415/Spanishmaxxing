// SQLite storage. Two files so your data and the rebuildable reference data stay separate:
//   data/user.db       your notes, cards, review log, suggestions, settings  (precious)
//   data/reference.db  dictionary, word origins, conjugations, examples      (rebuilt by `npm run setup`)
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { httpError } from './errors.js';
import { throwawayInTests } from './throwaway.js';
import { dropOldCopies, keepCopy } from './deck-copies.js';
import { bareWord, cardKey, isArticle, plain, tidySpanish, wordsOf } from '../public/shared/spanish.js';
import { DRILLS } from '../public/shared/verbs.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = throwawayInTests(process.env.SPANISH_DATA_DIR || path.join(ROOT, 'data'));
const USER_DB = path.join(DATA_DIR, 'user.db');
// SPANISH_REF_DB lets the sandbox (scripts/sandbox.js) share the real dictionary while keeping its own cards.
const REF_DB = process.env.SPANISH_REF_DB || path.join(DATA_DIR, 'reference.db');

export const USER_SCHEMA = `
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY,
  spanish TEXT NOT NULL UNIQUE,
  card_key TEXT NOT NULL UNIQUE,        -- the words and numbers, in lower case, no punctuation (cardKey); UNIQUE is what forbids "hola" next to "¡Hola!"
  english TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  needs_check INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  direction TEXT NOT NULL,              -- 'es2en' | 'en2es' | 'listen' (hear it, type it; only once you switch listening cards on) | 'next' (a line of a text: "what comes next?")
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
-- Only the new cards, phrase by phrase, which is the order they are offered in: lib/scheduler.js reads them
-- from here one at a time. (An index with a WHERE is a "partial" index: a card leaves it once it is studied.)
CREATE INDEX IF NOT EXISTS cards_new ON cards(note_id, direction) WHERE state = 0;
CREATE INDEX IF NOT EXISTS cards_new_next ON cards(note_id) WHERE state = 0 AND direction = 'next'; -- of those, the "what comes next" cards of texts
CREATE INDEX IF NOT EXISTS notes_source ON notes(source); -- the phrases a list or a text made, without going through your own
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
CREATE INDEX IF NOT EXISTS note_tags_order ON note_tags(tag_id, note_id); -- a tag's phrases in order, for its new cards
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
  kind TEXT NOT NULL,                          -- 'suggestion' | 'example' | 'story' | 'sentence'
  verdict INTEGER NOT NULL,                    -- 1 it helped, -1 it did not
  reason TEXT NOT NULL DEFAULT '',             -- why, in your words
  text TEXT NOT NULL,                          -- what was judged
  context TEXT NOT NULL DEFAULT '',            -- what it was for: the word or the sentence
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_examples (       -- example sentences the AI wrote for a card; see lib/examples.js. (ref.examples holds the dictionary's own)
  id INTEGER PRIMARY KEY,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  spanish TEXT NOT NULL,
  english TEXT NOT NULL,
  sense TEXT NOT NULL DEFAULT '',              -- what the word means in this particular sentence
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_examples_note ON ai_examples(note_id);
CREATE TABLE IF NOT EXISTS word_lists (        -- a list you added on Discover, ready-made (A1, …) or from a link; see lib/wordlists.js
  id TEXT PRIMARY KEY,                         -- its name in the catalogue: 'a1'; a list from a link: 'link-' and a fingerprint of its address
  title TEXT NOT NULL,
  tag TEXT NOT NULL,                           -- the tag every card of this list carries
  placement INTEGER NOT NULL DEFAULT 0,        -- 1: "check what I already know first": words you have probably met wait for the check
  paused INTEGER NOT NULL DEFAULT 0,           -- 1: no new words arrive from this list for now
  extra_day INTEGER NOT NULL DEFAULT 0,        -- the study day "More now" was pressed (its start, in ms) …
  extra_cards INTEGER NOT NULL DEFAULT 0,      -- … and how many new cards it added to that day's limit
  added_at INTEGER NOT NULL,
  etag TEXT NOT NULL DEFAULT '',               -- the fingerprint its source gave the file you have: sent back to ask "has it changed?"
  checked_at INTEGER NOT NULL DEFAULT 0,       -- when the source was last asked
  pending TEXT NOT NULL DEFAULT '',            -- a changed version found at the source, waiting for you to look at it (JSON); '' = none
  url TEXT NOT NULL DEFAULT '',                -- a list from a link of your own: the address it comes from ('' for a list of the catalogue)
  modified TEXT NOT NULL DEFAULT '',           -- when its source says the file last changed: sent back when the source gives no fingerprint
  notice TEXT NOT NULL DEFAULT '',             -- the cards whose automatic translation this list replaced (JSON), until you have seen them; '' = none
  ignored TEXT NOT NULL DEFAULT ''             -- a fingerprint of the words of the update you ignored, so that it is not offered again; '' = none
);
CREATE TABLE IF NOT EXISTS list_words (        -- the words of a fetched list. A word with no matching note is still waiting.
  list_id TEXT NOT NULL REFERENCES word_lists(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,                   -- the order words arrive in, from 0: most common first, or as in the file for a list from a link
  key TEXT NOT NULL,                           -- compared with notes.card_key to ask "is this a card yet?"
  also TEXT NOT NULL DEFAULT '',               -- another key that counts as this word: 'gato' for "el gato"; '' = none
  spanish TEXT NOT NULL,
  english TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',              -- goes on the card too: what Spain says for an American word
  american INTEGER NOT NULL DEFAULT 0,         -- 1: more usual in Latin America, so only offered if you want such words
  met INTEGER,                                 -- have you probably met it? 2 in one of your cards, 1 related to a word you have, 0 no; NULL = not worked out yet
  guessed INTEGER NOT NULL DEFAULT 0,          -- 1: the list gives no English, so it is the dictionary's, and the card is marked to be checked
  PRIMARY KEY (list_id, key)
);
CREATE INDEX IF NOT EXISTS list_words_key ON list_words(key);
CREATE INDEX IF NOT EXISTS list_words_also ON list_words(also);
-- A view is a saved query that can be read like a table. This one is the list words you are offered: the American
-- ones only while "Show Latin American words" is on in Settings. Everything that counts or hands out words reads it.
CREATE VIEW IF NOT EXISTS offered_words AS SELECT * FROM list_words
  WHERE american = 0 OR EXISTS (SELECT 1 FROM settings WHERE key = 'latinAmerica' AND value = 'true');
CREATE TABLE IF NOT EXISTS list_changes (      -- the record of every change a list's source made after you fetched it; never emptied by the app
  id INTEGER PRIMARY KEY,
  list_id TEXT NOT NULL,                       -- no link to word_lists: the record outlives a list you remove
  ts INTEGER NOT NULL,                         -- when you took the change in, or set it aside
  applied INTEGER NOT NULL,                    -- 1 taken into your copy of the list, 0 set aside ("Ignore")
  kind TEXT NOT NULL,                          -- 'added' | 'removed' | 'changed': what happened to the word on the list
  key TEXT NOT NULL,
  spanish TEXT NOT NULL,
  before TEXT NOT NULL DEFAULT '',             -- the list's meaning before, '' for an added word
  after TEXT NOT NULL DEFAULT '',              -- and after, '' for a removed word
  note_id INTEGER,                             -- your card for the word at that moment, if there was one
  card TEXT NOT NULL DEFAULT 'none',           -- what happened to that card: 'updated' | 'edited' | 'own' | 'kept' | 'same' | 'none' (see lib/list-updates.js)
  card_before TEXT NOT NULL DEFAULT '',        -- what the card said
  card_after TEXT NOT NULL DEFAULT ''          -- what it says now (the same, unless card = 'updated')
);
CREATE INDEX IF NOT EXISTS list_changes_list ON list_changes(list_id, id);
CREATE TABLE IF NOT EXISTS texts (             -- a passage you are learning by heart; see lib/texts.js
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  tag TEXT NOT NULL DEFAULT '',                -- the tag its lines carry; follows a rename of the tag, '' once that is deleted
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS text_lines (        -- "note 40 is line 3 of text 2"
  text_id INTEGER NOT NULL REFERENCES texts(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,                   -- 0, 1, 2… in the order of the text
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  PRIMARY KEY (text_id, position)
);
CREATE INDEX IF NOT EXISTS text_lines_note ON text_lines(note_id);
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

  // 3. a word list can come from a link of your own. It remembers its address, the date its source gives
  //    the file, and which words had no English there.
  (db) => {
    const add = (table, column, type) => { if (hasTable(db, table) && !hasColumn(db, table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`); };
    add('word_lists', 'url', "TEXT NOT NULL DEFAULT ''");
    add('word_lists', 'modified', "TEXT NOT NULL DEFAULT ''");
    add('list_words', 'guessed', 'INTEGER NOT NULL DEFAULT 0');
  },

  // 4. a word list remembers which automatic translations it replaced, until you have seen them.
  (db) => { if (hasTable(db, 'word_lists') && !hasColumn(db, 'word_lists', 'notice')) db.exec("ALTER TABLE word_lists ADD COLUMN notice TEXT NOT NULL DEFAULT ''"); },

  // 5. a word list remembers the update you ignored by its words: not every source says which version its file is.
  (db) => { if (hasTable(db, 'word_lists') && !hasColumn(db, 'word_lists', 'ignored')) db.exec("ALTER TABLE word_lists ADD COLUMN ignored TEXT NOT NULL DEFAULT ''"); },

  // 6. digits count in what makes a card the same card. Until now the key was the letters only, so
  //    "tengo 5 gatos" could not be added beside "tengo 3 gatos". The stored keys are worked out again, for
  //    cards, for the words of your lists and for your recorded mix-ups. Only a key that still is what the old rule gave is touched,
  //    and a new key only adds digits to the old one, so two cards that were apart stay apart. A key that is
  //    somehow taken already is left as it was: better one stale key than a deck that cannot be opened.
  (db) => {
    const before = (text) => wordsOf(text).join(' '); // the rule until now
    if (hasTable(db, 'notes')) {
      const taken = db.prepare('SELECT 1 FROM notes WHERE card_key = ?'), setNote = db.prepare('UPDATE notes SET card_key = ? WHERE id = ?');
      for (const n of db.prepare('SELECT id, spanish, card_key FROM notes').all()) {
        const key = cardKey(n.spanish);
        if (n.card_key === before(n.spanish) && key !== n.card_key && !taken.get(key)) setNote.run(key, n.id);
      }
    }
    // A mix-up (a word you typed in place of another) is stored as the word alone, without its article, so "d" could
    // have meant "el 3D". It meant a card whenever one was written that way, so it follows that card to its new
    // writing, if there is exactly one such card and no card that is just the old word. Anything less clear is left as it is.
    if (hasTable(db, 'mixups') && hasTable(db, 'notes')) {
      const bareBefore = (text) => { const words = wordsOf(text); return words.length === 2 && isArticle(words[0]) ? words[1] : words.join(' '); };
      const cards = db.prepare('SELECT spanish FROM notes').all().map((n) => ({ was: bareBefore(n.spanish), is: bareWord(n.spanish) }));
      for (const { word } of db.prepare('SELECT DISTINCT word FROM mixups').all()) {
        const meant = cards.filter((c) => c.was === word && c.is !== word);
        if (meant.length === 1 && !cards.some((c) => c.is === word)) db.prepare('UPDATE OR IGNORE mixups SET word = ? WHERE word = ?').run(meant[0].is, word);
      }
    }
    if (!hasTable(db, 'list_words')) return;
    const listed = db.prepare('SELECT 1 FROM list_words WHERE list_id = ? AND key = ?');
    // `also` is the word's other spelling ("gato" for "el gato"). It was worked out from the old key, and a word with a number has none.
    const setWord = db.prepare(`UPDATE list_words SET key = ?${hasColumn(db, 'list_words', 'also') ? ", also = ''" : ''} WHERE list_id = ? AND key = ?`);
    for (const w of db.prepare('SELECT list_id, key, spanish FROM list_words').all()) {
      const key = cardKey(w.spanish);
      if (w.key === before(w.spanish) && key !== w.key && !listed.get(w.list_id, key)) setWord.run(key, w.list_id, w.key);
    }
  },

  // 7. a plus or a hash at the end of a word counts in what makes a card the same card. Until now "C++" and "C#"
  //    had the key of "C", so only one of the three could be a card. The stored keys are worked out again, just as
  //    in step 6 and with the same care: only a key that still is what the old rule gave is touched, a new key only
  //    adds to the old one, and a key that is somehow taken already is left as it was.
  (db) => {
    const before = (text) => (/\p{L}/u.test(text) ? (tidySpanish(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).join(' ') : ''); // the rule until now
    if (hasTable(db, 'notes')) {
      const taken = db.prepare('SELECT 1 FROM notes WHERE card_key = ?'), setNote = db.prepare('UPDATE notes SET card_key = ? WHERE id = ?');
      for (const n of db.prepare('SELECT id, spanish, card_key FROM notes').all()) {
        const key = cardKey(n.spanish);
        if (n.card_key === before(n.spanish) && key !== n.card_key && !taken.get(key)) setNote.run(key, n.id);
      }
    }
    // A recorded mix-up is the word alone, without its article: "c" could have meant the card "C++". As in step 6, it
    // follows a card to its new writing only if exactly one card was written that way and no card is just the old word.
    if (hasTable(db, 'mixups') && hasTable(db, 'notes')) {
      const bareBefore = (text) => { const words = before(text).split(' '); return words.length === 2 && isArticle(words[0]) ? words[1] : words.join(' '); };
      const cards = db.prepare('SELECT spanish FROM notes').all().map((n) => ({ was: bareBefore(n.spanish), is: bareWord(n.spanish) }));
      for (const { word } of db.prepare('SELECT DISTINCT word FROM mixups').all()) {
        const meant = cards.filter((c) => c.was === word && c.is !== word);
        if (meant.length === 1 && !cards.some((c) => c.is === word)) db.prepare('UPDATE OR IGNORE mixups SET word = ? WHERE word = ?').run(meant[0].is, word);
      }
    }
    if (!hasTable(db, 'list_words')) return;
    const listed = db.prepare('SELECT 1 FROM list_words WHERE list_id = ? AND key = ?');
    // `also` is the word's other spelling ("gato" for "el gato"), worked out from the old key. It is emptied: the
    // word then finds its card by its own key alone, which is the safe side.
    const setWord = db.prepare(`UPDATE list_words SET key = ?${hasColumn(db, 'list_words', 'also') ? ", also = ''" : ''} WHERE list_id = ? AND key = ?`);
    for (const w of db.prepare('SELECT list_id, key, spanish FROM list_words').all()) {
      const key = cardKey(w.spanish);
      if (w.key === before(w.spanish) && key !== w.key && !listed.get(w.list_id, key)) setWord.run(key, w.list_id, w.key);
    }
  },
];

/** Runs the steps this file has not had yet. Each step and its version bump succeed or fail together. */
export function migrate(db) {
  let version = db.prepare('PRAGMA user_version').get().user_version;
  for (; version < MIGRATIONS.length; version++) {
    tx(db, () => { MIGRATIONS[version](db); db.exec(`PRAGMA user_version = ${version + 1}`); });
  }
  return version;
}

/** The cards of one phrase in the order they are met and listed: understand it, say it, write it down by ear, then what comes after it. The second is the same as an ORDER BY. */
export const ALL_DIRECTIONS = ['es2en', 'en2es', 'listen', 'next'];
export const DIRECTION_ORDER = `CASE direction ${ALL_DIRECTIONS.map((d, i) => `WHEN '${d}' THEN ${i}`).join(' ')} END`;

const BEFORE_UPGRADE = path.join(DATA_DIR, 'before-upgrade'); // a copy of the deck from before each upgrade

/** The deck cannot be used. `forUser` marks a message meant to be read, which server.js prints without the page of error text. */
const cannotOpen = (message, cause) => Object.assign(new Error(message, { cause }), { forUser: true });

const WHAT_TO_DO = 'What to do is in README.md, under “If the app can’t open your deck”.';

// Another program has the deck open and is in the middle of something. Nothing is wrong with the file, so this
// must not be called unreadable: the advice for that is to move the file away.
const IN_USE = 'Your deck is being used by another program. Close that program and open the app again.';
/**
 * Is this SQLite's way of saying "somebody else is using the file"? Its numbers for that are 5 ("busy") and
 * 6 ("locked"). It also has longer numbers that say more about why, such as 261 and 517; their last eight
 * bits are still 5 or 6, and `& 0xff` keeps just those bits.
 */
export const inUse = (e) => [5, 6].includes(e?.errcode & 0xff);
const unusable = (e) => cannotOpen(inUse(e) ? IN_USE : `Your deck can’t be read. ${WHAT_TO_DO}`, e);

/**
 * Stops if the deck was last used with a newer version of the app, or cannot be read. A newer deck may hold
 * things this version knows nothing about, and writing to it could damage what it cannot see.
 * The deck is opened only for reading here, so looking changes nothing in it.
 */
function checkDeck() {
  if (!existsSync(USER_DB)) return;
  let deck, version;
  try {
    deck = new DatabaseSync(USER_DB, { readOnly: true });
    version = deck.prepare('PRAGMA user_version').get().user_version;
  } catch (e) { throw unusable(e); } finally { deck?.close(); }
  if (version > MIGRATIONS.length) throw cannotOpen('Your deck was last used with a newer version of the app, so this version can’t open it. Update the app and try again.');
}

/**
 * Brings an older deck up to date, after putting a copy of it into data/before-upgrade/.
 * All the steps are one transaction. If one fails, the deck is as it was before the first, so the version
 * of the app you had until now can still open it. The copy then holds nothing the deck does not, and it goes:
 * otherwise a few failed starts would push out the older copies.
 */
function upgrade(db) {
  let copy;
  try {
    if (db.prepare('PRAGMA user_version').get().user_version < MIGRATIONS.length) copy = keepCopy(db, BEFORE_UPGRADE);
    tx(db, () => { db.exec(USER_SCHEMA); migrate(db); });
  } catch (e) {
    if (copy) rmSync(copy, { force: true });
    throw cannotOpen(inUse(e) ? IN_USE : 'Your deck couldn’t be upgraded for this version of the app, so it was left as it was. ' + WHAT_TO_DO, e);
  }
  // The upgrade is done. If an old copy cannot be deleted, that is no reason to stop the app: say so and go on.
  if (copy) try { dropOldCopies(BEFORE_UPGRADE); } catch (e) { console.error('An older copy in data/before-upgrade could not be deleted:', e.message); }
}

let _db;
export function openDb() {
  if (_db) return _db;
  mkdirSync(DATA_DIR, { recursive: true });
  checkDeck(); // before anything else: the very next lines already write to the file
  // checkDeck() only read the file's first lines. What follows reads more of it and writes to it, and can
  // still find it damaged or in use: that is said in a sentence too, like everything checkDeck() finds.
  let db;
  try {
    db = new DatabaseSync(USER_DB);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    // Teach SQLite a function of ours, so a query can call it on each row it looks at.
    db.function('plain', { deterministic: true }, plain);                              // text without accents, for searching
    const isNew = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notes'").get();
    // A new file is built in the newest shape, so it needs no upgrade steps: record that it is up to date.
    // The tables and that record are written together. Were the app cut off between the two, the file
    // would have the newest tables but count as the oldest deck there is, and no later start could upgrade it.
    if (isNew) tx(db, () => { db.exec(USER_SCHEMA); db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`); });
    else upgrade(db); // an existing file runs whichever steps it has not had
  } catch (e) { db?.close(); throw e.forUser ? e : unusable(e); }
  db.exec(`ATTACH DATABASE '${REF_DB.replaceAll("'", "''")}' AS ref`);
  db.exec(REF_SCHEMA);
  _db = db;
  return db;
}

/**
 * A complete copy of your deck (user.db) as the bytes of one file, for the "Download a backup"
 * button. Copying user.db by hand is not safe while the app has it open: SQLite first writes
 * changes to a side file (user.db-wal) and only moves them into user.db now and then, so the main
 * file alone can be missing your latest work. VACUUM INTO asks SQLite itself to write a fresh,
 * complete database to another file, which is safe at any moment, even mid-review.
 */
export function backupFile(db = openDb()) {
  const file = path.join(DATA_DIR, `backup-${process.pid}-${Date.now()}.tmp`);
  try {
    db.prepare('VACUUM INTO ?').run(file);
    return readFileSync(file);
  } finally { rmSync(file, { force: true }); } // the copy only passes through the disk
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
  newPerDay: 12,            // new cards introduced per day, from the cards you made yourself
  listNewPerDay: 10,        // new cards per day from word lists (lib/wordlists.js), on top of newPerDay
  textNewPerDay: 6,         // new cards per day from the lines of texts (lib/texts.js); a line has three, so 6 is about 2 lines a day
  oneNewLimit: false,       // on: no separate limits; list and text cards count inside newPerDay
  linkHosts: [],            // the sites you allowed the app to get word lists from (lib/wordlists.js, addLink)
  retention: 0.9,           // target probability of recall when a card comes due
  directions: 'both',       // 'both' | 'es2en' | 'en2es'
  listening: false,         // also study listening cards: hear the Spanish, type it. Switching it on or off makes or removes cards: see setListening()
  stressColors: true,       // colour the stressed syllable by kind of word (aguda, llana, …)
  showSyllables: false,     // show words split into syllables: miér·co·les
  autoSpeak: true,          // say the Spanish out loud when a card's answer is shown
  mixUps: true,             // show the "Easy to mix up" box beside words that resemble another card (lib/similar.js), and meet two such new words a day apart (lib/scheduler.js)
  latinAmerica: false,      // show what a word is called in Latin America (lib/latin-american.js), and offer the American words of the word lists; the app itself teaches the Spanish of Spain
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
  listNewPerDay: (v) => Number.isInteger(v) && v >= 0 && v <= 500,
  textNewPerDay: (v) => Number.isInteger(v) && v >= 0 && v <= 500,
  oneNewLimit: (v) => typeof v === 'boolean',
  // names of sites as an address writes them ("docs.google.com", or numbers in brackets), nothing else
  linkHosts: (v) => Array.isArray(v) && v.length <= 200
    && v.every((site) => typeof site === 'string' && site.length <= 255 && /^(\[[0-9a-f:.]+\]|[a-z0-9_]([a-z0-9._-]*[a-z0-9_])?)$/.test(site)),
  retention: (v) => typeof v === 'number' && v >= 0.7 && v <= 0.97, // outside this range the intervals become absurd
  directions: (v) => ['both', 'es2en', 'en2es'].includes(v),
  listening: (v) => typeof v === 'boolean',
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
  tx(db, () => {
    for (const [k, v] of entries) {
      stmt.run(k, JSON.stringify(v));
      if (k === 'listening') setListening(v, db);
    }
  });
  return getSettings(db);
}

/**
 * Listening cards exist only for those who want them. Switching the setting on gives every phrase in the deck
 * one, as a new card (createNote() in lib/notes.js does the same for phrases added while it is on). Switching it
 * off removes the ones never studied. A studied one stays, unseen, because it holds what you remember: switch
 * the setting on again and it goes on from there. "OR IGNORE" skips a phrase that has its card already.
 */
function setListening(on, db) {
  if (on) db.prepare("INSERT OR IGNORE INTO cards(note_id, direction, due) SELECT id, 'listen', ? FROM notes").run(Date.now());
  else db.exec("DELETE FROM cards WHERE direction = 'listen' AND state = 0");
}
