// Optional Claude features: drafting translations, telling word stories, and suggestions.
// Everything here is a bonus layer — if there is no API key, no network, or no credits,
// callers get { ok: false, reason } and fall back to the offline dictionary logic.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import path from 'node:path';
import { openDb, getSettings, ROOT } from './db.js';
import { httpError } from './errors.js';

const envFile = process.env.SPANISH_ENV_FILE || path.join(ROOT, '.env'); // SPANISH_ENV_FILE: so that tests write elsewhere
// The project's .env wins over any ANTHROPIC_API_KEY already exported in the shell, so the app
// always uses the key that was set up for it.
if (existsSync(envFile)) {
  const fromFile = parseEnv(readFileSync(envFile, 'utf8')).ANTHROPIC_API_KEY;
  if (fromFile && fromFile !== 'your-key-here') process.env.ANTHROPIC_API_KEY = fromFile;
}

// SPANISH_NO_AI=1 switches Claude off for one run, whatever is in .env. The tests set it, and so
// does `npm run sandbox -- --no-ai`, so that trying things out can never spend credits.
// Read each time it is needed (not once at start-up) so it also works when set after this file loads.
// Only the exact value 1 counts: SPANISH_NO_AI=0 or an empty value leaves Claude on.
const aiOff = () => process.env.SPANISH_NO_AI === '1';

let _client, _sdk;
async function client() {
  if (aiOff()) return null;
  if (_client) return _client;
  if (!process.env.ANTHROPIC_API_KEY) return null;
  try { _sdk = (await import('@anthropic-ai/sdk')).default; } catch { return null; } // SDK not installed
  _client = new _sdk({ maxRetries: 1, timeout: 90_000 });
  return _client;
}
export const aiConfigured = () => !aiOff() && Boolean(process.env.ANTHROPIC_API_KEY);
/** The end of the key in use, to show which one it is without showing it: "…aB3d". Null without a key. */
export const keyHint = () => (process.env.ANTHROPIC_API_KEY ? '…' + process.env.ANTHROPIC_API_KEY.slice(-4) : null);

/**
 * Saves the API key pasted in Settings into .env (readable only by you) and starts using it at once.
 * An empty key removes it. Whatever else .env holds is kept.
 */
export function setApiKey(value) {
  // the sandbox shares the real .env, and nothing done there may change the real app
  if (process.env.SPANISH_SANDBOX) throw httpError(403, 'The key can only be changed in the real app, not in the sandbox.');
  if (typeof value !== 'string') throw httpError(400, 'The key must be text.');
  const key = value.trim();
  if (key && !/^[A-Za-z0-9_-]{20,300}$/.test(key)) throw httpError(400, 'That does not look like a Claude API key (they usually start with "sk-ant-").');
  const rest = existsSync(envFile)
    ? readFileSync(envFile, 'utf8').split('\n').filter((l) => l.trim() && !/^\s*(export\s+)?ANTHROPIC_API_KEY\s*=/.test(l))
    : [];
  const lines = key ? [...rest, `ANTHROPIC_API_KEY=${key}`] : rest;
  if (lines.some((l) => !l.startsWith('#'))) {
    writeFileSync(envFile, lines.join('\n') + '\n', { mode: 0o600 });
    chmodSync(envFile, 0o600); // mode above only applies to a new file
  } else if (existsSync(envFile)) rmSync(envFile);
  if (key) process.env.ANTHROPIC_API_KEY = key; else delete process.env.ANTHROPIC_API_KEY;
  _client = null; // the next request builds a client with the new key
}

const cacheKey = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/**
 * Ask Claude for JSON matching `schema`. Results are cached in SQLite so the same question is
 * never paid for twice. Returns { ok: true, data } or { ok: false, reason }.
 */
async function askJson({ kind, system, user, schema, effort = 'low', cache = true }) {
  const db = openDb();
  const model = getSettings(db).model;
  const key = cacheKey(kind, model, system, user);
  if (cache) {
    const hit = db.prepare('SELECT response FROM ai_cache WHERE key = ?').get(key);
    if (hit) return { ok: true, data: JSON.parse(hit.response), cached: true };
  }
  const c = await client();
  if (!c) return { ok: false, reason: aiOff() ? 'Claude is switched off for this run.' : 'Claude is not set up (add an API key in Settings).' };
  try {
    const res = await c.beta.messages.create({
      model,
      max_tokens: 16000,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { effort, format: { type: 'json_schema', schema } },
      // If a safety classifier declines a request, let the API retry it on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    if (res.stop_reason === 'refusal') return { ok: false, reason: 'Claude declined this request.' };
    if (res.stop_reason === 'max_tokens') return { ok: false, reason: 'Claude ran out of room before finishing.' };
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const data = JSON.parse(text);
    db.prepare('INSERT OR REPLACE INTO ai_cache(key, response, created_at) VALUES(?, ?, ?)').run(key, JSON.stringify(data), Date.now());
    return { ok: true, data };
  } catch (e) {
    const A = _sdk;
    if (A && e instanceof A.AuthenticationError) return { ok: false, reason: 'The API key was rejected.' };
    if (A && e instanceof A.RateLimitError) return { ok: false, reason: 'Rate limited — try again in a moment.' };
    if (A && e instanceof A.BadRequestError && /credit balance/i.test(e.message)) return { ok: false, reason: 'No API credits left this month.' };
    if (A && e instanceof A.APIConnectionError) return { ok: false, reason: 'Could not reach the Claude API (offline?).' };
    if (A && e instanceof A.APIError) return { ok: false, reason: `Claude API error ${e.status ?? ''}: ${e.message}`.trim() };
    if (e instanceof SyntaxError) return { ok: false, reason: 'Claude returned something unreadable.' };
    throw e;
  }
}

const STR = { type: 'string' };
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

/** Translation for a word or phrase the learner just typed in. */
export function draftCard(spanish) {
  return askJson({
    kind: 'draft',
    system: `You help an English-speaking learner of Spanish write flashcards for words and phrases picked up in conversation; many are colloquial. Given a Spanish word or phrase, return a natural English translation as a native speaker would mean it.

"english": short and natural, flashcard-sized; separate different meanings with "; ". "literal": a word-for-word gloss only when it differs from the natural translation in a way that helps memory (like "tener hambre" → "to have hunger"), otherwise an empty string. "note": one short sentence only if a learner would otherwise misuse it (regional, vulgar, a false friend, needs the subjunctive, usted or tú), otherwise an empty string.`,
    user: spanish,
    schema: obj({ english: STR, literal: STR, note: STR }),
  });
}

/** Semantic suggestions: opposites, sets, word families, phrases needed in the same conversation. */
export function suggestWords({ deck, exclude, focus, tag, count = 12 }) {
  return askJson({
    kind: 'suggest',
    cache: false, // asking again should give new ideas
    system: `You suggest what an English-speaking learner of Spanish should learn next. They collect words and phrases as flashcards. You will get their whole deck.

Suggest ${count} new words or short phrases that connect to what they already know, because connected vocabulary sticks. Good connections:
- "opposite": the natural counterpart of something they know (grande → pequeño)
- "set": the missing members of a set they have started (days, colours, family members)
- "same-topic": a word they would need in the same conversation as one they know
- "family": a common word built on the same root as one they know (cansado → descansar)
- "structure": a short everyday sentence that shows a pattern worth having (tener que + infinitive, me gusta, ser and estar), using words they know
- "register": a politer, more casual or more current way to say something they know

Favour things people really say today, and match the level and register of their deck. Spread suggestions across the deck. Do not suggest a word that is easily mistaken for one in the deck because it looks or sounds alike. Never suggest anything already in the deck or in the excluded list.${focus ? '\n\nThe learner asked specifically for suggestions related to one card; make every suggestion connect to that card.' : ''}${tag ? '\n\nThe learner sorts cards into groups using tags of their own, and asked for suggestions to grow one group. You get the tag name and the cards that carry it. Work out what the group is about from the name and its cards together, then make every suggestion something that belongs in that group; filling in its obvious missing members comes first. "related_to" should be the card in the group that the suggestion sits closest to.' : ''}

For each suggestion: "spanish" as it should appear on the card (nouns with el or la, verbs in the infinitive, correct accents); "related_to" must be copied exactly from the deck; "reason" is one short sentence addressed to the learner explaining the link. Do not claim a historical origin in "reason".`,
    user: JSON.stringify({ deck, excluded: exclude, ...(focus ? { focus } : {}), ...(tag ? { tag } : {}) }),
    schema: obj({
      suggestions: {
        type: 'array',
        items: obj({ spanish: STR, english: STR, relation: { type: 'string', enum: ['opposite', 'set', 'same-topic', 'family', 'structure', 'register'] }, related_to: STR, reason: STR }),
      },
    }),
    effort: 'medium',
  });
}

/** Retells a recorded etymology as a short story. `facts` comes from storyFacts() in lib/breakdown.js. */
export function tellStory(facts) {
  return askJson({
    kind: 'story',
    system: `You retell the origin of a Spanish word for an English-speaking learner, so that the word becomes easier to remember. You get the etymology recorded in Wiktionary, and those of some Spanish words that share a root.

Write two to four short sentences, at most about 70 words, in plain modern English.

The learner relies on this being true:
- Every claim about where the word comes from must be in the etymologies given. Add no history, dates, anecdotes or roots from your own knowledge, even if you are confident of them.
- You may translate a Latin, Greek or Arabic word that appears there, say who a person or god named there was (Mercury, the Roman messenger god), and name an English word when the link is stated or is the same root plainly visible in the text given.
- If the etymology says "perhaps", "possibly" or "unknown", say so too.
- When the relatives given show a pattern (the days of the week, each named after a god), point it out: that is the best part.
- If the recorded etymology is too thin for a story, one plain sentence is enough.

Plain text only, no markdown, no preamble.`,
    user: JSON.stringify(facts),
    schema: obj({ story: STR }),
  });
}
