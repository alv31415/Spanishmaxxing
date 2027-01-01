// Uploading a backup (lib/backup.js): the deck is replaced whole, or not at all, and can be brought back.
// Run all tests with: npm test
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, withServer } from './helpers.js'; // first: it points the app at a throwaway data folder
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDb, backupFile, setSettings, getSettings, MIGRATIONS } from '../lib/db.js';
import { createNote, deleteNote, getNote, listNotes, updateNote } from '../lib/notes.js';
import { createText, listTexts } from '../lib/texts.js';
import { answer } from '../lib/scheduler.js';
import { breakdown } from '../lib/breakdown.js';
import { previewBackup, uploadBackup, earlierDecks, bringBack } from '../lib/backup.js';

const db = openDb(), earlier = path.join(process.env.SPANISH_DATA_DIR, 'earlier');
// An upload is unpacked in the computer's temporary folder. Here that is this file's own throwaway folder: in the shared
// one, the test that nothing is left behind would also see the uploads of test files running at the same time.
process.env.TMPDIR = process.env.SPANISH_DATA_DIR;
afterEach(() => rmSync(earlier, { recursive: true, force: true }));

/** Every row of every table, to compare whole decks. */
const everything = () => Object.fromEntries(db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
  .map(({ name }) => [name, db.prepare(`SELECT * FROM main."${name}"`).all().map((r) => ({ ...r }))]));
/** A backup changed by `work`, as bytes. */
function altered(bytes, work) {
  const dir = mkdtempSync(path.join(tmpdir(), 'spanish-altered-')), file = path.join(dir, 'x.db');
  try {
    writeFileSync(file, bytes);
    const copy = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    work(copy); copy.close();
    return readFileSync(file);
  } finally { rmSync(dir, { recursive: true }); }
}
/**
 * A backup in which an index no longer agrees with its table. An index is a sorted copy of one column with a
 * pointer to each row, here the time of every answer. Its entries sit at the end of its page, so changing the last
 * byte of the page changes one entry, and the index then says something else than the table does.
 * Every row can still be read, so only SQLite's own check of the whole file (integrity_check) notices.
 */
function withIndexDamaged(bytes) {
  let at;
  altered(bytes, (copy) => {
    const size = copy.prepare('PRAGMA page_size').get().page_size;
    at = copy.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'reviews_ts'").get().rootpage * size - 1;
  });
  const damaged = Buffer.from(bytes);
  damaged[at] ^= 0x06;
  return damaged;
}
/** A deck with something in most tables. */
function fill() {
  const id = createNote({ spanish: 'la mesa', english: 'table', tags: ['casa'] });
  createText({ title: 'Poema', lines: [{ spanish: 'Verde que te quiero verde', english: 'Green, how I want you green' }] });
  answer(getNote(id).cards[0].id, 3, { now: Date.now() - DAY });
  setSettings({ newPerDay: 33, listening: true });
  return id;
}

test('a backup brings back everything: cards, schedule, history, texts and settings; and going back undoes it', () => {
  const id = fill(), then = everything(), backup = backupFile();
  updateNote(id, { spanish: 'la silla', english: 'chair' });
  createNote({ spanish: 'el pan', english: 'bread' });
  setSettings({ newPerDay: 5 });
  assert.equal(breakdown('la mesa').noteId, null); // asked now, so that the app remembers this deck's words (lib/breakdown.js)
  const now = everything();
  const seen = previewBackup(backup);
  assert.deepEqual([seen.backup.cards, seen.backup.reviews, seen.now.cards], [2, 1, 3]);
  assert.deepEqual(everything(), now, 'looking changes nothing');
  assert.equal(existsSync(earlier), false);

  const done = uploadBackup(backup);
  assert.deepEqual([done.now.cards, done.kept], [2, true]);
  assert.deepEqual(everything(), then);
  assert.deepEqual([getSettings().newPerDay, listTexts().length], [33, 1]);
  assert.equal(breakdown('la mesa').noteId, id, 'what was remembered about the deck before is forgotten');
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  deleteNote(id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM reviews').get().n, 0, 'deleting still takes the reviews along');

  const [kept] = earlierDecks();
  assert.equal(kept.cards, 3);
  bringBack(kept.at);
  assert.deepEqual(everything(), now);
  assert.equal(earlierDecks().length, 2, 'and the deck left behind is kept too');
  assert.throws(() => bringBack(12345), { status: 404 });
});

test('a file that is not a sound backup of this app is refused, and the deck stays as it was', () => {
  fill();
  const good = backupFile(), before = everything();
  const other = altered(good, (d) => d.exec('DROP VIEW offered_words; ALTER TABLE notes RENAME COLUMN spanish TO hanzi'));
  const cases = [
    ['not a database', Buffer.from('Spanish,English\nhola,hello'), /isn’t a Spanishmaxxing backup/], ['empty', Buffer.alloc(0), /isn’t a Spanishmaxxing backup/],
    ['another app', other, /isn’t a Spanishmaxxing backup/],
    ['cut short', good.subarray(0, good.length >> 1), /damaged/],
    ['a newer version', altered(good, (d) => d.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`)), /newer version/],
    ['a trigger', altered(good, (d) => d.exec("CREATE TRIGGER t AFTER INSERT ON notes BEGIN DELETE FROM cards; END")), /isn’t a Spanishmaxxing backup/],
    ['a table run by a module', altered(good, (d) => d.exec('CREATE VIRTUAL TABLE extra USING fts5(x)')), /isn’t a Spanishmaxxing backup/],
    ['bytes instead of text', altered(good, (d) => d.exec("UPDATE notes SET english = x'00ff' WHERE id = 1")), /damaged/],
    ['a review of a card that is not there', altered(good, (d) => d.exec('UPDATE reviews SET card_id = 9999')), /damaged/],
    ['a state there is not', altered(good, (d) => d.exec('UPDATE cards SET state = 7')), /damaged/],
    ['a stability below zero', altered(good, (d) => d.exec('UPDATE cards SET stability = -5')), /damaged/],
    ['a date no calendar has', altered(good, (d) => d.exec('UPDATE cards SET due = 9e15')), /damaged/],
    ['a kind of card there is not', altered(good, (d) => d.exec("UPDATE cards SET direction = 'up' WHERE id = 1")), /damaged/],
    ['a grade there is not', altered(good, (d) => d.exec('UPDATE reviews SET rating = 9')), /damaged/],
    ['a history with such a state', altered(good, (d) => d.exec("UPDATE reviews SET prev = json_set(prev, '$.state', 7)")), /damaged/],
    ['a grammar pattern with such a state', altered(good, (d) => d.exec("INSERT INTO drills(key, state, first_at) VALUES('choice:por-para', 7, 1)")), /damaged/],
    ['a history the app cannot read', altered(good, (d) => d.exec("UPDATE reviews SET prev = '{'")), /damaged/],
    ['an index that disagrees with its table', withIndexDamaged(good), /damaged/],
    ['a table without one of its columns', altered(good, (d) => d.exec('ALTER TABLE cards DROP COLUMN lapses')), /damaged/],
    // nothing is wrong with this one as a file: only a page of the app chokes on it, which is why the pages are tried before it is final
    ['a list with a change the app cannot read', altered(good, (d) => d.exec("INSERT INTO word_lists(id, title, tag, added_at, url, pending) VALUES('link-x', 'X', 'x', 1, 'https://lists.example/x.csv', '{')")), /damaged/],
  ];
  const quiet = console.error;
  console.error = () => {};
  try {
    for (const [why, bytes, reason] of cases) {
      assert.throws(() => uploadBackup(bytes), (e) => e.status === 400 && reason.test(e.message), why);
      assert.deepEqual(everything(), before, why);
      assert.deepEqual(earlierDecks(), [], why);
      assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1, why);
    }
  } finally { console.error = quiet; }
  assert.deepEqual(readdirSync(tmpdir()).filter((f) => f.startsWith('spanish-upload-')), []);
  assert.equal(uploadBackup(good).now.cards, 2, 'and the app can still take a good one');
});

test('a view in a backup is thrown away, so nothing a view makes up reaches the deck', () => {
  const id = fill(), good = backupFile();
  // the table of mix-ups is gone, and a view of the same name pretends to be it
  const bytes = altered(good, (d) => d.exec(`DROP TABLE mixups; CREATE VIEW mixups AS SELECT ${id} AS note_id, 'from a view' AS word, 5 AS count, 1 AS last_at`));
  assert.equal(uploadBackup(bytes).now.cards, 2);
  assert.deepEqual(db.prepare('SELECT * FROM mixups').all(), []);
});

test('when the file cannot even be attached, the links between the tables are checked again afterwards', () => {
  fill();
  const good = backupFile(), before = everything(), quiet = console.error;
  db.exec("ATTACH DATABASE ':memory:' AS upload"); // the name is taken, so attaching the file under it fails
  console.error = () => {};
  try { assert.throws(() => uploadBackup(good), { status: 400 }); } finally { console.error = quiet; db.exec('DETACH DATABASE upload'); }
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.deepEqual([everything(), earlierDecks()], [before, []]);
  assert.equal(uploadBackup(good).now.cards, 2);
});

test('a backup from before word lists and other later additions is brought up to date', () => {
  fill();
  const old = altered(backupFile(), (d) => d.exec(`DROP VIEW offered_words; DROP TABLE list_words; DROP TABLE word_lists; DROP TABLE list_changes;
    ALTER TABLE ai_cache DROP COLUMN model; INSERT INTO suggestions(spanish, source, created_at) VALUES('el sol', 'claude', 0); PRAGMA user_version = 0`));
  uploadBackup(old);
  assert.equal(db.prepare('SELECT source FROM suggestions').get().source, 'ai');
  assert.equal(listNotes().length, 2);
});

test('the last five replaced decks are kept, and an empty one is not', async () => {
  const id = fill(), backup = backupFile();
  for (let i = 0; i < 7; i++) { updateNote(id, { english: `table ${i}` }); uploadBackup(backup); await new Promise((r) => setTimeout(r, 2)); }
  assert.equal(earlierDecks().length, 5);
  db.exec('DELETE FROM notes; DELETE FROM reviews');
  assert.equal(uploadBackup(backup).kept, false);
});

test('copies dated in the future, from a day the clock was wrong, do not push out the deck just replaced', async () => {
  const id = fill(), backup = backupFile(), future = Date.now() + 400 * DAY;
  mkdirSync(earlier, { recursive: true });
  for (let i = 0; i < 6; i++) writeFileSync(path.join(earlier, `deck-${future + i}.db`), backup);
  for (let i = 0; i < 7; i++) { updateNote(id, { english: `table ${i}` }); uploadBackup(backup); await new Promise((r) => setTimeout(r, 2)); }
  const kept = earlierDecks().map((d) => d.at);
  assert.equal(kept.filter((at) => at > Date.now()).length, 6, 'they stay, and are listed');
  const real = kept.filter((at) => at <= Date.now());
  assert.equal(real.length, 5);
  bringBack(real[0]);
  assert.equal(getNote(id).english, 'table 6', 'the newest is the deck that was replaced last');
});

test('an old copy that cannot be deleted does not turn a replaced deck into an error', async () => {
  const id = fill(), backup = backupFile();
  mkdirSync(path.join(earlier, 'deck-1.db', 'x'), { recursive: true }); // the oldest "copy": a folder with something in it
  const quiet = console.error, said = [];
  console.error = (...words) => said.push(words.join(' '));
  try {
    for (let i = 0; i < 6; i++) { updateNote(id, { english: `table ${i}` }); assert.equal(uploadBackup(backup).kept, true); await new Promise((r) => setTimeout(r, 2)); }
  } finally { console.error = quiet; }
  assert.ok(said.some((line) => /older copy in data\/earlier could not be deleted/.test(line)));
});

test('over HTTP: download, look, upload and go back; another website cannot', () => withServer(async ({ base }) => {
  fill();
  const file = Buffer.from(await (await fetch(`${base}/api/backup`)).arrayBuffer());
  const post = (where, body, headers = {}) => fetch(`${base}/api/backup${where}`, { method: 'POST', body, headers });
  createNote({ spanish: 'el pan', english: 'bread' });
  assert.equal((await post('', file, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await post('/preview', Buffer.from('x'))).status, 400);
  assert.deepEqual(Object.values(await (await post('/preview', file)).json()).map((d) => d.cards), [2, 3]);
  assert.equal((await (await post('', file)).json()).now.cards, 2);
  const { decks } = await (await fetch(`${base}/api/backup/earlier`)).json();
  assert.equal((await post(`/earlier/${decks[0].at}`)).status, 200);
  assert.equal(listNotes().length, 3);
  assert.equal((await post('/earlier/..%2f..%2fuser')).status, 404);
}));

test('a backup never brings the sites it allows, also when you have allowed none yourself', async () => {
  fill();
  setSettings({ linkHosts: ['theirs.example'] });
  const theirs = backupFile();
  setSettings({ linkHosts: [] });
  uploadBackup(theirs);
  assert.deepEqual(getSettings().linkHosts, []);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'linkHosts'").get().n, 0, 'the row itself is gone, not only ignored');
});
