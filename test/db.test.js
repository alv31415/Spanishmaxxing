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

test('a deck from before digits counted gets its keys worked out again, and nothing else changes', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate, MIGRATIONS } = await import('../lib/db.js');
  // as step 5 left it: every key is the letters only
  const old = new DatabaseSync(':memory:');
  old.exec(`
    CREATE TABLE notes (id INTEGER PRIMARY KEY, spanish TEXT NOT NULL, card_key TEXT NOT NULL UNIQUE);
    INSERT INTO notes(spanish, card_key) VALUES('Tengo 3 gatos.', 'tengo gatos'), ('el 3D', 'el d'), ('¡Hola!', 'hola'), ('el gato', 'el gato');
    CREATE TABLE list_words (list_id TEXT NOT NULL, position INTEGER NOT NULL, key TEXT NOT NULL, also TEXT NOT NULL DEFAULT '', spanish TEXT NOT NULL, PRIMARY KEY (list_id, key));
    INSERT INTO list_words VALUES('mine', 0, 'el d', 'd', 'el 3D'), ('mine', 1, 'el gato', 'gato', 'el gato');
    CREATE TABLE mixups (note_id INTEGER NOT NULL, word TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1, last_at INTEGER NOT NULL, PRIMARY KEY (note_id, word));
    INSERT INTO mixups(note_id, word, last_at) VALUES(4, 'd', 0), (4, 'tengo gatos', 0), (4, 'hola', 0), (4, 'perro', 0);
    PRAGMA user_version = 5;`);
  assert.equal(migrate(old), MIGRATIONS.length);
  assert.deepEqual(old.prepare('SELECT card_key FROM notes ORDER BY id').all().map((r) => r.card_key), ['tengo 3 gatos', 'el 3d', 'hola', 'el gato']);
  assert.deepEqual(old.prepare('SELECT key, also FROM list_words ORDER BY position').all().map((r) => [r.key, r.also]), [['el 3d', ''], ['el gato', 'gato']], 'a list word still finds its card');
  // a recorded mix-up follows its card to the new writing; one that was a card's whole word, or no card's, stays
  assert.deepEqual(old.prepare('SELECT word FROM mixups ORDER BY rowid').all().map((r) => r.word), ['3d', 'tengo 3 gatos', 'hola', 'perro']);
  // what could not be added before now can be, and a real twin is still refused
  old.exec("INSERT INTO notes(spanish, card_key) VALUES('tengo 5 gatos', 'tengo 5 gatos'), ('tengo gatos', 'tengo gatos')");
  assert.throws(() => old.exec("INSERT INTO notes(spanish, card_key) VALUES('tengo 3 gatos', 'tengo 3 gatos')"), /UNIQUE/);
  assert.equal(migrate(old), MIGRATIONS.length, 'running again changes nothing');
  assert.equal(old.prepare('SELECT COUNT(*) n FROM notes').get().n, 6);
  old.close();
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

test('a deck made before the review queue had its indexes gets them when the app next opens it', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join, resolve } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'sm-old-deck-'));
  const NAMES = ['cards_new', 'cards_new_next', 'notes_source', 'note_tags_order'];
  // each run is a program of its own, as each start of the app is
  const run = (code) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8',
      env: { ...process.env, SPANISH_DATA_DIR: dir, SPANISH_ENV_FILE: join(dir, '.env') },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  try {
    // the first leaves a deck without the indexes, as an older version of the app would have
    const left = run(`const { openDb } = await import('./lib/db.js'); const { createNote } = await import('./lib/notes.js');
      createNote({ spanish: 'la mesa', english: 'table', tags: ['casa'] });
      for (const name of ${JSON.stringify(NAMES)}) openDb().exec('DROP INDEX ' + name);
      console.log(openDb().prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('${NAMES.join("','")}')").get().n);`);
    assert.equal(left.trim(), '0');
    const out = JSON.parse(run(`const { openDb } = await import('./lib/db.js'); const { counts, nextCard } = await import('./lib/scheduler.js');
      const db = openDb(), tag = db.prepare('SELECT id FROM tags').get().id;
      console.log(JSON.stringify({ indexes: db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name),
        new: counts().new, card: nextCard()?.spanish, tagged: nextCard(Date.now(), db, tag)?.spanish }));`));
    for (const name of NAMES) assert.ok(out.indexes.includes(name), name);
    assert.deepEqual([out.new, out.card, out.tagged], [1, 'la mesa', 'la mesa'], 'and the queue, which reads through them, works');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
