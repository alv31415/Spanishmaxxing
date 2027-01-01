// Where word lists come from (lib/list-sources.js): reading a downloaded file, whichever kind it is,
// the address of a Google Sheet, and the sites you allowed.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withServer, zipOf } from './helpers.js'; // first: it points the app at a throwaway data folder
import { zip, w, ENTRIES, WORDS, state, LINK, LINK_FILE, LINK_WORDS, HEAD, play, long, add, poster } from './list-helpers.js';
import { openDb, getSettings, setSettings } from '../lib/db.js';
import { fileFromZip } from '../lib/zip.js';
import { readLevel } from '../lib/spanishforge.js';
import { previewLink } from '../lib/wordlists.js';
import { checkLists } from '../lib/list-updates.js';
import { readLinkList, forgetSite, allowSite } from '../lib/list-sources.js';

const db = openDb();
const FILE = LINK_FILE; // the sample file of a list from a link (list-helpers.js)

// ---------- the ready-made lists' file (lib/zip.js, lib/spanishforge.js) ----------
test('a ZIP is read, and a damaged or hostile one is refused', () => {
  assert.equal(fileFromZip(zipOf('a.txt', 'hola'), 'a.txt', 100).toString(), 'hola');
  assert.equal(fileFromZip(zipOf('a.txt', 'hola', { method: 0 }), 'a.txt', 100).toString(), 'hola');
  const good = zipOf('a.txt', 'hola '.repeat(50));
  for (const [why, bad, name = 'a.txt', max = 1000] of [
    ['not a ZIP', Buffer.from('<html>moved</html>')], ['empty', Buffer.alloc(0)], ['no such file in it', good, 'b.txt'],
    ['cut short', good.subarray(20)], ['unpacks to more than allowed', zipOf('a.txt', 'x'.repeat(5000))],
    ['wrong checksum', zipOf('a.txt', 'hola', { claim: { crc: 1 } })], ['a false size', zipOf('a.txt', 'hola', { claim: { packed: 1e6 } })],
    ['stored, too large', zipOf('a.txt', 'x'.repeat(5000), { method: 0 })],
  ]) assert.throws(() => fileFromZip(bad, name, max), Error, why);
});

test('a ready-made list that is no longer at its address says so, and is not taken for having no internet', async () => {
  const { download } = await import('../lib/list-sources.js');
  const internet = globalThis.fetch; // the real one, put back at the end: in between, the test answers in its place
  const answers = (status, body = null, headers = {}) => { globalThis.fetch = async () => new Response(body, { status, headers }); };
  const fails = (pattern, answered) => assert.rejects(() => download('https://lists.example/file.zip'), (e) => { assert.equal(e.status, 502); assert.match(e.message, pattern); assert.equal(e.answered, answered); return true; });
  try {
    for (const status of [404, 410]) { answers(status); await fails(/^This word list has moved\. Check for an app update\.$/, true); }
    answers(503);
    await fails(/^SpanishForge didn’t send the list \(error 503\)\. Please try again later\.$/, true);
    globalThis.fetch = async () => { throw new TypeError('fetch failed'); }; // what fetch does without a connection
    await fails(/^Couldn’t reach SpanishForge\. Check your internet connection/, undefined);
    answers(200, 'the file', { etag: '"v1"' });
    const got = await download('https://lists.example/file.zip');
    assert.deepEqual([got.file.toString(), got.etag], ['the file', '"v1"']);
    answers(304);
    assert.deepEqual(await download('https://lists.example/file.zip', '"v1"'), { unchanged: true });
  } finally { globalThis.fetch = internet; }
});

test('reading a level: articles, order, meanings, and entries that are not words are skipped', () => {
  const junk = [null, 5, {}, w('', 'x'), w('<b>hola</b>', 'x'), w('sol', ''), { ...w('luna', 'moon'), cefr: 'C9' }, { ...w('mar', 'sea'), englishText: { a: 1 } }];
  const words = readLevel(zip([...junk, ...ENTRIES, w('agua', 'water', { gender: 'f', rank: 90 }), w('gafas', 'glasses', { gender: 'f', rank: 91 }),
    w('abril', 'April', { gender: 'm', rank: 92 }), w('estudiante', 'student', { gender: 'mf', rank: 93 }), w('perro', 'again', { gender: 'm', rank: 2 })]), 'A1');
  assert.deepEqual(words.filter((x) => !x.american).map((x) => x.spanish), [...WORDS, 'el agua', 'las gafas', 'abril', 'el estudiante']);
  assert.deepEqual(words.find((x) => x.spanish === 'la manzana'), { key: 'la manzana', also: 'manzana', spanish: 'la manzana', english: 'apple', notes: '', american: false });
  assert.equal(words[1].english, 'juice'); // the American word is there, marked, with what Spain says
  assert.deepEqual([words[1].american, words[1].notes], [true, 'More usual in Latin America. In Spain: zumo.']);
  assert.equal(words[0].english, 'of; from');
  assert.throws(() => readLevel(zip(ENTRIES), 'B2'), /no words/);
  assert.throws(() => readLevel(zip({ not: 'a list' }), 'A1'));
  assert.throws(() => readLevel(zipOf('phrases.json', 'not json'), 'A1'));
});

test('phrases, which have no rank, are spread through the list, and questions get their marks', () => {
  const ranked = ['uno', 'dos', 'tres', 'seis'].map((x, i) => w(x, 'n' + i, { rank: i + 1, pos: 'numeral' }));
  const words = readLevel(zip([w('cómo estás', 'how are you', { pos: 'phrase' }), ...ranked, w('de nada', "you're welcome", { pos: 'phrase' }), w('por qué', 'why', { pos: 'phrase' })]), 'A1');
  assert.deepEqual(words.map((x) => x.spanish), ['uno', '¿Cómo estás?', 'dos', 'de nada', 'tres', '¿Por qué?', 'seis']);
});

test('a verb and its -se form are one card, written as the one that is taught first', () => {
  const words = (level) => Object.fromEntries(readLevel(zip([
    w('dormir', 'to sleep', { rank: 9 }), w('dormirse', 'to fall asleep; to go to sleep; to oversleep', { level: 'A2', rank: 99 }),
    w('levantar', 'to lift; to raise; to get up', { level: 'A2', rank: 3 }), w('levantarse', 'to get up; to stand up', { rank: 50 }),
    w('quedar', 'to stay; to remain', { level: 'A2' }), w('quedarse', 'to stay', { level: 'A2' }), w('quejarse', 'to complain', { level: 'A2' }),
    w('enfermar', 'to get sick', { level: 'A2' }), w('enfermarse', 'to get sick; to fall ill', { spain: 'enfermar' }),
  ]), level).map((x) => [x.spanish, x.english]));
  assert.deepEqual(words('A1'), { levantarse: 'to get up; to stand up; (without -se) to lift; to raise', dormir: 'to sleep; (with -se) to fall asleep; to go to sleep' });
  assert.deepEqual(words('A2'), { quedar: 'to stay; to remain', quejarse: 'to complain', enfermar: 'to get sick; (with -se) to fall ill' });
});

test('two words with one spelling are two cards, each with its article and meaning', async () => {
  const words = readLevel(zip([w('cura', 'priest; cure (noun, f)', { gender: 'm' }), w('mañana', 'tomorrow; morning', { pos: 'adverb' }), w('envolver', 'to wrap; to envelope')]), 'A1');
  assert.deepEqual(words.map((x) => [x.spanish, x.english]).sort(), [['el cura', 'priest'], ['envolver', 'to wrap; to envelop'], ['la cura', 'cure; treatment'], ['la mañana', 'morning'], ['mañana', 'tomorrow']]);
});

// ---------- the file of a list from a link ----------
test('a file from a link is read like a file you import: its own order, missing English filled in, the rest said', () => {
  const list = readLinkList(FILE);
  assert.deepEqual(list.words.map((w) => w.spanish), LINK_WORDS);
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

test('a long list is read in steps, so the app can answer other requests meanwhile', async () => {
  let others = 0, running = true;
  const other = () => { others++; if (running) setImmediate(other); }; // stands for other requests waiting their turn
  setImmediate(other);
  // finally: also if the reading fails. Otherwise `other` would keep asking for its next turn for ever, and the tests would never end.
  try { await previewLink(LINK, { trust: true, getLink: play(long(3000)) }, db); } finally { running = false; }
  assert.ok(others >= 5, `other work got ${others} turns`);
});

// ---------- the address, and the sites you allowed ----------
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

test('a site whose name has an underscore, or is written in numbers, can be remembered', async () => {
  for (const site of ['my_files.example.org', '[2606:4700:4700::1111]']) {
    await add(FILE, { url: `https://${site}/w.csv`, name: 'From ' + site.slice(0, 8) });
    assert.ok(getSettings(db).linkHosts.includes(site), site);
  }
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

// ---------- the three files of the word lists ----------
test('the files of the word lists import each other in one direction only', () => {
  // From the file that builds on all the others to the one that builds on none. A file may import from
  // those after it in this row and never from one before it: then no two of them depend on each other.
  const ORDER = ['list-updates.js', 'wordlists.js', 'list-sources.js'];
  for (const [place, name] of ORDER.entries()) {
    const code = readFileSync(new URL(`../lib/${name}`, import.meta.url), 'utf8');
    // every './file.js' the code names, however it is imported (import … from, or import() inside a function)
    const imported = [...code.matchAll(/['"`]\.\/([\w-]+\.js)['"`]/g)].map((m) => m[1]);
    for (const earlier of ORDER.slice(0, place)) assert.ok(!imported.includes(earlier), `lib/${name} imports lib/${earlier}, which builds on it`);
  }
});
