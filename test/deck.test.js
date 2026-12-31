// A walk through the basic life of one card, and the index of the deck that lookups share.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withNotes } from './helpers.js'; // first: it points the app at a throwaway data folder
import { breakdown, deckIndex } from '../lib/breakdown.js';
import { createNote, deleteNote, getNote, updateNote } from '../lib/notes.js';
import { nextCard, answer, undo, counts } from '../lib/scheduler.js';
import { offlineSuggestions } from '../lib/suggest.js';
import { openDb, tx } from '../lib/db.js';
import { stats } from '../lib/stats.js';

test('creating a card, answering it and undoing', () => {
  const id = createNote({ spanish: 'cansado', english: 'tired' });
  assert.equal(getNote(id).cards.length, 2);
  assert.throws(() => createNote({ spanish: 'Cansado', english: 'x' }), /already have this card/);
  assert.throws(() => createNote({ spanish: '123!', english: 'x' }), /some Spanish/);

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

test('breakdown marks, offline suggestions and stats follow the deck', () => withNotes([['cansado', 'tired']], () => {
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
}));

test('the deck index is kept while nothing changes, and is never out of date', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const path = await import('node:path');
  const db = openDb(), has = (word) => deckIndex(db).byLemma.has(word);
  const id = createNote({ spanish: 'el gato', english: 'cat' });
  const first = deckIndex(db);
  assert.equal(deckIndex(db), first, 'the very same object: it was not built again');
  // every way a card can change
  updateNote(id, { spanish: 'el perro' });
  assert.deepEqual([has('gato'), has('perro')], [false, true]);
  deleteNote(id);
  assert.equal(has('perro'), false);
  createNote({ spanish: 'la rana', english: 'frog' });
  assert.equal(has('rana'), true);
  // … also by another program: a second connection to the same file
  const other = new DatabaseSync(path.join(process.env.SPANISH_DATA_DIR, 'user.db'));
  other.exec("INSERT INTO notes(spanish, card_key, created_at) VALUES('el pez', 'el pez', 0)");
  other.close();
  assert.equal(has('pez'), true);
  // … and a change that is taken back leaves nothing behind
  assert.throws(() => tx(db, () => { createNote({ spanish: 'la vaca', english: 'cow' }); assert.equal(has('vaca'), true); throw new Error('stop'); }), /stop/);
  assert.equal(has('vaca'), false);
  db.exec('DELETE FROM notes');
  assert.equal(has('rana'), false);
});
