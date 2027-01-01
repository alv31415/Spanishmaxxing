// Cards (lib/notes.js): creating, editing, duplicates, searching, and what the rest of the app treats as "already have".
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withNotes } from './helpers.js'; // first: it points the app at a throwaway data folder
import { createNote, getNote, updateNote, listNotes, deleteNote } from '../lib/notes.js';
import { openDb, setSettings, getSettings } from '../lib/db.js';
import { previewFile } from '../lib/cardfile.js';
import { checkTyped } from '../public/shared/spanish.js';

test('the example deck is added once, and shows every kind of stress it promises', async () => {
  const { addStarterDeck, STARTER } = await import('../lib/starter.js');
  assert.equal(addStarterDeck().added, STARTER.length);
  assert.equal(addStarterDeck().added, 0); // second call skips everything
  openDb().exec('DELETE FROM notes');
});

test('capitals and punctuation do not make a new card; accents and articles do', async () => {
  await withNotes([['¿Qué tal?', 'how are you'], ['si', 'if'], ['el cura', 'priest']], ({ ids }) => {
    for (const twin of ['qué tal', '¡QUÉ TAL!', ' Qué   tal? ']) assert.throws(() => createNote({ spanish: twin }), (e) => e.status === 409 && e.noteId === ids[0], twin);
    const more = [createNote({ spanish: 'sí', english: 'yes' }), createNote({ spanish: 'la cura', english: 'cure' })];
    more.forEach((id) => deleteNote(id));
    assert.equal(updateNote(ids[1], { spanish: '  Si… ' }).spanish, 'Si…'); // changing only its own punctuation is allowed
    assert.throws(() => updateNote(ids[1], { spanish: 'El cura' }), (e) => e.status === 409 && e.noteId === ids[2]);
    assert.equal(getNote(ids[1]).spanish, 'Si…');
  });
});

test('numbers are part of a card; capitals and punctuation around them are not', async () => {
  const { cardKey, bareWord } = await import('../public/shared/spanish.js');
  assert.deepEqual(['Tengo 3 gatos.', 'tengo 5 gatos', 'tengo gatos', 'el 3D', 'El 4d!', 'Me llamo Tom', '123', ''].map(cardKey),
    ['tengo 3 gatos', 'tengo 5 gatos', 'tengo gatos', 'el 3d', 'el 4d', 'me llamo tom', '', '']);
  assert.equal(bareWord('el 3D'), '3d', 'the word without its article is the same word as in the key');
  await withNotes([['tengo 3 gatos', 'I have 3 cats'], ['el 3D', '3D']], async ({ ids }) => {
    // before, each of these was refused as "You already have this card."
    const five = createNote({ spanish: 'tengo 5 gatos', english: 'I have 5 cats' }), none = createNote({ spanish: 'tengo gatos', english: 'I have cats' }), four = createNote({ spanish: 'el 4D', english: '4D' });
    assert.equal(new Set([...ids, five, none, four]).size, 5);
    // the same card written another way is still the same card
    for (const twin of ['¡Tengo 3 gatos!', 'TENGO 3 GATOS', 'el 3d.']) assert.throws(() => createNote({ spanish: twin }), (e) => e.status === 409, twin);
    // and a typed answer: the number is part of it, in the verdict and in the marks
    const { compareTyped } = await import('../public/shared/typed-marks.js');
    const cats = { spanish: 'Tengo 3 gatos.', english: 'I have 3 cats' };
    assert.deepEqual(['tengo 3 gatos', 'tengo 5 gatos', 'tengo gatos'].map((typed) => checkTyped(typed, cats)), ['ok', 'no', 'no']);
    assert.deepEqual(compareTyped('tengo 5 gatos', cats).filter((p) => p.mark === 'wrong').map((p) => p.text), ['5'], 'before, every piece of this was marked right');
    assert.ok(compareTyped('tengo gatos', cats).some((p) => p.mark === 'missing'));
  });
});

test('wrong kinds of values are refused and nothing is stored', async () => {
  const { dismissSuggestion } = await import('../lib/suggest.js');
  const db = openDb(), bad = (fn, label) => assert.throws(fn, (e) => e.status === 400, label);
  const before = db.prepare('SELECT COUNT(*) n FROM notes').get().n;
  for (const body of [{ spanish: 'tipo', english: 5 }, { spanish: 'tipo', notes: {} }, { spanish: 5 }, { spanish: '¿?' }, null, 'x']) bad(() => createNote(body), JSON.stringify(body));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notes').get().n, before);
  await withNotes([['tipo', 'type']], ({ ids }) => {
    for (const patch of [{ english: {} }, { notes: [] }, null]) bad(() => updateNote(ids[0], patch), JSON.stringify(patch));
    const emptied = updateNote(ids[0], { english: ' ' }); // filled in again, never stored blank
    assert.ok(emptied.english);
    assert.equal(emptied.needs_check, 1);
  });
  for (const junk of [undefined, null, 5, '', '123']) bad(() => dismissSuggestion(junk), String(junk));
  const settings = getSettings();
  assert.deepEqual(setSettings({ toString: 1, constructor: 2, __proto__: 4 }), settings); // names every object inherits are not settings
});

test('search ignores accents and capitals, in both languages', async () => {
  await withNotes([['mañana', 'tomorrow'], ['el árbol', 'tree']], () => {
    const found = (q) => listNotes(q).map((n) => n.spanish);
    for (const q of ['manana', 'MAÑANA', 'mañ', 'tomor']) assert.deepEqual(found(q), ['mañana'], q);
    assert.deepEqual(found('arbol'), ['el árbol']);
    assert.deepEqual(found('zzz'), []);
    assert.equal(found('').length, 2);
  });
});

test("The AI's ideas skip what you have, and adding one settles it", async () => {
  const { aiSuggestions, storedSuggestions, dismissSuggestion } = await import('../lib/suggest.js');
  const idea = (spanish) => ({ spanish, english: 'x', relation: 'set', related_to: 'el gato', reason: 'r' });
  await withNotes([['el gato', 'cat']], async () => {
    const res = await aiSuggestions({ ask: async () => ({ ok: true, data: { suggestions: ['Gato', 'el perro', 'el perro', 'el pez', '!!'].map(idea) } }) });
    assert.deepEqual(res, { ok: true, added: 2 });
    const id = createNote({ spanish: 'El perro.', english: 'dog' });
    assert.deepEqual(storedSuggestions().map((s) => s.spanish), ['el pez']);
    dismissSuggestion('el pez');
    assert.deepEqual(storedSuggestions(), []);
    deleteNote(id);
  });
});

test('invisible characters copied from a web page do not get into a card, its key, its tags or an answer', async () => {
  const db = openDb();
  for (const c of ['\u200B', '\u00AD', '\u2060', '\uFEFF', '\u200E', '\u0007']) { // zero-width space, soft hyphen, word joiner, byte order mark, left-to-right mark, a control character
    const id = createNote({ spanish: `el ga${c}to${c}`, english: `c${c}at`, tags: [`ani${c}mals`] });
    const note = getNote(id);
    assert.deepEqual([note.spanish, note.card_key, note.english, note.tags], ['el gato', 'el gato', 'cat', ['animals']]);
    assert.throws(() => createNote({ spanish: `el g${c}ato` }), (e) => e.status === 409);
    assert.deepEqual(previewFile(`Span${c}ish,English\nel g${c}ato,cat\npe${c}rro,dog`, db).sample.map((r) => [r.spanish, r.status]), [['el gato', 'have'], ['perro', 'new']]);
    assert.equal(checkTyped(`el ga${c}to`, note), 'ok');
    assert.equal(listNotes(`ga${c}to`).length, 1);
    // a card saved this way before the app took them out is put right the next time it is saved
    db.prepare('UPDATE notes SET spanish = ?, card_key = ? WHERE id = ?').run(`el ga${c}to`, 'el ga to', id);
    assert.equal(updateNote(id, { english: 'cat' }).card_key, 'el gato');
    db.exec('DELETE FROM notes');
  }
  // the joiner inside an emoji is one of these characters, and is kept where an emoji may be; a note keeps its lines
  const emoji = '👩\u200D🚀', space = getNote(createNote({ spanish: `la astro\u200Dnauta`, english: `astronaut ${emoji}`, notes: `so\u00ADft\n${emoji}` }));
  assert.deepEqual([space.spanish, space.english, space.notes], ['la astronauta', `astronaut ${emoji}`, `soft\n${emoji}`]);
  assert.equal(previewFile(`Spanish,English\nel cohete,rocket ${emoji}`, db).sample[0].english, `rocket ${emoji}`);
  assert.equal(previewFile(`Spanish,English\nel pe\u200Dz,fish`, db).sample[0].spanish, 'el pez');
  // a text: its preview, its title and its lines
  const { previewText, createText, getText } = await import('../lib/texts.js');
  assert.equal((await previewText({ text: 'Ver\u00ADde que te quiero' })).lines[0].spanish, 'Verde que te quiero');
  const text = getText(createText({ title: 'Po\u200Bema', lines: [{ spanish: 'Ver\u00ADde que te quiero', english: 'gre\u200Ben' }] }).id);
  assert.deepEqual([text.title, text.lines[0].spanish, text.lines[0].english], ['Poema', 'Verde que te quiero', 'green']);
  const accent = getNote(createNote({ spanish: 'man\u0303ana', english: 'tomorrow' })); // ñ written as n + ~
  assert.equal(accent.spanish, 'ma\u00F1ana');
});
