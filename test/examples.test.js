// "In context": finding a card's word in your other cards, and the AI's example sentences (lib/examples.js).
// Nothing here reaches a real AI. Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeKey, quietDay, REPLY, withFakeAi, withKeys, withServer } from './helpers.js'; // first: it points the app at a throwaway data folder
import { openDb, setSettings } from '../lib/db.js';
import { createNote, deleteNote, updateNote } from '../lib/notes.js';
import { addOpinion } from '../lib/opinions.js';
import { answer, nextCard } from '../lib/scheduler.js';
import { examplesFor, generateExamples } from '../lib/examples.js';
import { createText } from '../lib/texts.js';
import { isSentence } from '../public/shared/spanish.js';

const db = openDb();
const add = (spanish, more = {}) => createNote({ spanish, english: `(${spanish})`, ...more });
const shown = (id) => examplesFor(id).map((e) => e.spanish);
const reply = (...sentences) => async () => ({ ok: true, data: { examples: sentences.map((spanish) => ({ spanish, english: 'x', sense: 's' })) } });

test('a longer card with the word in any form is an example of it; the reading that fits is taken', () => {
  ['Ayer dormí mal', 'Me dormí en el sofá', 'La casa es grande', 'Mi hermana se casa mañana', 'Trabajo en Madrid', 'El trabajo es duro', 'Fue un día largo',
    'El cura habla mucho', 'La cura es fácil', 'Tengo mucha hambre', 'Me di cuenta tarde', 'Me gustan los gatos', 'Dímelo ahora mismo', 'los findes largos molan'].forEach((s) => add(s));
  for (const [card, wanted] of Object.entries({
    dormir: ['Ayer dormí mal', 'Me dormí en el sofá'], dormirse: ['Me dormí en el sofá'],
    'la casa': ['La casa es grande'], casarse: ['Mi hermana se casa mañana'],
    'el trabajo': ['El trabajo es duro'], trabajar: ['Trabajo en Madrid'],
    'el cura': ['El cura habla mucho'], 'la cura': ['La cura es fácil'],
    'tener hambre': ['Tengo mucha hambre'], 'darse cuenta': ['Me di cuenta tarde'], 'me gusta': ['Me gustan los gatos'],
    'el gato': ['Me gustan los gatos'], 'largo/a': ['Fue un día largo', 'los findes largos molan'],
    ir: [], // "Fue un día largo" is ser
    'el finde': ['los findes largos molan'],
  })) assert.deepEqual(shown(add(card)), wanted, card);
  // a word is found in a short phrase too, but never in itself with an article
  const hunger = add('hambre');
  assert.deepEqual(shown(hunger), ['tener hambre', 'Tengo mucha hambre']);
  add('el perro');
  assert.deepEqual(shown(add('perro')), []);
  assert.equal(examplesFor(999999), null); // no such card
  // shortest first, four at most
  ['Un libro muy largo de verdad', 'Leo un libro', 'Este libro es mío', 'Busco un libro bueno', 'Es mi libro favorito'].forEach((s) => add(s));
  assert.deepEqual(shown(add('el libro')), ['Leo un libro', 'Este libro es mío', 'Busco un libro bueno', 'Es mi libro favorito']);
});

test('a word always has a list, if an empty one; a sentence has one only when something holds all of it', () => {
  // a word: nothing found, then something
  const word = add('la playa');
  assert.deepEqual(examplesFor(word), []);
  add('Vamos a la playa');
  assert.deepEqual(shown(word), ['Vamos a la playa']);
  // a sentence: nothing found means no box at all
  const sentence = add('Mañana me levanto a las siete');
  assert.equal(examplesFor(sentence), null);
  add('Mañana te levantas a las siete, ¿verdad?'); // the same words in other forms: another sentence
  add('Mañana me levanto a las sietecientas cosas'); // it must end at a word
  add('Mañana me levanto'); // shorter
  assert.equal(examplesFor(sentence), null);
  // a longer card and a line of a text that hold it, whatever the capitals and punctuation, the shortest first
  createText({ title: 'Rutina', lines: [{ spanish: 'Pues sí: ¡mañana, me levanto a las siete!', english: 'x' }] });
  const longer = add('Si mañana me levanto a las siete, te llamo luego');
  assert.deepEqual(examplesFor(sentence).map((e) => [e.spanish, e.source, e.title]),
    [['Pues sí: ¡mañana, me levanto a las siete!', 'text', 'Rutina'], ['Si mañana me levanto a las siete, te llamo luego', 'card', null]]);
  assert.equal(examplesFor(longer), null, 'never its own example, nor of what it holds');
  // an article in front does not make a card longer
  const cat = add('gato negro duerme en casa');
  add('El gato negro duerme en casa');
  assert.equal(examplesFor(cat), null);
  // where a word ends and a sentence begins: four words, not counting a leading article or what is in brackets
  assert.deepEqual(['el fin de semana largo', '(yo) no lo sé bien', 'hoy no lo sé bien'].map(isSentence), [false, false, true]);
});

test('a word that was edited into a sentence does not show the AI sentences written for the word', async () => {
  const id = add('llevar');
  await generateExamples(id, { ask: reply('Hoy llevo una caja muy grande.', 'Llevo gafas.') });
  // the hardest case: the sentence is one of those the AI wrote, so it still "contains" the card
  updateNote(id, { spanish: 'Hoy llevo una caja muy grande' });
  assert.equal(examplesFor(id), null);
  add('Hoy llevo una caja muy grande a casa');
  assert.deepEqual(examplesFor(id).map((e) => e.source), ['card']);
  updateNote(id, { spanish: 'llevar' });
  assert.equal(examplesFor(id).filter((e) => e.source === 'ai').length, 2, 'hidden, not deleted');
});

test('one spelling, two words: the neighbours decide, and when they do not, the sentence is used for neither', () => {
  // sentence | the card it is an example of ('' = none) | a card with the same spelling that it is no example of
  for (const line of `Mi primo vino ayer|venir|el vino
Dos vasos de vino|el vino|venir
Yo como mucho|comer|como
Es alto como su padre|como|comer
Como pan todos los días||como
El tren no para aquí|parar|para
El coche para en la esquina|parar|para
Es para ti|para|parar
He hecho la cena|hacer|el hecho
Es un hecho conocido|el hecho|hacer
Fue al cine solo|ir|ser
Se fue sin decir nada|irse|ser
Fue una noche larga|ser|ir
No sé nada de él|saber|ser
Me siento en la silla|sentarse|sentir
Me siento muy bien|sentir|sentarse
Ella viste de negro|vestir|ver
Mi abuelo cuenta historias|contar|la cuenta
Mi trabajo me gusta|el trabajo|trabajar
Tengo muchas dudas|la duda|dudar
Mi primo nada muy bien|nadar|nada
La mesa está limpia|limpio|limpiar
Mi madre limpia la mesa|limpiar|limpio
Las aguas del río|el agua|
Le di un regalo|dar|decir
Dímelo ahora mismo|decir|dar
¡Sal de aquí!|salir|la sal`.split('\n')) {
    const [sentence, yes, no] = line.split('|'), long = add(sentence);
    if (yes) { const id = add(yes); assert.deepEqual(shown(id), [sentence], `${sentence}: is an example of ${yes}`); deleteNote(id); }
    if (no) { const id = add(no); assert.deepEqual(shown(id), [], `${sentence}: is no example of ${no}`); deleteNote(id); }
    deleteNote(long);
  }
});

// The measurement behind the rules in readingsAt() (lib/examples.js). These 81 sentences were written before the
// rules had been tried on them, so they show how well the rules do on sentences they were not made for.
// Each is counted as one of three:
//   right    it is an example of its card, and not of the other card
//   unused   it is an example of neither: a pity, but harmless
//   wrong    it is shown as an example of the other card, which would mislead
// If you change a rule and this test fails, read which sentences moved. Fewer unused ones is progress: take
// them off the list below. A wrong one is a step back: look at the rule again, do not add it here.
const MEASURED = `Mi tía cose muy bien|coser|
El regalo es para mamá|el regalo|regalar
Te regalo mi bici|regalar|el regalo
Mi hermano estudia inglés|estudiar|el estudio
Vivo en un estudio pequeño|el estudio|estudiar
Hoy estudio en casa|estudiar|el estudio
El beso fue corto|el beso|besar
Ella besa a su hijo|besar|el beso
Cuando beso a mi hija, ríe|besar|el beso
Tengo una duda|la duda|dudar
Nunca duda de nada|dudar|la duda
Quiero un cambio|el cambio|cambiar
La vuelta fue lenta|la vuelta|volver
Han vuelto pronto|volver|la vuelta
Esta entrada es cara|la entrada|
Compré las entradas ayer|la entrada|entrar
La alarma suena|sonar|soñar
Suena el teléfono|sonar|
Usa mi teléfono|usar|el uso
El uso del móvil|el uso|usar
Uso gafas|usar|el uso
Ella usa gafas|usar|el uso
Mi jefe grita mucho|gritar|el grito
Oí un grito fuerte|el grito|gritar
El grupo toca hoy|tocar|
Me toca a mí|tocar|la toca
Es una mentira|la mentira|mentir
Mi vecino miente siempre|mentir|la mentira
La nota es buena|la nota|notar
No noto nada|notar|la nota
Saca buenas notas|la nota|notar
¿Notas la diferencia?|notar|la nota
La línea recta|la línea|
Peino a mi hija|peinar|el peine
Un peine de madera|el peine|peinar
Su cargo es importante|el cargo|cargar
Cargo la maleta|cargar|el cargo
Ella carga con todo|cargar|la carga
La carga es pesada|la carga|cargar
Pesa mucho|pesar|la pesa
Es una pena|la pena|penar
Mi casa está cerca|cerca|cercar
Vive cerca de aquí|cerca|cercar
Está claro|claro|
La sopa está fría|frío|freír
Hace frío|frío|freír
Yo frío el huevo|freír|frío
Tiene un oído malo|el oído|oír
He oído un ruido|oír|el oído
El partido empezó tarde|el partido|partir
Han partido el pan|partir|el partido
La comida está lista|la comida|comer
Hemos comido bien|comer|la comida
Una bebida fría|la bebida|beber
La salida está allí|la salida|salir
Han salido ya|salir|la salida
La película fue muy mala|ser|ir
Fui yo|ser|ir
Fue a comprar pan|ir|ser
Me fui a casa|irse|ser
Fuisteis al concierto|ir|ser
No sé nada de él|saber|ser
Nos vemos mañana|verse|
Vamos a ver|ver|
¿Vienes o no?|venir|
El vino tinto me gusta|el vino|venir
Ella vino sola|venir|el vino
Cuando vino, llovía|venir|el vino
Vino de Francia ayer|venir|el vino
Dos vasos de vino|el vino|venir
Come despacio|comer|
Es blanco como la nieve|como|comer
Yo no como pescado|comer|como
¿Para qué sirve?|para|parar
Ella nunca para|parar|para
El bus para aquí|parar|para
Hay un gato entre los coches|entre|entrar
Que entre el siguiente|entrar|entre
Hablamos sobre ti|sobre|sobrar
Recibí un sobre ayer|el sobre|sobrar
No hay nada aquí|nada|nadar`;
const UNUSED = ['Saca buenas notas', 'Fui yo', '¿Para qué sirve?', 'Que entre el siguiente'];

test('81 sentences with ambiguous words: 77 right, 4 unused, 0 wrong', () => {
  const found = { right: 0, unused: [], wrong: [] };
  const isExampleOf = (sentence, card) => {
    const id = add(card), is = shown(id).includes(sentence);
    deleteNote(id);
    return is;
  };
  // sentence | the card it is an example of | a card with the same spelling that it is no example of
  for (const line of MEASURED.split('\n')) {
    const [sentence, yes, no] = line.split('|'), long = add(sentence);
    if (no && isExampleOf(sentence, no)) found.wrong.push(sentence);
    else if (isExampleOf(sentence, yes)) found.right++;
    else found.unused.push(sentence);
    deleteNote(long);
  }
  assert.deepEqual(found, { right: 77, unused: UNUSED, wrong: [] });
});

test('the AI\'s sentences: those without the word are dropped, the rest are saved and come first; asking again replaces them', async () => {
  const id = add('llevar'); add('Llevo gafas'); add('el paraguas'); add('Hoy no quiero salir de casa');
  let asked;
  const res = await generateExamples(id, { ask: async (q) => { asked = q; return reply('Lleva una caja.', 'Trae una caja.', ' ¿Lo llevas tú? ', 'Llevo gafas.')(); } });
  assert.deepEqual([asked.word, asked.english, asked.deck], ['llevar', '(llevar)', ['el paraguas', 'Llevo gafas']], 'words and short phrases, newest first, without the card itself');
  assert.deepEqual(res.examples.map((e) => [e.spanish, e.source]), [['Lleva una caja.', 'ai'], ['¿Lo llevas tú?', 'ai'], ['Llevo gafas.', 'ai']], 'a sentence that is your card as well comes once');
  // forms the search in your own cards would not trust are fine in a sentence written for this word
  const ir = add('ir'), say = add('decir'), like = add('me gusta');
  assert.equal((await generateExamples(ir, { ask: reply('Fue al cine.') })).ok, true);
  assert.equal((await generateExamples(say, { ask: reply('Dímelo ya.') })).ok, true);
  assert.equal((await generateExamples(like, { ask: reply('¿Te gusta el café?') })).ok, true);
  // a refusal, or an answer with nothing usable, leaves the saved ones alone
  assert.equal((await generateExamples(id, { ask: async () => ({ ok: false, reason: 'No credits.' }) })).reason, 'No credits.');
  assert.match((await generateExamples(id, { ask: reply('Trae una caja.') })).reason, /no usable sentences/);
  assert.equal(shown(id).length, 3);
  await generateExamples(id, { ask: reply('Llevamos dos años aquí.') });
  assert.deepEqual(shown(id), ['Llevamos dos años aquí.', 'Llevo gafas']);
  // changing the card to another word hides its old sentences; changing it back shows them again
  updateNote(id, { spanish: 'traer' });
  assert.deepEqual(shown(id), []);
  updateNote(id, { spanish: 'llevar' });
  assert.equal(shown(id).length, 2);
  deleteNote(id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ai_examples WHERE note_id = ?').get(id).n, 0);
});

test('what cannot be asked, and a card deleted while the AI is writing', async () => {
  await assert.rejects(generateExamples(999999, { ask: reply('x') }), (e) => e.status === 404);
  await assert.rejects(generateExamples(add('Mañana me levanto a las siete'), { ask: reply('x') }), (e) => e.status === 400);
  const id = add('correr');
  await assert.rejects(generateExamples(id, { ask: async () => { deleteNote(id); return reply('Corro mucho.')(); } }), (e) => e.status === 404);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ai_examples').get().n, 0);
});

test('the AI is told only words you have: not the word-list cards you have not studied', async () => {
  const id = add('comer'), waiting = add('la mesa', { source: 'list' });
  let deck;
  const ask = async (q) => { deck = q.deck; return { ok: false, reason: '' }; };
  await generateExamples(id, { ask });
  assert.deepEqual(deck, []);
  answer(db.prepare('SELECT id FROM cards WHERE note_id = ?').get(waiting).id, 3, { now: quietDay() });
  await generateExamples(id, { ask });
  assert.deepEqual(deck, ['la mesa']);
});

test('the AI is told the words you have studied before newer ones you have not', async () => {
  const id = add('beber'), studied = add('la taza');
  add('el vaso'); add('la jarra');
  answer(db.prepare('SELECT id FROM cards WHERE note_id = ?').get(studied).id, 3, { now: quietDay() });
  let deck;
  await generateExamples(id, { ask: async (q) => { deck = q.deck; return { ok: false, reason: '' }; } });
  assert.deepEqual(deck, ['la taza', 'la jarra', 'el vaso'], 'studied first, then newest first');
});

test('over HTTP, with a pretend AI: only the app\'s page may ask, every press is a new request, opinions go along, and Review shows the sentences', () => withKeys({ ANTHROPIC_API_KEY: fakeKey() }, () => withServer(async ({ port }) => {
  const id = add('llevar');
  add('Llevo gafas'); add('Lleva razón siempre');
  // the pretend AI takes the place of fetch, so the requests to our own server are made with http
  const { request } = await import('node:http');
  const call = (method, path, headers = {}) => new Promise((resolve, reject) => {
    const req = request({ port, method, path: '/api' + path, headers }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, ...JSON.parse(t) })); });
    req.on('error', reject); req.end();
  });
  const page = { 'x-spanishmaxxing': 'page' };
  await withFakeAi((_, n) => ({ json: REPLY.anthropic(JSON.stringify({ examples: ['Llevo una caja.', 'Lleva dos años aquí.', '¿Llevas dinero?'].map((s) => ({ spanish: s.replace('.', ` ${n}.`), english: 'x', sense: 's' })) })) }), async (sent) => {
    assert.equal((await call('POST', `/notes/${id}/examples`)).status, 403);
    assert.equal(sent.length, 0);
    assert.equal((await call('POST', `/notes/${id}/examples`, page)).ok, true);
    addOpinion({ kind: 'example', verdict: -1, reason: 'too formal', text: 'Llevo una caja 1.', context: 'llevar' });
    await call('POST', `/notes/${id}/examples`, page);
    assert.equal(sent.length, 2, 'never answered from the saved answers');
    assert.ok(!sent[0].text.includes('THE LEARNER THOUGHT'));
    assert.match(sent[1].text, /EARLIER EXAMPLE SENTENCES[^]*too formal/);
    assert.deepEqual((await call('GET', `/notes/${id}`)).examples.map((e) => e.spanish), ['Llevo una caja 2.', 'Lleva dos años aquí 2.', '¿Llevas dinero?', 'Llevo gafas', 'Lleva razón siempre']);
    setSettings({ newPerDay: 50 });
    assert.equal(nextCard().note_id, id);
    assert.equal((await call('GET', '/review/next')).card.examples.length, 5);
    assert.equal(sent.length, 2, 'showing them asks nothing');
    // a sentence: refused by the server itself, before the AI is asked, also when the box has something to show
    const sentence = add('Mañana me levanto a las siete');
    add('Mañana me levanto a las siete y media');
    assert.equal((await call('POST', `/notes/${sentence}/examples`, page)).status, 400);
    assert.equal(sent.length, 2);
    db.prepare('DELETE FROM notes WHERE id != ?').run(sentence);
    assert.equal((await call('GET', '/review/next')).card.examples, null);
    add('Si mañana me levanto a las siete, te llamo');
    assert.deepEqual((await call('GET', '/review/next')).card.examples.map((e) => e.spanish), ['Si mañana me levanto a las siete, te llamo'], 'and Review gets what was found');
  });
})));
