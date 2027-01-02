// The HTTP layer (server.js): what is refused, and with which status.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withServer } from './helpers.js'; // first: it points the app at a throwaway data folder

test('malformed requests are answered as client errors, not crashes', () => withServer(async ({ base }) => {
  const json = { 'content-type': 'application/json' };
  const errors = [], realError = console.error;
  console.error = (...a) => errors.push(a);                                // a 500 would be logged here
  try {
    const status = async (path, init) => (await fetch(base + path, init)).status;
    assert.equal(await status('/api/state'), 200);
    assert.equal(await status('/api/word/%'), 400);                        // stray % in the URL
    assert.equal(await status('/%E0%A4%A'), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: 'null' }), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: '[1]' }), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: '{oops' }), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: '{"retention":0}' }), 400);
    assert.equal(await status('/api/state', { headers: { origin: 'null' } }), 403);
    assert.equal(await status('/api/state', { headers: { origin: 'https://evil.example' } }), 403);
    assert.equal(await status('/api/notes/abc'), 400);
    assert.equal(await status('/api/nope'), 404);
    assert.equal(await status('/no-such-file.js'), 404);
    assert.equal(await status('/..%2f..%2fpackage.json'), 403);            // cannot escape public/
    assert.equal(await status('/shared/spanish.js'), 200);
    assert.equal(await status('/api/practice/answer', { method: 'POST', headers: json, body: '{"key":"present:nope","rating":3}' }), 400);
    assert.equal(await status('/api/practice/next'), 200);
    assert.equal(await status('/api/word/xyzzy'), 200);                    // a word nobody knows is not an error
    assert.equal(await status('/api/word/%5Bx%28'), 200);                 // nor is one full of symbols
    assert.deepEqual(errors, []);
  } finally { console.error = realError; }
}));

test("the API only answers this computer's own pages, and ids must be whole numbers", () => withServer(async ({ port }) => {
  const http = await import('node:http');
  // fetch() will not let a program choose the Host header, so these requests are made by hand
  const get = (path, headers = {}, method = 'GET', body = null) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(body);
  });
  const json = { 'content-type': 'application/json' };
  assert.equal(await get('/api/state'), 200);
  assert.equal(await get('/api/state', { host: `localhost:${port}` }), 200);
  assert.equal(await get('/api/state', { host: 'evil.example' }), 403);                       // DNS rebinding
  assert.equal(await get('/api/state', { host: 'evil.example', origin: 'http://evil.example' }), 403);
  assert.equal(await get('/api/state', { 'sec-fetch-site': 'cross-site' }), 403);             // another website
  assert.equal(await get('/api/state', { 'sec-fetch-site': 'same-site' }), 403);
  assert.equal(await get('/api/state', { 'sec-fetch-site': 'same-origin' }), 200);
  assert.equal(await get('/api/state', { 'sec-fetch-site': 'none' }), 200);                   // typed into the address bar
  // the app's own page says where it is (Origin), and that is this very address: accepted, also when it changes something
  const own = `http://127.0.0.1:${port}`;
  assert.equal(await get('/api/state', { origin: own, 'sec-fetch-site': 'same-origin' }), 200);
  assert.equal(await get('/api/state', { host: `localhost:${port}`, origin: `http://localhost:${port}` }), 200);
  assert.equal(await get('/api/settings', { ...json, origin: own, 'sec-fetch-site': 'same-origin' }, 'PUT', '{}'), 200);
  assert.equal(await get('/api/state', { origin: `http://localhost:${port}` }), 403, 'a page at another name than the one asked');
  assert.equal(await get('/api/state', { origin: `http://127.0.0.1:${port + 1}` }), 403, 'a page of another program on this computer');
  assert.equal(await get('/api/state', { origin: 'null' }), 403);
  assert.equal(await get('/', { host: 'evil.example' }), 200);                                // the page itself holds no data
  for (const id of ['true', '0x1', '%201', '1.5', '-1']) assert.equal(await get(`/api/notes/${id}`), 400, id);
  for (const cardId of [true, [2], '0x1', null, 1.5]) {
    assert.equal(await get('/api/review/answer', json, 'POST', JSON.stringify({ cardId, rating: 3 })), 400, JSON.stringify(cardId));
  }
  assert.equal(await get('/api/suggestions/dismiss', json, 'POST', '{}'), 400);
  assert.equal(await get('/api/notes', json, 'POST', '{"spanish":"tipo","english":5}'), 400);
  assert.equal(await get('/api/settings', json, 'PUT', '{"__proto__":1,"toString":2}'), 200); // ignored, not stored
}));

test('/api/review/counts gives the same numbers as /api/review/next, without the card', () => withServer(async ({ base }) => {
  const get = async (path) => (await fetch(base + path)).json();
  const { card, ...rest } = await get('/api/review/next');
  const numbers = await get('/api/review/counts');
  assert.equal('card' in numbers, false);
  assert.deepEqual(numbers, rest);
  assert.equal((await get('/api/review/counts?tag=999999')).tag, null, 'an unknown tag falls back to all cards');
  // when today ends (04:00 tomorrow): the "done" screen looks again then, for the new cards of the next day
  const { dayEnd } = await import('../lib/scheduler.js');
  assert.equal(numbers.dayEnds, dayEnd(Date.now()));
}));

test("only the app's own pages can make the server ask the AI: a link to such an address is refused", () => withServer(async ({ base }) => {
  const get = (path) => [path, {}];
  const post = (path, body) => [path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }];
  const status = async ([path, init], page) => (await fetch(`${base}/api${path}`, { ...init, headers: { ...init.headers, ...(page ? { 'x-spanishmaxxing': 'page' } : {}) } })).status;
  // can cost credits: refused without the page's mark, answered with it (the AI is off in tests, so nothing is sent)
  for (const request of [
    get('/story?text=mano'), get('/grammar?text=me%20gusta'), get('/grammar?text=me%20gusta&ai=1'),
    post('/draft', { spanish: 'mano' }), post('/story/rewrite', { text: 'mano', current: 'x' }),
    post('/grammar/rewrite', { text: 'me gusta', current: 'x' }),
  ]) assert.deepEqual([await status(request), await status(request, true)], [403, 200], request[0]);
  // the test deck is empty, so past the check this one answers 400: no cards to base suggestions on
  assert.deepEqual([await status(post('/notes/1/examples', {})), await status(post('/notes/1/examples', {}), true)], [403, 404]); // no such card
  const ideas = post('/suggestions/generate', {});
  assert.deepEqual([await status(ideas), await status(ideas, true)], [403, 400]);
  // never cost anything: open as before
  for (const request of [get('/story?text=mano&ai=saved'), get('/grammar?text=me%20gusta&ai=saved'), get('/grammar?text=me%20gusta&ai=0'), post('/draft', { spanish: 'mano', ai: false })]) {
    assert.equal(await status(request), 200, request[0]);
  }
  assert.equal((await fetch(base + '/api/state')).headers.get('x-content-type-options'), 'nosniff');
}));

test('reviewing one tag: the numbers say how many cards wait outside it', () => withServer(async ({ base }) => {
  const { createNote } = await import('../lib/notes.js');
  const { listTags } = await import('../lib/tags.js');
  createNote({ spanish: 'la ventana', english: 'window', tags: ['scope-test'] });
  createNote({ spanish: 'el perro', english: 'dog' });
  createNote({ spanish: 'azul', english: 'blue' });
  const get = async (path) => (await fetch(`${base}/api/review/${path}`)).json();
  const tag = listTags().find((t) => t.name === 'scope-test').id;
  assert.equal((await get('counts')).elsewhere, 0);       // not reviewing a tag: nothing is "outside"
  for (const path of ['counts?tag=', 'next?tag=']) {
    const scoped = await get(path + tag);
    assert.deepEqual([scoped.counts.new, scoped.elsewhere], [1, 2], path);
  }
}));

test('a remembered tag is only that tag while it still has the name it was remembered with', () => withServer(async ({ base }) => {
  const { createNote, deleteNote } = await import('../lib/notes.js');
  const get = async (path) => (await fetch(`${base}/api/${path}`)).json();
  const first = createNote({ spanish: 'rojo', english: 'red', tags: ['Días'] });
  const { id } = (await get('tags'))[0];
  const chosen = async (name) => {
    const query = `?tag=${id}` + (name ? '&name=' + encodeURIComponent(name) : '');
    const [next, counts] = [await get('review/next' + query), await get('review/counts' + query)];
    assert.equal(next.tag, counts.tag, 'both requests agree');
    return next.tag;
  };
  assert.equal(await chosen(), id, 'no name sent: the id is taken at its word');
  assert.equal(await chosen('Días'), id);
  assert.equal(await chosen('días'), id, 'capitals do not matter, as for tags everywhere');
  // the tag goes with its last card, and the next tag made is given its id
  deleteNote(first);
  createNote({ spanish: 'el pan', english: 'bread', tags: ['food'] });
  assert.equal((await get('tags'))[0].id, id, 'the database uses the id again');
  assert.equal(await chosen('Días'), null, 'another tag now: back to all cards');
  assert.equal(await chosen('food'), id);
}));

test('answering over HTTP: a bad grade, an unknown card and a card already answered are refused, each in its own way', () => withServer(async ({ base }) => {
  const { createNote } = await import('../lib/notes.js');
  const { openDb } = await import('../lib/db.js');
  const noteId = createNote({ spanish: 'responder', english: 'to answer' });
  const card = () => ({ ...openDb().prepare("SELECT id, reps, state FROM cards WHERE note_id = ? AND direction = 'es2en'").get(noteId) });
  const post = async (path, body) => {
    const res = await fetch(`${base}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const { id } = card();
  assert.deepEqual(await post('/review/answer', { cardId: id, rating: 5, reps: 0 }), { status: 400, error: 'rating must be 1-4' });
  assert.equal((await post('/review/answer', { cardId: id, reps: 0 })).status, 400, 'no grade at all');
  assert.deepEqual(await post('/review/answer', { cardId: 999999, rating: 3 }), { status: 404, error: 'This card no longer exists.' });
  assert.equal(card().reps, 0, 'none of the refused answers changed the card');

  assert.deepEqual(await post('/review/answer', { cardId: id, rating: 3, reps: 0, mode: 'type', durationMs: 1200 }), { status: 200, ok: true });
  // the same press arriving twice (a double click, a second tab): the page saw the card at reps 0
  assert.deepEqual(await post('/review/answer', { cardId: id, rating: 3, reps: 0 }), { status: 409, error: 'You’ve already answered this.' });
  assert.equal(card().reps, 1, 'counted once');
  assert.deepEqual({ ...openDb().prepare('SELECT mode, duration_ms FROM reviews').get() }, { mode: 'type', duration_ms: 1200 });

  assert.deepEqual(await post('/review/undo'), { status: 200, cardId: id });
  assert.deepEqual(card(), { id, reps: 0, state: 0 }, 'undo puts the card back');
  assert.deepEqual(await post('/review/undo'), { status: 200, cardId: null }, 'nothing left to undo');

  // the Practice page refuses in the same way
  assert.deepEqual(await post('/practice/answer', { key: 'present:e-ie', rating: 3, reps: 0 }), { status: 200, ok: true });
  assert.deepEqual(await post('/practice/answer', { key: 'present:e-ie', rating: 3, reps: 0 }), { status: 409, error: 'You’ve already answered this.' });
}));

test('texts over HTTP: preview, save, read, delete; only the app’s own page can have one translated by the AI', () => withServer(async ({ base }) => {
  const send = (method, path, body, headers = {}) => fetch(base + '/api' + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const text = 'Verde que te quiero verde.\nVerde viento. Verdes ramas.';
  const preview = await (await send('POST', '/texts/preview', { title: 'Romance', text })).json();
  assert.equal(preview.lines.length, 2);
  assert.equal((await send('POST', '/texts/preview', { title: 'Romance', text, ai: true })).status, 403);
  const refused = await send('POST', '/texts/preview', { title: 'Romance', text, ai: true }, { 'x-spanishmaxxing': 'page' });
  assert.equal(refused.status, 200);
  assert.ok((await refused.json()).aiError); // no AI in the tests: it says so and still shows the dictionary's version
  assert.equal((await send('POST', '/texts', { title: '', lines: preview.lines })).status, 400);
  const { id } = await (await send('POST', '/texts', { title: 'Romance', lines: preview.lines })).json();
  assert.equal((await (await send('GET', '/texts/' + id)).json()).lines[0].needs_check, 1); // still the dictionary's guess
  assert.equal((await (await send('GET', '/texts')).json()).length, 1);
  assert.equal((await send('DELETE', `/texts/${id}?cards=1`)).status, 200);
  assert.equal((await send('GET', '/texts/' + id)).status, 404);
  assert.equal((await (await send('GET', '/notes')).json()).length, 0);
}));

test('the backup is a complete database file, offered as a download', () => withServer(async ({ base }) => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync, writeFileSync, readdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { createNote } = await import('../lib/notes.js');
  createNote({ spanish: 'la copia', english: 'copy' }); // just written: still only in the side file (WAL)
  const res = await fetch(`${base}/api/backup`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="spanishmaxxing-backup-\d{4}-\d\d-\d\d\.db"$/);
  const dir = mkdtempSync(path.join(tmpdir(), 'spanish-backup-'));
  try {
    writeFileSync(path.join(dir, 'copy.db'), Buffer.from(await res.arrayBuffer()));
    const copy = new DatabaseSync(path.join(dir, 'copy.db'));
    assert.equal(copy.prepare("SELECT english FROM notes WHERE spanish = 'la copia'").get().english, 'copy');
    assert.equal(copy.prepare('SELECT COUNT(*) n FROM cards').get().n, 2);
    copy.close();
  } finally { rmSync(dir, { recursive: true }); }
  assert.deepEqual(readdirSync(process.env.SPANISH_DATA_DIR).filter((f) => f.endsWith('.tmp')), []); // nothing is left behind in the data folder
  assert.equal((await fetch(`${base}/api/backup`, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403); // another website cannot take your deck
}));
