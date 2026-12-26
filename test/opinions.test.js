// Opinions on what the AI wrote: saving them, how they are told to the AI, and that they never
// make the app ask again for an answer it already has. Nothing here reaches a real AI.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { addOpinion, listOpinions, removeOpinion, opinionOn, opinionSection, opinionsFor, opinionsTold } from '../lib/opinions.js';
import { undoRewrite } from '../lib/ai.js';
import { story } from '../lib/lookup.js';
import { sentenceNotes } from '../lib/grammar.js';
import { suggestionPrompt } from '../lib/suggest.js';
import { createNote, deleteNote } from '../lib/notes.js';
import { openDb } from '../lib/db.js';

const clear = () => openDb().exec('DELETE FROM opinions');

test('an opinion is saved, replaced by a newer one on the same text, listed and removed', () => {
  try {
    const first = addOpinion({ kind: 'story', verdict: -1, reason: '  too   long ', text: 'From the god Mercury.', context: 'miércoles' });
    assert.deepEqual([first.kind, first.verdict, first.reason, first.context], ['story', -1, 'too long', 'miércoles']);
    addOpinion({ kind: 'story', verdict: 1, reason: '', text: 'From the  god Mercury.' }); // the same text, spaced differently
    assert.equal(listOpinions().length, 1);
    assert.equal(opinionOn('story', 'From the god Mercury.').verdict, 1);
    assert.equal(opinionOn('sentence', 'From the god Mercury.'), null); // per kind
    for (const bad of [{ kind: 'translation', verdict: 1, text: 'x' }, { kind: 'story', verdict: 0, text: 'x' }, { kind: 'story', verdict: 1, text: ' ' }, null]) {
      assert.throws(() => addOpinion(bad), /Say what you are judging/);
    }
    removeOpinion(listOpinions()[0].id);
    assert.deepEqual(listOpinions(), []);
  } finally { clear(); }
});

test('what the AI is told: liked and disliked apart, newest first, at most 8 of each, per kind', () => {
  try {
    assert.equal(opinionSection('story'), '');
    assert.equal(opinionsFor('story'), '');
    for (let i = 1; i <= 10; i++) addOpinion({ kind: 'story', verdict: -1, reason: `reason ${i}`, text: `story ${i}` });
    addOpinion({ kind: 'story', verdict: 1, reason: 'short, with a picture', text: 'Mercury ran on Wednesdays.', context: 'miércoles' });
    addOpinion({ kind: 'sentence', verdict: -1, reason: 'not for stories', text: 'other kind' });
    const told = opinionSection('story');
    assert.match(told, /Liked \(more like these\):\n- "Mercury ran on Wednesdays\." \(for: miércoles\) — Their reason: short, with a picture\nDid not like/);
    assert.ok(told.indexOf('story 10') < told.indexOf('story 3'), 'newest first');
    assert.ok(!told.includes('story 2"') && !told.includes('other kind'));
    // asking for a rewrite adds what you have now and what you said of it
    const again = opinionsFor('sentence', { rewrite: 'other kind' });
    assert.match(again, /WRITTEN AGAIN\nWhat they have now: "other kind"\nIt did NOT help them\. Their reason: not for stories\./);
    assert.match(opinionsFor('sentence', { rewrite: 'never judged' }), /They gave no opinion/);
  } finally { clear(); }
});

/** Lets the AI code run against `answer(request)` instead of the internet, with a made-up key. */
async function withFakeAi(answer, work) {
  const real = globalThis.fetch, before = process.env.ANTHROPIC_API_KEY, sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push(init.body);
    const text = JSON.stringify(answer(init.body, sent.length));
    const json = { id: 'm', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  process.env.ANTHROPIC_API_KEY = 'test-key-' + 'x'.repeat(30);
  process.env.SPANISH_NO_AI = '0';
  try { await work(sent); } finally {
    globalThis.fetch = real;
    process.env.SPANISH_NO_AI = '1';
    if (before === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = before;
    rmSync(process.env.SPANISH_ENV_FILE, { force: true });
  }
}

test('a new opinion never makes the app ask again; "Write it again" asks once and replaces the saved answer', async () => {
  const notes = (n) => ({ patterns: [{ pattern: `pattern ${n}`, note: `note ${n}` }], reuse: [], words: [] });
  const pattern = async (text, how) => (await sentenceNotes(text, how)).patterns[0].pattern;
  try {
    await withFakeAi((body, n) => notes(n), async (sent) => {
      assert.equal(await pattern('me gusta el café'), 'pattern 1');
      assert.equal(sent.length, 1);
      assert.ok(!sent[0].includes('THE LEARNER'), 'no opinions yet, so nothing is added');

      addOpinion({ kind: 'sentence', verdict: -1, reason: 'say it more simply', text: 'pattern 1: note 1', context: 'me gusta el café' });
      assert.equal(await pattern('me gusta el café'), 'pattern 1');
      assert.equal(sent.length, 1, 'the saved answer is still found after an opinion was given');

      // something not asked about before: the opinions go along
      assert.equal(await pattern('no me gusta nada'), 'pattern 2');
      assert.match(sent[1], /WHAT THE LEARNER THOUGHT OF EARLIER EXPLANATIONS OF A SENTENCE/);
      assert.match(sent[1], /say it more simply/);
      assert.ok(!sent[1].includes('WRITTEN AGAIN'));

      // written again: one request, told what there is and why it did not help
      assert.equal(await pattern('me gusta el café', { rewrite: 'pattern 1: note 1' }), 'pattern 3');
      assert.equal(sent.length, 3);
      assert.match(sent[2], /WRITTEN AGAIN\\nWhat they have now: \\"pattern 1: note 1\\"\\nIt did NOT help them\. Their reason: say it more simply/);
      // and the new answer is the saved one from now on, whatever is said of it
      addOpinion({ kind: 'sentence', verdict: 1, reason: 'better', text: 'pattern 3: note 3' });
      assert.equal(await pattern('me gusta el café'), 'pattern 3');
      assert.equal(await pattern('no me gusta nada'), 'pattern 2');
      assert.equal(sent.length, 3);

      // what Settings shows is the very text that is sent, for the kinds that have opinions
      assert.deepEqual(opinionsTold(), [{ kind: 'sentence', text: opinionSection('sentence') }]);

      // the answer a rewrite replaced can be put back, also after another try at it; once only
      const another = await sentenceNotes('me gusta el café', { rewrite: 'pattern 3: note 3', again: true });
      assert.equal(another.patterns[0].pattern, 'pattern 4');
      assert.equal(undoRewrite(another.undo), true);
      const back = await sentenceNotes('me gusta el café');
      assert.equal(back.patterns[0].pattern, 'pattern 1');
      assert.equal(back.undo, undefined);
      assert.equal(undoRewrite(another.undo), false);
      assert.equal(sent.length, 4);
    });
  } finally { clear(); openDb().exec('DELETE FROM ai_cache'); }
});

test('opinions reach the story and the suggestions (also the copied prompt)', async () => {
  const id = createNote({ spanish: 'el miércoles', english: 'Wednesday' });
  try {
    addOpinion({ kind: 'story', verdict: -1, reason: 'too dry', text: 'From Latin Mercurii dies.', context: 'miércoles' });
    addOpinion({ kind: 'suggestion', verdict: 1, reason: 'food words are great', text: 'la tortilla (omelette)' });

    let got;
    const ask = async (facts, how) => { got = how; return { ok: true, data: { story: 'Mercury ran on Wednesdays.' } }; };
    await story('miércoles', { ask });
    assert.equal(got.fresh, false);
    assert.match(got.extra, /too dry/);
    assert.ok(!got.extra.includes('food words'), 'only opinions of the same kind');
    await story('miércoles', { ask, rewrite: 'From Latin Mercurii dies.' });
    assert.equal(got.fresh, true);
    assert.match(got.extra, /WRITTEN AGAIN[^]*It did NOT help them\. Their reason: too dry/);

    assert.match(suggestionPrompt(), /WHAT THE LEARNER THOUGHT OF EARLIER SUGGESTIONS[^]*la tortilla \(omelette\)[^]*food words are great[^]*For each suggestion:/);
  } finally { deleteNote(id); clear(); }
});
