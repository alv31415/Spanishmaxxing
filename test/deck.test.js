// A walk through the basic life of one card. These two tests share a deck: the second relies on the card the first creates.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { breakdown } from '../lib/breakdown.js';
import { createNote, getNote } from '../lib/notes.js';
import { nextCard, answer, undo, counts } from '../lib/scheduler.js';
import { offlineSuggestions } from '../lib/suggest.js';
import { stats } from '../lib/stats.js';

test('creating a card, answering it and undoing', () => {
  const id = createNote({ spanish: 'cansado', english: 'tired' });
  assert.equal(getNote(id).cards.length, 2);
  assert.throws(() => createNote({ spanish: 'Cansado', english: 'x' }), /already exists/);
  assert.throws(() => createNote({ spanish: '123!', english: 'x' }), /Spanish word/);

  const card = nextCard();
  assert.equal(card.spanish, 'cansado');
  assert.deepEqual(Object.keys(card.intervals), ['1', '2', '3', '4']);
  answer(card.id, 3);
  assert.equal(counts().doneToday, 1);
  // the other direction of the same note is held back for the rest of the day
  assert.equal(nextCard().id, card.id, 'only the learning card is offered, not its sibling');
  assert.equal(undo(), card.id);
  assert.equal(counts().doneToday, 0);
  assert.equal(getNote(id).cards.find((c) => c.id === card.id).state, 0);
});

test('breakdown marks, offline suggestions and stats follow the deck', () => {
  const [estoy, cansada, hoy] = breakdown('Estoy cansada hoy').children;
  assert.deepEqual([estoy.seen, cansada.seen, hoy.seen], [0, 1, 0], 'cansada is a form of a word you have');
  assert.equal(estoy.children[0].text, 'estar');

  const ideas = offlineSuggestions(30);
  assert.ok(ideas.some((s) => s.spanish === 'descansar' && s.related_to === 'cansado'), 'a relative of a word you have');
  assert.ok(!ideas.some((s) => s.spanish === 'casado'), 'not a lookalike of a word still being learned');
  assert.ok(ideas.every((s) => s.english && s.reason));

  const st = stats();
  assert.equal(st.totals.notes, 1);
  assert.deepEqual(st.stress.find((s) => s.key === 'llana').words, ['cansado']);
});
