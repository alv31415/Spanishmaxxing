// What the app knows about a word: dictionary, origins, lookalikes in your deck, and the Practice queue.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, withNotes, quietDay, inZone } from './helpers.js'; // first: it points the app at a throwaway data folder
import { lookupWord, withArticle, autoEnglish } from '../lib/dictionary.js';
import { partsOf, sameOrigin, familyOf, wordDetail, storyFacts } from '../lib/breakdown.js';
import { lookalikes, recordMixup } from '../lib/similar.js';
import { story, describe, draft } from '../lib/lookup.js';
import { equivalents } from '../lib/latin-american.js';
import { latinAmericanRows, PERSONS } from '../public/shared/verbs.js';
import { nextDrill, answerDrill } from '../lib/practice.js';
import { CHOICE_SENTENCES } from '../lib/practice-sentences.js';
import { cleanEtymology, kin, parseEntry } from '../lib/wiktionary.js';
import { openDb, setSettings } from '../lib/db.js';
import { MIN } from './helpers.js';
import { dayStart, dayEnd, shiftDay } from '../lib/scheduler.js';
import { wordsOf } from '../public/shared/spanish.js';

test('the dictionary finds forms, articles and the right reading', () => {
  assert.equal(lookupWord('casando').lemma, 'casar');
  assert.equal(lookupWord('Tengo').lemma, 'tener');
  assert.equal(lookupWord('para').gloss.startsWith('for'), true, 'the everyday word, not a noun');
  assert.equal(lookupWord('xyzzy'), null);
  assert.deepEqual(['gato', 'mano', 'agua', 'problema', 'hablar', 'xyzzy'].map(withArticle), ['el gato', 'la mano', 'el agua', 'el problema', '', '']);
  assert.match(autoEnglish('la mañana').english, /morning/);
  assert.match(autoEnglish('mañana').english, /tomorrow/);
});

test('automatic translations are short and give the everyday meaning', () => {
  const says = Object.fromEntries('de por sí esto había ni policía sobre'.split(' ').concat('el perro').map((w) => [w, autoEnglish(w).english]));
  assert.deepEqual(says, { de: 'of, from', por: 'for, because of, by, through', sí: 'yes', esto: 'this', había: 'there was, there were; had', ni: 'nor, not even', policía: 'police, police officer', sobre: 'on, about, over', 'el perro': 'dog' });
  assert.equal(autoEnglish('así').english, 'like this; like that; as such; thus; so; thereby; this way'); // cut after a whole meaning
  assert.equal(autoEnglish('usted').english, 'you (formal)');
  // a form is read as the form, unless an article says it is the other word
  assert.deepEqual(['son', 'era', 'pasa', 'mala'].map((w) => lookupWord(w).lemma), ['ser', 'ser', 'pasar', 'malo']);
  assert.match(autoEnglish('la llama').english, /flame/);
  assert.match(autoEnglish('las flores').english, /^flower/);
  assert.deepEqual([withArticle('era'), withArticle('policía')], ['', 'la policía']);
});

test('origins: the days of the week belong together, families are real relatives', () => {
  const days = sameOrigin('miércoles').flatMap((g) => g.words.map((w) => w.word));
  for (const day of ['lunes', 'martes', 'jueves', 'viernes']) assert.ok(days.includes(day), day);
  const family = (w) => familyOf(w).map((x) => x.word);
  assert.ok(family('cansar').includes('descansar'));
  assert.ok(!family('noche').includes('tarde'), 'a word on the same topic is not a relative');
  assert.ok(!family('hambre').includes('hombre'));
  assert.ok(!family('estar').includes('haber'));
  assert.deepEqual(partsOf('incansable').map((p) => p.text), ['in-', 'cansable']);
  assert.deepEqual(partsOf('para'), []);
  assert.equal(kin('cansar', 'descansar') && !kin('hablar', 'decir'), true);
  assert.equal(wordDetail('embarazada').falseFriend.looksLike, 'embarrassed');
});

test('languages named only for comparison are not where a word comes from', () => {
  const langs = (w) => openDb().prepare("SELECT DISTINCT lang FROM ref.roots WHERE word = ? AND lang != 'English cousin' ORDER BY lang").all(w).map((r) => r.lang);
  assert.deepEqual(langs('estar'), ['Latin']);
  assert.deepEqual(langs('canción'), ['Latin']);
  assert.deepEqual(langs('español'), ['Latin', 'Old Occitan']);
  assert.ok(langs('almohada').includes('Andalusian Arabic'));
  assert.match(autoEnglish('casando').english, /\(gerund of casar\)$/);
});

test('reading a Wiktionary entry', () => {
  assert.equal(cleanEtymology('Etymology tree\nLatin manus\nSpanish mano\nInherited from Latin manus.', 'mano'), 'Inherited from Latin manus.');
  const e = parseEntry({ word: 'casando', pos: 'verb', senses: [{ glosses: ['gerund of casar'], form_of: [{ word: 'casar' }] }] });
  assert.deepEqual([e.senses, e.forms], [[], [{ form: 'casando', lemma: 'casar', how: 'gerund' }]]);
  const stray = parseEntry({ word: 'x', pos: 'noun', senses: [{ glosses: ['y'] }], etymology_text: 'From Latin z%.', etymology_links: [['z%', 'z%#Latin']] });
  assert.equal(stray.senses.length, 1, 'a stray % in a link is not a crash');
});

test('a story is only told from a recorded origin, and always comes with its source', async () => {
  const told = await story('el miércoles', { ask: async (facts) => {
    assert.match(facts.etymology, /Mercur/);
    assert.ok(facts.relatives.some((r) => r.word === 'martes' && r.etymology));
    return { ok: true, data: { story: ' The day of Mercury. ' } };
  } });
  assert.deepEqual([told.story, told.source], ['The day of Mercury.', 'ai']);
  assert.match(told.origin.url, /^https:\/\/en\.wiktionary\.org\/wiki\/mi%C3%A9rcoles#Spanish$/);
  const offline = await story('miércoles', { ask: async () => ({ ok: false, reason: 'offline' }) });
  assert.deepEqual([offline.story, offline.source], ['', 'wiktionary']);
  // only looking whether one is saved: no story, and nothing to complain about
  const looked = await story('miércoles', { saved: true, ask: async (facts, how) => { assert.equal(how.savedOnly, true); return { ok: false, unasked: true, reason: '' }; } });
  assert.deepEqual([looked.source, 'aiError' in looked], ['wiktionary', false]);
  const none = await story('xyzzy', { ask: () => { throw new Error('the AI must not be asked to invent one'); } });
  assert.deepEqual(none, { story: '', source: 'none', origin: null });
  assert.equal(storyFacts('xyzzy'), null);
});

test('lookalikes come from your deck only, and forms of one word are not lookalikes', async () => {
  await withNotes([['cansado', 'tired'], ['el casado', 'married man'], ['el hermano', 'brother'], ['la hermana', 'sister']], ({ ids, db }) => {
    const words = (text, options) => lookalikes(text, options).map((l) => l.word);
    assert.deepEqual(words('cansado', { noteId: ids[0] }), ['el casado']);
    assert.deepEqual(words('cansado', { noteId: ids[0], studiedOnly: true }), [], 'not before you have studied it');
    db.prepare('UPDATE cards SET state = 2 WHERE note_id = ?').run(ids[1]);
    assert.deepEqual(words('cansado', { noteId: ids[0], studiedOnly: true }), ['el casado']);
    assert.deepEqual(words('hermano', { noteId: ids[2] }), []);
    assert.deepEqual(describe('cantado').lookalikes.map((l) => l.word), ['cansado'], 'the Add page warns');
  });
});

test('a wrong answer that is another word is remembered, in both directions', async () => {
  await withNotes([['la semana', 'week'], ['la cocina', 'kitchen'], ['cansado', 'tired']], ({ ids }) => {
    assert.equal(recordMixup(ids[0], 'zzz', 'en2es'), null, 'a slip is not a mix-up');
    assert.equal(recordMixup(ids[0], 'semana', 'en2es'), null, 'only the article was wrong');
    assert.equal(recordMixup(ids[0], 'cocina', 'en2es').noteId, ids[1]);  // not alike, but you did mix them up
    assert.equal(recordMixup(ids[0], 'kitchen', 'es2en').noteId, ids[1]); // taken for the other when reading
    assert.equal(lookalikes('la semana', { noteId: ids[0] })[0].times, 2);
    assert.equal(lookalikes('la cocina', { noteId: ids[1] })[0].word, 'la semana', 'shown on the other card too');
    const real = recordMixup(ids[2], 'casando', 'en2es');                 // not a card of yours, but a real word
    assert.equal(real.noteId, null);
    assert.match(real.english, /gerund of casar/);
    assert.equal(recordMixup(ids[2], 'perro', 'en2es'), null, 'a real word that is nothing like it is just a wrong answer');
  });
});

test('the Add page suggests the article, and a draft falls back to the dictionary', async () => {
  assert.equal(describe('gato').withArticle, 'el gato');
  assert.equal(describe('el gato').withArticle, '');
  assert.equal(describe('actual').falseFriend, 'actual');
  assert.throws(() => describe('?!'), (e) => e.status === 400);
  await withNotes([['el gato', 'cat']], ({ ids }) => {
    assert.equal(describe('El gato').noteId, ids[0]);
    assert.equal(describe('gato').otherNoteId, ids[0]);
  });
  const refused = await draft('gato', { ask: async () => ({ ok: false, reason: 'no credits' }) });
  assert.deepEqual([refused.english, refused.source, refused.aiError], ['cat', 'dictionary', 'no credits']);
});

test('practice: patterns are scheduled, a few new ones a day, and each question has one right answer', () => {
  const now = quietDay();
  let asked = 0;
  for (let r; (r = nextDrill({ now })).drill; asked++) {
    assert.ok(r.drill.answer && r.drill.rule && asked < 10);
    answerDrill(r.drill.key, 4, { now, expectReps: r.drill.reps });
    assert.throws(() => answerDrill(r.drill.key, 4, { now, expectReps: r.drill.reps }), (e) => e.status === 409);
  }
  assert.equal(asked, 4, 'the daily limit of new patterns');
  assert.equal(nextDrill({ now }).dayEnds, dayEnd(now), 'the page is told when today ends, to look again for new patterns');
  assert.ok(nextDrill({ now, free: true }).drill, 'you can keep practising');
  assert.ok(nextDrill({ now: now + DAY }).drill, 'more tomorrow');

  // every kind of question, many times over
  setSettings({ drills: ['present', 'preterite', 'subjunctive', 'ser-estar', 'por-para'] });
  openDb().exec('DELETE FROM drills');
  for (const key of ['present:e-ie', 'preterite:strong', 'choice:ser-estar', 'choice:por-para']) answerDrill(key, 1, { now });
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const { drill: d } = nextDrill({ now, free: true });
    seen.add(d.key);
    if (d.kind === 'choice') {
      assert.ok(d.options.includes(d.answer) && d.options[0] !== d.options[1] && d.sentence);
    } else {
      assert.equal(d.table.length, 6);
      assert.equal(d.table.find((r) => r.asked).form, d.answer);
    }
    if (d.sentence) assert.doesNotMatch(`${d.sentence.before} | ${d.sentence.after}`.toLowerCase(), new RegExp(`(?<!\\p{L})${d.answer}(?!\\p{L})`, 'u'), 'the sentence does not give the answer away');
  }
  assert.ok(seen.size >= 3);
});

test('practice: a new pattern comes with a lesson, and the rule never gives the answer away later', () => {
  const now = quietDay();
  setSettings({ drills: ['present', 'preterite', 'por-para'] });
  openDb().exec('DELETE FROM drills');
  const first = nextDrill({ now }).drill;
  assert.ok(first.isNew && first.lesson.use && first.lesson.table.length === 6);
  assert.notEqual(first.lesson.verb, first.verb, 'a regular pattern is shown on another verb');
  for (const key of ['present:e-ie', 'preterite:strong', 'present:irregular', 'choice:por-para']) answerDrill(key, 3, { now });
  for (let i = 0; i < 150; i++) {
    const { drill: d } = nextDrill({ now, free: true });
    if (d.kind === 'choice') assert.ok(d.lesson.examples.length && !d.lesson.table);
    else assert.ok(!d.lesson.table || d.lesson.verb !== d.verb, d.key);
  }
});

test('ser or estar, por or para: each sentence has one gap, one answer, and none of the other words', () => {
  const formsOfVerb = (verb) => Object.entries(JSON.parse(openDb().prepare('SELECT tables FROM ref.conj WHERE verb = ?').get(verb).tables));
  const inUse = (verb) => new Set(formsOfVerb(verb).filter(([tense, forms]) => Array.isArray(forms) && !/preterite|past/.test(tense)).flatMap(([, forms]) => forms));
  const sides = { 'ser-estar': [inUse('ser'), inUse('estar')], 'por-para': [new Set(['por']), new Set(['para'])] };
  for (const [name, sentences] of Object.entries(CHOICE_SENTENCES)) {
    const count = [0, 0];
    for (const [spanish, english] of sentences) {
      const pieces = spanish.split('*');
      assert.equal(pieces.length, 3, spanish);
      const side = sides[name].findIndex((forms) => forms.has(pieces[1].toLowerCase()));
      assert.ok(side >= 0 && english, spanish);
      count[side]++;
      assert.equal(wordsOf(spanish).filter((w) => sides[name].some((forms) => forms.has(w))).length, 1, spanish);
    }
    assert.equal(count[0], count[1], `${name}: the same number for each word`);
    assert.equal(new Set(sentences.map(([s]) => s)).size, sentences.length, 'none twice');
  }
});

test('practice: an example sentence is decent, and shows the person and the tense asked for', () => {
  setSettings({ drills: ['present', 'preterite', 'imperfect', 'subjunctive'] });
  const add = openDb().prepare('INSERT INTO drills(key, first_at, state, due, stability, difficulty, reps, lapses) VALUES(?, 0, 2, 0, 1, 5, 1, 0)');
  let sentences = 0;
  for (const key of ['present:e-ie', 'present:regular-ar', 'present:regular-er', 'preterite:regular-ar', 'preterite:regular-er-ir', 'imperfect:regular-ar', 'subjunctive:yo-stem', 'subjunctive:irregular']) {
    openDb().exec('DELETE FROM drills');
    add.run(key);
    for (let i = 0; i < 60; i++) {
      const { drill: d } = nextDrill();
      assert.ok(!['militar', 'placer'].includes(d.verb), 'common only as another word');
      if (d.verb === 'suceder') assert.match(d.person, /^(él|ellos)/, 'nobody says "yo sucedo"');
      if (!d.sentence) continue;
      sentences++;
      const text = d.sentence.before + d.answer + d.sentence.after;
      assert.doesNotMatch(text, /encul|verga(?!\p{L})|chinga|cojones|mierda|semen/iu);
      if (key.startsWith('preterite') && /regular-(ar|er-ir)/.test(key)) assert.ok(!(d.person === 'nosotros' && /[ai]mos$/.test(d.answer) && !/er$/.test(d.verb)), `also the present: ${text}`);
      if (key.startsWith('subjunctive')) assert.match(d.sentence.before, /que|cuando|aunque|quizá|ojalá|como|donde|si/iu, `may be a command: ${text}`);
    }
  }
  assert.ok(sentences > 30, `${sentences} sentences`);
});

test('words that differ in Latin America are found in any form, both ways round', () => {
  const found = (text) => equivalents(text).map((e) => [e.word, e.place, e.others[0].word]);
  assert.deepEqual(found('los coches'), [['coche', 'Latin America', 'carro']]);
  assert.deepEqual(found('el carro'), [['carro', 'Spain', 'coche']]);
  assert.deepEqual(found('Aparqué el coche'), [['aparcar', 'Latin America', 'estacionar'], ['coche', 'Latin America', 'carro']], 'in the order of the sentence');
  assert.deepEqual(found('Te echo de menos'), [['echar de menos', 'Latin America', 'extrañar']]);
  assert.deepEqual(found('el carné de conducir').map((e) => e[0]), ['carné de conducir'], 'the phrase, not also the verb inside it');
  assert.deepEqual(found('el camión'), [], 'a lorry in Spain: calling it autobús would mislead');
  assert.deepEqual(found('Tengo hambre'), []);
  for (const text of ['No cometas errores', 'Yo paro aquí', 'Te mando un beso', 'El papa', 'Dos metros de altura', 'Estoy pendiente de ti', 'Tira de la cuerda']) assert.deepEqual(found(text), [], text);
  for (const [text, word] of [['la cometa', 'cometa'], ['Estoy en paro', 'paro'], ['la papa', 'papa'], ['Compro fresas', 'fresa'], ['el metro', 'metro'], ['los pendientes', 'pendiente']]) assert.equal(found(text)[0]?.[0], word, text);
  assert.match(equivalents('coger')[0].warning, /vulgar/);
  assert.deepEqual(describe('el coche').equivalents, equivalents('el coche'));
  assert.deepEqual(wordDetail('coche').equivalents, equivalents('coche'));
});

test('a verb table for Latin America has ustedes, with the form of ellos, instead of vosotros', () => {
  const rows = ['hablo', 'hablas', 'habla', 'hablamos', 'habláis', 'hablan'].map((form, i) => ({ person: PERSONS[i], form, asked: i === 4 }));
  const there = latinAmericanRows(rows);
  assert.deepEqual(there.slice(4).map((r) => [r.person, r.form, r.asked]), [['ustedes', 'hablan', false], ['ellos / ellas', 'hablan', false]]);
  assert.equal(there.length, 6);
  assert.equal(rows[4].form, 'habláis', 'the original is left alone');
});

test('"Easy to mix up" switched off: no lookalikes anywhere, but mix-ups are still recorded', async () => {
  const { getSettings, setSettings } = await import('../lib/db.js');
  const { stats } = await import('../lib/stats.js');
  assert.equal(getSettings().mixUps, true, 'on by default');
  assert.throws(() => setSettings({ mixUps: 'no' }), { status: 400 });
  await withNotes([['cansado', 'tired'], ['casado', 'married']], ({ ids }) => {
    assert.equal(describe('cansado').lookalikes.length, 1);
    setSettings({ mixUps: false });
    try {
      assert.deepEqual(lookalikes('cansado', { noteId: ids[0] }), []);
      assert.deepEqual(describe('cazado').lookalikes, [], 'the Add form');
      assert.equal(recordMixup(ids[0], 'casado', 'en2es').noteId, ids[1], 'Review still says which word you gave');
      assert.deepEqual(lookalikes('cansado', { noteId: ids[0] }), [], 'not even a recorded pair');
      assert.equal(stats().mixups[0].word, 'casado', 'Stats still lists it');
    } finally { setSettings({ mixUps: true }); }
    assert.equal(lookalikes('cansado', { noteId: ids[0] })[0].times, 1, 'switched on again, it was not forgotten');
  });
});

test('practice: a pattern in review is due from 04:00 on its day, as a card is', () => {
  const db = openDb(), HOUR = 60 * MIN, noon = quietDay(), four = dayStart(noon), tomorrowAtFour = shiftDay(four, 1);
  const { key } = nextDrill({ now: noon }).drill;
  answerDrill(key, 4, { now: noon });
  const set = (state, due) => db.prepare('UPDATE drills SET state = ?, due = ? WHERE key = ?').run(state, due, key);
  const dueNow = () => nextDrill({ now: noon }).counts.due;
  set(2, tomorrowAtFour + 17 * HOUR); // nine tomorrow evening: it opens with tomorrow, at four in the morning
  assert.deepEqual([dueNow(), nextDrill({ now: noon }).nextDue], [0, tomorrowAtFour]);
  set(2, noon + 9 * HOUR);  // nine tonight
  assert.equal(dueNow(), 1);
  assert.equal(nextDrill({ now: four - MIN }).counts.due, 0, 'a minute before four it is still yesterday');
  set(3, noon + 9 * HOUR);  // forgotten and being learnt again: that one keeps its hour
  assert.equal(dueNow(), 0);
});

test('practice: a pattern answered today is not due again today, even on the day the clocks go back', () => inZone('Europe/London', () => {
  // the study day that starts on 24 October 2026 has 25 hours in London (see the same test for cards in scheduler.test.js)
  const db = openDb(), now = new Date(2026, 9, 24, 4, 10).getTime(), tomorrow = shiftDay(dayStart(now), 1);
  const { key } = nextDrill({ now }).drill;
  answerDrill(key, 4, { now });
  db.prepare('UPDATE drills SET state = 2, due = ?, stability = 0.5, difficulty = 5, last_review = ? WHERE key = ?').run(now, now - DAY, key);
  assert.equal(nextDrill({ now }).counts.due, 1);
  const next = answerDrill(key, 2, { now }); // "hard": the next interval is one day
  assert.deepEqual([next.state, next.due, nextDrill({ now: now + MIN }).counts.due], [2, tomorrow, 0]);
  db.prepare('DELETE FROM drills').run();
}));

test('a guessed meaning follows el or la, and keeps numbers as they are written', () => {
  const says = (text) => autoEnglish(text).english;
  // one spelling, two nouns: the article says which. Before, both got the first one ("cure", "comet", "forehead").
  assert.deepEqual(['el cura', 'la cura', 'un cura', 'una cura'].map(says), ['priest; curate', 'cure', 'priest; curate', 'cure']);
  assert.deepEqual(['el cometa', 'la cometa'].map(says), ['comet', 'kite']);
  assert.deepEqual(['el frente', 'la frente'].map(says), ['front', 'forehead, brow']);
  assert.deepEqual(['el papa', 'la papa', 'papa'].map(says), ['pope', 'potato', 'potato; pope']);
  // wherever the article stands: a or the, one or several, alone or in a sentence. Before, all but "el papa" itself said "dad".
  assert.deepEqual(['un papa', 'una papa', 'el papa viene'].map(says), ['pope', 'potato', 'the · pope · to come']);
  assert.deepEqual([says('los papas'), says('las papas')], ['pope (plural of papa)', 'potato (plural of papa)']);
  // a feminine noun that takes el because it starts with a stressed a: el ala is the wing, not the winger
  assert.deepEqual(['el ala', 'un ala', 'las alas'].map(says), ['wing', 'wing', 'wing (plural of ala)']);
  // and a masculine noun of that shape keeps its own meaning: el haz is the bundle (la haz, the face, is the rarer word)
  assert.deepEqual(['el haz', 'un haz', 'el agua', 'el águila', 'el hacha'].map(says), ['bundle', 'bundle', 'water', 'eagle', 'axe, hatchet']);
  assert.deepEqual(['la haz', 'una haz'].map(says), ['face', 'face'], 'la still says which noun is meant');
  // a capital at the start of a phrase does not make a word a name: only the pieces with a digit keep their capitals
  assert.deepEqual(['Sol y mar.', 'Dolores de cabeza.', 'Santo cielo, qué frío.'].map(says), ['sun · and · sea', 'pain · of · head', 'holy · sky · what · cold']);
  assert.equal(says('Gracias amigo'), says('gracias amigo'));
  assert.deepEqual(['el policía', 'la policía'].map(says), ['police officer', 'police, police officer']);
  assert.match(says('el mañana'), /future/);
  // a noun for a person can be either gender: la modelo is the woman who models, not "model" the example, which is only el modelo
  assert.deepEqual(['el modelo', 'la modelo', 'la canguro'].map(says), ['model', 'fashion model', 'babysitter']);
  assert.match(says('los curas'), /^priest/);
  assert.equal(says('el cura viene'), 'the · priest · to come', 'inside a sentence too');
  // a feminine noun that takes el, and nouns with one gender, are as they were
  assert.deepEqual(['el agua', 'el águila', 'la mano', 'el día', 'el gato'].map(says), ['water', 'eagle', 'hand', 'day', 'cat']);
  // numbers, and words with a digit: before, "el 3D" was "the · of" and "los 80" was "the", called an exact meaning
  assert.deepEqual([autoEnglish('el 3D'), autoEnglish('los 80'), autoEnglish('tengo 3 gatos')],
    [{ english: 'the · 3D', exact: false }, { english: 'the · 80', exact: false }, { english: 'to have · 3 · cat', exact: false }]);
  // a number is not a meaning by itself: a word the dictionary does not know has no guess, as before
  assert.deepEqual([says('covid-19'), says('3D'), says('xyzzy 7')], ['', '', '']);
  // the words the app explains itself are all still there (a comment in the middle of their table once cut the rest of a line off)
  assert.deepEqual(['cerdo', 'dedo', 'bailarina', 'noticia', 'piso'].map(says), ['pig; pork', 'finger, toe', 'dancer', 'piece of news', 'floor; flat, apartment']);
});
