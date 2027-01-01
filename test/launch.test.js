// Opening the app by double-click (scripts/launch.js): what differs between systems, and what counts as
// installed (scripts/libraries.js). And setting up on a bad connection (scripts/download.js, scripts/setup.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { openCommand, dictionaryReady, isOurs } from '../scripts/launch.js';
import { ensureLibraries, librariesProblem } from '../scripts/libraries.js';
import { download } from '../scripts/download.js';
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

test('`npm start` while the app is open says so in one line, not with a page of error text', async () => {
  const server = await start(0), { port } = server.address();
  try {
    const run = spawnSync(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))],
      { env: { ...process.env, PORT: String(port) }, encoding: 'utf8', timeout: 20000 });
    assert.equal(run.status, 1);
    const said = run.stderr.split('\n').filter((line) => /in use|EADDRINUSE|^\s+at /.test(line)); // "at …" lines are the error text
    assert.equal(said.length, 1, run.stderr);
    assert.match(said[0], new RegExp(`^Port ${port} is already in use.*http://localhost:${port}`));
  } finally { server.close(); }
});

test('the sandbox wipes nothing while another one is open', async () => {
  const holder = createServer((req, res) => res.end('busy'));
  await new Promise((ready) => holder.listen(0, '127.0.0.1', ready));
  const port = String(holder.address().port);
  const box = mkdtempSync(path.join(tmpdir(), 'spanish-sandbox-')), deck = path.join(box, 'user.db');
  writeFileSync(deck, 'the deck of a sandbox that is still open');
  const run = (...options) => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/sandbox.js', import.meta.url)), ...options],
    { env: { ...process.env, PORT: port, SPANISH_SANDBOX_DIR: box, SPANISH_NO_BROWSER: '1' }, encoding: 'utf8', timeout: 20000 });
  try {
    for (const options of [['--reset'], ['--copy'], []]) {
      const { status, stderr } = run(...options);
      assert.equal(status, 1);
      assert.match(stderr, new RegExp(`^Port ${port} is already in use`));
      assert.equal(stderr.includes('Nothing was wiped or copied.'), options.length > 0);
      assert.equal(readFileSync(deck, 'utf8'), 'the deck of a sandbox that is still open');
    }
  } finally { holder.close(); rmSync(box, { recursive: true, force: true }); }
});

test('the launcher takes only this app for itself, not another program on the port', async () => {
  const askAt = async (server) => {
    try { return await isOurs(`http://127.0.0.1:${server.address().port}`); } finally { server.closeAllConnections(); server.close(); }
  };
  const other = async (answer) => {
    const server = createServer((req, res) => res.end(answer));
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
    return askAt(server);
  };
  assert.equal(await askAt(await start(0)), true);
  assert.equal(await other('{"app": "mandarinmaxxing", "starterCount": 16}'), false, 'a sister app with the same fields');
  assert.equal(await other('{"starterCount": 16}'), false, 'no name given');
  assert.equal(await other('<html>hello</html>'), false);
  assert.equal(await other('null'), false);
  assert.equal(await isOurs('http://127.0.0.1:1'), false, 'nothing answers');
});

const folder = (name) => mkdtempSync(path.join(process.env.SPANISH_DATA_DIR, name + '-'));

test('libraries are installed when one is missing or when an update changed the list, and not otherwise', () => {
  const root = folder('libs');
  const list = (version) => writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: { ai: version } }));
  let installs = 0;
  // stands in for npm: `works` false is npm without the internet
  const run = (works) => ensureLibraries(root, { log: () => {}, install: () => { installs++; if (works) mkdirSync(path.join(root, 'node_modules', 'ai'), { recursive: true }); return works; } });
  list('1.0.0');
  assert.deepEqual(run(false), { problem: 'missing', ok: false });
  assert.equal(librariesProblem(root), 'missing', 'a failed install is tried again next time');
  assert.deepEqual(run(true), { problem: 'missing', ok: true });
  assert.deepEqual(run(true), { problem: null, ok: true });
  assert.equal(installs, 2, 'nothing is installed when the libraries are right');
  list('2.0.0'); // an update asks for another version: the folder is there, but it is the old one
  assert.deepEqual(run(false), { problem: 'outdated', ok: false });
  assert.deepEqual(run(true), { problem: 'outdated', ok: true });
  assert.equal(librariesProblem(root), null);
});

test('a download is kept only when complete, and a silent connection is given up', async () => {
  const dir = folder('download'), file = path.join(dir, 'words.txt');
  const server = createServer((req, res) => {
    if (req.url === '/missing') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-length': 10 });
    res.write('12345');
    if (req.url === '/whole') setTimeout(() => res.end('67890'), 60);
    if (req.url === '/cut') setTimeout(() => res.destroy(), 20);
    // '/silent': the other half never comes
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const at = (name) => `http://127.0.0.1:${server.address().port}/${name}`;
  try {
    await assert.rejects(download(at('missing'), file), /404/);
    await assert.rejects(download(at('cut'), file), /Could not download/);
    await assert.rejects(download(at('silent'), file, { quiet: 100 }), /nothing arrived/);
    assert.deepEqual(readdirSync(dir), [], 'nothing is left behind that looks like a file');
    await download(at('whole'), file, { quiet: 2000 });
    assert.equal(readFileSync(file, 'utf8'), '1234567890');
  } finally { server.closeAllConnections(); server.close(); }
});

test('setup: a damaged download is deleted, and the dictionary you had stays', async () => {
  const { REF_SCHEMA } = await import('../lib/db.js');
  const dir = folder('setup'), raw = path.join(dir, 'raw'), dictionary = path.join(dir, 'reference.db');
  mkdirSync(raw);
  const db = new DatabaseSync(dictionary);
  db.exec(REF_SCHEMA.replaceAll('ref.', ''));
  db.exec("INSERT INTO words(word, pos, gender, senses, etymology) VALUES('hola', 'intj', '', '[]', '')");
  db.close();
  const frequent = path.join(raw, 'es_50k.txt'), wiktionary = path.join(raw, 'wiktionary-es.jsonl.gz');
  const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/setup.js', import.meta.url))],
    { env: { ...process.env, SPANISH_DATA_DIR: dir, SPANISH_REF_DB: dictionary }, encoding: 'utf8' });
  const words = Array.from({ length: 12000 }, (_, i) => `palabra${i} ${20000 - i}`).join('\n');
  const entries = gzipSync('{"word":"casa","pos":"noun","senses":[{"glosses":["house"]}]}\n'.repeat(500));

  // [the list of frequent words, the Wiktionary file, which of the two is damaged]
  for (const [list, wiki, bad] of [
    ['<html>Log in to the café network</html>', entries, frequent],
    [words, entries.subarray(0, entries.length - 20), wiktionary],  // cut short
    [words, Buffer.from('<html>'), wiktionary],                     // not compressed at all
    [words, gzipSync('{"word": \n'), wiktionary],                   // unpacks, but makes no sense
    [words, entries, wiktionary],                                   // readable, but far too few words
  ]) {
    writeFileSync(frequent, list); writeFileSync(wiktionary, wiki);
    const r = run();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /could not be read .* It was deleted/);
    assert.deepEqual([existsSync(frequent), existsSync(wiktionary)], [bad !== frequent, bad !== wiktionary], 'only the damaged one is deleted');
    assert.equal(dictionaryReady(dictionary), true);
  }
});
