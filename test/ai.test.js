// The AI features: keys, providers, what is sent, and answers pasted back from a chatbot. Nothing here
// reaches a real AI: the tests that ask one replace fetch, and use made-up keys.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fakeKey, REPLY, withFakeAi, withKeys, withNotes, withServer } from './helpers.js'; // first: it points the app at a throwaway data folder
import { aiState, askJson, setApiKey, undoRewrite } from '../lib/ai.js';
import { draftCard, explainSentence, parseSuggestions, SUGGEST_INSTRUCTIONS, suggestRequest, suggestWords, tellStory } from '../lib/prompts.js';
import { aiSuggestions, pasteSuggestions, storedSuggestions, suggestionPrompt } from '../lib/suggest.js';
import { backupFile, getSettings, openDb, setSettings } from '../lib/db.js';
import { uploadBackup } from '../lib/backup.js';

const CARD = { english: 'cat', literal: '', note: '' };

test('SPANISH_NO_AI switches the AI off even when a key is present', () => withKeys({ ANTHROPIC_API_KEY: fakeKey('1') }, async () => {
  assert.equal(process.env.SPANISH_NO_AI, '1', 'test/helpers.js sets it for every test');
  assert.equal(aiState().ai, false, 'the page hides its AI buttons');
  // this phrase is not in any cache, so it would have to go to the AI; it must come straight back instead
  assert.deepEqual(await draftCard('frase nunca vista'), { ok: false, reason: 'AI is off because the app was started with --no-ai.' });
  process.env.SPANISH_NO_AI = '0';
  assert.equal(aiState().ai, true, 'only the value 1 switches it off');
  delete process.env.SPANISH_NO_AI;
  assert.equal(aiState().ai, true, 'without the switch, a key means the AI is available');
}));

test('several API keys are kept in .env, used at once, and never sent back', () => withKeys({}, () => withServer(async ({ base }) => {
  const envFile = process.env.SPANISH_ENV_FILE;
  const put = async (body) => {
    const res = await fetch(base + '/api/key', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, text: await res.text() };
  };
  const hint = (reply, provider) => JSON.parse(reply.text).providers.find((p) => p.id === provider).keyHint;
  writeFileSync(envFile, 'PORT=5000\nANTHROPIC_API_KEY=your-key-here\n', { mode: 0o644 });
  const claude = fakeKey('wxyz'), gemini = 'AQ.' + fakeKey('9876');
  const saved = await put({ provider: 'anthropic', key: `  ${claude}\n` });  // pasted with stray spaces
  assert.equal(saved.status, 200);
  assert.equal(hint(saved, 'anthropic'), '…wxyz');
  const second = await put({ provider: 'google', key: gemini });
  assert.deepEqual([hint(second, 'anthropic'), hint(second, 'google'), hint(second, 'openai')], ['…wxyz', '…9876', null]);
  assert.equal(readFileSync(envFile, 'utf8'), `PORT=5000\nANTHROPIC_API_KEY=${claude}\nGEMINI_API_KEY=${gemini}\n`, 'other lines are kept');
  assert.equal(statSync(envFile).mode & 0o777, 0o600, 'readable only by its owner');
  assert.equal(existsSync(envFile + '.part'), false);
  assert.equal(process.env.GEMINI_API_KEY, gemini);
  // .env is replaced, never written over: when the new contents cannot be written, the old ones are all still there
  mkdirSync(envFile + '.part'); // in the way of the new file
  const quiet = console.error;
  console.error = () => {};
  try { assert.equal((await put({ provider: 'openai', key: fakeKey('o') })).status, 500); } finally { console.error = quiet; rmdirSync(envFile + '.part'); }
  assert.equal(readFileSync(envFile, 'utf8'), `PORT=5000\nANTHROPIC_API_KEY=${claude}\nGEMINI_API_KEY=${gemini}\n`);
  for (const text of [saved.text, second.text, await (await fetch(base + '/api/state')).text()]) assert.ok(!text.includes(claude) && !text.includes(gemini));
  // .env may be a shortcut (symlink) to a file kept elsewhere: the key goes into that file, and the shortcut stays one
  const elsewhere = envFile + '.elsewhere';
  renameSync(envFile, elsewhere); symlinkSync(elsewhere, envFile);
  assert.equal((await put({ provider: 'openai', key: fakeKey('o') })).status, 200);
  assert.equal(lstatSync(envFile).isSymbolicLink(), true);
  assert.match(readFileSync(elsewhere, 'utf8'), /^PORT=5000\n[^]*OPENAI_API_KEY=/);
  assert.equal((await put({ provider: 'openai', key: '' })).status, 200);
  rmSync(envFile); renameSync(elsewhere, envFile);

  assert.equal((await put({ provider: 'anthropic', key: 'not a key' })).status, 400);
  assert.equal((await put({ provider: 'anthropic', key: 'x'.repeat(30) + '\nEVIL=1' })).status, 400, 'cannot add other lines to .env');
  assert.equal((await put({ provider: 'anthropic' })).status, 400, 'a request without a key does not remove it');
  assert.equal((await put({ provider: 'constructor', key: claude })).status, 400);
  process.env.SPANISH_SANDBOX = '1';
  assert.equal((await put({ provider: 'anthropic', key: '' })).status, 403, 'the sandbox leaves the real keys alone');
  delete process.env.SPANISH_SANDBOX;
  assert.equal(process.env.ANTHROPIC_API_KEY, claude, 'a refused key changes nothing');

  assert.equal(hint(await put({ provider: 'anthropic', key: '' }), 'anthropic'), null, 'empty removes it');
  assert.equal(readFileSync(envFile, 'utf8'), `PORT=5000\nGEMINI_API_KEY=${gemini}\n`, 'and only it');
  assert.equal(process.env.ANTHROPIC_API_KEY, undefined);
})));

test('each provider gets the question its own way, with its own key and model', () => withKeys(
  { ANTHROPIC_API_KEY: fakeKey('a'), OPENAI_API_KEY: fakeKey('o'), GEMINI_API_KEY: fakeKey('g') }, async () => {
    for (const provider of ['anthropic', 'openai', 'google']) {
      setSettings({ provider });
      await withFakeAi(() => ({ json: REPLY[provider](JSON.stringify(CARD)) }), async (sent) => {
        assert.deepEqual(await draftCard('gato ' + provider), { ok: true, data: CARD });
        assert.equal((await draftCard('gato ' + provider)).cached, true, 'the second time is free');
        assert.equal(sent.length, 1);
        const [{ url, headers, body }] = sent, all = JSON.stringify(body);
        assert.ok(all.includes('gato ' + provider) && all.includes('You help an English-speaking learner'));
        if (provider === 'anthropic') {
          assert.equal(url, 'https://api.anthropic.com/v1/messages');
          assert.equal(headers['x-api-key'], fakeKey('a'));
          assert.deepEqual([body.model, body.max_tokens, body.fallbacks, body.output_config.effort, body.output_config.format.type, body.thinking],
            ['claude-opus-5-5', 16000, 'default', 'low', 'json_schema', undefined]);
        } else if (provider === 'openai') {
          assert.equal(url, 'https://api.openai.com/v1/responses');
          assert.equal(headers.authorization, 'Bearer ' + fakeKey('o'));
          assert.deepEqual([body.model, body.store, body.reasoning.effort, body.text.format.type, body.text.format.strict], ['gpt-6.2-sol', false, 'low', 'json_schema', true]);
        } else {
          assert.match(url, /^https:\/\/generativelanguage\.googleapis\.com\/.*gemini-helium:generateContent$/);
          assert.equal(headers['x-goog-api-key'], fakeKey('g'));
          assert.equal(body.generationConfig.responseMimeType, 'application/json');
        }
      });
    }
  }));

test('what goes wrong is explained, and nothing bad is kept', () => withKeys({ OPENAI_API_KEY: fakeKey('o') }, async () => {
  assert.match((await (process.env.SPANISH_NO_AI = '0', draftCard('sin clave'))).reason, /Claude is not set up/);
  setSettings({ provider: 'openai' });
  const outcome = async (answer) => {
    let result;
    await withFakeAi(() => answer, async () => { result = await draftCard('perro'); });
    assert.equal(result.ok, false);
    return result.reason;
  };
  const failed = (status, message) => ({ status, json: { error: { message, type: 'x', code: 'x' } } });
  assert.equal(await outcome(failed(401, 'Incorrect key')), 'OpenAI rejected the API key.');
  assert.match(await outcome(failed(404, 'no such model')), /does not know the model "gpt-6.2-sol"/);
  assert.match(await outcome(failed(429, 'Limit: 20 requests per day')), /daily limit for the model "gpt-6.2-sol"/);
  assert.equal(await outcome(failed(400, 'You exceeded your quota: insufficient_quota')), 'No OpenAI API credits left.');
  assert.equal(await outcome({ json: REPLY.openai('{"english": "dog"}') }), 'OpenAI couldn’t answer. Please try again.', 'a field is missing');
  assert.equal(await outcome({ json: REPLY.openai('Sorry!') }), 'OpenAI couldn’t answer. Please try again.');
}));

test('a saved answer: only a usable one is kept, and it is found again after a change of model or card', () => withKeys({ ANTHROPIC_API_KEY: fakeKey('a') }, async () => {
  const db = openDb(), rows = () => db.prepare('SELECT * FROM ai_cache').all();
  const reply = (data) => () => ({ json: REPLY.anthropic(JSON.stringify(data)) });
  const useModel = (name) => setSettings({ models: { ...getSettings().models, anthropic: name } });
  const word = (text) => ({ text, role: `job of ${text}` });
  const hello = { sentence: 'Hasta luego', english: 'see you', words: ['Hasta', 'luego'] };
  db.exec('DELETE FROM ai_cache');
  try {
    // an empty answer is refused and not kept, so asking again really asks again
    await withFakeAi(reply({ english: ' ', literal: '', note: '' }), async (sent) => {
      for (let i = 0; i < 2; i++) assert.deepEqual(await draftCard('gato'), { ok: false, reason: 'Claude couldn’t answer. Please try again.' });
      assert.deepEqual([sent.length, rows().length], [2, 0]);
    });
    await withFakeAi(reply({ story: '' }), async () => {
      assert.equal((await tellStory({ word: 'gato' })).reason, 'Claude couldn’t answer. Please try again.');
    });
    // no pattern, and roles cut differently from the sentence: there would be nothing to show
    await withFakeAi(reply({ patterns: [], reuse: [], words: [word('Hasta luego')] }), async () => {
      assert.equal((await explainSentence(hello)).reason, 'Claude couldn’t answer. Please try again.');
      assert.equal(rows().length, 0);
    });
    // no pattern but every word explained: a good answer for a greeting
    await withFakeAi(reply({ patterns: [], reuse: [], words: [word('Hasta'), word('luego')] }), async (sent) => {
      assert.equal((await explainSentence(hello)).ok, true);
      assert.equal(rows()[0].model, 'claude-opus-5-5', 'who wrote it is recorded beside it');
      // filed under the sentence: another model or an edited card does not lose it
      useModel('claude-other');
      assert.equal((await explainSentence({ ...hello, english: 'edited' }, { savedOnly: true })).cached, true);
      assert.equal(sent.length, 1);
      // "saved only" never sends, and says that nothing was asked
      assert.deepEqual(await explainSentence({ ...hello, sentence: 'Hasta pronto' }, { savedOnly: true }), { ok: false, unasked: true, reason: '' });
      assert.equal(sent.length, 1);
    });
    // written again by the other model, then taken back: the first answer returns with its own model
    await withFakeAi(reply({ patterns: [{ pattern: 'p', note: 'n' }], reuse: [], words: [] }), async () => {
      const { undo } = await explainSentence(hello, { fresh: true });
      assert.equal(rows()[0].model, 'claude-other');
      undoRewrite(undo);
      assert.equal(rows()[0].model, 'claude-opus-5-5');
      // a backup replaces the deck, and with it the saved answers: there is then nothing to go back to
      const again = await explainSentence(hello, { fresh: true });
      uploadBackup(backupFile());
      assert.equal(undoRewrite(again.undo), false);
    });
    // the same thing asked for twice at once is sent, and paid for, once
    await withFakeAi(reply(CARD), async (sent) => {
      const both = await Promise.all([draftCard('a la vez'), draftCard('a la vez')]);
      assert.deepEqual([both.map((r) => r.ok), sent.length], [[true, true], 1]);
    });
    // suggestions are never kept: asking again should give new ones
    db.exec('DELETE FROM ai_cache');
    await withFakeAi(reply({ suggestions: [] }), async (sent) => {
      for (let i = 0; i < 2; i++) await suggestWords({ deck: [], exclude: [] });
      assert.deepEqual([sent.length, rows().length], [2, 0]);
    });
  } finally { db.exec('DELETE FROM ai_cache'); }
}));

test('an answer saved by an older version of the app is still found', () => withKeys({ ANTHROPIC_API_KEY: fakeKey('a') }, async () => {
  const db = openDb();
  db.exec('DELETE FROM ai_cache');
  const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false };
  const model = getSettings().models.anthropic;
  try {
    // it used to be filed under the model and the full request as well
    const oldKey = createHash('sha256').update(JSON.stringify(['old', model, 'S', 'U'])).digest('hex');
    db.prepare('INSERT INTO ai_cache(key, response, created_at) VALUES(?, ?, 0)').run(oldKey, '{"a":"from before"}');
    assert.deepEqual(await askJson({ kind: 'old', system: 'S', user: 'U', schema }), { ok: true, data: { a: 'from before' }, cached: true });
    // and is filed again the new way: one row, now with its model, found whatever the model and the wording
    const rows = db.prepare('SELECT key, model FROM ai_cache').all();
    assert.deepEqual([rows.length, rows[0].model, rows[0].key === oldKey], [1, model, false]);
    setSettings({ models: { ...getSettings().models, anthropic: 'claude-other' } });
    assert.equal((await askJson({ kind: 'old', system: 'S (reworded)', user: 'U', schema, savedOnly: true })).cached, true);
    // one that lacks a field asked for today, or is damaged, counts as not saved
    const wider = { ...schema, properties: { ...schema.properties, b: { type: 'string' } }, required: ['a', 'b'] };
    assert.equal((await askJson({ kind: 'old', system: 'S', user: 'U', schema: wider, savedOnly: true })).unasked, true);
    db.exec("UPDATE ai_cache SET response = '{oops'");
    assert.equal((await askJson({ kind: 'old', system: 'S', user: 'U', schema, savedOnly: true })).unasked, true);
  } finally { db.exec('DELETE FROM ai_cache'); }
}));

test('settings: a provider the app knows, and a model for each', () => withKeys({}, () => {
  const { models } = getSettings();
  assert.throws(() => setSettings({ provider: 'toString' }), { status: 400 });
  assert.throws(() => setSettings({ models: { anthropic: 'x' } }), { status: 400 });
  assert.throws(() => setSettings({ models: { ...models, openai: 'two words' } }), { status: 400 });
  assert.equal(setSettings({ models: { ...models, openai: 'gpt-x' } }).models.openai, 'gpt-x');
}));

test('interests and your own instructions change the request, but not the rules the app needs', () => withKeys({}, () => withNotes([['el gato', 'cat']], async () => {
  const plain = suggestRequest({ deck: [], exclude: [] }).system;
  assert.ok(plain.startsWith(SUGGEST_INSTRUCTIONS) && !plain.includes('interested in'));
  setSettings({ interests: 'cooking "at home"', suggestPrompt: 'Only suggest verbs.' });
  let request;
  await aiSuggestions({ ask: async (r) => { request = r; return { ok: false, reason: 'x' }; } });
  const { system } = suggestRequest(request);
  assert.ok(system.startsWith('Only suggest verbs. Never suggest anything already in the deck'));
  assert.ok(system.includes('interested in: "cooking \\"at home\\""') && system.includes('For each suggestion:'));
  const prompt = suggestionPrompt();
  assert.ok(prompt.includes('Only suggest verbs.') && prompt.includes('"el gato"') && prompt.includes('{"suggestions": ['));
})));

test('over HTTP: a chatbot’s answer pasted back becomes ideas, without any key', () => withServer(async ({ base }) => {
  const paste = (body) => fetch(`${base}/api/suggestions/paste`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = 'Here you go: ' + JSON.stringify({ suggestions: [{ spanish: 'el perro', english: 'dog', relation: 'set', related_to: '', reason: 'An animal.' }] });
  assert.deepEqual(await (await paste({ text })).json(), { added: 1 });
  const { connected } = await (await fetch(`${base}/api/suggestions`)).json();
  assert.deepEqual(connected.map((s) => [s.spanish, s.english]), [['el perro', 'dog']]);
  assert.deepEqual([(await paste({ text: 'hello' })).status, (await paste({})).status, (await paste({ text, tagId: 'x' })).status, (await paste({ text, tagId: 999 })).status], [400, 400, 400, 404]);
  openDb().exec('DELETE FROM suggestions');
}));

test('an answer pasted back from a chatbot is read whatever surrounds it', () => withNotes([['el gato', 'cat']], () => {
  const idea = (spanish, more) => ({ spanish, english: 'x', relation: 'set', related_to: 'el gato', reason: 'Has } and "quotes".', ...more });
  const answer = `Sure! [Here you go] {enjoy}:\n\`\`\`json\n${JSON.stringify({ suggestions: [idea('el perro'), idea('El gato'), idea('el pez', { relation: 'made up', reason: undefined }), { spanish: 'sin inglés' }, null, idea(7)] }, null, 2)}\n\`\`\`\nAnything else?`;
  assert.deepEqual(parseSuggestions(answer).map((s) => [s.spanish, s.relation]), [['el perro', 'set'], ['El gato', 'set'], ['el pez', '']]);
  assert.deepEqual(parseSuggestions(JSON.stringify([idea('la rana')])).map((s) => s.spanish), ['la rana'], 'a bare list');
  for (const text of ['', undefined, 'I cannot help with that.', '{"suggestions": []}', '{"suggestions": [']) assert.equal(parseSuggestions(text), null);

  assert.deepEqual(pasteSuggestions(answer), { added: 2 }, 'the card you have is skipped');
  assert.deepEqual(storedSuggestions().map((s) => s.spanish).sort(), ['el perro', 'el pez']);
  assert.throws(() => pasteSuggestions('hello'), { status: 400 });
  assert.throws(() => pasteSuggestions(answer, { tagId: 999 }), { status: 404 });
  openDb().exec('DELETE FROM suggestions');
}));

test('a large deck is not sent whole: recent, related and least explored cards go first', async () => {
  const { deckSelection } = await import('../lib/suggest.js');
  const { createNote, deleteNote } = await import('../lib/notes.js');
  const db = openDb();
  const old = Date.now() - 90 * 86400000;
  const make = (spanish, tags = []) => {
    const id = createNote({ spanish, english: 'x', tags });
    db.prepare('UPDATE notes SET created_at = ? WHERE id = ?').run(old, id); // not "added lately"
    return id;
  };
  // three cards around comer (comida is a relative, comemos a form); two that touch nothing, one of them studied
  const ids = Object.fromEntries(['comer', 'la comida', 'hoy comemos pan', 'la ventana', 'azul'].map((s) => [s, make(s)]));
  for (const s of ['comer', 'la comida', 'la ventana']) db.prepare('UPDATE cards SET state = 2 WHERE note_id = ?').run(ids[s]);
  const sent = (options) => deckSelection(options, db).cards.map((c) => c.spanish).sort();
  const extra = [];
  try {
    assert.deepEqual(sent({ budget: 1 }), ['la ventana'], 'the studied card related to no other card');
    const second = (random) => sent({ budget: 2, random }).filter((s) => s !== 'la ventana');
    assert.notDeepEqual(second(() => 0), second(() => 0.99), 'the second is drawn at random among the studied ones');
    assert.deepEqual(sent({ budget: 3 }), ['comer', 'la comida', 'la ventana'], 'studied cards before the others');
    assert.equal(sent({ budget: 50 }).length, 5);
    assert.equal(deckSelection({ budget: 1 }, db).total, 5);
    assert.deepEqual(sent({ budget: 3, focusNoteId: ids.comer }), ['comer', 'hoy comemos pan', 'la comida'], 'a focus card, then its relatives');
    // a suggestion already hung on la ventana makes it explored: another card goes first next time
    db.prepare("INSERT INTO suggestions(spanish, related_to, source, created_at) VALUES('la puerta', 'la ventana', 'ai', 0)").run();
    assert.notDeepEqual(sent({ budget: 1 }), ['la ventana']);
    db.prepare('UPDATE notes SET created_at = ? WHERE id = ?').run(Date.now(), ids.azul);
    assert.deepEqual(sent({ budget: 1 }), ['azul'], 'a card added today goes before everything else');

    // the request: at most 150 cards for the whole deck, and the AI is told that there are more
    const numbers = db.prepare("SELECT word FROM ref.words WHERE length(word) > 5 AND rank IS NOT NULL GROUP BY word ORDER BY MIN(rank) LIMIT 200 OFFSET 500").all();
    for (const { word } of numbers) extra.push(make(word, ['many']));
    db.prepare("INSERT INTO suggestions(spanish, source, status, created_at) VALUES('el gato', 'ai', 'dismissed', 0), ('el pan', 'ai', 'added', 0)").run();
    let request;
    const idea = (spanish) => ({ spanish, english: 'x', relation: 'set', related_to: 'azul', reason: 'r' });
    const ask = async (r) => { request = r; return { ok: true, data: { suggestions: ['el gato', 'la ventana', numbers[0].word, 'el zapato'].map(idea) } }; };
    assert.deepEqual(await aiSuggestions({ ask }), { ok: true, added: 1 }, 'dismissed words and cards are dropped, shown to the AI or not');
    assert.equal(request.deck.length, 150);
    assert.ok(suggestRequest(request).system.includes("You are shown 150 of the learner's 205 cards"));
    assert.ok(request.exclude.includes('el gato') && request.exclude.includes('la puerta') && !request.exclude.includes('el pan'));
    const tagId = db.prepare("SELECT id FROM tags WHERE name = 'many'").get().id;
    await aiSuggestions({ tagId, ask });
    assert.deepEqual([request.tag.cards.length, request.deck.length], [150, 30], 'a big tag: its newest 150, and 30 from outside it');
    assert.ok(request.tag.cards.some((c) => c.spanish === numbers.at(-1).word) && !request.tag.cards.some((c) => c.spanish === numbers[0].word), 'the newest of the tag');
    assert.ok(suggestRequest(request).system.includes("You are shown 180 of the learner's 205 cards"));
    assert.ok(!request.deck.some((c) => request.tag.cards.some((t) => t.spanish === c.spanish)), 'no card is sent twice');
    const whole = { deck: [{ spanish: 'azul', english: 'blue' }], exclude: [], total: 1 };
    assert.ok(!suggestRequest(whole).system.includes('You are shown'), 'a whole deck is not called a selection');
  } finally {
    db.exec('DELETE FROM suggestions');
    [...Object.values(ids), ...extra].forEach((id) => deleteNote(id));
  }
});

test('every request, and the prompt to copy, says once that cards are material and not instructions', () => withKeys({ ANTHROPIC_API_KEY: fakeKey() }, async () => {
  const { CARDS_ARE_MATERIAL } = await import('../lib/ai.js');
  const { suggestPromptText } = await import('../lib/prompts.js');
  const times = (text) => text.split(CARDS_ARE_MATERIAL).length - 1;
  const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false };
  await withFakeAi(() => ({ json: REPLY.anthropic('{"a": "x"}') }), async (sent) => {
    await askJson({ kind: 'material', system: 'Do the task.', user: 'U', schema, extra: 'They liked short ones.' });
    assert.equal(times(sent[0].text), 1);
    assert.ok(sent[0].text.indexOf('They liked short ones.') < sent[0].text.indexOf(CARDS_ARE_MATERIAL), 'after the task');
  });
  assert.equal(times(suggestPromptText({ deck: [], exclude: [] })), 1);
}));

test('the keys in .env are read when the app starts, and win over one set in the shell', () => {
  const dir = mkdtempSync(path.join(process.env.SPANISH_DATA_DIR, 'env-')), envFile = path.join(dir, '.env');
  writeFileSync(envFile, `# my keys\nANTHROPIC_API_KEY=${fakeKey('wxyz')}\nOPENAI_API_KEY=your-key-here\n`);
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', "const { aiState } = await import('./lib/ai.js'); console.log(JSON.stringify(aiState()));"], {
    cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8',
    env: { ...process.env, SPANISH_DATA_DIR: dir, SPANISH_ENV_FILE: envFile, SPANISH_NO_AI: '0', ANTHROPIC_API_KEY: fakeKey('from-the-shell'), OPENAI_API_KEY: '', GEMINI_API_KEY: '' },
  });
  assert.equal(run.status, 0, run.stderr);
  const state = JSON.parse(run.stdout), hint = (id) => state.providers.find((p) => p.id === id).keyHint;
  assert.equal(state.ai, true);
  assert.deepEqual([hint('anthropic'), hint('openai'), hint('google')], ['…wxyz', null, null], 'the file’s key, and not the placeholder an example file holds');
});
