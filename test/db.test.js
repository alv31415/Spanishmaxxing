// Settings and database upgrades (lib/db.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder

test('settings reject values that would break scheduling', async () => {
  const { setSettings, getSettings, openDb } = await import('../lib/db.js');
  const before = getSettings();
  for (const bad of [{ retention: 0 }, { retention: 1 }, { newPerDay: -5 }, { newPerDay: 2.5 }, { listNewPerDay: -1 }, { listNewPerDay: 501 }, { oneNewLimit: 1 }, { directions: 'banana' }, { stressColors: 'yes' }, { latinAmerica: 'yes' }, { autoExplain: 1 }, { drills: [] }, { drills: ['present', 'nope'] }, { provider: 'x' }, { breakdownDepth: 'deep' }]) {
    assert.throws(() => setSettings(bad), (e) => e.status === 400, JSON.stringify(bad));
  }
  assert.throws(() => setSettings({ newPerDay: 20, retention: 0 }), (e) => e.status === 400);
  assert.deepEqual(getSettings(), before);                             // nothing from a rejected request is saved
  assert.equal(setSettings({ newPerDay: 20, unknownKey: 1 }).newPerDay, 20);
  // a bad value already sitting in the file is ignored when read
  openDb().prepare("INSERT INTO settings(key, value) VALUES('retention', '0') ON CONFLICT(key) DO UPDATE SET value = '0'").run();
  assert.equal(getSettings().retention, 0.9);
  setSettings({ newPerDay: before.newPerDay, retention: before.retention });
});

test('upgrade steps run once, in order, and a new database needs none', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate, MIGRATIONS, openDb } = await import('../lib/db.js');
  const fresh = openDb();
  assert.equal(fresh.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  assert.throws(() => fresh.exec("INSERT INTO notes(spanish, card_key, created_at) VALUES('a', 'k', 0), ('b', 'k', 0)"), /UNIQUE/);
  // an old file: the real steps, and one of our own that cannot run twice
  const old = new DatabaseSync(':memory:');
  old.exec("CREATE TABLE t (x); CREATE TABLE suggestions (source TEXT); INSERT INTO suggestions VALUES('claude'), ('offline')");
  old.exec("CREATE TABLE ai_cache (key TEXT PRIMARY KEY, response TEXT NOT NULL, created_at INTEGER NOT NULL); INSERT INTO ai_cache VALUES('k', '{}', 5)");
  MIGRATIONS.push((db) => db.exec('ALTER TABLE t ADD COLUMN y'));
  try {
    assert.equal(migrate(old), MIGRATIONS.length);
    assert.equal(migrate(old), MIGRATIONS.length); // running again would fail on the duplicate column
    assert.deepEqual(old.prepare('SELECT source FROM suggestions').all().map((r) => r.source), ['ai', 'offline']);
    // step 2: a saved AI answer stays, with an empty place for the model that wrote it
    assert.deepEqual({ ...old.prepare('SELECT * FROM ai_cache').get() }, { key: 'k', response: '{}', created_at: 5, model: '' });
  } finally { MIGRATIONS.pop(); }
});

test('a deck made before word lists existed gets their tables when it is opened, and keeps its cards', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { USER_SCHEMA } = await import('../lib/db.js');
  const old = new DatabaseSync(':memory:');
  old.exec(USER_SCHEMA);
  old.exec("DROP VIEW offered_words; DROP TABLE list_words; DROP TABLE word_lists; DROP TABLE list_changes; INSERT INTO notes(spanish, card_key, created_at) VALUES('hola', 'hola', 0)");
  for (let i = 0; i < 2; i++) old.exec(USER_SCHEMA); // what openDb() runs at every start
  assert.equal(old.prepare('SELECT COUNT(*) n FROM offered_words').get().n, 0);
  assert.equal(old.prepare('SELECT spanish FROM notes').get().spanish, 'hola');
});

test('the duplicate-card lookup uses the index, so it does not slow down as the deck grows', async () => {
  const { openDb } = await import('../lib/db.js');
  // EXPLAIN QUERY PLAN asks SQLite how it would run a query, without running it
  const plan = openDb().prepare('EXPLAIN QUERY PLAN SELECT id FROM notes WHERE card_key = ?').all('hola').map((r) => r.detail).join(' ');
  assert.match(plan, /USING (COVERING )?INDEX/);
  assert.doesNotMatch(plan, /SCAN/);
});

test('an upgrade step that fails leaves no half-done step behind, and the upgrade carries on from there next time', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate, MIGRATIONS } = await import('../lib/db.js');
  // the real steps, then one that changes something and only afterwards fails, for want of a table
  const old = new DatabaseSync(':memory:');
  old.exec("CREATE TABLE suggestions (source TEXT); INSERT INTO suggestions VALUES('claude'); CREATE TABLE t (x); INSERT INTO t VALUES(1)");
  const real = MIGRATIONS.length, version = () => old.prepare('PRAGMA user_version').get().user_version, x = () => old.prepare('SELECT x FROM t').get().x;
  MIGRATIONS.push((db) => { db.exec('UPDATE t SET x = x + 1'); db.exec('INSERT INTO later VALUES(1)'); });
  try {
    for (let i = 0; i < 2; i++) {
      assert.throws(() => migrate(old), /no such table: later/, 'trying again fails the same way');
      assert.equal(version(), real, 'the steps that worked are recorded as done');
      assert.equal(old.prepare('SELECT source FROM suggestions').get().source, 'ai', 'and what they did is kept');
      assert.equal(x(), 1, 'the first half of the failed step was taken back');
      assert.equal(old.isTransaction, false, 'nothing is left open');
    }
    old.exec('CREATE TABLE later (y)'); // the cause is fixed
    assert.equal(migrate(old), real + 1);
    assert.deepEqual([version(), x()], [real + 1, 2], 'the step ran in full, once');
  } finally { MIGRATIONS.pop(); }
});

test('a transaction inside a transaction joins it: all of it is saved, or none', async () => {
  const { openDb, tx } = await import('../lib/db.js');
  const { createNote } = await import('../lib/notes.js');
  const db = openDb(), cards = () => db.prepare('SELECT COUNT(*) n FROM cards').get().n;
  const two = () => { createNote({ spanish: 'uno', english: 'one' }); createNote({ spanish: 'dos', english: 'two' }); };
  assert.throws(() => tx(db, () => { two(); throw new Error('stop'); }), /stop/);
  assert.deepEqual([cards(), db.isTransaction], [0, false]);
  tx(db, two);
  assert.deepEqual([cards(), db.isTransaction], [4, false]);
});
