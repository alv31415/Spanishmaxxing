// "How this sentence works": the offline patterns, and each word's role from the AI.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withNotes } from './helpers.js'; // first: it points the app at a throwaway data folder
import { sentenceNotes } from '../lib/grammar.js';
import { breakdown } from '../lib/breakdown.js';
import { autoEnglish } from '../lib/dictionary.js';
import { applyRoles } from '../public/shared/tree-roles.js';

const patterns = async (text) => (await sentenceNotes(text, { ai: false })).patterns.map((p) => p.pattern);

test('offline: common patterns are recognised, the most important first', async () => {
  const first = {
    'Me gusta el café': /^me, te, le… \+ gusta/, 'Me duele la cabeza': /gusta/, 'Me cae bien': /caer \+ bien/, 'Te echo de menos': /^echar de menos/,
    'Se me ha olvidado': /^se \+ me/, 'Se lo dije': /^se \+ lo/, 'Quiero que vengas': /que \+ subjunctive/, 'Que tengas un buen día': /on its own/,
    'Cuando llegues, llámame': /^cuando/, 'No me lo digas': /^no \+ subjunctive/, 'Si tuviera dinero, viajaría': /^si \+ past/,
    'Llevo dos años viviendo aquí': /^llevar \+ time/, 'Hace dos años': /^hace \+ time/, '¿Cuánto tiempo hace que vives aquí?': /^hace \+ time/,
    'Hace buen tiempo': /weather/, 'Hace mucho frío': /weather/, 'Tengo que irme': /^tener que/, 'Tengo hambre': /^tener \+ hambre/,
    'Hay que comer': /^hay que/, 'Voy a comer': /^ir a/, 'No veo nada': /^no \+ verb \+ nada/, 'Veo a mi hermana': /a \+ person/, 'Se vende piso': /^se \+ verb/,
  };
  for (const [sentence, expected] of Object.entries(first)) assert.match((await patterns(sentence))[0] ?? '(none)', expected, sentence);
  assert.ok((await patterns('He dejado de fumar')).includes('dejar de + infinitive'));
});

test('offline: nothing is claimed where no pattern fits', async () => {
  for (const text of ['El coche es rojo', 'Voy a la playa', 'Creo que sí', 'Cuando llego a casa, como', 'Dice que viene mañana', 'Hasta luego', 'Es la hora de comer']) {
    assert.deepEqual(await patterns(text), [], text);
  }
  for (const word of ['hambre', 'la mañana']) assert.equal((await sentenceNotes(word, { ai: false })).source, 'none');
  await assert.rejects(sentenceNotes('123'), { status: 400 });
});

test('with an AI: roles are matched to the words of the tree, and a failure falls back to the offline notes', () =>
  withNotes([['Tengo que irme.', 'I have to go']], async () => {
    const text = 'Tengo que irme', tree = breakdown(text), words = tree.children.map((n) => n.text);
    let asked;
    const reply = (w) => ({ ok: true, data: { words: w.map((t) => ({ text: t, role: `job of ${t}` })), patterns: [{ pattern: 'tener que + infinitive', note: 'To have to.' }, { pattern: '', note: 'dropped' }] } });
    const notes = await sentenceNotes(text, { ask: async (q) => { asked = q; return reply(q.words); } });
    assert.deepEqual(asked, { sentence: text, english: 'I have to go', words });
    assert.deepEqual([notes.source, notes.words.length, notes.patterns.length], ['ai', 3, 1]);
    assert.equal(applyRoles(tree, notes.words), true);
    assert.equal(tree.children[1].gloss, 'job of que');
    assert.equal(applyRoles(breakdown(text), notes.words.slice(1)), false);

    // sentences to try: cleaned, at most three, and marked when one is a card already (whatever its punctuation)
    assert.deepEqual(notes.reuse, []); // an answer without them, like those saved before they existed
    const tryIt = [{ spanish: ' tengo que irme ', english: 'I have to go' }, { spanish: 'Tienes que comer.', english: ' You have to eat. ' }, { spanish: '…', english: 'no words' }, { spanish: 'Tengo que dormir', english: '' }];
    const withReuse = await sentenceNotes(text, { ask: async (q) => { const r = reply(q.words); r.data.reuse = tryIt; return r; } });
    assert.deepEqual(withReuse.reuse.map((e) => [e.spanish, e.english, e.noteId !== null]), [['tengo que irme', 'I have to go', true], ['Tienes que comer.', 'You have to eat.', false]]);

    const other = await sentenceNotes(text, { ask: async () => reply(['Tengo que', 'irme']) });
    assert.deepEqual([other.source, other.words, other.patterns.length], ['ai', [], 1], 'cut differently: only its patterns are used');
    const failed = await sentenceNotes(text, { ask: async () => ({ ok: false, reason: 'No credits.' }) });
    assert.deepEqual([failed.source, failed.aiError, failed.patterns[0].pattern], ['dictionary', 'No credits.', 'tener que + infinitive']);
  }));

test('small words are translated, and a statement comes before a command', () => {
  const [me, gusta] = breakdown('Me gusta').children;
  assert.match(me.gloss, /^me, to me/);
  assert.match(gusta.children[0].role, /^third-person singular present/);
  assert.match(breakdown('Me cae bien').children[2].gloss, /^well/);
  assert.equal(autoEnglish('hay').english, 'there is, there are');
});
