// Opening the app by double-click (scripts/launch.js): what differs between systems, and what counts as installed.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { openCommand, dictionaryReady } from '../scripts/launch.js';
import { start } from '../server.js';

test('each system opens the browser its own way', () => {
  const url = 'http://localhost:4757';
  assert.deepEqual(openCommand(url, 'darwin'), ['open', [url]]);
  assert.deepEqual(openCommand(url, 'linux'), ['xdg-open', [url]]);
  assert.equal(openCommand(url, 'win32')[0], 'cmd');
});

test('the dictionary only counts as installed once it holds words', () => {
  const file = path.join(process.env.SPANISH_DATA_DIR, 'half-built.db');
  assert.equal(dictionaryReady(file), false, 'no file');
  const db = new DatabaseSync(file);
  assert.equal(dictionaryReady(file), false, 'no table');
  db.exec('CREATE TABLE words(word TEXT)');
  assert.equal(dictionaryReady(file), false, 'an empty table');
  db.exec("INSERT INTO words VALUES('hola')");
  db.close();
  assert.equal(dictionaryReady(file), true);
});

test('starting on a port in use is reported to the caller', async () => {
  const server = await start(0);
  try { await assert.rejects(start(server.address().port), { code: 'EADDRINUSE' }); } finally { server.close(); }
});
