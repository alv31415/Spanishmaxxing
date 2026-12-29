// Spanish text (public/shared/): syllables, stress, lookalikes, verb patterns, answer checking.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { syllables, stress, rhyme, checkTyped, bareWord, cardKey } from '../public/shared/spanish.js';
import { letterNotes, textLetterNotes } from '../public/shared/letters.js';
import { likeness, differences } from '../public/shared/similar.js';
import { patternOf, checkForm, regularForms } from '../public/shared/verbs.js';

test('letters that are not said the way they look', () => {
  const show = (w) => letterNotes(w).map((n) => n.letters).join(' | ');
  assert.equal(show('hola'), 'h');
  assert.equal(show('huevo'), 'hue | v');
  assert.equal(show('calle'), 'll');
  assert.equal(show('guitarra'), 'gue, gui | rr');
  assert.equal(show('pingüino'), 'güe, güi');
  assert.equal(show('gente'), 'ge, gi');
  assert.equal(show('zapato'), 'z');
  assert.equal(show('Gracias'), 'ce, ci');
  assert.equal(show('quedado'), 'que, qui | d');
  assert.equal(show('deshonra'), 'h | r');
  for (const w of ['gato', 'mucho', 'casa', 'pero', 'agua', 'pizza', 'hobby', 'whisky', '']) assert.equal(show(w), '', w);
  assert.match(letterNotes('México')[0].how, /like j/);
  assert.equal(show('examen'), '', 'x is ks, as in English');
  assert.deepEqual(textLetterNotes('¡Hola, hijo! Hola').map((n) => [n.letters, n.words]), [['h', ['hola', 'hijo']], ['j', ['hijo']]]);
});

test('words split into syllables', () => {
  for (const word of ['can-sa-do', 'miér-co-les', 'pa-ís', 'bue-no', 'le-er', 'pe-rro', 'ca-lle', 'gue-rra', 'pin-güi-no', 'que-so', 'trans-por-te',
    'ins-ti-tu-to', 'ha-blar', 'bú-ho', 'prohi-bir', 'al-co-hol', 'ma-yo', 'rey', 'muy', 'a-gua', 'ciu-dad', 'pa-ra-no-ia', 'ca-ca-hua-te', 'o-í-do', 'a-e-ro-puer-to',
    'Mé-xi-co', 'es-pa-ñol', 'es-tu-diáis', 'a-ho-ra']) {
    assert.equal(syllables(word.replaceAll('-', '')).join('-'), word);
  }
});

test('the stressed syllable follows the spelling rules', () => {
  const show = (w) => { const s = stress(w); return s.parts.map((p, i) => (i === s.index ? p.toUpperCase() : p)).join('-') + ' ' + s.kind; };
  assert.equal(show('canción'), 'can-CIÓN aguda');
  assert.equal(show('hablar'), 'ha-BLAR aguda');
  assert.equal(show('semana'), 'se-MA-na llana');
  assert.equal(show('examen'), 'e-XA-men llana');
  assert.equal(show('árbol'), 'ÁR-bol llana');
  assert.equal(show('miércoles'), 'MIÉR-co-les esdrujula');
  assert.equal(show('dígamelo'), 'DÍ-ga-me-lo sobresdrujula');
  assert.equal(show('hablo'), 'HA-blo llana');
  assert.equal(show('habló'), 'ha-BLÓ aguda');
  assert.equal(stress('sol').kind, 'mono');
  const adverb = stress('rápidamente');
  assert.deepEqual([adverb.parts[adverb.secondary], adverb.parts[adverb.index]], ['rá', 'men']);
  assert.deepEqual([rhyme('semana'), rhyme('mañana'), rhyme('guerra'), rhyme('niño')], ['ana', 'ana', 'erra', 'iño']);
});

test('lookalikes: accents, swapped letters, one letter apart, rhymes, and nothing else', () => {
  const kind = (a, b) => likeness(a, b)?.kind ?? null;
  assert.equal(kind('si', 'sí'), 'accent');
  assert.equal(kind('año', 'ano'), 'accent');
  assert.equal(kind('cansado', 'casando'), 'swap');
  assert.equal(kind('pero', 'perro'), 'near');
  assert.equal(kind('hambre', 'hombre'), 'near');
  assert.equal(kind('semana', 'mañana'), 'rhyme');
  for (const [a, b] of [['hablar', 'cantar'], ['nación', 'canción'], ['gato', 'perro'], ['sol', 'sal'], ['casa', 'casa'], ['buenos días', 'buenas']]) assert.equal(kind(a, b), null, `${a} / ${b}`);
  assert.deepEqual(differences('hombre', 'hambre'), [['h', false], ['o', true], ['mbre', false]]);
  assert.equal(differences('casando', 'cansado').map(([t]) => t).join(''), 'casando');
});

test('typed answers: what is wrong is named', () => {
  const card = { spanish: 'la canción', english: 'song; tune (informal)' };
  const es = (t) => checkTyped(t, card, 'en2es'), en = (t) => checkTyped(t, card, 'es2en');
  assert.deepEqual(['La canción!', 'la cancion', 'canción', 'el canción', 'la nación', ' '].map(es), ['ok', 'accents', 'article', 'article', 'no', null]);
  assert.deepEqual(['song', 'the song', 'Tune', 'tune, song', 'sing', ''].map(en), ['ok', 'ok', 'ok', 'ok', 'no', null]);
  assert.equal(checkTyped('tired', { spanish: 'x', english: 'to be tired' }, 'es2en'), 'no');
  assert.equal(checkTyped('speak', { spanish: 'x', english: 'to speak; to talk' }, 'es2en'), 'ok');
  assert.deepEqual([bareWord('El gato'), bareWord('gato'), bareWord('la casa roja'), cardKey('¿Qué tal?')], ['gato', 'gato', 'la casa roja', 'qué tal']);
});

test('verbs are sorted into patterns, and spelling changes are not called irregular', async () => {
  const { openDb } = await import('../lib/db.js');
  const of = (verb, tense) => patternOf(verb, tense, JSON.parse(openDb().prepare('SELECT tables FROM ref.conj WHERE verb = ?').get(verb).tables));
  const expected = { present: { hablar: 'regular-ar', pensar: 'e-ie', dormir: 'o-ue', jugar: 'o-ue', pedir: 'e-i', seguir: 'e-i', hacer: 'yo', conocer: 'yo', tener: 'mixed', ser: 'irregular', coger: 'spelling', construir: 'y', enviar: 'accent' },
    preterite: { buscar: 'spelling', llegar: 'spelling', tener: 'strong', pedir: 'third', leer: 'y', ser: 'irregular', vivir: 'regular-er-ir' },
    imperfect: { ir: 'irregular', tener: 'regular-er-ir' }, future: { tener: 'irregular-stem', 'oír': 'regular' },
    subjunctive: { tener: 'yo-stem', pensar: 'stem', saber: 'irregular', dar: 'irregular', buscar: 'spelling' } };
  for (const [tense, verbs] of Object.entries(expected)) for (const [verb, pattern] of Object.entries(verbs)) assert.equal(of(verb, tense), pattern, `${verb}, ${tense}`);
  assert.equal(regularForms('pensar', 'present')[0], 'penso');
  assert.deepEqual(['Tuve', 'yo tuve', 'tuvé', 'tení', ''].map((t) => checkForm(t, 'tuve')), ['ok', 'ok', 'accents', 'no', null]);
  assert.equal(checkForm('tuviese', 'tuviera'), 'ok');
});
