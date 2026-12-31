// Texts: a passage split into lines, each line a card, plus "what comes next" cards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quietDay, withFakeAi, withKeys, fakeKey, REPLY } from './helpers.js'; // first: it points the app at a throwaway data folder
import { oneSentencePerLine, linesOf } from '../public/shared/text-split.js';
import { createNote, getNote, deleteNote } from '../lib/notes.js';
import { previewText, createText, getText, listTexts, deleteText, cueFor } from '../lib/texts.js';
import { nextCard, answer, counts, allowances, undo } from '../lib/scheduler.js';
import { examplesFor } from '../lib/examples.js';
import { translateLines } from '../lib/prompts.js';
import { listTags, renameTag, deleteTag } from '../lib/tags.js';
import { stats } from '../lib/stats.js';
import { openDb, setSettings } from '../lib/db.js';

const DAY = 86400000;
const POEM = 'Caminante, son tus huellas\nel camino y nada más;\ncaminante, no hay camino,\nse hace camino al andar.';
const LINES = POEM.split('\n').map((spanish, i) => ({ spanish, english: `line ${i + 1}` }));
const directions = (noteId) => getNote(noteId).cards.map((c) => c.direction);

test('a text is cut at sentence ends, and not at what only looks like one', () => {
  const cut = (text) => oneSentencePerLine(text).split('\n');
  assert.deepEqual(cut('Hola. ¿Qué tal? ¡Muy bien!'), ['Hola.', '¿Qué tal?', '¡Muy bien!']);
  assert.deepEqual(cut('Dijo: «¡Vamos!» Luego se fue… Y ya está.'), ['Dijo: «¡Vamos!»', 'Luego se fue…', 'Y ya está.']);
  assert.deepEqual(cut('—¿Vienes? —preguntó Ana. —Sí, claro.'), ['—¿Vienes? —preguntó Ana.', '—Sí, claro.']); // what the narrator adds stays with the speech
  assert.deepEqual(cut('¡Hola! dijo él. ¡Oye! ¿vienes?'), ['¡Hola! dijo él.', '¡Oye!', '¿vienes?']);
  assert.deepEqual(cut('El Sr. García vive en EE. UU. desde 1990. Cuesta 3.50 euros. J. R. Jiménez nació en Moguer.'),
    ['El Sr. García vive en EE. UU. desde 1990.', 'Cuesta 3.50 euros.', 'J. R. Jiménez nació en Moguer.']);
  assert.deepEqual(cut('1. Primero esto. 2 huevos bastan.'), ['1. Primero esto.', '2 huevos bastan.']);
  assert.equal(oneSentencePerLine(POEM), POEM); // a poem stays as pasted
  assert.deepEqual(linesOf('  Verde que te   quiero verde \n\n***\n1936\r\nVerde viento.'), ['Verde que te quiero verde', 'Verde viento.']);
});

test('the preview fills in English, keeps your cards and what you typed, and saves nothing', async () => {
  const db = openDb();
  const own = createNote({ spanish: '¡Caminante, no hay camino!', english: 'my own wording' });
  createNote({ spanish: 'andar', english: 'to walk' });
  const offline = await previewText({ title: 'Cantares', text: POEM });
  assert.deepEqual(offline.lines.map((l) => [l.noteId, l.guessed]), [[null, true], [null, true], [own, false], [null, true]]);
  assert.equal(offline.lines[2].english, 'my own wording');
  assert.ok(offline.lines[0].english);
  // words without a card: by dictionary form, nouns with their article; not the small ones, nor andar, which is a card
  const missing = offline.missing.map((w) => w.text);
  assert.ok(missing.includes('la huella') && missing.includes('el camino') && missing.includes('hacer'), missing.join(', '));
  for (const small of ['de', 'el', 'tu', 'y', 'se', 'andar']) assert.ok(!missing.includes(small), small);
  assert.equal(offline.missing.find((w) => w.word === 'camino').count, 3);

  // the AI translates; an empty line of its answer leaves the dictionary's
  const ai = (english, changed = '') => ({ english, changed });
  const answered = await previewText({ title: 'Cantares', text: POEM, ai: true }, { ask: async () => ({ ok: true, data: { lines: [ai(' Wanderer, your footsteps are '), ai('the road, and nothing more;'), ai('x'), ai(' ')] } }) });
  assert.deepEqual(answered.lines.map((l) => [l.english, l.guessed]), [['Wanderer, your footsteps are', false], ['the road, and nothing more;', false], ['my own wording', false], [offline.lines[3].english, true]]);

  // translations you typed survive a second preview and an AI that fails
  const typed = ['  Traveller,  your steps ', 'the road', 'ignored: this line is a card of yours', ''];
  const failed = await previewText({ text: POEM, ai: true, typed }, { ask: async () => ({ ok: false, reason: 'offline' }) });
  assert.deepEqual([failed.aiError, ...failed.lines.map((l) => l.english)], ['offline', 'Traveller, your steps', 'the road', 'my own wording', offline.lines[3].english]);
  // and the AI is shown them: it keeps the first and corrects the second, saying why
  let shown;
  const judged = await previewText({ text: POEM, ai: true, typed }, { ask: async (title, lines, mine) => {
    shown = mine;
    return { ok: true, data: { lines: [ai('Traveller, your steps'), ai('the road and nothing more', ' nada más  is missing '), ai('x'), ai('you make the road by walking')] } };
  } });
  assert.deepEqual(shown, ['Traveller, your steps', 'the road', '', '']);
  assert.deepEqual(judged.lines.map((l) => [l.verdict, l.why, l.yours]), [['kept', undefined, 'Traveller, your steps'], ['changed', 'nada más is missing', 'the road'], [undefined, undefined, undefined], [undefined, undefined, undefined]]);

  assert.equal(db.prepare('SELECT COUNT(*) n FROM notes').get().n, 2);
  await assert.rejects(previewText({ text: ' \n*** ' }), /some Spanish/);
  await assert.rejects(previewText({ text: 'hola\n'.repeat(201) }), /at most 200/);
});

test('a whole text is translated in one request, and an answer with lines missing is not used', () => withKeys({ ANTHROPIC_API_KEY: fakeKey() }, async () => {
  let lines = [{ english: 'one' }, { english: 'two' }];
  await withFakeAi(() => ({ json: REPLY.anthropic(JSON.stringify({ lines })) }), async (sent) => {
    const first = await translateLines('T', ['uno', 'dos']);
    assert.deepEqual([first.ok, first.data.lines.length, sent.length], [true, 2, 1]);
    assert.ok(!sent[0].text.includes('mine'));      // with nothing typed, the AI is not told about typed translations
    await translateLines('T', ['uno', 'dos']);
    assert.equal(sent.length, 1);                    // the same text again costs nothing
    lines = [{ english: 'one and two', changed: '' }];
    const merged = await translateLines('T', ['uno', 'dos'], ['one', '']);
    assert.equal(merged.ok, false);
    assert.ok(sent.at(-1).text.includes('mine'));
  });
}));

test('saving a text makes a card per line in order, tags them, and links them with "next" cards', () => {
  const own = createNote({ spanish: 'Caminante, no hay camino', english: 'my own wording' });
  const { id, created } = createText({ title: ' Caminante, no  hay camino ', lines: LINES });
  assert.equal(created, 3); // the third line was already a card
  const text = getText(id);
  assert.equal(text.title, 'Caminante, no hay camino');                                       // the title keeps its comma …
  assert.equal(listTags().find((t) => t.id === text.tagId).name, 'Caminante no hay camino');  // … which a tag cannot have
  assert.equal(listTags().find((t) => t.id === text.tagId).count, 4);
  assert.equal(text.lines[2].note_id, own);
  for (const line of text.lines) assert.deepEqual(directions(line.note_id), ['es2en', 'en2es', 'next']);
  assert.deepEqual([listTexts()[0].lines, listTexts()[0].linked], [4, 0]);

  // the question of a "next" card: where it sits and the (at most two) lines before it
  assert.deepEqual(cueFor(text.lines[0].note_id), { textId: id, title: text.title, line: 1, of: 4, since: '', skipped: 0, before: [] });
  assert.deepEqual(cueFor(text.lines[3].note_id).before, [LINES[1].spanish, 'Caminante, no hay camino']);
  deleteNote(text.lines[1].note_id); // a line whose card is deleted leaves the text; the others close up
  assert.deepEqual([cueFor(text.lines[3].note_id).line, cueFor(text.lines[3].note_id).of], [3, 3]);
  assert.equal(cueFor(createNote({ spanish: 'fuera del texto', english: 'not in a text' })), null);

  // deleting the text with its cards: lines it created go; your own earlier card stays, without its "next" card and the tag
  deleteText(id, { cards: true });
  assert.equal(getText(id), null);
  assert.deepEqual([directions(own), getNote(own).tags], [['es2en', 'en2es'], []]);
  assert.equal(openDb().prepare("SELECT COUNT(*) n FROM notes WHERE source = 'text'").get().n, 0);
});

test('after a refrain, the question says which verse it followed', () => {
  const song = ['Uno se va', 'La la la', 'Vuelve la luna', 'Dos se van', 'La la la', 'Vuelve la luna', 'Tres se van'];
  const { id } = createText({ title: 'Canción', lines: song.map((spanish) => ({ spanish })) });
  const cues = getText(id).lines.map((l) => cueFor(l.note_id));
  assert.deepEqual([cues[3].before, cues[3].since], [['La la la', 'Vuelve la luna'], 'Uno se va']);
  assert.deepEqual([cues[6].before, cues[6].since], [['La la la', 'Vuelve la luna'], 'Dos se van']);
  assert.deepEqual([cues[1].since, cues[1].skipped], ['', 0]); // only needed when the same lines come up elsewhere
  assert.deepEqual([cues[3].skipped, cues[6].skipped], [0, 0], 'the verse comes right before the two lines shown: nothing is left out');
});

test('after a refrain of three lines or more, the question says how many lines are left out', () => {
  const cuesOf = (title, song) => getText(createText({ title, lines: song.map((spanish) => ({ spanish })) }).id).lines.map((l) => cueFor(l.note_id));
  const three = cuesOf('De tres', ['Uno se fue', 'Ay ay ay', 'Canta la rana', 'Sale el sol', 'Dos se fueron', 'Ay ay ay', 'Canta la rana', 'Sale el sol', 'Tres se fueron']);
  assert.deepEqual([three[8].since, three[8].skipped, three[8].before], ['Dos se fueron', 1, ['Canta la rana', 'Sale el sol']]); // "Ay ay ay" is not shown
  const four = cuesOf('De cuatro', ['Llega enero', 'Ole ole', 'Baila la niña', 'Toca el viento', 'Cae la tarde', 'Llega febrero', 'Ole ole', 'Baila la niña', 'Toca el viento', 'Cae la tarde', 'Llega marzo']);
  assert.deepEqual([four[5].since, four[5].skipped], ['Llega enero', 2]);
});

test('without an AI, a line is translated word by word, each word read among its neighbours', async () => {
  const { lines, missing } = await previewText({ text: 'Cuenta una leyenda\nLas noches que haya luna\nMi piel morena\nMe has engañao\' con la plata' });
  assert.match(lines[0].english, / · a · legend$/);
  assert.match(lines[1].english, /^the · night · .*to have · moon$/); // haber, not a beech tree (la haya)
  assert.ok(!/moray/.test(lines[2].english), lines[2].english);
  assert.match(lines[3].english, /to trick · with · the · silver$/);
  const words = missing.map((w) => w.word);
  assert.ok(words.includes('moreno') && words.includes('engañar') && !words.includes('unir'), words.join(', '));
});

test('a line two texts share survives the deletion of one; bad input is refused and leaves nothing', () => {
  const a = createText({ title: 'A', lines: [{ spanish: 'La la la' }, { spanish: 'Solo en la primera' }, { spanish: '¡La la la!' }] }); // a refrain: one card, two places
  assert.deepEqual([a.created, getText(a.id).lines.length], [2, 3]);
  const b = createText({ title: 'B', lines: [{ spanish: 'La, la, la.' }] }); // the same words: the same card
  assert.equal(b.created, 0);
  deleteText(a.id, { cards: true });
  const shared = getText(b.id).lines[0].note_id;
  assert.ok(directions(shared).includes('next'));
  deleteText(b.id); // keeping the cards
  assert.deepEqual([directions(shared), getNote(shared).tags.includes('B')], [['es2en', 'en2es'], true]);

  assert.throws(() => createText({ title: ' , ', lines: LINES }), /title/);
  assert.throws(() => createText({ title: 'x', lines: [] }), /no lines/);
  assert.throws(() => createText({ title: 'x', lines: [...LINES, { spanish: '***' }] }), /Spanish word/);
  assert.throws(() => createText({ title: 'x', lines: [null] }), /Spanish word/);
  assert.throws(() => deleteText(999999), /text no longer exists/);
  assert.equal(openDb().prepare('SELECT COUNT(*) n FROM texts').get().n, 0);
});

test('a text keeps its tag when the tag is renamed, and only loses it when the tag is deleted', () => {
  const { id } = createText({ title: 'Cantares', lines: LINES });
  const { tagId } = getText(id);
  renameTag(tagId, 'Machado');
  assert.deepEqual([getText(id).title, getText(id).tagId], ['Cantares', tagId]);
  deleteTag(tagId);
  assert.equal(getText(id).tagId, null);
});

test('texts have a daily limit of their own, or share the one limit', () => {
  const now = quietDay();
  createText({ title: 'Cantares', lines: LINES });
  createNote({ spanish: 'azul', english: 'blue' });
  createNote({ spanish: 'verde', english: 'green' });
  createNote({ spanish: 'el pan', english: 'bread', source: 'list' });
  /** Studies every new card of one day; returns how many came from each pool. */
  const study = (day) => {
    const met = { own: 0, list: 0, text: 0 };
    const promised = counts(day).new;
    for (let card; (card = nextCard(day)) && card.state === 0;) {
      const { source } = getNote(card.note_id);
      met[card.direction === 'next' || source === 'text' ? 'text' : source === 'list' ? 'list' : 'own']++;
      answer(card.id, 4, { now: day });
    }
    assert.equal(met.own + met.list + met.text, promised, 'as many as the number above the card said');
    return met;
  };
  setSettings({ newPerDay: 1, listNewPerDay: 5, textNewPerDay: 3 });
  assert.deepEqual(allowances(now), { own: 1, list: 5, text: 3, shared: false });
  assert.deepEqual(study(now), { own: 1, list: 1, text: 3 });
  assert.equal(allowances(now).text, 0);
  assert.equal(counts(now).limitReached, true); // the fourth line waits for the limit, not for the holding rule
  setSettings({ textNewPerDay: 0 });
  assert.equal(study(now + 3 * DAY).text, 0);
  setSettings({ oneNewLimit: true, newPerDay: 2 });
  const shared = study(now + 6 * DAY);
  assert.equal(shared.own + shared.list + shared.text, 2);
});

test('a line is met three days running: understand it, say it, then what comes after it', () => {
  const now = quietDay();
  const own = createNote({ spanish: 'Caminante, no hay camino', english: 'my own wording' }); // older than the text, so first
  const { id } = createText({ title: 'Cantares', lines: LINES });
  setSettings({ newPerDay: 500, textNewPerDay: 500 });
  const met = [0, 1, 2].map((d) => {
    const day = now + d * DAY, seen = [];
    for (let card; (card = nextCard(day)) && card.state === 0;) {
      seen.push(card.direction === 'next' ? card.cue.line : card.direction);
      answer(card.id, 4, { now: day });
    }
    return seen;
  });
  assert.deepEqual(met, [Array(4).fill('es2en'), Array(4).fill('en2es'), [3, 1, 2, 4]]);
  assert.equal(getText(id).lines[0].next_state, 2);
  assert.equal(listTexts()[0].linked, 4);
  assert.equal(stats(now + 2 * DAY).totals.new, 0);

  // your own card has cards in two pools: with your own limit used up, its "next" card can still come
  deleteText(id, { cards: true });
  createText({ title: 'Otra vez', lines: LINES.slice(2, 3) });
  setSettings({ newPerDay: 0 });
  const card = nextCard(now + 40 * DAY, openDb(), listTags()[0].id);
  assert.ok(card && card.note_id === own);
});

test('"what comes next" cards are studied whichever direction you chose, and their answer can be undone', () => {
  setSettings({ directions: 'en2es', textNewPerDay: 500 });
  createText({ title: 'Cantares', lines: LINES.slice(0, 1) });
  const now = Date.now(); // undo only takes back answers of the last day
  const first = nextCard(now);
  assert.equal(first.direction, 'en2es');
  assert.equal(counts(now).newTotal, 2); // not the es2en card
  openDb().prepare("DELETE FROM cards WHERE direction = 'en2es'").run();
  const next = nextCard(now);
  assert.deepEqual([next.direction, next.cue.line], ['next', 1]);
  answer(next.id, 3, { now });
  assert.equal(undo(), next.id);
  assert.equal(nextCard(now).state, 0);
});

test('a line of a text is an example for its words, and says which text it is from', () => {
  const word = createNote({ spanish: 'la huella', english: 'footprint' });
  createText({ title: 'Cantares', lines: LINES });
  assert.deepEqual(examplesFor(word).map((e) => [e.spanish, e.source, e.title]), [[LINES[0].spanish, 'text', 'Cantares']]);
});

test('an existing deck gets the tables for texts when it is opened', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { USER_SCHEMA } = await import('../lib/db.js');
  const old = new DatabaseSync(':memory:');
  old.exec(USER_SCHEMA);
  old.exec("DROP TABLE text_lines; DROP TABLE texts; INSERT INTO notes(spanish, card_key, created_at) VALUES('hola', 'hola', 1)");
  old.exec(USER_SCHEMA); // what openDb() does with every deck
  assert.equal(old.prepare('SELECT COUNT(*) n FROM texts').get().n, 0);
  assert.equal(old.prepare('SELECT COUNT(*) n FROM notes').get().n, 1);
  old.close();
});
