// Tags (lib/tags.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MIN } from './helpers.js'; // first: it points the app at a throwaway data folder
import { createNote, getNote } from '../lib/notes.js';
import { nextCard, answer, counts } from '../lib/scheduler.js';
import { stats } from '../lib/stats.js';

test('tags: many per card, case-insensitive, review can be narrowed to one tag', async () => {
  const { openDb } = await import('../lib/db.js');
  const { listTags, renameTag, deleteTag } = await import('../lib/tags.js');
  const { updateNote, listNotes, deleteNote } = await import('../lib/notes.js');
  const db = openDb();
  const red = createNote({ spanish: 'rojo', english: 'red', tags: ['Colours', 'top 100', 'colours '] });
  const blue = createNote({ spanish: 'azul', english: 'blue', tags: ['colours'] });
  assert.deepEqual(getNote(red).tags, ['Colours', 'top 100']); // duplicate differing only in case was merged
  const tag = (name) => listTags().find((t) => t.name.toLowerCase() === name);
  assert.equal(tag('colours').count, 2);
  assert.deepEqual(listNotes('', tag('colours').id).map((n) => n.spanish).sort(), ['rojo', 'azul'].sort());
  assert.deepEqual(listNotes('', tag('top 100').id).map((n) => n.spanish), ['rojo']);

  // scoped review only offers cards with the tag, and totals are per scope
  const far = Date.now() + 400 * DAY; // a new study day, so today's new-card limit is untouched
  const t100 = tag('top 100').id;
  assert.equal(counts(far, db, t100).newTotal, 2); // rojo in both directions
  assert.equal(nextCard(far, db, t100).spanish, 'rojo');
  assert.ok(counts(far, db).newTotal > 2);

  updateNote(red, { english: 'red (colour)' });           // no tags in the request: tags untouched
  assert.deepEqual(getNote(red).tags, ['Colours', 'top 100']);
  updateNote(red, { tags: ['colours'] });                 // "top 100" loses its last card and disappears
  assert.equal(tag('top 100'), undefined);
  assert.throws(() => renameTag(tag('colours').id, ''), /needs a name/);
  renameTag(tag('colours').id, 'colors');
  assert.deepEqual(getNote(blue).tags, ['colors']);
  deleteTag(tag('colors').id);
  assert.deepEqual(getNote(blue).tags, []);               // the card survives, the label is gone
  deleteNote(red); deleteNote(blue);
});

test('tags: stats per tag, and a waiting suggestion follows a tag rename', async () => {
  const { openDb } = await import('../lib/db.js');
  const { listTags, renameTag, deleteTag } = await import('../lib/tags.js');
  const { deleteNote } = await import('../lib/notes.js');
  const db = openDb();
  const a = createNote({ spanish: 'amarillo', english: 'yellow', tags: ['hues'] });
  const b = createNote({ spanish: 'verde', english: 'green', tags: ['hues'] });
  const card = db.prepare("SELECT id FROM cards WHERE note_id = ? AND direction = 'es2en'").get(a).id;
  const t0 = Date.now();
  answer(card, 3, { now: t0 }); answer(card, 1, { now: t0 + 20 * MIN });
  const row = stats(t0 + 21 * MIN).tags.find((t) => t.name === 'hues');
  assert.deepEqual([row.notes, row.new, row.learning, row.attempts, row.recall], [2, 3, 1, 2, 0.5]);

  const id = listTags().find((t) => t.name === 'hues').id;
  db.prepare("INSERT INTO suggestions(spanish, source, tag, created_at) VALUES('morado', 'ai', 'hues', 0)").run();
  renameTag(id, 'colour words');
  assert.equal(db.prepare("SELECT tag FROM suggestions WHERE spanish = 'morado'").get().tag, 'colour words');
  deleteTag(id);
  assert.equal(db.prepare("SELECT tag FROM suggestions WHERE spanish = 'morado'").get().tag, '');
  db.prepare("DELETE FROM suggestions WHERE spanish = 'morado'").run(); deleteNote(a); deleteNote(b);
});

test('stats count only the directions you study', async () => {
  const { openDb, setSettings, getSettings } = await import('../lib/db.js');
  const { deleteNote } = await import('../lib/notes.js');
  const db = openDb(), before = getSettings(db).directions;
  const id = createNote({ spanish: 'la ventana', english: 'window', tags: ['dir-test'] });
  const now = Date.now();
  try {
    answer(db.prepare("SELECT id FROM cards WHERE note_id = ? AND direction = 'en2es'").get(id).id, 4, { now }); // due again in some days
    const later = now + 30 * DAY, row = (s) => s.tags.find((t) => t.name === 'dir-test');
    const both = stats(later);
    assert.deepEqual([row(both).new, row(both).due, both.forecast[0].due, both.totals.review], [1, 1, 1, 1]);
    setSettings({ directions: 'es2en' });
    const one = stats(later);
    assert.deepEqual([row(one).new, row(one).due, one.forecast[0].due, one.totals.review], [1, 0, 0, 0]); // Review will never offer it
    assert.deepEqual([one.totals.reviews, row(one).attempts], [1, 1], 'what you did stays counted');
  } finally { setSettings({ directions: before }); deleteNote(id); }
});
