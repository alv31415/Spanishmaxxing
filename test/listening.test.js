// Listening cards: hear the Spanish, type it. A setting that starts off (setListening in lib/db.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, withNotes, quietDay } from './helpers.js'; // first: it points the app at a throwaway data folder
import { nextCard, answer, counts, wordDirections, studiedDirections } from '../lib/scheduler.js';
import { openDb, getSettings, setSettings } from '../lib/db.js';
import { getNote, listNotes, createNote } from '../lib/notes.js';
import { createText } from '../lib/texts.js';
import { stats } from '../lib/stats.js';
import { checkTyped } from '../public/shared/spanish.js';
import { compareTyped } from '../public/shared/typed-marks.js';
import { sameSound } from '../public/shared/letters.js';
import { reviewKeyAction, suggestedGrade } from '../public/shared/review-logic.js';

const directions = (id) => getNote(id).cards.map((c) => c.direction);

test('off to start with: no listening card exists, so nothing can offer or count one', async () => {
  assert.equal(getSettings().listening, false);
  await withNotes([['la mesa', 'table']], ({ ids }) => {
    assert.deepEqual(directions(ids[0]), ['es2en', 'en2es']);
    assert.deepEqual(wordDirections(getSettings()), ['es2en', 'en2es']);
    assert.deepEqual(studiedDirections(getSettings()), ['es2en', 'en2es', 'next']);
  });
  assert.throws(() => setSettings({ listening: 'yes' }), { status: 400 });
});

test('switching it on gives every phrase one listening card, and so does adding a phrase while it is on', async () => {
  await withNotes([['la mesa', 'table']], ({ ids }) => {
    createText({ title: 'Prueba', lines: [{ spanish: 'Verde que te quiero verde', english: 'Green, how I want you green' }] });
    const line = listNotes('verde')[0].id;
    for (let i = 0; i < 2; i++) setSettings({ listening: true }); // twice: still one each
    const later = createNote({ spanish: 'la silla', english: 'chair' });
    assert.deepEqual([ids[0], later, line].map(directions), [['es2en', 'en2es', 'listen'], ['es2en', 'en2es', 'listen'], ['es2en', 'en2es', 'listen', 'next']]);
  });
});

test('switching it off removes the unstudied ones and keeps what a studied one remembers', async () => {
  await withNotes([['la mesa', 'table'], ['el pan', 'bread']], ({ ids, cardOf }) => {
    setSettings({ listening: true });
    const now = quietDay();
    answer(cardOf(ids[0], 'listen').id, 4, { now });
    const memory = cardOf(ids[0], 'listen');
    setSettings({ listening: false });
    assert.deepEqual(ids.map((id) => directions(id).includes('listen')), [true, false]);
    // months later it is long overdue, but it is neither offered nor counted
    const later = now + 200 * DAY;
    assert.equal(nextCard(later).direction, 'es2en');
    assert.deepEqual([counts(later).review, stats(later).forecast[0].due, stats(later).totals.review], [0, 0, 0]);
    setSettings({ listening: true });
    assert.deepEqual(cardOf(ids[0], 'listen'), memory);
    assert.deepEqual([nextCard(later).direction, counts(later).review], ['listen', 1]);
  });
});

test('a listening card comes after the two others of its word, a day apart, and has its own switch', async () => {
  await withNotes([['la mesa', 'table']], () => {
    setSettings({ listening: true });
    const now = quietDay(), met = [];
    for (let day = 0; day < 3; day++) {
      const at = now + day * DAY, card = nextCard(at);
      met.push(card.direction);
      assert.equal(counts(at).new, 1);
      answer(card.id, 4, { now: at });
      assert.equal(counts(at + 1000).new, 0, 'the others of the word wait until tomorrow');
    }
    assert.deepEqual(met, ['es2en', 'en2es', 'listen']);
  });
  await withNotes([['el pan', 'bread']], () => {
    setSettings({ directions: 'en2es' });
    const now = quietDay();
    assert.equal(counts(now).newTotal, 2); // en2es and listen, whatever the directions say
    answer(nextCard(now).id, 4, { now });
    assert.equal(nextCard(now + DAY).direction, 'listen');
  });
});

test('what you typed is checked as Spanish, and another spelling of the same sound is told apart from a mistake', () => {
  const card = { spanish: 'la vaca', english: 'cow' };
  assert.deepEqual(['la vaca', 'el vaca', 'la váca', 'cow'].map((t) => checkTyped(t, card, 'listen')), ['ok', 'article', 'accents', 'no']);
  assert.deepEqual(compareTyped('la baca', card, 'listen'), compareTyped('la baca', card, 'en2es'));
  const same = [['vaca', 'baca'], ['hecho', 'echo'], ['a ver', 'haber'], ['calló', 'cayó'], ['¡Hola!', 'ola'], ['kilo', 'quilo'], ['gente', 'jente'], ['cena', 'zena'], ['si no', 'sino']];
  const other = [['casa', 'caza'], ['pero', 'perro'], ['hablo', 'habló'], ['chico', 'cico'], ['guerra', 'gerra'], ['pingüino', 'pinguino'], ['ano', 'año'], ['', '']];
  for (const [a, b] of same) assert.ok(sameSound(a, b), `${a} / ${b}`);
  for (const [a, b] of other) assert.ok(!sameSound(a, b), `${a} / ${b}`);
  assert.equal(suggestedGrade('sound'), 2);
});

test('on a listening card p plays the sound before the answer shows, and t does nothing', () => {
  assert.deepEqual(reviewKeyAction({ key: 'p' }, { flipped: false, listen: true }), { do: 'speak' });
  assert.equal(reviewKeyAction({ key: 'p' }, { flipped: false }), null);
  assert.equal(reviewKeyAction({ key: 't' }, { flipped: false, listen: true }), null);
});
