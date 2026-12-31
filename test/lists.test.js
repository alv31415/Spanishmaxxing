// Ready-made word lists: reading the downloaded file (lib/zip.js, lib/spanishforge.js), fetching, the daily
// feed, "More now", the check, following changes at the source (lib/wordlists.js), and the two daily limits
// on new cards (lib/scheduler.js). No test touches the internet: they hand over a small ZIP made here.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { DAY, MIN, quietDay, withServer } from './helpers.js'; // first: it points the app at a throwaway data folder

const { openDb, setSettings } = await import('../lib/db.js');
const { createNote, deleteNote, getNote } = await import('../lib/notes.js');
const { nextCard, answer, counts } = await import('../lib/scheduler.js');
const { fileFromZip } = await import('../lib/zip.js');
const { readLevel } = await import('../lib/spanishforge.js');
const {
  fetchList, removeList, updateList, feedLists, moreNow, checkWords, judgeWord, listLists,
  checkLists, listUpdate, applyListUpdate, ignoreListUpdate, listChanges,
} = await import('../lib/wordlists.js');
const db = openDb();

/** A ZIP holding one file, laid out as the real one is. */
function zipOf(name, data, { method = 8, claim = {} } = {}) {
  const content = Buffer.from(data), packed = method === 8 ? deflateRawSync(content) : content, n = Buffer.from(name);
  const sizes = Buffer.alloc(12);
  sizes.writeUInt32LE(claim.crc ?? crc32(content), 0); sizes.writeUInt32LE(claim.packed ?? packed.length, 4); sizes.writeUInt32LE(content.length, 8);
  const u16 = (...v) => { const b = Buffer.alloc(2 * v.length); v.forEach((x, i) => b.writeUInt16LE(x, 2 * i)); return b; };
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
  const file = Buffer.concat([u32(0x04034b50), u16(20, 0, method, 0, 0), sizes, u16(n.length, 0), n, packed]);
  const table = Buffer.concat([u32(0x02014b50), u16(20, 20, 0, method, 0, 0), sizes, u16(n.length, 0, 0, 0, 0), u32(0), u32(0), n]);
  return Buffer.concat([file, table, u32(0x06054b50), u16(0, 0, 1, 1), u32(table.length), u32(file.length), u16(0)]);
}
const zip = (entries) => zipOf('phrases.json', JSON.stringify(entries));
/** One entry of the source: w('gato', 'cat', { rank: 5, gender: 'm' }). A gender makes it a noun. */
const w = (spanishText, english, { level = 'A1', rank = null, gender = null, pos = gender ? 'noun' : 'verb', spain = null } = {}) => ({
  spanishText, englishText: english.split('; ')[0], englishVariants: english.split('; ').slice(1), cefr: level, partOfSpeech: pos, gender, frequencyRank: rank,
  regionalVariants: spain ? [{ text: spain, region: 'spain' }] : [], forms: [],
});
const ENTRIES = [
  w('manzana', 'apple', { rank: 30, gender: 'f' }), w('de', 'of; from', { rank: 1, pos: 'preposition' }), w('perro', 'dog', { rank: 40, gender: 'm' }),
  w('comer', 'to eat', { rank: 20 }), w('sandía', 'watermelon', { rank: 70, gender: 'f' }), w('uva', 'grape', { rank: 50, gender: 'f' }),
  w('naranja', 'orange', { rank: 60, gender: 'f' }), w('queso', 'cheese', { rank: 80, gender: 'm' }), w('jugo', 'juice', { rank: 10, gender: 'm', spain: 'zumo' }),
  w('ciudad', 'city', { level: 'A2', rank: 5, gender: 'f' }), w('viajar', 'to travel', { level: 'A2', rank: 6 }),
];
const WORDS = ['de', 'comer', 'la manzana', 'el perro', 'la uva', 'la naranja', 'la sandía', 'el queso']; // A1, in the order they arrive
const get = async () => ({ file: zip(ENTRIES), etag: '"1"' });
const state = (id = 'a1', now = Date.now()) => listLists(now, db).lists.find((l) => l.id === id).fetched;
const listCards = () => db.prepare("SELECT spanish FROM notes WHERE source = 'list' ORDER BY id").all().map((n) => n.spanish);
const idOf = (spanish) => db.prepare('SELECT id FROM notes WHERE spanish = ?').get(spanish).id;
/** Fetches the A1 list with these settings, and these cards of your own already there. (helpers.js empties the deck after each test.) */
async function start(settings = {}, { placement = false, own = [] } = {}) {
  setSettings({ newPerDay: 12, listNewPerDay: 9, ...settings });
  own.forEach((spanish) => createNote({ spanish, english: 'one of my own' }));
  await fetchList('a1', { placement, get });
}
/** Answers every card that can be shown now with "Easy"; returns their Spanish. */
const studyAll = (now) => { const seen = []; for (let c = nextCard(now); c; c = nextCard(now)) { seen.push(c.spanish); answer(c.id, 4, { now }); } return seen; };

// ---------- the file ----------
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

// ---------- fetching ----------
test('fetching makes no cards by itself; a card you have counts, with or without its article, and gets the tag', async () => {
  await start({}, { own: ['La manzana', 'perro'] });
  assert.deepEqual(listCards(), []);
  assert.deepEqual([state().total, state().cards, state().waiting], [8, 2, 6]);
  assert.deepEqual([getNote(idOf('La manzana')).tags, getNote(idOf('perro')).tags], [['A1'], ['A1']]);
  // so does one you add by hand later
  const later = createNote({ spanish: 'uva', english: 'grape', tags: ['fruit'] });
  assert.deepEqual(getNote(later).tags, ['A1', 'fruit']);
  createNote({ spanish: 'la uva', english: 'the same word again' });
  assert.equal(state().cards, 3, 'uva and la uva are one word of the list');
  assert.deepEqual([state().total, state().waiting], [8, 5]);
  assert.equal(state('a2'), null);
});

test('a source that is unreachable or not a word list leaves nothing behind, and a double click stores the list once', async () => {
  const error = console.error; console.error = () => {};
  try { await assert.rejects(fetchList('a1', { get: async () => ({ file: Buffer.from('<html>'), etag: '' }) }), (e) => e.status === 502); } finally { console.error = error; }
  await assert.rejects(fetchList('nope', { get }), (e) => e.status === 404);
  assert.equal(state(), null);
  const both = await Promise.all([fetchList('a1', { get }), fetchList('a1', { get })]);
  assert.deepEqual(both.map((l) => l.total), [8, 8]);
});

test('American words are offered only while the setting is on', async () => {
  await start({ listNewPerDay: 1 });
  feedLists(quietDay());
  assert.deepEqual(listCards(), ['de'], 'el jugo is more common, but not a word of Spain');
  assert.throws(() => judgeWord('a1', 'el jugo', true), (e) => e.status === 404);
  setSettings({ latinAmerica: true });
  assert.deepEqual([state().total, state().waiting], [9, 8]);
  const { noteId } = judgeWord('a1', 'el jugo', false);
  assert.equal(getNote(noteId).notes, 'More usual in Latin America. In Spain: zumo.');
  setSettings({ latinAmerica: false });
  assert.equal(state().total, 8);
  assert.ok(getNote(noteId), 'the card stays');
});

// ---------- the daily feed ----------
test('the feed makes only as many cards as the day can use', async () => {
  await start({ listNewPerDay: 2 });
  const now = quietDay();
  assert.equal(feedLists(now), 2);
  assert.deepEqual(listCards(), WORDS.slice(0, 2)); // the two most common, not all eight
  assert.equal(feedLists(now), 0);                  // asking again changes nothing
  assert.equal(counts(now).new, 2);
  assert.deepEqual(studyAll(now), WORDS.slice(0, 2));
  assert.equal(feedLists(now), 0);                  // no more arrive today
  // tomorrow the same two words still have a new card (the other direction), so no new word is needed yet
  assert.equal(feedLists(now + DAY), 0);
  setSettings({ listNewPerDay: 3 });
  assert.equal(feedLists(now + DAY), 1);
  assert.deepEqual(listCards(), WORDS.slice(0, 3));
});

test('list cards and your own cards have separate daily limits, unless you share one', async () => {
  await start({ newPerDay: 1, listNewPerDay: 1 });
  const now = quietDay();
  createNote({ spanish: 'el libro', english: 'book' });
  createNote({ spanish: 'la mesa', english: 'table' });
  feedLists(now);
  assert.equal(counts(now).new, 2);                 // one of each
  assert.deepEqual(studyAll(now).sort(), ['de', 'el libro']);
  assert.deepEqual([counts(now).new, counts(now).limitReached], [0, true]);
  // one shared limit: your own cards fill it first, and list words only take what is left
  setSettings({ oneNewLimit: true, newPerDay: 2 });
  const next = now + DAY;
  assert.equal(feedLists(next), 0);
  assert.equal(counts(next).new, 2);
  setSettings({ newPerDay: 4 });
  assert.equal(feedLists(next), 1);                 // el libro, la mesa and de still have new cards: room for one more word
  assert.equal(counts(next).new, 4);
});

test('the number of new cards is exactly how many are then shown, with both pools and lookalikes in them', async () => {
  await start({ newPerDay: 2, listNewPerDay: 4 });
  for (const s of ['el pero', 'la uña', 'la silla']) createNote({ spanish: s, english: s });
  for (const oneNewLimit of [false, true]) {
    setSettings({ oneNewLimit });
    let now = quietDay();
    for (let day = 0; day < 4; day++, now += DAY) {
      feedLists(now);
      for (let c = nextCard(now); c; c = nextCard(now)) {
        const promised = counts(now).new;
        answer(c.id, 4, { now });
        assert.equal(counts(now).new, c.state === 0 ? promised - 1 : promised, c.spanish);
      }
      assert.equal(counts(now).new, 0);
    }
  }
});

test('"More now" adds ten words at most and makes room for them today only; a paused list feeds nothing', async () => {
  await start({ listNewPerDay: 1 });
  const now = quietDay();
  updateList('a1', { paused: true });
  assert.equal(feedLists(now), 0);
  assert.throws(() => updateList('a1', { paused: 'yes' }), (e) => e.status === 400);
  updateList('a1', { paused: false });
  feedLists(now);
  assert.equal(moreNow('a1', now).added, 7);        // the list only had seven more
  assert.equal(counts(now).new, 8);
  assert.equal(moreNow('a1', now).added, 0);
  assert.equal(counts(now + DAY).new, 1);
});

test('with two lists going, new words come from both in turn', async () => {
  await start({ listNewPerDay: 4 });
  await fetchList('a2', { get });
  feedLists(quietDay());
  assert.deepEqual(listCards().sort(), ['comer', 'de', 'la ciudad', 'viajar']);
});

test('a review of a word that still has a new card does not make the list send a word in its place', async () => {
  await start({ listNewPerDay: 2 });
  const now = quietDay(), next = now + DAY;
  feedLists(now);
  studyAll(now);
  const card = db.prepare('SELECT id FROM cards WHERE note_id = ? AND state = 2').get(idOf('de')).id;
  db.prepare('UPDATE cards SET due = ? WHERE id = ?').run(next, card);
  answer(card, 3, { now: next });                   // the other card of "de" is now held for the day
  assert.equal(counts(next).new, 1);
  assert.equal(feedLists(next), 0);
});

// ---------- the check ----------
test('the check asks about words in your cards in any form and their relatives; the rest arrive as new cards', async () => {
  await start({}, { placement: true, own: ['comemos manzanas', 'la perrera'] });
  const now = quietDay();
  const first = checkWords('a1');
  assert.deepEqual(first.words.map((x) => x.spanish), ['comer', 'la manzana', 'el perro']); // two in a card, then a relative
  assert.deepEqual([first.left, first.restLeft, first.rest], [3, 5, false]);
  const rest = checkWords('a1', { rest: true, limit: 2 });
  assert.deepEqual([rest.words.map((x) => x.spanish), rest.left], [['de', 'la uva'], 5]);
  // the feed and "More now" hand out only the words the check does not ask about
  assert.equal(feedLists(now), 5);
  assert.equal(moreNow('a1', now).added, 0);
  assert.deepEqual([state().toCheck, state().assumedNew], [3, 0]);
  updateList('a1', { placement: false });           // switched off, the words it held back are handed out too
  assert.equal(moreNow('a1', now).added, 3);
});

test('what you have met is judged afresh when the check is switched on, and unstudied list cards say nothing', async () => {
  await start({}, { placement: true });
  assert.deepEqual([state().toCheck, state().assumedNew], [0, 8]); // an empty deck: nothing to ask
  setSettings({ listNewPerDay: 2 });
  feedLists(quietDay());                            // de, comer
  createNote({ spanish: 'una uva verde', english: 'a green grape' });
  assert.equal(state().toCheck, 0, 'the questions do not shift by themselves');
  updateList('a1', { placement: true });
  assert.deepEqual(checkWords('a1').words.map((x) => x.spanish), ['la uva']);
});

test('with listening cards on, a list word has three cards: in the estimate and for a word you knew', async () => {
  await start({ listNewPerDay: 2 }, { placement: true });
  const now = quietDay(), days = () => Math.round((state('a1', now).finish - now) / DAY), before = days();
  setSettings({ listening: true });
  assert.equal(days(), before * 1.5);
  const { noteId } = judgeWord('a1', 'de', true, now, db, { rest: true });
  assert.deepEqual(getNote(noteId).cards.map((c) => [c.direction, Math.round((c.due - now) / DAY)]), [['es2en', 21], ['en2es', 24], ['listen', 27]]);
});

test('a word you knew comes back in about three weeks, one you did not is a new card, and deleting the card undoes it', async () => {
  await start({ listNewPerDay: 2 }, { placement: true });
  const now = quietDay();
  const knew = judgeWord('a1', 'de', true, now, db, { rest: true }), not = judgeWord('a1', 'comer', false, now, db, { rest: true });
  assert.equal(not.left, 6);
  assert.deepEqual(getNote(knew.noteId).cards.map((c) => [c.state, Math.round((c.due - now) / DAY)]).sort(), [[2, 21], [2, 24]]);
  assert.ok(getNote(not.noteId).cards.every((c) => c.state === 0));
  assert.throws(() => judgeWord('a1', 'de', true, now), (e) => e.status === 409);
  assert.throws(() => judgeWord('a1', 'zapato', true, now), (e) => e.status === 404);
  assert.throws(() => judgeWord('a1', 'de', 'yes', now), (e) => e.status === 400);
  // weeks later it is an ordinary review: it takes no place of a new card, and "again" sends it to relearning
  const later = now + 21 * DAY + MIN, card = getNote(knew.noteId).cards.find((c) => c.due <= later);
  answer(card.id, 1, { now: later });
  assert.equal(getNote(knew.noteId).cards.find((c) => c.id === card.id).state, 3);
  assert.equal(state('a1', later).started7, 0);
  assert.equal(feedLists(later), 1);                // comer, and one more: both places are still free
  assert.equal(counts(later).new, 2);
  deleteNote(not.noteId);
  assert.equal(checkWords('a1', { rest: true, limit: 1 }).words[0].spanish, 'comer');
});

test('progress: cards, solid words and a finish date', async () => {
  await start({ listNewPerDay: 7 });
  const now = quietDay(), { noteId } = judgeWord('a1', 'de', true, now);
  assert.deepEqual([state().cards, state().solid, state().waiting], [1, 0, 7]); // claimed, not yet shown: not solid
  for (const c of getNote(noteId).cards) answer(c.id, 3, { now: c.due });
  const s = state('a1', now + 30 * DAY);
  assert.equal(s.solid, 1);
  assert.equal(Math.round((s.finish - now) / DAY), 32); // 7 waiting words x 2 cards at 7 a day = 2 days
  updateList('a1', { paused: true });
  assert.equal(state().finish, null);
});

// ---------- tags, removing, suggestions ----------
test('the tag of a list can be renamed but not deleted; removing the list keeps its cards and frees the tag', async () => {
  const { listTags, renameTag, deleteTag } = await import('../lib/tags.js');
  await start({ listNewPerDay: 2 });
  feedLists(quietDay());
  const tag = listTags().find((t) => t.name === 'A1').id;
  assert.throws(() => deleteTag(tag), (e) => e.status === 409 && /word list A1/.test(e.message));
  renameTag(tag, 'beginner');
  assert.equal(state().tag, 'beginner');
  assert.throws(() => deleteTag(tag), (e) => e.status === 409);
  moreNow('a1', quietDay());
  assert.ok(getNote(idOf('el perro')).tags.includes('beginner'), 'new cards get it under its new name');
  removeList('a1');
  assert.equal(state(), null);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM list_words').get().n, 0);
  assert.equal(listCards().length, 8);
  deleteTag(tag);
  assert.deepEqual(getNote(idOf('de')).tags, []);
});

test('suggestions leave out list words, and the AI is told the list by name instead of being sent its unstudied cards', async () => {
  const { offlineSuggestions, pasteSuggestions, suggestionPrompt } = await import('../lib/suggest.js');
  await start({ listNewPerDay: 2 }, { own: ['la mesa'] });
  createNote({ spanish: 'viajero', english: 'traveller' });
  const has = (word) => offlineSuggestions(4000).some((s) => s.spanish === word);
  assert.equal(has('la ciudad'), true);
  await fetchList('a2', { get });
  assert.equal(has('la ciudad'), false);
  assert.equal(pasteSuggestions('[{"spanish":"viajar","english":"to travel"},{"spanish":"la uva","english":"grape"},{"spanish":"el zapato","english":"shoe"}]').added, 1);
  const now = quietDay();
  feedLists(now);
  assert.equal(listCards().length, 2);
  assert.match(suggestionPrompt(), /every word in them: A1, A2\./);
  assert.doesNotMatch(suggestionPrompt(), /"de"/);
  answer(getNote(idOf('de')).cards[0].id, 3, { now });
  assert.match(suggestionPrompt(), /"de"/, 'a list card you study may be sent');
  removeList('a1'); removeList('a2');
  assert.doesNotMatch(suggestionPrompt(), /ready-made/);
});

// ---------- when the source changes ----------
// The source as the tests play it: it holds one version of the file at a time, and answers "unchanged"
// when asked with that version's fingerprint, exactly as the real server does.
function source(entries, etag) {
  const s = { asked: [], set(e, t) { s.file = zip(e); s.etag = t; } };
  s.set(entries, etag);
  s.get = async (url, known = '') => { s.asked.push(known); return known === s.etag ? { unchanged: true } : { file: s.file, etag: s.etag }; };
  return s;
}
const change = (patches, more = []) => [...ENTRIES.filter((e) => patches[e.spanishText] !== null).map((e) => ({ ...e, englishText: patches[e.spanishText] ?? e.englishText })), ...more];
const HOUR = 60 * MIN;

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
  assert.match(state().checkProblem, /could not be reached/);
  const error = console.error; console.error = () => {};
  try { await checkLists({ get: async () => ({ file: Buffer.from('<html>'), etag: '"x"' }), force: true }); } finally { console.error = error; }
  assert.match(state().checkProblem, /no longer answers with a word list/);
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

// ---------- over HTTP ----------
test('the routes: lists, the check, a change, and a failing top-up that does not take the pages down', () => withServer(async ({ base }) => {
  const ask = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const forge = source(ENTRIES, '"v1"');
  assert.deepEqual((await ask('GET', '/api/lists')).lists.map((l) => [l.id, l.licence, l.fetched]), ['a1', 'a2', 'b1', 'b2'].map((id) => [id, 'CC BY-SA 4.0', null]));
  await start({ listNewPerDay: 3 });
  assert.equal((await ask('GET', '/api/state')).counts.new, 3, 'opening the app turns today\'s words into cards');
  assert.equal((await ask('POST', '/api/lists/a1/check', { spanish: 'el queso', knew: true, rest: true })).status, 200);
  assert.equal((await ask('GET', '/api/lists/a1/check?rest=1')).left, 4);
  assert.equal((await ask('PUT', '/api/lists/a1', { paused: true })).paused, true);
  assert.equal((await ask('POST', '/api/lists/a1/more')).added, 4);
  assert.equal((await ask('GET', '/api/lists/b1/check')).status, 404);
  forge.set(change({ manzana: 'pomme' }), '"v2"');
  await checkLists({ get: forge.get, force: true });
  assert.equal((await ask('GET', '/api/state')).listUpdates, 1);
  assert.equal((await ask('GET', '/api/lists/waiting')).listUpdates, 1);
  assert.equal((await ask('GET', '/api/lists/a1/update')).update.items.length, 1);
  assert.equal((await ask('POST', '/api/lists/a1/update')).applied, 1);
  assert.equal((await ask('POST', '/api/lists/a1/update')).status, 409);
  assert.equal((await ask('GET', '/api/lists/a1/changes')).changes.length, 1);
  assert.equal((await ask('DELETE', '/api/lists/a1')).ok, true);

  // a list word the database refuses to make a card of
  await start({ listNewPerDay: 20 });
  db.exec("CREATE TRIGGER refuse BEFORE INSERT ON notes WHEN NEW.source = 'list' BEGIN SELECT RAISE(ABORT, 'refused'); END; DELETE FROM notes");
  const error = console.error, printed = []; console.error = (...a) => printed.push(a);
  try {
    for (const path of ['/api/state', '/api/review/next', '/api/review/counts', '/api/lists']) assert.equal((await ask('GET', path)).status, 200, path);
    assert.match((await ask('GET', '/api/review/next')).listProblem, /could not be added.*refused/);
    assert.ok(printed.length);
  } finally { console.error = error; db.exec('DROP TRIGGER refuse'); }
  assert.equal((await ask('GET', '/api/lists')).problem, null, 'once the cause is gone, so is the message');
}));
