// When the source changes a word list (lib/list-updates.js): finding the change, showing what it
// would do, taking it in or setting it aside, and the record of it.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MIN, quietDay, withServer, zipOf } from './helpers.js'; // first: it points the app at a throwaway data folder
import { HOUR, w, ENTRIES, state, listCards, idOf, source, change, PUBLIC, internet, file, LINK, LINK_FILE, LINK_WORDS, HEAD, play, long, wordsIn, card, add, check, poster } from './list-helpers.js';
import { openDb, backupFile, setSettings } from '../lib/db.js';
import { createNote, getNote, updateNote } from '../lib/notes.js';
import { answer } from '../lib/scheduler.js';
import { uploadBackup } from '../lib/backup.js';
import { playNetwork } from '../lib/link.js';
import { addLink, fetchList, removeList, feedLists, moreNow } from '../lib/wordlists.js';
import { checkLists, listUpdate, applyListUpdate, ignoreListUpdate, listChanges } from '../lib/list-updates.js';
import { allowSite } from '../lib/list-sources.js';
import { LIST_MOVED } from '../public/shared/messages.js';

const db = openDb();
const FILE = LINK_FILE; // the sample file of a list from a link (list-helpers.js)

// ---------- a ready-made list ----------
test('a change at the source costs no download while there is none, and is only put aside when there is one', async () => {
  const forge = source(ENTRIES, '"v1"'), now = Date.now() + HOUR;
  const check = (at, options = {}) => checkLists({ get: forge.get, now: at, ...options });
  await fetchList('a1', { get: forge.get }); await fetchList('a2', { get: forge.get });
  forge.asked = [];
  assert.equal(await check(Date.now() + MIN), 0);
  assert.deepEqual(forge.asked, [], 'just fetched: not asked again within ten minutes');
  assert.equal(await check(now), 0);
  assert.deepEqual(forge.asked, ['"v1"'], 'one question for both lists, because they come from one file');
  assert.deepEqual([state().update, state().checkedAt], [null, now]);

  feedLists(now);
  const before = db.prepare('SELECT * FROM notes').all(), words = db.prepare('SELECT * FROM list_words').all();
  forge.set(change({ manzana: 'apple (the fruit)', uva: null }, [w('pera', 'pear', { gender: 'f' })]), '"v2"');
  assert.equal(await check(now + HOUR), 1, 'A1 changed, A2 did not');
  assert.deepEqual(state().update, { foundAt: now + HOUR, added: 1, removed: 1, changed: 1 });
  assert.equal(state('a2').update, null);
  assert.deepEqual([db.prepare('SELECT * FROM notes').all(), db.prepare('SELECT * FROM list_words').all()], [before, words], 'nothing else is touched');
  assert.equal(await check(now + 2 * HOUR), 0, 'not counted as found twice');
  assert.equal(forge.asked.at(-1), '"v2"');
  forge.set(ENTRIES, '"v3"');                       // the source takes its change back
  await check(now + 3 * HOUR);
  assert.equal(state().update, null);

  // unreachable: the background check says nothing, a check you asked for does; and an answer that is not a list is named
  const offline = async () => { throw new Error('offline'); };
  await checkLists({ get: offline, now: now + 4 * HOUR });
  assert.deepEqual([state().checkProblem, state().checkedAt], [null, now + 3 * HOUR]);
  await checkLists({ get: offline, force: true });
  assert.match(state().checkProblem, /Couldn’t reach SpanishForge/);
  const error = console.error; console.error = () => {};
  try { await checkLists({ get: async () => ({ file: Buffer.from('<html>'), etag: '"x"' }), force: true }); } finally { console.error = error; }
  assert.match(state().checkProblem, /couldn’t be read/);
  await check(now, { force: true });
  assert.deepEqual([state().checkProblem, state().update], [null, null]);
});

test('taking a change in: the list, the cards that follow it, and a record of every word', async () => {
  const forge = source(ENTRIES, '"v1"'), now = Date.now();
  setSettings({ listNewPerDay: 20 });
  const own = createNote({ spanish: 'uva', english: 'grape, mine' }), pear = createNote({ spanish: 'la pera', english: 'pear, mine' });
  await fetchList('a1', { get: forge.get });
  feedLists(now);
  db.prepare("UPDATE notes SET english = 'my dog' WHERE spanish = 'el perro'").run();
  answer(getNote(idOf('la manzana')).cards[0].id, 3, { now });
  const schedule = () => db.prepare('SELECT id, state, due, stability, reps FROM cards ORDER BY id').all(), scheduleBefore = schedule();
  forge.set(change({ manzana: 'apple (the fruit)', perro: 'hound', uva: 'bunch of grapes', queso: null }, [w('pera', 'pear', { gender: 'f' }), w('leche', 'milk', { gender: 'f' })]), '"v2"');
  await checkLists({ get: forge.get, now: now + HOUR });
  const by = (items) => Object.fromEntries(items.map((i) => [i.spanish, i]));
  const seen = by(listUpdate('a1').items);
  assert.deepEqual(Object.fromEntries(Object.entries(seen).map(([k, i]) => [k, `${i.kind} ${i.card}`])), {
    'la manzana': 'changed updated', 'el perro': 'changed edited', 'la uva': 'changed own', 'el queso': 'removed kept', 'la pera': 'added own', 'la leche': 'added none',
  });
  assert.deepEqual([seen['la manzana'].cardBefore, seen['la manzana'].cardAfter, seen['la uva'].noteId], ['apple', 'apple (the fruit)', own]);
  assert.equal(getNote(idOf('la manzana')).english, 'apple', 'looking changes nothing');

  const done = applyListUpdate('a1', now + 2 * HOUR);
  assert.deepEqual([done.applied, done.list.update, done.list.changesRecorded], [6, null, 6]);
  assert.deepEqual(['la manzana', 'el perro', 'uva', 'la pera', 'el queso'].map((s) => getNote(idOf(s)).english), ['apple (the fruit)', 'my dog', 'grape, mine', 'pear, mine', 'cheese']);
  assert.deepEqual(schedule(), scheduleBefore, 'no schedule moved');
  assert.deepEqual([getNote(pear).tags, getNote(idOf('el queso')).tags], [['A1'], ['A1']]);
  assert.equal(state().waiting, 1);                 // la leche
  assert.equal(db.prepare('SELECT COUNT(*) n FROM list_words WHERE met IS NULL').get().n, 0);
  assert.equal(by(listChanges('a1'))['la leche'].cardSince, null);
  feedLists(now + 3 * HOUR);
  assert.equal(by(listChanges('a1'))['la leche'].cardSince, idOf('la leche'));
  assert.throws(() => applyListUpdate('a1'), (e) => e.status === 409);
  await checkLists({ get: forge.get, force: true });
  assert.equal(forge.asked.at(-1), '"v2"');
  removeList('a1');
  assert.equal(listChanges('a1').length, 6, 'the record outlives the list');
});

test('invisible characters in the source are not stored, so its later corrections still reach the card', async () => {
  const forge = source([w('pe\u00ADrro', 'd\u200Bog', { rank: 1, gender: 'm' })], '"v1"'), now = Date.now();
  await fetchList('a1', { get: forge.get });
  assert.deepEqual({ ...db.prepare('SELECT spanish, english FROM list_words').get() }, { spanish: 'el perro', english: 'dog' });
  feedLists(now);
  forge.set([w('perro', 'dog; hound', { rank: 1, gender: 'm' })], '"v2"');
  await checkLists({ get: forge.get, now: now + HOUR });
  assert.deepEqual(listUpdate('a1').items.map((i) => [i.kind, i.card]), [['changed', 'updated']]); // not 'edited': nobody touched the card
});

test('a change can be set aside: it is on the record, and offered again with the next change', async () => {
  const forge = source(ENTRIES, '"v1"');
  await fetchList('a1', { get: forge.get });
  feedLists();
  forge.set(change({ manzana: 'pomme' }), '"v2"');
  await checkLists({ get: forge.get, force: true });
  assert.equal(ignoreListUpdate('a1').list.update, null);
  assert.equal(getNote(idOf('la manzana')).english, 'apple');
  assert.deepEqual(listChanges('a1').map((c) => [c.spanish, c.applied, c.card, c.cardAfter]), [['la manzana', false, 'kept', 'apple']]);
  await checkLists({ get: forge.get, force: true });
  assert.equal(state().update, null, 'the same version is not offered twice');
  forge.set(change({ manzana: 'pomme', perro: 'hound' }), '"v3"');
  await checkLists({ get: forge.get, force: true });
  assert.equal(state().update.changed, 2);
});

test('an update you ignored stays ignored when its source says nothing about versions, until the words change again', async () => {
  let text = 'Spanish,English\ngato,cat\nperro,dog\n';
  const getLink = async () => ({ text, etag: '', modified: '' }), check = () => checkLists({ getLink, force: true });
  const { id } = await addLink('https://example.com/animals.csv', { name: 'Animals', trust: ['example.com'], getLink });
  text = 'Spanish,English\ngato,tomcat\nperro,dog\n';
  assert.equal(await check(), 1);
  ignoreListUpdate(id);
  text = 'Spanish,English\nperro,dog\ngato,tomcat\n'; // the same words in another order are still what you ignored
  assert.deepEqual([await check(), listUpdate(id), listChanges(id).length], [0, null, 1]);
  text += 'pez,fish\n';
  assert.equal(await check(), 1);
  assert.deepEqual(listUpdate(id).items.map((i) => i.key).sort(), ['gato', 'pez'], 'what you ignored comes back with the new change');
  text = 'Spanish,English\nperro,dog\ngato,tomcat\n'; // the author takes the fish out again
  await check();
  assert.equal(listUpdate(id), null);
  text = 'Spanish,English\ngato,cat\nperro,dog\n'; await check(); // back to your copy: what you ignored is over …
  text = 'Spanish,English\ngato,tomcat\nperro,dog\n';
  assert.equal(await check(), 1, '… so the same change made afresh is offered');
});

// ---------- a list from a link ----------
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
  assert.deepEqual([wordsIn(id), card('la fresa').english], [LINK_WORDS, 'strawberry']); // nothing taken in yet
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
  assert.deepEqual([state(id).update, wordsIn(id)], [null, LINK_WORDS]);
  // added again, it starts clean
  removeList(id, db);
  await add();
  assert.equal(state(id).checkProblem, null);
  // a ready-made list that has moved says so on the list, also when the check ran by itself
  await fetchList('a1', { get: source(ENTRIES, '"1"').get });
  await checkLists({ get: async () => { throw Object.assign(new Error(LIST_MOVED), { status: 502, answered: true }); }, now: now + DAY }, db);
  assert.equal(state('a1').checkProblem, `Couldn’t check for updates. ${LIST_MOVED}`);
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
