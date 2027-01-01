// Shared set-up for the tests. Every test file imports this FIRST.
//
// It points the app at a brand-new temporary data folder (sharing the real dictionary, which nothing writes to), so tests
// never touch your real cards. This has to happen before any file from lib/ is loaded, because
// lib/db.js reads SPANISH_DATA_DIR once, when it is first imported. That is also why this file
// loads lib/ only inside its functions, never at the top. Import nothing of the app or its scripts here: a file that
// waits for something while loading (a top-level await) lets the others load first, before the lines below have run.
// That once emptied a real deck. lib/throwaway.js now stops a test that would use one, and so does the check in afterEach().
//
// `node --test` runs each test file as a separate program, so each file gets its own empty deck.
import { afterEach } from 'node:test';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

// The tests use the real dictionary (data/reference.db), not a small made-up one: what they check
// is the app's behaviour with the data it really runs on. So the dictionary must be built first,
// and a test that names a meaning or an origin depends on what Wiktionary says today.
const dictionary = fileURLToPath(new URL('../data/reference.db', import.meta.url));
/** Does it hold words? A set-up that was cut off can leave the file without any. (Looked at here, without the app's own code: see the top.) */
function holdsWords(file) {
  if (!existsSync(file)) return false;
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return Boolean(db.prepare('SELECT 1 FROM words LIMIT 1').get());
  } catch { return false; } finally { db?.close(); }
}
if (!holdsWords(dictionary)) {
  console.error('\nThe tests need the dictionary, which is not built yet. Run "npm run setup" once, then "npm test" again.\n');
  process.exit(1);
}
const dir = mkdtempSync(path.join(tmpdir(), 'spanish-test-'));
process.env.SPANISH_REF_DB = dictionary;
process.env.SPANISH_DATA_DIR = dir;
process.on('exit', () => rmSync(dir, { recursive: true, force: true })); // the throwaway folder goes when this test file's program ends
// Safety net: no test may reach an AI, even through the server and even with a key in .env.
process.env.SPANISH_NO_AI = '1';
// Nor may the app go and ask the internet whether a word list has changed (server.js, checkListsQuietly).
process.env.SPANISH_NO_LIST_CHECK = '1';
// …and saving an API key in a test writes to the throwaway folder, never to the real .env.
process.env.SPANISH_ENV_FILE = path.join(dir, '.env');

export const DAY = 86400000, MIN = 60000; // milliseconds

// After every test the deck is emptied: cards, reviews, tags, settings, saved answers. So each test
// starts from an empty deck whatever the one before it did, and a test that fails half-way (before
// its own tidying up) cannot make the tests after it fail too.
// Only your data's tables are emptied; the dictionary (the tables under `ref.`) is left alone.
afterEach(async () => {
  const { openDb } = await import('../lib/db.js');
  const db = openDb();
  const { file } = db.prepare('PRAGMA database_list').all().find((d) => d.name === 'main');
  if (!file.startsWith(realpathSync(dir) + path.sep)) throw new Error(`Nothing was emptied: ${file} is not the deck of this test.`);
  const tables = db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
  db.exec('PRAGMA foreign_keys = OFF'); // the order of emptying then does not matter
  try { for (const { name } of tables) db.exec(`DELETE FROM main."${name}"`); } finally { db.exec('PRAGMA foreign_keys = ON'); }
});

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

/**
 * Runs the body as if this computer were in the time zone `zone` (such as 'Europe/London'), then puts the
 * zone back. Node takes a new TZ at once, so dates made inside the body follow that zone's clock changes.
 */
export async function inZone(zone, fn) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try { return await fn(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}

/** Noon on a day far in the future, a different one each call, so "today" holds no earlier reviews. */
let week = 0;
export function quietDay() {
  const d = new Date(Date.now() + (1000 + 30 * week++) * DAY);
  d.setHours(12, 0, 0, 0);
  return d.getTime();
}

/**
 * Starts the app's server on a free port, runs the test body, and stops the server again, also
 * when the body fails. The body receives { base, port }: base is 'http://127.0.0.1:<port>'.
 */
export async function withServer(fn) {
  const { start } = await import('../server.js');
  const server = await start(0); // port 0: the system picks a free one
  const { port } = server.address();
  try { return await fn({ base: `http://127.0.0.1:${port}`, port }); } finally { await new Promise((done) => server.close(done)); }
}

/** A ZIP holding one file, laid out as the real one is. */
export function zipOf(name, data, { method = 8, claim = {} } = {}) {
  const content = Buffer.from(data), packed = method === 8 ? deflateRawSync(content) : content, n = Buffer.from(name);
  const sizes = Buffer.alloc(12);
  sizes.writeUInt32LE(claim.crc ?? crc32(content), 0); sizes.writeUInt32LE(claim.packed ?? packed.length, 4); sizes.writeUInt32LE(content.length, 8);
  const u16 = (...v) => { const b = Buffer.alloc(2 * v.length); v.forEach((x, i) => b.writeUInt16LE(x, 2 * i)); return b; };
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
  const file = Buffer.concat([u32(0x04034b50), u16(20, 0, method, 0, 0), sizes, u16(n.length, 0), n, packed]);
  const table = Buffer.concat([u32(0x02014b50), u16(20, 20, 0, method, 0, 0), sizes, u16(n.length, 0, 0, 0, 0), u32(0), u32(0), n]);
  return Buffer.concat([file, table, u32(0x06054b50), u16(0, 0, 1, 1), u32(table.length), u32(file.length), u16(0)]);
}

// ---------- a pretend AI ----------
// No test reaches a real AI. The ones that exercise the AI code set a made-up key (withKeys) and
// replace fetch, the function every request to a provider goes through (withFakeAi).
const KEY_NAMES = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY'];
export const fakeKey = (end = '') => 'test-key-' + 'x'.repeat(30) + end;

/** Runs `work` with only the given keys set, then puts the real environment back. */
export async function withKeys(keys, work) {
  const before = Object.fromEntries(KEY_NAMES.map((k) => [k, process.env[k]]));
  const put = (values) => KEY_NAMES.forEach((k) => { if (values[k] === undefined) delete process.env[k]; else process.env[k] = values[k]; });
  put(keys);
  try { return await work(); } finally {
    put(before);
    process.env.SPANISH_NO_AI = '1';
    delete process.env.SPANISH_SANDBOX;
    rmSync(process.env.SPANISH_ENV_FILE, { force: true });
  }
}

/**
 * Lets the AI code run against `answer` instead of the internet. `answer(request, n)` gets the n-th
 * request ({ url, headers, body, text }: body is the JSON that was sent, text the same as a string)
 * and returns { status = 200, json }. `work` receives the list of requests sent so far.
 */
export async function withFakeAi(answer, work) {
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (url, init) => {
    const request = { url: String(url), headers: Object.fromEntries(new Headers(init.headers)), body: JSON.parse(init.body), text: init.body };
    sent.push(request);
    const { status = 200, json } = answer(request, sent.length);
    return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
  };
  process.env.SPANISH_NO_AI = '0';
  try { return await work(sent); } finally { globalThis.fetch = real; process.env.SPANISH_NO_AI = '1'; }
}

/** How each provider wraps the text of an answer: REPLY.anthropic('{"english": "cat"}') */
export const REPLY = {
  anthropic: (text) => ({ id: 'm', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }),
  openai: (text) => ({ id: 'r', object: 'response', created_at: 1, status: 'completed', model: 'm', output: [{ id: 'o', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }], usage: { input_tokens: 1, output_tokens: 1 } }),
  google: (text) => ({ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }),
};
