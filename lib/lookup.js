// What the page asks about Spanish text before it is a card: its breakdown, a drafted card, and the
// story of a word. Each combines the dictionary with the AI's answer when there is one. They live
// here, not in server.js, so that the route table stays a plain list and the tests can call them
// without starting a server.
//
// `ask` in draft() and story() is the function that calls the AI. The tests pass a stand-in, so they
// can check what happens with any answer without spending credits.
import { autoEnglish, withArticle } from './dictionary.js';
import { breakdown, deckIndex, originOf, storyFacts } from './breakdown.js';
import { lookalikes } from './similar.js';
import { FALSE_FRIENDS } from './false-friends.js';
import { equivalents } from './latin-american.js';
import { draftCard, tellStory } from './prompts.js';
import { httpError } from './errors.js';
import { opinionsFor } from './opinions.js';
import { freshFor, undoOf } from './ai.js';
import { bareWord, cardKey, hasWord } from '../public/shared/spanish.js';

/** Everything the Add page shows while you type. */
export function describe(rawText) {
  const text = String(rawText ?? '').trim();
  if (!hasWord(text)) throw httpError(400, 'Type some Spanish.');
  const idx = deckIndex(); // reads the whole deck, so build it once and share it (this runs as you type)
  const noteId = idx.exact.get(cardKey(text)) ?? null, bare = bareWord(text);
  const article = withArticle(bare);
  return {
    text,
    tree: breakdown(text, idx),
    ...autoEnglish(text),
    noteId,                                                                  // already one of your cards
    withArticle: article && cardKey(text) === bare ? article : '',           // "gato" typed: suggest "el gato"
    otherNoteId: noteId ? null : idx.bare.get(bare) ?? null,                 // you have it with another article
    lookalikes: lookalikes(text, { noteId }),                                // cards you might mix it up with
    falseFriend: FALSE_FRIENDS[bare] || '',
    equivalents: equivalents(text),                                          // coche is carro in Latin America
  };
}

/** A drafted card: the AI's when available (`ai` true and it answers), otherwise the dictionary's. */
export async function draft(rawSpanish, { ai = true, ask = draftCard } = {}) {
  const spanish = String(rawSpanish ?? '').trim();
  if (!hasWord(spanish)) throw httpError(400, 'Type some Spanish.');
  const offline = { ...autoEnglish(spanish), literal: '', note: '', source: 'dictionary' };
  if (!ai) return offline;
  const res = await ask(spanish);
  if (!res.ok) return { ...offline, aiError: res.reason };
  return { ...res.data, english: res.data.english.trim() || offline.english, source: 'ai' };
}

/**
 * The story of a word. The facts are always Wiktionary's; the AI only retells them. Without it
 * the recorded etymology is shown as it is. `origin` is returned either way, so the page can
 * always show and link the source next to the story.
 * `rewrite`: the story you have now, when you asked for another one. The AI is then asked again,
 * told what you have and what you said of it, and its new answer replaces the saved one. The answer
 * then carries `undo`, which puts the replaced one back (undoRewrite in lib/ai.js); `again` says
 * this is another try at a rewrite not kept yet, so that `undo` still leads to the first one.
 * `saved`: the AI's story only if there is a saved one; never a request. It is what the side panel
 * asks first, and all it asks unless you press its button or chose to be told at once in Settings.
 */
export async function story(rawText, { ask = tellStory, rewrite = '', again = false, saved = false } = {}) {
  const word = bareWord(rawText);
  if (!word) throw httpError(400, 'Nothing to explain.');
  const origin = originOf(word), facts = storyFacts(word);
  if (!origin) return { story: '', source: 'none', origin: null }; // nothing recorded: say nothing, never invent
  const res = await ask(facts, { savedOnly: saved, extra: opinionsFor('story', { rewrite }), fresh: freshFor(rewrite, again) });
  const told = res.ok ? res.data.story.trim() : '';
  if (told) return { story: told, source: 'ai', origin, ...undoOf(res) };
  if (res.unasked) return { story: '', source: 'wiktionary', origin }; // nothing went wrong: the AI was simply not asked
  return { story: '', source: 'wiktionary', origin, aiError: res.reason };
}
