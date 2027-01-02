// Spanish text (public/shared/): syllables, stress, lookalikes, verb patterns, answer checking.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { syllables, stress, rhyme, checkTyped, bareWord, cardKey, plain } from '../public/shared/spanish.js';
import { compareTyped } from '../public/shared/typed-marks.js';
import { letterNotes, textLetterNotes } from '../public/shared/letters.js';
import { likeness, differences } from '../public/shared/similar.js';
import { patternOf, patternText, checkForm, regularForms } from '../public/shared/verbs.js';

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
  assert.equal(show('subrayar'), 'r');
  for (const w of ['gato', 'mucho', 'casa', 'pero', 'agua', 'pizza', 'hobby', 'whisky', '']) assert.equal(show(w), '', w);
  assert.match(letterNotes('México')[0].how, /like j/);
  assert.equal(show('examen'), '', 'x is ks, as in English');
  assert.deepEqual(textLetterNotes('¡Hola, hijo! Hola').map((n) => [n.letters, n.words]), [['h', ['hola', 'hijo']], ['j', ['hijo']]]);
});

test('words split into syllables', () => {
  for (const word of ['can-sa-do', 'miér-co-les', 'pa-ís', 'bue-no', 'le-er', 'pe-rro', 'ca-lle', 'gue-rra', 'pin-güi-no', 'que-so', 'trans-por-te',
    'ins-ti-tu-to', 'ha-blar', 'bú-ho', 'prohi-bir', 'al-co-hol', 'ma-yo', 'rey', 'muy', 'a-gua', 'ciu-dad', 'pa-ra-no-ia', 'ca-ca-hua-te', 'o-í-do', 'a-e-ro-puer-to',
    'Mé-xi-co', 'es-pa-ñol', 'es-tu-diáis', 'a-ho-ra', 'sub-ra-yar', 'su-bli-me']) {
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
  assert.deepEqual(['alimente', 'vehemente', 'completamente'].map((w) => stress(w).secondary), [-1, -1, 1], 'not every word in -mente is an adverb');
  assert.equal(show('robots'), 'ro-BOTS aguda', 'an s after a consonant does not count');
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

// Each piece as text with a sign: [wrong]  (accent)  _ missing; right letters and punctuation stay bare.
const SIGNS = { ok: (t) => t, accent: (t) => `(${t})`, wrong: (t) => `[${t}]`, missing: (t) => t, null: (t) => t };
const marked = (typed, card, direction) => compareTyped(typed, card, direction).map((p) => SIGNS[p.mark](p.text)).join('');

test('a typed answer is marked where it went wrong', () => {
  const es = (typed, spanish) => marked(typed, { spanish, english: 'x' }, 'en2es');
  for (const [typed, spanish, expected] of [
    ['La Canción!', 'la canción', 'La Canción!'],
    ['la cancion', 'la canción', 'la canci(o)n'],
    ['ano', 'año', 'a(n)o'],
    ['cómo', 'como', 'c(ó)mo'],
    ['hombre', 'hambre', 'h[o]mbre'],
    ['pero', 'perro', 'per_o'],
    ['perrro', 'perro', 'perr[r]o'],
    ['canción', 'la canción', '__ canción'],        // the article is missing…
    ['el canción', 'la canción', '[el] canción'],   // …or wrong
    ['la canción', 'canción', '[la] canción'],
    ['gato', 'perro', '[gato]'],                    // another word: not marked letter by letter
    ['el gato', 'el perro', 'el [gato]'],
    ['¿Donde esta?', '¿Dónde está?', '¿D(o)nde est(a)?'],
    ['Mañana levanto a las siete', 'Mañana me levanto a las siete', 'Mañana __ levanto a las siete'],
    ['me levanto a las', 'me levanto a las siete', 'me levanto a las _____'],
    ['tengohambre', 'tengo hambre', 'tengo_hambre'],  // a forgotten space
    ['tengohanbre', 'tengo hambre', 'tengo_ha[n]bre'],
    ['Nolosé, no', 'no lo sé', 'No_lo_sé, [no]'],
    ['hoy tengohambre mucha', 'hoy tengo mucha hambre', 'hoy [tengohambre] mucha ______'],
    ['no sé', 'Mañana me levanto a las siete', '[no sé]'],
    ['???', 'perro', '[???]'],
    ['cancio\u0301n', 'canción', 'canción'],         // an accent typed as a character of its own
  ]) assert.equal(es(typed, spanish), expected, `${typed} for ${spanish}`);
  assert.deepEqual(compareTyped('  ', { spanish: 'x', english: 'x' }), [], 'nothing was typed');
  assert.deepEqual(compareTyped('a '.repeat(400), { spanish: 'x', english: 'x' }).map((p) => p.mark), [null], 'far too long to mark');
  const line = 'una palabra que se repite '.repeat(19).trim(), start = performance.now();
  compareTyped(line.replaceAll(' ', ''), { spanish: line, english: 'x' });
  compareTyped(line.replaceAll('que se', 'quese'), { spanish: line, english: 'x' });
  assert.ok(performance.now() - start < 1500, 'a long line with its spaces forgotten does not hold up the page');
});

test('an English answer is marked against the meaning it is most like', () => {
  const card = { spanish: 'x', english: 'to speak; to talk (informal)' };
  const en = (typed, c = card) => marked(typed, c, 'es2en');
  assert.deepEqual(['Talk', 'to speek', 'tolk', 'talk, sing', 'to house'].map((t) => en(t)), ['Talk', 'to spe[e]k', 't[o]lk', 'talk, [sing]', 'to [house]']);
  assert.equal(en('tired', { spanish: 'x', english: 'to be tired' }), '__ tired');
  assert.equal(en('icecream', { spanish: 'x', english: 'ice cream' }), 'ice_cream');
  assert.equal(en('dont', { spanish: 'x', english: "don't" }), 'don_t');
  assert.equal(en('house', { spanish: 'x', english: '' }), '[house]', 'a card without a meaning');
});

test('the marks never contradict the verdict, and never change what was typed', async () => {
  const { openDb } = await import('../lib/db.js');
  const words = openDb().prepare('SELECT DISTINCT word FROM ref.words WHERE rank <= 1500 ORDER BY rank').all().map((r) => r.word);
  const neighbours = words.flatMap((w, i) => [[w, words[(i + 1) % words.length]], [w.slice(1) || 'x', w], [w + 'a', w], [[...w].reverse().join(''), w], ['la ' + w, 'el ' + w], [w.normalize('NFD').replace(/\p{M}/gu, ''), w]]);
  for (const direction of ['en2es', 'es2en']) for (const [typed, answer] of neighbours) {
    const card = { spanish: answer, english: answer }, what = `${typed} for ${answer}, ${direction}`;
    const verdict = checkTyped(typed, card, direction), parts = compareTyped(typed, card, direction);
    const wrong = parts.filter((p) => p.mark === 'wrong' || p.mark === 'missing').length, accents = parts.filter((p) => p.mark === 'accent').length;
    if (verdict === 'ok') assert.equal(wrong + accents, 0, what);
    else if (verdict === 'accents') assert.ok(!wrong && accents, what);
    else assert.ok(wrong + accents, what);
    const kept = parts.filter((p) => p.mark !== 'missing').map((p) => p.text).join('');
    assert.equal(kept.replace(/\s/g, ''), typed.normalize('NFC').replace(/\s/g, ''), what);
  }
});

test('verbs are sorted into patterns, and spelling changes are not called irregular', async () => {
  const { openDb } = await import('../lib/db.js');
  const of = (verb, tense) => patternOf(verb, tense, JSON.parse(openDb().prepare('SELECT tables FROM ref.conj WHERE verb = ?').get(verb).tables));
  const expected = { present: { hablar: 'regular-ar', pensar: 'e-ie', dormir: 'o-ue', jugar: 'o-ue', pedir: 'e-i', seguir: 'e-i', hacer: 'yo', conocer: 'yo', tener: 'mixed', ser: 'irregular', coger: 'spelling', construir: 'y', enviar: 'accent',
    prohibir: 'accent', reunir: 'accent', adquirir: 'i-ie', errar: 'irregular' },
    preterite: { buscar: 'spelling', llegar: 'spelling', tener: 'strong', pedir: 'third', leer: 'y', ser: 'irregular', vivir: 'regular-er-ir',
      // rare ones that were called irregular, or given a rule that did not explain them:
      criar: 'no-accent', guiar: 'no-accent', ver: 'no-accent',   // regular endings; one syllable, so no written accent: crie, guio, vio
      'reír': 'third', 'sonreír': 'third', 'freír': 'third',     // e -> i in the third persons, like pedir: rio, rieron
      bullir: 'no-i', 'gruñir': 'no-i', 'tañer': 'no-i',          // only the i of the ending goes: bulló, gruñeron
      'reñir': 'third-no-i', 'teñir': 'third-no-i',               // both: riñó, tiñeron
      dar: 'irregular', dormir: 'third', 'oír': 'y', huir: 'y', prever: 'regular-er-ir' }, // and these are as they were
    imperfect: { ir: 'irregular', tener: 'regular-er-ir' }, future: { tener: 'irregular-stem', 'oír': 'regular' },
    subjunctive: { tener: 'yo-stem', pensar: 'stem', saber: 'irregular', dar: 'irregular', buscar: 'spelling', prohibir: 'accent' } };
  for (const [tense, verbs] of Object.entries(expected)) for (const [verb, pattern] of Object.entries(verbs)) assert.equal(of(verb, tense), pattern, `${verb}, ${tense}`);
  assert.equal(regularForms('pensar', 'present')[0], 'penso');
  // every pattern has a name and a rule to show, and the rule of each new one says what its verbs do
  for (const pattern of ['no-accent', 'third', 'no-i', 'third-no-i']) assert.equal(patternText('preterite', pattern).length, 2, pattern);
  assert.match(patternText('preterite', 'no-accent')[1], /one syllable.*crie/);
  assert.match(patternText('preterite', 'no-i')[1], /After ll or ñ.*bulló/);
  assert.match(patternText('preterite', 'third-no-i')[1], /riñó/);
  assert.match(patternText('preterite', 'third')[1], /rio/);
  assert.deepEqual(['Tuve', 'yo tuve', 'tuvé', 'tení', ''].map((t) => checkForm(t, 'tuve')), ['ok', 'ok', 'accents', 'no', null]);
  assert.deepEqual(['tuviese', 'tuviera'].map((t) => checkForm(t, 'tuviera', 'subjunctive-past')), ['ok', 'ok']);
  assert.equal(checkForm('hablasemos', 'habláramos', 'subjunctive-past'), 'accents');
  assert.equal(checkForm('compse', 'compra', 'present'), 'no', 'only the past subjunctive has a twin');
  assert.deepEqual(['tú hablas', 'tu hablas', 'tu habla'].map((t) => checkForm(t, 'hablas')), ['ok', 'accents', 'no']);
});

test('what the rules on the Practice page say is true of every verb they are shown for', async () => {
  const { openDb } = await import('../lib/db.js');
  const verbs = openDb().prepare('SELECT c.verb, c.tables FROM ref.conj c JOIN ref.words w ON w.word = c.verb WHERE w.rank IS NOT NULL GROUP BY c.verb').all()
    .map((r) => [r.verb, JSON.parse(r.tables)]).filter(([, t]) => ['present', 'preterite', 'subjunctive'].every((k) => t[k].every(Boolean)));
  const FEW = new Set(['cernir', 'discernir', 'concernir', 'hendir']); // the rule says "most -ir verbs" because of these
  const met = { strong: 0, stem: 0, y: 0 };
  for (const [verb, t] of verbs) {
    if (patternOf(verb, 'preterite', t) === 'strong') { // -ieron, but -eron after a j
      met.strong++;
      assert.match(t.preterite[5], /jeron$|[^j]ieron$/, verb);
    }
    if (patternOf(verb, 'subjunctive', t) === 'stem') { // nosotros changes only in -ir verbs with an e or o, to i or u
      met.stem++;
      const stem = verb.slice(0, -2), vowel = /([eo])[^aeiou]*$/.exec(stem)?.[1];
      const changes = plain(t.subjunctive[3]).startsWith(plain(stem).slice(0, -1)) === false;
      if (verb.endsWith('ir') && vowel && !FEW.has(verb)) assert.ok(changes, `${verb}: ${t.subjunctive[3]}`);
      else if (verb.endsWith('ir')) assert.ok(!changes, `${verb}: ${t.subjunctive[3]}`);
    }
    if (patternOf(verb, 'present', t) === 'y') { // construyo, construimos
      met.y++;
      assert.deepEqual(t.present.map((f) => /y/.test(f)), [true, true, true, false, false, true], verb);
    }
  }
  assert.ok(met.strong > 15 && met.stem > 20 && met.y > 5, JSON.stringify(met));
  assert.match(patternText('preterite', 'strong')[1], /dijeron/);
  assert.match(patternText('subjunctive', 'stem')[1], /durmamos/);
  assert.match(patternText('present', 'y')[1], /construyo/);
  assert.match(patternText('preterite', 'y')[1], /written y/);
});
