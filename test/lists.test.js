// The word lists you have (lib/wordlists.js): fetching one or adding one from a link, the daily feed,
// "More now", the check, and the two daily limits on new cards (lib/scheduler.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DAY, MIN, quietDay, withServer, zipOf } from './helpers.js'; // first: it points the app at a throwaway data folder
import { fails, ENTRIES, WORDS, get, state, listCards, idOf, start, studyAll, source, change, PUBLIC, internet, file, moved, LINK, LINK_FILE, LINK_WORDS, HEAD, play, long, count, listed, card, tagsOf, add, poster, OTHER } from './list-helpers.js';
import { openDb, backupFile, getSettings, setSettings, migrate, MIGRATIONS } from '../lib/db.js';
import { createNote, deleteNote, getNote, updateNote } from '../lib/notes.js';
import { nextCard, answer, counts } from '../lib/scheduler.js';
import { uploadBackup } from '../lib/backup.js';
import { playNetwork } from '../lib/link.js';
import { fetchList, removeList, updateList, feedLists, moreNow, checkWords, judgeWord, previewLink, addLink } from '../lib/wordlists.js';
import { checkLists, listUpdate, applyListUpdate } from '../lib/list-updates.js';

const db = openDb();
const FILE = LINK_FILE; // the sample file of a list from a link (list-helpers.js)

// ---------- fetching a ready-made list ----------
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

// ---------- adding a list from a link ----------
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
  // a line with a field too many reaches the preview, which says so above the words
  const crowded = await previewLink(LINK, { getLink: play(HEAD + 'el pan,bread\nechar,to throw, to pour\n') }, db);
  assert.deepEqual([seen.extra.count, crowded.extra], [0, { count: 1, rows: [3], separator: ',' }]);
  assert.deepEqual(seen.counts, { rows: 8, words: 5, twice: 2, bad: 1, guessed: 1, have: 1 });
  assert.deepEqual(seen.sample.map((w) => [w.spanish, w.have, w.guessed]), LINK_WORDS.map((w) => [w, w === 'la uva', w === 'el perro']));
  assert.deepEqual([seen.guesses.length, seen.notUsed.length, seen.columns.spanish], [1, 3, 'Palabra']);
  assert.equal(count('word_lists'), 0);
  const nameOf = async (url) => (await previewLink(url, { trust: true, getLink: play() }, db)).name;
  assert.equal(await nameOf('https://lists.example/100%.csv'), '100%'); // a stray % is no reason to fail
  assert.equal(await nameOf('https://lists.example/pub?output=csv'), 'My list');
  await fails(() => previewLink('http://lists.example/w.csv', { getLink: never }, db), 400, /https/);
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
  assert.deepEqual(listCards(), LINK_WORDS.slice(1));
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

test('two lists given the same name at the same moment: one is refused', async () => {
  const slow = async () => { await new Promise((r) => setTimeout(r, 20)); return { text: FILE }; };
  const both = await Promise.allSettled(['one', 'two'].map((n) => addLink(`https://lists.example/${n}.csv`, { name: 'Same', trust: true, getLink: slow }, db)));
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(count('word_lists'), 1);
});

// ---------- two lists with the same word ----------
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

test('a list’s tag is its own: a ready-made list does not join a tag of yours or another list’s, and no tag can be renamed into a list’s', async () => {
  const { listTags, renameTag } = await import('../lib/tags.js');
  const tagId = (name) => listTags().find((t) => t.name === name).id;
  // a tag of yours called A1, on a card that is not a word of the list: the list would mix its cards in with yours
  const mine = createNote({ spanish: 'la casa', english: 'house', tags: ['A1'] });
  await fails(() => fetchList('a1', { get }), 409, /^You already use the tag “A1” for other cards\. Rename that tag on the Cards page, then add this list\.$/);
  assert.equal(state(), null, 'nothing was stored');
  renameTag(tagId('A1'), 'home');
  createNote({ spanish: 'perro', english: 'dog', tags: ['A1'] }); // a word of the list: its card would carry the tag anyway
  await fetchList('a1', { get });
  assert.deepEqual([state().tag, getNote(mine).tags], ['A1', ['home']]);
  // the tag of A1 renamed to A2, then the list A2 added: two lists would share one tag
  renameTag(tagId('A1'), 'A2');
  await fails(() => fetchList('a2', { get }), 409, /^The word list A1 already uses the tag “A2”\. Rename that tag on the Cards page, then add this list\.$/);
  assert.equal(state('a2'), null);
  renameTag(tagId('A2'), 'A1');
  await fetchList('a2', { get });
  assert.deepEqual([state().tag, state('a2').tag], ['A1', 'A2']);
  // a tag of yours renamed to the name of a list that has made no card yet, so that its tag does not exist so far
  await add(HEAD + 'la fresa,strawberry\n');
  assert.equal(listTags().some((t) => t.name === 'Class'), false);
  assert.throws(() => renameTag(tagId('home'), 'class'), (e) => e.status === 409 && e.message === 'The word list Class uses that name for its cards. Choose another name.');
  assert.throws(() => renameTag(tagId('home'), 'a2'), (e) => e.status === 409);
  // a list's own tag can still be renamed, also to the same name in other capitals
  assert.equal(renameTag(tagId('A1'), 'a1').name, 'a1');
  assert.equal(state().tag, 'a1');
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

// ---------- through the server ----------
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
