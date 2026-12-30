// The HTTP layer (server.js): what is refused, and with which status.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder

test('malformed requests are answered as client errors, not crashes', async () => {
  const { start } = await import('../server.js');
  const server = await start(0);
  const base = `http://127.0.0.1:${server.address().port}`;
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
  } finally { console.error = realError; server.close(); }
});

test("the API only answers this computer's own pages, and ids must be whole numbers", async () => {
  const http = await import('node:http');
  const { start } = await import('../server.js');
  const server = await start(0);
  const port = server.address().port;
  // fetch() will not let a program choose the Host header, so these requests are made by hand
  const get = (path, headers = {}, method = 'GET', body = null) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(body);
  });
  const json = { 'content-type': 'application/json' };
  try {
    assert.equal(await get('/api/state'), 200);
    assert.equal(await get('/api/state', { host: `localhost:${port}` }), 200);
    assert.equal(await get('/api/state', { host: 'evil.example' }), 403);                       // DNS rebinding
    assert.equal(await get('/api/state', { host: 'evil.example', origin: 'http://evil.example' }), 403);
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'cross-site' }), 403);             // another website
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'same-site' }), 403);
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'same-origin' }), 200);
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'none' }), 200);                   // typed into the address bar
    assert.equal(await get('/', { host: 'evil.example' }), 200);                                // the page itself holds no data
    for (const id of ['true', '0x1', '%201', '1.5', '-1']) assert.equal(await get(`/api/notes/${id}`), 400, id);
    for (const cardId of [true, [2], '0x1', null, 1.5]) {
      assert.equal(await get('/api/review/answer', json, 'POST', JSON.stringify({ cardId, rating: 3 })), 400, JSON.stringify(cardId));
    }
    assert.equal(await get('/api/suggestions/dismiss', json, 'POST', '{}'), 400);
    assert.equal(await get('/api/notes', json, 'POST', '{"spanish":"tipo","english":5}'), 400);
    assert.equal(await get('/api/settings', json, 'PUT', '{"__proto__":1,"toString":2}'), 200); // ignored, not stored
  } finally { server.close(); }
});

test('/api/review/counts gives the same numbers as /api/review/next, without the card', async () => {
  const { start } = await import('../server.js');
  const server = await start(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const get = async (path) => (await fetch(base + path)).json();
    const { card, ...rest } = await get('/api/review/next');
    const numbers = await get('/api/review/counts');
    assert.equal('card' in numbers, false);
    assert.deepEqual(numbers, rest);
    assert.equal((await get('/api/review/counts?tag=999999')).tag, null, 'an unknown tag falls back to all cards');
  } finally {
    server.close();
  }
});

test("only the app's own pages can make the server ask the AI: a link to such an address is refused", async () => {
  const { start } = await import('../server.js');
  const server = await start(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const get = (path) => [path, {}];
  const post = (path, body) => [path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }];
  const status = async ([path, init], page) => (await fetch(base + path, { ...init, headers: { ...init.headers, ...(page ? { 'x-spanishmaxxing': 'page' } : {}) } })).status;
  try {
    // can cost credits: refused without the page's mark, answered with it (the AI is off in tests, so nothing is sent)
    for (const request of [
      get('/story?text=mano'), get('/grammar?text=me%20gusta'), get('/grammar?text=me%20gusta&ai=1'),
      post('/draft', { spanish: 'mano' }), post('/story/rewrite', { text: 'mano', current: 'x' }),
      post('/grammar/rewrite', { text: 'me gusta', current: 'x' }),
    ]) assert.deepEqual([await status(request), await status(request, true)], [403, 200], request[0]);
    // the test deck is empty, so past the check this one answers 400: no cards to base suggestions on
    const ideas = post('/suggestions/generate', {});
    assert.deepEqual([await status(ideas), await status(ideas, true)], [403, 400]);
    // never cost anything: open as before
    for (const request of [get('/story?text=mano&ai=saved'), get('/grammar?text=me%20gusta&ai=saved'), get('/grammar?text=me%20gusta&ai=0'), post('/draft', { spanish: 'mano', ai: false })]) {
      assert.equal(await status(request), 200, request[0]);
    }
    assert.equal((await fetch(base + '/state')).headers.get('x-content-type-options'), 'nosniff');
  } finally { server.close(); }
});

test('reviewing one tag: the numbers say how many cards wait outside it', async () => {
  const { createNote, deleteNote } = await import('../lib/notes.js');
  const { listTags } = await import('../lib/tags.js');
  const { start } = await import('../server.js');
  const ids = [createNote({ spanish: 'la ventana', english: 'window', tags: ['scope-test'] }),
    createNote({ spanish: 'el perro', english: 'dog' }), createNote({ spanish: 'azul', english: 'blue' })];
  const server = await start(0);
  try {
    const get = async (path) => (await fetch(`http://127.0.0.1:${server.address().port}/api/review/${path}`)).json();
    const tag = listTags().find((t) => t.name === 'scope-test').id;
    assert.equal((await get('counts')).elsewhere, 0);       // not reviewing a tag: nothing is "outside"
    for (const path of ['counts?tag=', 'next?tag=']) {
      const scoped = await get(path + tag);
      assert.deepEqual([scoped.counts.new, scoped.elsewhere], [1, 2], path);
    }
  } finally { server.close(); ids.forEach((id) => deleteNote(id)); }
});
