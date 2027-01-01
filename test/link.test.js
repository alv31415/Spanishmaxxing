// A word list from a link of your own: the careful download (lib/link.js), and the list it becomes
// (lib/wordlists.js: readLinkList, previewLink, addLink, and the check for updates).
// No test touches the internet: the phone book (which name is which address) and the servers are played here.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MIN, quietDay, withServer, zipOf } from './helpers.js'; // first: it points the app at a throwaway data folder
import { DatabaseSync } from 'node:sqlite';
import { openDb, backupFile, getSettings, setSettings, migrate, MIGRATIONS } from '../lib/db.js';
import { deleteNote, createNote, getNote, updateNote } from '../lib/notes.js';
import { uploadBackup } from '../lib/backup.js';
import { isPublicAddress, checkLink, download, ask, playNetwork } from '../lib/link.js';
import { previewLink, addLink, removeList, listLists, feedLists, fetchList, updateList, moreNow } from '../lib/wordlists.js';
import { checkLists, listUpdate, applyListUpdate } from '../lib/list-updates.js';
import { readLinkList, forgetSite, allowSite } from '../lib/list-sources.js';

const db = openDb();
const HOUR = 60 * MIN;
const fails = (fn, status, pattern) => assert.rejects(fn, (e) => { assert.equal(e.status, status, e.message); assert.match(e.message, pattern); return true; });

// ---------- which addresses the app will go to ----------
test('addresses on this computer or a home network are told from public ones', () => {
  const inside = ['127.0.0.1', '127.8.9.1', '10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '224.0.0.1', '255.255.255.255', '192.0.2.4', '198.18.0.1', '::1', '::', '[::1]', 'fe80::1', 'fe80::1%en0', 'fc00::1', 'fd12:3456::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:192.168.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2001:db8::1',
    // an old-style address wrapped or tunnelled in other ways: what is inside could be this computer
    '::127.0.0.1', '::7f00:1', '::1.2.3.4', '2002:7f00:1::', '2002:c0a8:101::', '64:ff9b:1::7f00:1', '2001::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '::ffff:0:127.0.0.1', 'fec0::1', '100::1', '2001:10::1', '2001:20::1', '3fff::1', '5f00::1',
    '64:ff9b::127.0.0.1', '64:ff9b::c0a8:101', '64:ff9b:0:0:0:0:a00:1', '64:ff9b:1::808:808', 'localhost', '', 'not an address', '1.2.3', null];
  for (const a of inside) assert.equal(isPublicAddress(a), false, String(a));
  const outside = ['8.8.8.8', '1.1.1.1', '185.199.108.133', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '169.253.0.1', '192.167.1.1',
    '2606:4700:4700::1111', '2a00:1450:4001::200e', '::ffff:8.8.8.8',
    // a network with only new-style addresses reaches every old-style site through 64:ff9b::/96: judged by the address inside
    '64:ff9b::808:808', '64:ff9b::8.8.8.8', '64:FF9B::b9c7:6c85'];
  for (const a of outside) assert.equal(isPublicAddress(a), true, a);
});

test('only an https address without a password is accepted', () => {
  for (const bad of ['', '   ', 'words.csv', 'http://example.com/a.csv', 'ftp://example.com/a.csv', 'file:///etc/passwd', 'javascript:alert(1)',
    'https://me:secret@example.com/a.csv', 'https://me@example.com/a.csv', 'https://example.com/' + 'a'.repeat(2000), null]) {
    assert.throws(() => checkLink(bad), (e) => e.status === 400 && e.message.length > 10, String(bad));
  }
  assert.equal(checkLink('  https://Example.com/my%20words.csv?x=1 ').href, 'https://example.com/my%20words.csv?x=1');
  assert.equal(checkLink('https://example.com/w.csv?#top').href, 'https://example.com/w.csv');
  // an address that says by itself that it is inside: refused here already, with the reason
  for (const inside of ['https://127.0.0.1/w.csv', 'https://[::1]:4757/', 'https://192.168.1.1/', 'https://localhost:4757/api/export', 'https://app.localhost/', 'https://[::ffff:10.0.0.1]/']) {
    assert.throws(() => checkLink(inside), (e) => e.status === 400 && e.inside === true && /your own computer or network/.test(e.message), inside);
  }
  assert.equal(checkLink('https://8.8.8.8/w.csv').hostname, '8.8.8.8');
  // "example.com." with the final dot is the same site, and so the same list and the same yes
  assert.equal(checkLink('https://Example.com./w.csv').href, 'https://example.com/w.csv');
  assert.throws(() => checkLink('https://./w.csv'), (e) => e.status === 400);
  // something that is not text is not an address (a list of addresses must not be read as one)
  for (const odd of [['https://example.com/a.csv'], { href: 'https://example.com/' }, 5, true]) assert.throws(() => checkLink(odd), (e) => e.status === 400, JSON.stringify(odd));
});

// ---------- the download, with the internet played by the test ----------
const PUBLIC = '93.184.216.34', OTHER = '151.101.1.1';
/** A pretend internet: `book` says which name is which addresses, `sites` what each address answers. Records every connection made. */
function internet(book, sites) {
  const calls = [];
  return {
    calls,
    resolve: async (name) => {
      const found = book[name];
      if (!found) throw new Error('ENOTFOUND');
      const list = typeof found === 'function' ? found() : found;
      return list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    },
    request: async (url, to, headers, { max, signal }) => {
      calls.push({ url: url.href, to: to.address, headers });
      const answer = sites[url.href];
      if (!answer) return { status: 404, headers: {}, body: Buffer.alloc(0) };
      return typeof answer === 'function' ? answer({ headers, max, signal }) : answer;
    },
  };
}
const file = (text, headers = {}) => ({ status: 200, headers, body: Buffer.from(text) });
const moved = (to, status = 302) => ({ status, headers: { location: to }, body: Buffer.alloc(0) });

test('a download connects to the address that was checked, and says nothing about you', async () => {
  const net = internet({ 'lists.example': [PUBLIC] }, { 'https://lists.example/w.csv': file('Spanish\nhola\n', { etag: '"v1"', 'last-modified': 'Mon, 01 Jan 2026 00:00:00 GMT' }) });
  const got = await download('https://lists.example/w.csv', { max: 1000, ...net });
  assert.equal(got.bytes.toString(), 'Spanish\nhola\n');
  assert.deepEqual([got.etag, got.modified, got.from], ['"v1"', 'Mon, 01 Jan 2026 00:00:00 GMT', 'https://lists.example/w.csv']);
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].to, PUBLIC);
  const sent = net.calls[0].headers;
  assert.deepEqual(Object.keys(sent).sort(), ['accept', 'accept-encoding', 'user-agent']); // no cookie, no referer, nothing else
  assert.equal(sent['accept-encoding'], 'identity');
  assert.doesNotMatch(JSON.stringify(sent), /@|\/Users\//);
});

test('a name that stands for an address inside your network is refused before anything is asked', async () => {
  for (const inside of [['127.0.0.1'], ['192.168.1.1'], ['::1'], ['169.254.169.254'], [PUBLIC, '10.0.0.1']]) { // one inside address among public ones is enough
    const net = internet({ 'sneaky.example': inside }, { 'https://sneaky.example/w.csv': file('Spanish\nhola\n') });
    await fails(() => download('https://sneaky.example/w.csv', { max: 1000, ...net }), 400, /your own computer or network/);
    assert.equal(net.calls.length, 0, inside.join());
  }
  // and an address written as numbers, with no name to look up
  for (const url of ['https://127.0.0.1/w.csv', 'https://[::1]:4757/w.csv', 'https://192.168.0.10/w.csv', 'https://localhost.localdomain.example/']) {
    const net = internet({ 'localhost.localdomain.example': ['127.0.0.1'] }, {});
    await fails(() => download(url, { max: 1000, ...net }), 400, /your own computer or network/);
    assert.equal(net.calls.length, 0, url);
  }
});

test('a name that changes its address between the check and the connection gains nothing (DNS rebinding)', async () => {
  let asked = 0;
  // the first lookup gives a public address, every later one this computer
  const net = internet({ 'turncoat.example': () => (asked++ ? ['127.0.0.1'] : [PUBLIC]) }, { 'https://turncoat.example/w.csv': file('Spanish\nhola\n') });
  await download('https://turncoat.example/w.csv', { max: 1000, ...net });
  assert.equal(asked, 1);                 // looked up once only
  assert.equal(net.calls[0].to, PUBLIC);  // and connected to what that lookup said
});

test('a site with several addresses is tried at the next one when the first cannot be connected to', async () => {
  const tried = [];
  const net = {
    resolve: async () => [{ address: PUBLIC, family: 4 }, { address: OTHER, family: 4 }],
    request: async (_url, to) => { tried.push(to.address); if (to.address === PUBLIC) throw new Error('ECONNREFUSED'); return file('Spanish\nhola\n'); },
  };
  assert.equal((await download('https://two.example/w.csv', { max: 1000, ...net })).bytes.toString(), 'Spanish\nhola\n');
  assert.deepEqual(tried, [PUBLIC, OTHER]);
  // an answer of any kind is an answer: "not found" at the first address is not a reason to try the second
  tried.length = 0;
  net.request = async (_url, to) => { tried.push(to.address); return { status: 404, headers: {}, body: Buffer.alloc(0) }; };
  await fails(() => download('https://two.example/w.csv', { max: 1000, ...net }), 502, /no file at this link/);
  assert.deepEqual(tried, [PUBLIC]);
  // the first never answers: it gets its share of the time, not all of it, and the second is still tried
  tried.length = 0;
  net.request = (_url, to, _headers, { signal }) => { tried.push(to.address);
    return to.address === PUBLIC ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))) : Promise.resolve(file('Spanish\nhola\n')); };
  assert.equal((await download('https://two.example/w.csv', { max: 1000, timeLimit: 400, ...net })).bytes.toString(), 'Spanish\nhola\n');
  assert.deepEqual(tried, [PUBLIC, OTHER]);
  // none of them can be connected to
  tried.length = 0;
  net.request = async (_url, to) => { tried.push(to.address); throw new Error('ECONNREFUSED'); };
  await fails(() => download('https://two.example/w.csv', { max: 1000, ...net }), 502, /Couldn’t reach/);
  assert.deepEqual(tried, [PUBLIC, OTHER]);
});

test('every redirect is checked like the first address', async () => {
  const book = { 'a.example': [PUBLIC], 'b.example': [OTHER], 'inside.example': ['192.168.1.1'] };
  // followed, to another site, and the answer says where the file came from
  let net = internet(book, { 'https://a.example/w': moved('https://b.example/raw/w.csv', 301), 'https://b.example/raw/w.csv': file('Spanish\nhola\n') });
  // …but only to a site you have said yes to: without that the second site is never contacted, and the refusal names it
  await assert.rejects(() => download('https://a.example/w', { max: 1000, ...net }), (e) => e.status === 409 && e.askTrust === 'b.example');
  assert.deepEqual(net.calls.map((c) => c.to), [PUBLIC]);
  net.calls.length = 0;
  const everywhere = () => true;
  const got = await download('https://a.example/w', { max: 1000, mayGo: (site) => site === 'b.example', ...net });
  assert.equal(got.from, 'https://b.example/raw/w.csv');
  assert.deepEqual(got.sites, ['a.example', 'b.example']);
  assert.deepEqual(net.calls.map((c) => c.to), [PUBLIC, OTHER]);
  // a relative one is read against the address it came from
  net = internet(book, { 'https://a.example/x/w': moved('../y/w.csv', 307), 'https://a.example/y/w.csv': file('Spanish\nhola\n') });
  assert.equal((await download('https://a.example/x/w', { max: 1000, ...net })).from, 'https://a.example/y/w.csv');
  // to a name that is inside your network: refused, and never connected to
  net = internet(book, { 'https://a.example/w': moved('https://inside.example/router') });
  await fails(() => download('https://a.example/w', { max: 1000, mayGo: everywhere, ...net }), 400, /your own computer or network/);
  assert.deepEqual(net.calls.map((c) => c.url), ['https://a.example/w']);
  // to an inside address written as numbers, to plain http, to an address with a password
  for (const to of ['https://127.0.0.1:4757/api/export', 'http://b.example/w.csv', 'https://me:pw@b.example/w.csv', 'file:///etc/passwd']) {
    net = internet(book, { 'https://a.example/w': moved(to) });
    await assert.rejects(() => download('https://a.example/w', { max: 1000, mayGo: everywhere, ...net }), (e) => e.status === 400, to);
    assert.equal(net.calls.length, 1, to);
  }
  // five hops are followed, a sixth is not
  const chain = (n) => Object.fromEntries([...Array(n).keys()].map((i) => [`https://a.example/${i}`, moved(`https://a.example/${i + 1}`)]));
  net = internet(book, { ...chain(5), 'https://a.example/5': file('Spanish\nhola\n') });
  assert.equal((await download('https://a.example/0', { max: 1000, ...net })).from, 'https://a.example/5');
  net = internet(book, { ...chain(6), 'https://a.example/6': file('Spanish\nhola\n') });
  await fails(() => download('https://a.example/0', { max: 1000, ...net }), 502, /too many times/);
  assert.equal(net.calls.length, 6);
});

test('the version you have is sent back, and "unchanged" comes with no file', async () => {
  const net = internet({ 'a.example': [PUBLIC] }, { 'https://a.example/w.csv': ({ headers }) => (
    headers['if-none-match'] === '"v1"' || headers['if-modified-since'] === 'yesterday' ? { status: 304, headers: {}, body: Buffer.alloc(0) } : file('Spanish\nhola\n', { etag: '"v2"' })) });
  assert.deepEqual(await download('https://a.example/w.csv', { etag: '"v1"', max: 1000, ...net }), { unchanged: true });
  assert.deepEqual(await download('https://a.example/w.csv', { modified: 'yesterday', max: 1000, ...net }), { unchanged: true });
  assert.equal((await download('https://a.example/w.csv', { etag: '"v0"', max: 1000, ...net })).etag, '"v2"');
});

test('what goes wrong with a download is said in words, never thrown as a crash', async () => {
  const book = { 'a.example': [PUBLIC], 'empty.example': [] };
  const net = (sites) => internet(book, sites);
  await fails(() => download('https://nowhere.example/w.csv', { max: 1000, ...net({}) }), 502, /Couldn’t find nowhere\.example/);
  await fails(() => download('https://empty.example/w.csv', { max: 1000, ...net({}) }), 502, /Couldn’t find empty/);
  await fails(() => download('https://a.example/gone.csv', { max: 1000, ...net({}) }), 502, /no file at this link/);
  // a server that answered, only not with a file, is told apart from being offline: the change check reports the one and keeps quiet about the other
  await assert.rejects(() => download('https://a.example/gone.csv', { max: 1000, ...net({}) }), (e) => e.answered === true);
  await assert.rejects(() => download('https://nowhere.example/w.csv', { max: 1000, ...net({}) }), (e) => e.answered === undefined);
  await fails(() => download('https://a.example/w', { max: 1000, ...net({ 'https://a.example/w': { status: 403, headers: {}, body: Buffer.alloc(0) } }) }), 502, /sign in/);
  await fails(() => download('https://a.example/w', { max: 1000, ...net({ 'https://a.example/w': { status: 500, headers: {}, body: Buffer.alloc(0) } }) }), 502, /error 500/);
  await fails(() => download('https://a.example/w', { max: 1000, ...net({ 'https://a.example/w': () => { throw new Error('ECONNRESET'); } }) }), 502, /Couldn’t reach/);
  // a server that never answers: given up after the time limit
  const never = ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  await fails(() => download('https://a.example/w', { max: 1000, timeLimit: 30, ...net({ 'https://a.example/w': never }) }), 502, /took too long/);
  // a name whose lookup never answers: the time limit covers that too
  const stuck = { resolve: () => new Promise(() => {}), request: () => assert.fail('must not connect') };
  await fails(() => download('https://slow-name.example/w', { max: 1000, timeLimit: 30, ...stuck }), 502, /took too long/);
  // a redirect that names no address
  await fails(() => download('https://a.example/w', { max: 1000, ...net({ 'https://a.example/w': moved('https://') }) }), 502, /isn’t a web address/);
});

test('a real connection goes to the checked address only, and gives up on a file larger than the limit', async () => {
  // The one test with real connections, to a server of its own on this computer (plain http: it has no
  // certificate). The names used do not exist anywhere, so an answer proves the connection went to the
  // address handed over and that the name was never looked up.
  const http = await import('node:http');
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ host: req.headers.host, cookie: req.headers.cookie, agent: req.headers['user-agent'] });
    if (req.url === '/small') { res.writeHead(200, { etag: '"s"' }); res.end('Spanish\nhola\n'); return; }
    if (req.url === '/moved') { res.writeHead(302, { location: 'https://elsewhere.example/' }); res.end('a body nobody should read'); return; }
    if (req.url === '/honest') { res.writeHead(200, { 'content-length': 5000 }); res.end('x'.repeat(5000)); return; }
    res.writeHead(200); // '/endless': no size announced, and the bytes just keep coming
    res.on('error', () => {});
    const more = () => { if (res.destroyed) return; if (res.write('x'.repeat(400))) setImmediate(more); else res.once('drain', more); };
    more();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const here = { address: '127.0.0.1', family: 4 };
  const get = (path, max) => ask(new URL(`https://no-such-name.invalid:${server.address().port}${path}`), here, { 'user-agent': 'test' },
    { max, signal: AbortSignal.timeout(5000), transport: http });
  try {
    const small = await get('/small', 1000);
    assert.deepEqual([small.status, small.body.toString(), small.headers.etag], [200, 'Spanish\nhola\n', '"s"']);
    assert.match(seen[0].host, /^no-such-name\.invalid:/); // the server is told the name, and reached by the address
    assert.equal(seen[0].cookie, undefined);
    const moved = await get('/moved', 1000);
    assert.deepEqual([moved.status, moved.headers.location, moved.body.length], [302, 'https://elsewhere.example/', 0]);
    await assert.rejects(() => get('/honest', 1000), (e) => e.status === 502 && e.tooLarge === true && /too large for a word list/.test(e.message));
    await assert.rejects(() => get('/endless', 100000), (e) => e.status === 502 && e.tooLarge === true);
    assert.equal((await get('/honest', 5000)).body.length, 5000); // exactly the limit is still fine
    // and download() passes the refusal on as it is
    const net = { resolve: async () => [{ address: PUBLIC, family: 4 }], request: (url, _to, headers, o) => ask(new URL(`https://x.invalid:${server.address().port}${url.pathname}`), here, headers, { ...o, transport: http }) };
    await assert.rejects(() => download('https://big.example/endless', { max: 50000, ...net }), (e) => e.status === 502 && e.tooLarge === true);
    assert.equal((await download('https://big.example/small', { max: 50000, ...net })).bytes.toString(), 'Spanish\nhola\n');
  } finally { server.closeAllConnections(); await new Promise((done) => server.close(done)); }
});

// ---------- the file, read as a word list ----------
const LINK = 'https://lists.example/my-words.csv';
// In the order its author wrote it; one word with no English, one repeated, one repeated without its article, one that is no word.
const FILE = '\uFEFFPalabra;Inglés;Notas\nla uva;grape;x\nde;of;\nel perro;;\nla naranja;orange;\nla uva;grape again;\nuva;grape;\n123;x;\nla fresa;strawberry;\n';
const WORDS = ['la uva', 'de', 'el perro', 'la naranja', 'la fresa'];
const HEAD = 'Spanish,English\n';
const play = (text = FILE, extra = {}) => async () => ({ text, etag: '', modified: '', ...extra });
/** A file with `n` different words, none of which needs the dictionary. (Spelled with letters only: two cards that differ in a number are the same card.) */
const long = (n) => HEAD + Array.from({ length: n }, (_, i) => `palabra ${String(i).replace(/\d/g, (d) => 'abcdefghij'[d])},word ${i}`).join('\n');
const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const listed = (id) => listLists(Date.now(), db).lists.find((l) => l.id === id);
const state = (id) => listed(id).fetched;
const wordsIn = (id) => db.prepare('SELECT spanish FROM list_words WHERE list_id = ? ORDER BY position').all(id).map((w) => w.spanish);
const card = (spanish) => ({ ...db.prepare('SELECT english, needs_check AS flagged FROM notes WHERE spanish = ?').get(spanish) });
const listCards = () => db.prepare("SELECT spanish FROM notes WHERE source = 'list' ORDER BY id").all().map((n) => n.spanish);
const tagsOf = (id) => getNote(id, db).tags.map((t) => t.name ?? t);
/** Adds the list, its site allowed. */
const add = (text = FILE, { url = LINK, name = 'Class', ...extra } = {}) => addLink(url, { name, trust: true, getLink: play(text, extra) }, db);
/** The source now says `text`; the app is asked to check. */
const check = (text, now = Date.now(), extra = {}) => checkLists({ getLink: play(text, extra), now, force: true }, db);

test('a file from a link is read like a file you import: its own order, missing English filled in, the rest said', () => {
  const list = readLinkList(FILE);
  assert.deepEqual(list.words.map((w) => w.spanish), WORDS);
  assert.deepEqual(list.counts, { rows: 8, words: 5, twice: 2, bad: 1, guessed: 1 });
  const dog = list.words[2];
  assert.match(dog.english, /dog/);           // from the dictionary
  assert.deepEqual(list.words.map((w) => w.guessed), [false, false, true, false, false]);
  assert.deepEqual([dog.key, dog.also], ['el perro', 'perro']);
  assert.ok(list.words.every((w) => w.notes === ''));
  assert.deepEqual(list.notUsed.map((r) => [r.line, r.status]), [[6, 'twice'], [7, 'twice'], [8, 'bad']]);
  // "la mañana" (morning) and "mañana" (tomorrow) are two words, so a list may have both
  assert.equal(readLinkList(HEAD + 'la mañana,morning\nmañana,tomorrow\n').words.length, 2);
  // a word without an article counts as the noun with it, whichever comes first
  assert.equal(readLinkList(HEAD + 'uva,grape\nla uva,the grape\n').counts.twice, 1);
});

test('a web page, an unreadable file and an empty one are refused with a reason', () => {
  const refused = (text, pattern) => assert.throws(() => readLinkList(text), (e) => { assert.equal(e.status, 502); assert.match(e.message, pattern); return true; });
  refused('<!DOCTYPE html><html><body>Sign in</body></html>', /web page/);
  refused('\uFEFF\n <!-- hola -->\n<div>hola,hello</div>', /web page/);
  refused('{"words": [{"word": "hola"}]}', /isn’t a CSV/);
  refused('[["hola","hello"]]', /isn’t a CSV/);
  refused('# Mis palabras\n\n| hola | hello |\n', /isn’t a CSV/);
  refused('| a | b |\n|---|---|\n| hola | hello |\n', /isn’t a CSV/);
  refused('Spanish\n' + 'hola\n'.repeat(50001), /limit is 50,000 lines/);
  refused(HEAD + '"hola,hello\nadiós,bye\n', /unclosed double quote on line 2/);
  refused(HEAD + '123,456\n', /no words the app can use/);
  refused('', /empty/);
  refused('Meaning,Notes\nhello,x\n', /no column named Spanish/);
  // without column names it could be anything: writing, an error message, a list whose first column is English
  refused('En un lugar de la Mancha, de cuyo nombre no quiero acordarme.\nNo ha mucho tiempo que vivía un hidalgo.\nTenía en su casa una ama que pasaba de los cuarenta.\n', /doesn’t look like/);
  refused('The requested document was not found\nRequest id 8831\n', /doesn’t look like/);
  refused('kitchen,cocina\nwindow,ventana\nchair,silla\n', /doesn’t look like/);
  assert.equal(readLinkList('la uva,grape\nel perro,dog\ncomer,to eat\n').headerless, true);
  assert.equal(readLinkList(HEAD + '¿Cómo estás hoy?,how are you today?\n').words.length, 1); // named columns are taken at their word
  assert.match(readLinkList(`${HEAD}hola,${'m'.repeat(501)}\nadiós,bye\n`).notUsed[0].why, /longer than 500/); // never cut silently
});

// ---------- the list in the deck ----------
test('the preview says what the list holds and stores nothing', async () => {
  createNote({ spanish: 'uva', english: 'my own wording' }, db);
  const never = () => assert.fail('must not download');
  // a site you have not allowed is not contacted, and the refusal names it for the page's question
  await assert.rejects(() => previewLink(LINK, { getLink: never }, db), (e) => e.status === 409 && e.askTrust === 'lists.example');
  // a yes to a site that then gives no list is not remembered, nor one to a site that was never contacted
  await fails(() => previewLink(LINK, { trust: true, getLink: play('<html>sign in</html>') }, db), 502, /web page/);
  assert.deepEqual(getSettings(db).linkHosts, []);
  const seen = await previewLink(`  ${LINK}#sheet `, { trust: ['lists.example', 'other.example'], getLink: play() }, db);
  assert.deepEqual(getSettings(db).linkHosts, ['lists.example']);
  assert.deepEqual([seen.url, seen.site, seen.name, seen.already, seen.askSure], [LINK, 'lists.example', 'my words', false, false]);
  assert.deepEqual(seen.counts, { rows: 8, words: 5, twice: 2, bad: 1, guessed: 1, have: 1 });
  assert.deepEqual(seen.sample.map((w) => [w.spanish, w.have, w.guessed]), WORDS.map((w) => [w, w === 'la uva', w === 'el perro']));
  assert.deepEqual([seen.guesses.length, seen.notUsed.length, seen.columns.spanish], [1, 3, 'Palabra']);
  assert.equal(count('word_lists'), 0);
  const nameOf = async (url) => (await previewLink(url, { trust: true, getLink: play() }, db)).name;
  assert.equal(await nameOf('https://lists.example/100%.csv'), '100%'); // a stray % is no reason to fail
  assert.equal(await nameOf('https://lists.example/pub?output=csv'), 'My list');
  await fails(() => previewLink('http://lists.example/w.csv', { getLink: never }, db), 400, /https/);
});

test('a redirect to another site needs a yes to that site too', async () => {
  const moves = async (_url, _etag, _modified, mayGo) => {
    if (!mayGo('cdn.example')) throw Object.assign(new Error('redirects'), { status: 409, askTrust: 'cdn.example' });
    return { text: FILE, etag: '', modified: '', sites: ['lists.example', 'cdn.example'] };
  };
  await assert.rejects(() => previewLink(LINK, { trust: true, getLink: moves }, db), (e) => e.askTrust === 'cdn.example');
  assert.deepEqual(getSettings(db).linkHosts, []);
  await previewLink(LINK, { trust: ['lists.example', 'cdn.example'], getLink: moves }, db);
  assert.deepEqual(getSettings(db).linkHosts, ['lists.example', 'cdn.example']);
  await previewLink(LINK, { getLink: moves }, db); // no question the next time
  assert.deepEqual(forgetSite('cdn.example', db).sites, ['lists.example']);
  await assert.rejects(() => previewLink(LINK, { getLink: moves }, db), (e) => e.askTrust === 'cdn.example');
});

test('the link of a Google Sheet, as copied from the browser, leads to the sheet as a CSV file', async () => {
  const id = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms', from = [];
  const getLink = async (url, _etag, _modified, mayGo) => { from.push([url, mayGo('doc-08-4o-sheets.googleusercontent.com'), mayGo('evil.googleusercontent.com')]); return { text: FILE }; };
  for (const [typed, file] of [
    [`d/${id}/edit?usp=sharing`, `d/${id}/export?format=csv`], [`d/${id}/edit?gid=12#gid=12`, `d/${id}/export?format=csv&gid=12`],
    ['d/e/2PACX-1v/pubhtml?gid=3&single=true', 'd/e/2PACX-1v/pub?output=csv&single=true&gid=3'], ['d/e/2PACX-1v/pub?output=csv', 'd/e/2PACX-1v/pub?output=csv'],
  ]) {
    const seen = await previewLink('https://docs.google.com/spreadsheets/' + typed, { trust: true, getLink }, db);
    assert.equal(seen.url, 'https://docs.google.com/spreadsheets/' + file);
    // Google sends the file from a second address of its own: the yes to Google Docs covers that one, and no other
    assert.deepEqual(from.pop(), [seen.url, true, false]);
  }
});

test('an added list behaves like a ready-made one', async () => {
  const own = createNote({ spanish: 'uva', english: 'my own wording' }, db);
  await fails(() => addLink(LINK, { name: 'Class', getLink: () => assert.fail('must not download') }, db), 409, /haven’t allowed lists\.example/);
  for (const name of ['  ', 7]) await fails(() => add(FILE, { name }), 400, /name/);
  await fails(() => add(FILE, { name: 'a1' }), 409, /already have a word list called/); // a ready-made list's name, added or not
  // a tag on other cards of yours is not a name for a list: its cards would join that tag
  createNote({ spanish: 'correr', english: 'to run', tags: ['Verbs'] }, db);
  await fails(() => add(FILE, { name: 'verbs' }), 409, /already use the tag “verbs”/);
  assert.equal(count('word_lists'), 0);

  const added = await add(FILE, { name: '  Class\u200B ', etag: '"v1"', modified: 'Mon' });
  assert.match(added.id, /^link-[0-9a-f]{12}$/);
  assert.deepEqual([added.title, added.tag, added.total, added.cards, added.waiting], ['Class', 'Class', 5, 1, 4]);
  assert.deepEqual({ ...db.prepare('SELECT url, etag, modified FROM word_lists').get() }, { url: LINK, etag: '"v1"', modified: 'Mon' });
  assert.deepEqual([getNote(own, db).english, tagsOf(own)], ['my own wording', ['Class']]); // your card joins the list and keeps its text
  const shown = listed(added.id);
  assert.deepEqual([shown.title, shown.link, shown.source, shown.sourceUrl], ['Class', true, 'lists.example', LINK]);
  // the same address, however it is written, and the same name
  for (const url of [LINK, LINK + '#gid=0', LINK + '?', LINK.replace('lists.example', 'LISTS.Example:443')]) await fails(() => add(FILE, { url, name: 'Other' }), 409, /already have this list/);
  await fails(() => add(FILE, { url: 'https://lists.example/2.csv', name: 'class' }), 409, /already have a word list called/);
  assert.equal((await previewLink('https://lists.example/class.csv', { getLink: play() }, db)).name, 'class 2');

  // its words become cards in the file's order; the one whose English was guessed says "check"
  setSettings({ listNewPerDay: 20 });
  feedLists(quietDay(), db);
  assert.deepEqual(listCards(), WORDS.slice(1));
  assert.deepEqual([card('el perro').flagged, card('la fresa')], [1, { english: 'strawberry', flagged: 0 }]);
  removeList(added.id, db);
  assert.deepEqual([listed(added.id), listCards().length], [undefined, 4]);
  // and it can be added again under its name, though your cards still carry the tag
  assert.equal((await add()).title, 'Class');
});

test('a list of more than 20,000 words is added only after a second yes', async () => {
  const big = play(long(20001));
  const seen = await previewLink(LINK, { trust: true, getLink: big }, db);
  assert.deepEqual([seen.counts.words, seen.askSure, seen.sample.length], [20001, true, 50]); // the page gets the first words, not all of them
  await assert.rejects(() => addLink(LINK, { name: 'Huge', trust: true, getLink: big }, db), (e) => e.status === 409 && e.askSure === 20001);
  assert.equal(count('word_lists'), 0);
  assert.equal((await addLink(LINK, { name: 'Huge', trust: true, sure: true, getLink: big }, db)).total, 20001);
});

// ---------- updates ----------
test('a linked list is asked for updates with whatever its server gives: a fingerprint, a date, or neither', async () => {
  const now = quietDay(), asked = [];
  const getLink = async (url, etag, modified) => { asked.push([url, etag, modified]); return { unchanged: true }; };
  const later = (id, ms, force = false) => { db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now, id); return checkLists({ getLink, now: now + ms, force }, db); };
  let { id } = await add(FILE, { etag: '"v1"' });
  await later(id, MIN);
  assert.equal(asked.length, 0); // asked a moment ago
  await later(id, HOUR);
  assert.deepEqual(asked.pop(), [LINK, '"v1"', '']);
  removeList(id, db);
  ({ id } = await add(FILE, { modified: 'Mon' }));
  await later(id, HOUR);
  assert.deepEqual(asked.pop(), [LINK, '', 'Mon']);
  removeList(id, db);
  // neither: the whole file has to be downloaded, so once a day, or when you ask
  ({ id } = await add());
  await later(id, 5 * HOUR);
  assert.equal(asked.length, 0);
  await later(id, 5 * HOUR, true);
  await later(id, DAY + MIN);
  assert.equal(asked.length, 2);
});

test('an update of a linked list waits for you, and then follows the file', async () => {
  const now = quietDay(), { id } = await add(FILE, { etag: '"v1"' });
  setSettings({ listNewPerDay: 20 });
  feedLists(now, db);
  const NEW = FILE.replace('strawberry', 'a strawberry').replace('de;of;\n', '').replace('el perro;;', 'el perro;hound;') + 'la sandía;watermelon;\n';
  assert.equal(await check(NEW, now, { etag: '"v2"', modified: 'Tue' }), 1);
  assert.deepEqual(listUpdate(id, db).items.map((i) => [i.kind, i.spanish, i.card]).sort(), [
    ['added', 'la sandía', 'none'], ['changed', 'el perro', 'updated'], ['changed', 'la fresa', 'updated'], ['removed', 'de', 'kept']]);
  assert.deepEqual([wordsIn(id), card('la fresa').english], [WORDS, 'strawberry']); // nothing taken in yet
  applyListUpdate(id, now, db);
  assert.deepEqual(wordsIn(id), ['la uva', 'el perro', 'la naranja', 'la fresa', 'la sandía']);
  assert.deepEqual([card('la fresa').english, card('de').english], ['a strawberry', 'of']);
  assert.deepEqual(card('el perro'), { english: 'hound', flagged: 0 }); // no longer a guess
  assert.deepEqual({ ...db.prepare('SELECT etag, modified, pending FROM word_lists').get() }, { etag: '"v2"', modified: 'Tue', pending: '' });
  // the same changed file found twice, from a server without fingerprints, counts as found once
  assert.deepEqual([await check(FILE, now), await check(FILE, now)], [1, 0]);
});

test('only the order changed: the list follows without asking', async () => {
  const { id } = await add(HEAD + 'la uva,grape\nde,of\nel perro,dog\n');
  assert.equal(await check(HEAD + 'el perro,dog\nde,of\nla uva,grape\n'), 0);
  assert.deepEqual([state(id).update, wordsIn(id)], [null, ['el perro', 'de', 'la uva']]);
  moreNow(id, Date.now(), db);
  assert.deepEqual(listCards(), ['el perro', 'de', 'la uva']);
});

test('a list from a link never rewords a card you already have, or one that another list words the same', async () => {
  createNote({ spanish: 'la fresa', english: 'my strawberry' }, db);
  const first = await add(HEAD + 'la uva,grape (first)\nel perro,dog\n', { name: 'First' });
  moreNow(first.id, Date.now(), db);
  const second = await add(HEAD + 'la uva,grape (second)\nel perro,dog\nla fresa,strawberry\n', { url: 'https://lists.example/2.csv', name: 'Second' });
  assert.deepEqual([card('la uva').english, card('la fresa').english], ['grape (first)', 'my strawberry']);
  // the second list rewords all three: the first two cards say what the first list says, the third is yours
  await checkLists({ getLink: async (url) => (url === LINK ? { unchanged: true } : { text: HEAD + 'la uva,a grape\nel perro,a dog\nla fresa,a strawberry\n', etag: '', modified: '' }), force: true }, db);
  assert.deepEqual(listUpdate(second.id, db).items.map((i) => i.card), ['edited', 'kept', 'own']);
  applyListUpdate(second.id, Date.now(), db);
  assert.deepEqual([card('la uva').english, card('el perro').english, card('la fresa').english], ['grape (first)', 'dog', 'my strawberry']);
});

test('a ready-made list replaces the dictionary’s guess on a card, and nothing else', async () => {
  const phrases = (words) => zipOf('phrases.json', JSON.stringify(words.map(([spanishText, englishText, gender]) => ({ spanishText, englishText, englishVariants: [], cefr: 'A1', partOfSpeech: 'noun', gender, frequencyRank: 5, regionalVariants: [], forms: [] }))));
  const A1 = [['perro', 'dog (A1)', 'm'], ['uva', 'grape (A1)', 'f'], ['queso', 'cheese (A1)', 'm'], ['gato', 'cat (A1)', 'm']];
  const { id } = await add(HEAD + 'el perro,\nla uva,grape\nel queso,\nla mesa,\n');
  moreNow(id, Date.now(), db);
  const cheese = db.prepare("SELECT id FROM notes WHERE spanish = 'el queso'").get().id;
  updateNote(cheese, { spanish: 'el queso', english: 'my cheese' }, db); // saved by you: no longer a guess
  const table = card('la mesa');
  await fetchList('a1', { get: async () => ({ file: phrases(A1), etag: '"1"' }) }, db);
  assert.deepEqual(state('a1').replaced.map((r) => [r.spanish, r.after]), [['el perro', 'dog (A1)']]); // shown until you have seen it
  assert.deepEqual(updateList('a1', { seen: true }, db).replaced, []);
  assert.deepEqual([card('el perro'), card('la uva').english, card('el queso').english, card('la mesa')], [{ english: 'dog (A1)', flagged: 0 }, 'grape', 'my cheese', table]);
  // the word becomes a card only now: the ready-made translation is used from the start
  const late = await add(HEAD + 'el gato,\n', { url: 'https://lists.example/2.csv', name: 'Late' });
  moreNow(late.id, Date.now(), db);
  assert.deepEqual(card('el gato'), { english: 'cat (A1)', flagged: 0 });
  // and a ready-made list that gains the word later, in an update
  await checkLists({ get: async () => ({ file: phrases([...A1, ['mesa', 'table (A1)', 'f']]), etag: '"2"' }), getLink: async () => ({ unchanged: true }), force: true }, db);
  assert.deepEqual(listUpdate('a1', db).items.map((i) => [i.spanish, i.card, i.cardAfter]), [['la mesa', 'updated', 'table (A1)']]);
  applyListUpdate('a1', Date.now(), db);
  assert.deepEqual(card('la mesa'), { english: 'table (A1)', flagged: 0 });
});

test('a word that loses its English in a linked list takes it from a ready-made list, else from the dictionary', async () => {
  const { id } = await add(HEAD + 'el perro,hound\nla uva,berry\nel queso,cheddar\n');
  moreNow(id, Date.now(), db);
  updateNote(db.prepare("SELECT id FROM notes WHERE spanish = 'el queso'").get().id, { spanish: 'el queso', english: 'my cheese' }, db);
  const A1 = [['perro', 'dog (A1)', 'm'], ['queso', 'cheese (A1)', 'm']].map(([spanishText, englishText, gender]) => ({ spanishText, englishText, englishVariants: [], cefr: 'A1', partOfSpeech: 'noun', gender, frequencyRank: 5, regionalVariants: [], forms: [] }));
  await fetchList('a1', { get: async () => ({ file: zipOf('phrases.json', JSON.stringify(A1)), etag: '"1"' }) }, db);
  assert.equal(card('el perro').english, 'hound'); // the linked list's own wording stays when A1 is added
  await checkLists({ get: async () => ({ unchanged: true }), getLink: play(HEAD + 'el perro,\nla uva,\nel queso,\n'), force: true }, db);
  const items = Object.fromEntries(listUpdate(id, db).items.map((i) => [i.spanish, [i.card, i.cardAfter]]));
  assert.deepEqual([items['el perro'], items['el queso']], [['updated', 'dog (A1)'], ['edited', 'my cheese']]); // shown before you decide
  assert.equal(items['la uva'][0], 'updated');
  applyListUpdate(id, Date.now(), db);
  assert.deepEqual([card('el perro'), card('la uva').flagged, card('el queso').english], [{ english: 'dog (A1)', flagged: 0 }, 1, 'my cheese']);
  assert.match(card('la uva').english, /grape/);
});

test('what is wrong with a list’s source is said on the list, and your copy stays', async () => {
  let now = quietDay();
  const { id } = await add(FILE, { etag: '"v1"' });
  const problem = async (error, force = true) => { now += HOUR; await checkLists({ getLink: async () => { throw Object.assign(new Error(error.message ?? 'x'), error); }, now, force }, db); return state(id).checkProblem; };
  // offline: quiet in the background, said when you asked
  assert.equal(await problem({ status: 502 }, false), null);
  assert.match(await problem({ status: 502 }), /Couldn’t reach lists\.example/);
  assert.match(await problem({ status: 502, answered: true, message: 'There’s no file at this link.' }, false), /no file at this link/);
  assert.match(await problem({ status: 400, inside: true, message: 'This link points to your own computer.' }, false), /your own computer/);
  await problem({ status: 409, askTrust: 'cdn.example', message: 'This link redirects to cdn.example.' });
  assert.deepEqual([state(id).askSite, /redirects to cdn/.test(state(id).checkProblem)], ['cdn.example', true]);
  assert.deepEqual(allowSite('cdn.example', db).sites, ['lists.example', 'cdn.example']); // the button beside it
  assert.deepEqual([state(id).askSite, state(id).checkProblem], [null, null]);
  await check('<html>gone</html>', now);
  assert.match(state(id).checkProblem, /web page/);
  await check(long(20001), now);
  assert.match(state(id).checkProblem, /grown to 20,001 words/);
  assert.deepEqual([state(id).update, wordsIn(id)], [null, WORDS]);
  // added again, it starts clean
  removeList(id, db);
  await add();
  assert.equal(state(id).checkProblem, null);
});

test('a source that fails is left alone for a while, not asked at every click', async () => {
  const now = quietDay(), { id } = await add(FILE, { etag: '"v1"' });
  let tries = 0;
  const go = (ms, force = false) => checkLists({ getLink: async () => { tries++; throw new Error('offline'); }, now: now + ms, force }, db);
  for (let i = 0; i < 5; i++) await go(i * 1000);
  assert.equal(tries, 1);
  await go(5000, true);
  assert.equal(tries, 2);
  await go(11 * MIN);
  assert.equal(tries, 3);
  assert.equal(wordsIn(id).length, 5);
});

test('removing a site stops the checks of its lists, and “Allow” starts them again', async () => {
  const { id } = await add(FILE, { etag: '"v1"' });
  let asked = 0;
  const go = () => checkLists({ getLink: async () => { asked++; return { unchanged: true }; }, force: true }, db);
  await go();
  forgetSite('lists.example', db);
  await go();
  assert.deepEqual([asked, state(id).askSite], [1, 'lists.example']);
  assert.match(state(id).checkProblem, /isn’t checked for updates/);
  assert.throws(() => allowSite('elsewhere.example', db), { status: 404 }); // only a site one of your lists needs
  allowSite('lists.example', db);
  await go();
  assert.deepEqual([asked, state(id).askSite, state(id).checkProblem], [2, null, null]);
});

test('a site whose name has an underscore, or is written in numbers, can be remembered', async () => {
  for (const site of ['my_files.example.org', '[2606:4700:4700::1111]']) {
    await add(FILE, { url: `https://${site}/w.csv`, name: 'From ' + site.slice(0, 8) });
    assert.ok(getSettings(db).linkHosts.includes(site), site);
  }
});

test('two lists given the same name at the same moment: one is refused', async () => {
  const slow = async () => { await new Promise((r) => setTimeout(r, 20)); return { text: FILE }; };
  const both = await Promise.allSettled(['one', 'two'].map((n) => addLink(`https://lists.example/${n}.csv`, { name: 'Same', trust: true, getLink: slow }, db)));
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(count('word_lists'), 1);
});

test('a long list is read in steps, so the app can answer other requests meanwhile', async () => {
  let others = 0, running = true;
  const other = () => { others++; if (running) setImmediate(other); }; // stands for other requests waiting their turn
  setImmediate(other);
  await previewLink(LINK, { trust: true, getLink: play(long(3000)) }, db);
  running = false;
  assert.ok(others >= 5, `other work got ${others} turns`);
});

// ---------- the deck file ----------
test('a deck from before this version gains the new columns and keeps its lists', () => {
  const old = new DatabaseSync(':memory:');
  old.exec(`CREATE TABLE word_lists(id TEXT PRIMARY KEY, title TEXT NOT NULL, tag TEXT NOT NULL, etag TEXT NOT NULL DEFAULT '');
    CREATE TABLE list_words(list_id TEXT, key TEXT, spanish TEXT);
    INSERT INTO word_lists VALUES('a1', 'A1', 'A1', '"abc"'); INSERT INTO list_words VALUES('a1', 'de', 'de'); PRAGMA user_version = 2;`);
  migrate(old);
  assert.deepEqual({ ...old.prepare('SELECT id, etag, url, modified FROM word_lists').get() }, { id: 'a1', etag: '"abc"', url: '', modified: '' });
  assert.equal(old.prepare('SELECT guessed FROM list_words').get().guessed, 0);
  assert.equal(old.prepare('SELECT notice FROM word_lists').get().notice, '');
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  migrate(old); // again: nothing to do, and no error
  old.close();
});

test('a backup brings its linked lists, but not the sites it allows, and a hostile address in it is refused', async () => {
  const { id } = await add();
  const backup = backupFile();
  setSettings({ linkHosts: ['mine.example'] });
  uploadBackup(backup);
  assert.deepEqual([getSettings(db).linkHosts, state(id).askSite], [['mine.example'], 'lists.example']);
  for (const url of ['javascript:alert(1)', 'https://192.168.1.1/w.csv']) {
    db.prepare('UPDATE word_lists SET url = ?').run(url);
    const bad = backupFile();
    db.prepare('UPDATE word_lists SET url = ?').run(LINK);
    assert.throws(() => uploadBackup(bad), { status: 400 });
    assert.equal(listed(id).sourceUrl, LINK);
  }
});

test('a check that is under way when a backup replaces the deck ends there, whatever the source answers', async () => {
  const { id } = await add();
  const backup = backupFile();
  const before = { ...db.prepare('SELECT checked_at, pending FROM word_lists WHERE id = ?').get(id) };
  const answers = [() => ({ unchanged: true }), () => ({ text: 'Spanish,English\nla mesa,table\n', etag: '"new"' }), () => { throw Object.assign(new Error('gone'), { answered: true }); }];
  for (const answer of answers) {
    setSettings({ linkHosts: ['lists.example'] });
    let asked = 0;
    const found = await checkLists({ force: true, now: Date.now() + DAY, getLink: async () => { asked++; uploadBackup(backup); return answer(); } });
    assert.deepEqual([asked, found], [1, 0]);
    assert.deepEqual({ ...db.prepare('SELECT checked_at, pending FROM word_lists WHERE id = ?').get(id) }, before);
    assert.equal(state(id).checkProblem, null, 'nothing is said about the list that came with the backup');
  }
});

// ---------- through the server ----------
const poster = (base) => async (path, body = {}) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

test('the routes refuse an address the app will not go to, and store only names of sites', () => withServer(async ({ base }) => {
  const post = poster(base);
  for (const path of ['/api/lists/link/preview', '/api/lists/link']) {
    for (const url of ['http://example.com/w.csv', 'https://127.0.0.1/w.csv', 'https://me:pw@example.com/w.csv', '', ['https://example.com/a.csv']]) assert.equal((await post(path, { url, name: 'X' })).status, 400, String(url));
    const unasked = await post(path, { url: 'https://example.com/w.csv', name: 'X' });
    assert.deepEqual([unasked.status, unasked.body.askTrust], [409, 'example.com']);
  }
  setSettings({ linkHosts: ['example.com', 'docs.google.com'] });
  assert.deepEqual((await (await fetch(base + '/api/lists')).json()).sites, ['example.com', 'docs.google.com']);
  assert.deepEqual((await post('/api/lists/sites/forget', { site: 'example.com' })).body.sites, ['docs.google.com']);
  const put = async (linkHosts) => (await fetch(base + '/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ linkHosts }) })).status;
  for (const bad of [['https://example.com/'], ['a b'], [''], 'example.com', [5]]) assert.equal(await put(bad), 400, JSON.stringify(bad));
  assert.equal(await put([]), 200);
}));

test('through the server, with the internet played: both site questions, the size question, and the stored list', () => withServer(async ({ base }) => {
  const post = poster(base);
  const net = internet({ 'short.example': [PUBLIC], 'files.example': [OTHER] }, {
    'https://short.example/w': moved('https://files.example/words.csv'),
    'https://files.example/words.csv': file(FILE, { etag: '"v1"' }),
    'https://files.example/huge.csv': file(long(20001)),
  });
  playNetwork(net);
  try {
    const url = 'https://short.example/w', look = (trust) => post('/api/lists/link/preview', { url, trust });
    let seen = await look();
    assert.deepEqual([seen.status, seen.body.askTrust, net.calls.length], [409, 'short.example', 0]); // asked before anything is sent
    seen = await look(['short.example']);
    assert.deepEqual([seen.status, seen.body.askTrust, net.calls.map((c) => c.to)], [409, 'files.example', [PUBLIC]]); // the second site is not contacted yet
    seen = await look(['short.example', 'files.example']);
    assert.deepEqual([seen.status, seen.body.counts.words, getSettings(db).linkHosts], [200, 5, ['short.example', 'files.example']]);
    const added = await post('/api/lists/link', { url, name: ' Class ' });
    assert.deepEqual([added.status, added.body.title, added.body.total], [200, 'Class', 5]);
    const huge = { url: 'https://files.example/huge.csv', name: 'Huge' }, big = await post('/api/lists/link', huge);
    assert.deepEqual([big.status, big.body.askSure], [409, 20001]);
    assert.equal((await post('/api/lists/link', { ...huge, sure: true })).body.total, 20001);
  } finally { playNetwork(); }
}));

test('“Check for updates now” pressed while the background check is running waits for it, and reports what was found', () => withServer(async ({ base }) => {
  const post = poster(base);
  let slow = 0, answer = file(FILE, { etag: '"v1"' });
  const net = internet({ 'files.example': [PUBLIC] }, { 'https://files.example/words.csv': async () => { if (slow) await new Promise((r) => setTimeout(r, slow)); return answer; } });
  playNetwork(net);
  try {
    const { id } = (await post('/api/lists/link', { url: 'https://files.example/words.csv', name: 'Class', trust: ['files.example'] })).body;
    db.prepare('UPDATE word_lists SET checked_at = 0').run();
    answer = file(FILE + 'la sandía;watermelon;\n', { etag: '"v2"' });
    slow = 300;
    delete process.env.SPANISH_NO_LIST_CHECK; // the tests switch the background check off; here it is the thing being tried
    await fetch(base + '/api/state');         // opening the app starts it, which does not hold the page up
    process.env.SPANISH_NO_LIST_CHECK = '1';
    assert.equal(net.calls.length, 2);        // the add, and the background check now on its way
    const list = (await post('/api/lists/check')).body.lists.find((l) => l.id === id);
    assert.deepEqual([list.fetched.update?.added, list.fetched.checkProblem], [1, null]);
  } finally { process.env.SPANISH_NO_LIST_CHECK = '1'; playNetwork(); }
}));
