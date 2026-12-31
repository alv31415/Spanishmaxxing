// What the AI is asked, and in what form it must answer: drafting a card, explaining a
// sentence, suggesting words, telling a word's story, writing example sentences, translating a text line by line. These are the same for every provider; lib/ai.js does the sending.
//
// Each request also says two things about its answer (askJson in lib/ai.js explains both):
//   subject  what the answer is about; a saved answer is found again by it
//   usable   whether an answer is worth keeping: true, or the reason it is not
import { askJson, CARDS_ARE_MATERIAL } from './ai.js';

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
    usable: (d) => Boolean(d.english.trim()) || 'The AI returned no translation.',
  });
}

const LINES_TASK = `An English-speaking learner of the Spanish of Spain is memorising a passage line by line: a poem, song, speech, dialogue or story. You get its title and its lines in order. For each line return an English translation.

"english": a faithful, natural translation of that line alone, read in the context of the whole passage, and short enough for a flashcard. Stay close to the wording, because the learner uses the English to recall the exact Spanish; do not paraphrase freely or merge lines.

Return exactly one item per input line, in the same order.`;
// Added when the learner typed translations of their own for some lines.
const LINES_MINE = `Some lines come with "mine": the learner's own translation of that line, typed before asking you. Respect it. If it is right (it says what the line says, even if you would have worded it differently), return it exactly as they wrote it in "english" and leave "changed" empty. Only if it is wrong, misleading, or leaves out something that matters, return a corrected translation in "english" that stays as close to theirs as it can, and say in "changed", in at most 15 plain words, what was wrong with theirs. For lines without "mine", "changed" is empty.`;

/**
 * A translation for each line of a passage, translated as a whole so every line is read in context.
 * `mine`: the learner's own translation per line ('' where they typed none). The AI keeps the ones
 * that are right and corrects the others, saying why in `changed`.
 */
export function translateLines(title, lines, mine = []) {
  const typed = lines.some((_, i) => mine[i]);
  return askJson({
    kind: 'lines',
    system: typed ? `${LINES_TASK}\n\n${LINES_MINE}` : LINES_TASK,
    user: JSON.stringify({ title, lines: typed ? lines.map((spanish, i) => (mine[i] ? { spanish, mine: mine[i] } : { spanish })) : lines }),
    usable: (d) => d.lines.length === lines.length || 'The AI returned a different number of lines.', // merged or dropped lines cannot be matched to the text
    schema: obj({ lines: { type: 'array', items: obj(typed ? { english: STR, changed: STR } : { english: STR }) } }),
    effort: 'medium',
  });
}

/**
 * Do the AI's word roles match the sentence, one for one and in order? If the AI cut the sentence
 * differently, there is no telling which role belongs to which word, so the roles cannot be shown.
 */
export const rolesFit = (roles, words) => roles.length === words.length && roles.every((r, i) => r.text === words[i]);

/** What each word of a sentence is doing there, and the grammar patterns the sentence is built from. */
export function explainSentence({ sentence, english, words }, { extra = '', fresh = false, savedOnly = false } = {}) {
  return askJson({
    kind: 'sentence', extra, fresh, savedOnly,
    subject: sentence, // not the meaning: editing your card must not lose an explanation you paid for
    system: `An English-speaking learner of the Spanish of Spain is looking at one sentence or phrase on a flashcard and asks: why is it built this way? You get the sentence, its meaning when known, and the sentence already cut into words. Answer like a friend who speaks both languages well: the simplest explanation that is true.

Return three things.

"patterns": what makes this sentence different from how English would say it. Usually that is one thing, so give one item. Add a second only if there is another, unrelated surprise; two is the most. If it is built as in English, or is a greeting with nothing to explain, give none. For each, "pattern" is a short template (tener que + infinitive; cuando + subjunctive), and "note" is one or two short sentences, at most 30 words: what it means, then why it is built this way, pointing at the words of this sentence. For accidents with se, say plainly what happened: "I dropped my keys: the keys fell, and me says I had them". Things fall or get forgotten; not "fell on me" or "forgot itself". Do not list exceptions, other tenses or related patterns.

A good note, for "me duele la cabeza": "My head hurts. Spanish says the head hurts me, so duele goes with the head, and me says whose pain it is."

If it is a fixed expression, say so, and instead of grammar give the picture that leads from the words to the meaning, so that it can be remembered: for "tirar la toalla", "to give up: a boxer's corner throws in the towel to stop the fight". Do not rely on the learner knowing a similar English idiom, and do not present a guess as the origin.

If the sentence has a real mistake, say so first and give the usual way to say it.

"reuse": two short new sentences that use the same pattern with other very common words, so the learner can try it themselves: for "me duele la cabeza", "Me duelen los pies" and "¿Te duele la espalda?". "spanish" is the sentence in the Spanish of Spain, with its accents and punctuation; "english" is a natural translation. If you gave no pattern, or the sentence is a fixed expression with nothing to reuse, give none.

"words": exactly one item per input word, in the same order, with "text" copied exactly. "role": what the word means here, in everyday English, at most 8 words. For a small word give its job instead (que in "tengo que irme": "part of tener que, to have to"). Leave who does what to whom to the notes.

Use everyday words. Avoid grammar terms; if one is really useful (subjunctive), say in the same breath what it does here.

Speakers differ, so say "usually" or "more common" when that is the truth, and keep "never", "wrong" and "impossible" for what practically every speaker would reject. If you are not sure of a claim, leave it out. Plain text, no markdown.`,
    user: JSON.stringify({ sentence, meaning: english, words }),
    schema: obj({
      // The explanation comes first: the AI writes in this order, and labels written before it were sometimes wrong.
      patterns: { type: 'array', items: obj({ pattern: STR, note: STR }) },
      reuse: { type: 'array', items: obj({ spanish: STR, english: STR }) },
      words: { type: 'array', items: obj({ text: STR, role: STR }) },
    }),
    // There must be something to show. A greeting has no pattern, and that is a good answer as long
    // as its words are explained; no pattern and roles that do not match the words is an empty box.
    usable: (d) => d.patterns.some((p) => p.pattern.trim() && p.note.trim())
      || (rolesFit(d.words, words) && d.words.some((w) => w.role.trim()))
      || 'The AI returned no usable explanation.',
    effort: 'medium',
  });
}

/** What the learner can rewrite on the Discover page (setting `suggestPrompt`): what a good suggestion is. */
export const SUGGEST_INSTRUCTIONS = `You suggest what an English-speaking learner of Spanish should learn next. They collect words and phrases as flashcards. You will get cards from their deck.

Suggest 12 new words or short phrases that connect to what they already know, because connected vocabulary sticks. Good connections:
- "opposite": the natural counterpart of something they know (grande → pequeño)
- "set": the missing members of a set they have started (days, colours, family members)
- "same-topic": a word they would need in the same conversation as one they know
- "family": a common word built on the same root as one they know (cansado → descansar)
- "structure": a short everyday sentence that shows a pattern worth having (tener que + infinitive, me gusta, ser and estar), using words they know
- "register": a politer, more casual or more current way to say something they know

Favour things people really say today, and match the level and register of their deck. Spread suggestions across the deck. Do not suggest a word that is easily mistaken for one in the deck because it looks or sounds alike.`;

const RELATIONS = ['opposite', 'set', 'same-topic', 'family', 'structure', 'register'];

/**
 * The whole request for suggestions. The rules after the instructions are always sent, because the app
 * depends on them. `interests` is the learner's own description of what they would like to learn;
 * `opinions` is what they thought of earlier suggestions (lib/opinions.js).
 */
export function suggestRequest({ deck, exclude, focus, tag, total = 0, lists = [], instructions = '', interests = '', opinions = '' }) {
  // `total` is the size of the whole deck; often only a selection of it is sent (lib/suggest.js, deckSelection)
  const shown = deck.length + (tag?.cards.length || 0);
  const partial = total > shown
    ? `\n\nYou are shown ${shown} of the learner's ${total} cards, chosen to cover the deck. A suggestion may turn out to be a card you were not shown; the app leaves those out, so do not hold back for fear of it.` : '';
  // `lists` names the ready-made word lists the learner has fetched, whose words are not sent one by one
  const listed = lists.length
    ? `\n\nThe learner is also working through ready-made lists of the most common Spanish words for these levels, and will be given every word in them: ${lists.join(', ')}. Do not suggest words that would be on such a list.` : '';
  return {
    system: `${instructions || SUGGEST_INSTRUCTIONS} Never suggest anything already in the deck or in the excluded list.${partial}${listed}${focus ? '\n\nThe learner asked specifically for suggestions related to one card; make every suggestion connect to that card.' : ''}${tag ? '\n\nThe learner sorts cards into groups using tags of their own, and asked for suggestions to grow one group. You get the tag name and the cards that carry it. Work out what the group is about from the name and its cards together, then make every suggestion something that belongs in that group; filling in its obvious missing members comes first. "related_to" should be the card in the group that the suggestion sits closest to.' : ''}${interests ? `\n\nThe learner wrote this about what they are interested in: ${JSON.stringify(interests)}. Prefer suggestions that fit it${focus || tag ? ', as long as they also fit what was asked above' : ', while still connecting them to the deck'}.` : ''}${opinions ? `\n\n${opinions}` : ''}

For each suggestion: "spanish" as it should appear on the card (nouns with el or la, verbs in the infinitive, correct accents), in the Spanish of Spain (coche, móvil, vosotros) unless the learner's own text above asks for another; "related_to" must be copied exactly from the deck; "reason" is one short sentence addressed to the learner explaining the link. Do not claim a historical origin in "reason".`,
    user: JSON.stringify({ deck, excluded: exclude, ...(focus ? { focus } : {}), ...(tag ? { tag } : {}) }),
  };
}

/** Semantic suggestions: opposites, sets, word families, phrases needed in the same conversation. */
export function suggestWords(request) {
  return askJson({
    kind: 'suggest',
    cache: false, // asking again should give new ideas
    ...suggestRequest(request),
    schema: obj({
      suggestions: {
        type: 'array',
        items: obj({ spanish: STR, english: STR, relation: { type: 'string', enum: RELATIONS }, related_to: STR, reason: STR }),
      },
    }),
    effort: 'medium',
  });
}

/** The same request as one text, to paste into any chatbot. parseSuggestions() reads the answer. */
export function suggestPromptText(request) {
  const { system, user } = suggestRequest(request);
  return `${system}

${CARDS_ARE_MATERIAL}

Reply with only a JSON object in a code block, exactly in this shape, where "relation" is one of ${RELATIONS.map((r) => `"${r}"`).join(', ')}:

{"suggestions": [{"spanish": "", "english": "", "relation": "", "related_to": "", "reason": ""}]}

The learner's cards:

${user}`;
}

/**
 * The suggestions in an answer pasted back from a chatbot, or null if there are none. Chatbots add
 * remarks around the JSON and sometimes leave out a field, so only the two that make a card are required.
 */
export function parseSuggestions(text) {
  const data = firstJson(String(text ?? ''), (v) => Array.isArray(v) || Array.isArray(v?.suggestions));
  const list = Array.isArray(data) ? data : data?.suggestions ?? [];
  const field = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const ideas = list.slice(0, 60).filter((s) => field(s?.spanish) && field(s?.english)).map((s) => ({
    spanish: field(s.spanish), english: field(s.english), related_to: field(s.related_to), reason: field(s.reason, 1000),
    relation: RELATIONS.includes(s.relation) ? s.relation : '',
  }));
  return ideas.length ? ideas : null;
}

/** The first complete JSON value in a text that `wanted` accepts; null if there is none. */
function firstJson(text, wanted) {
  for (let start = text.search(/[{[]/); start >= 0;) {
    const end = closing(text, start);
    if (end > 0) {
      try { const v = JSON.parse(text.slice(start, end + 1)); if (wanted(v)) return v; } catch { /* brackets in ordinary text */ }
    }
    const next = text.slice(start + 1).search(/[{[]/);
    start = next < 0 ? -1 : start + 1 + next;
  }
  return null;
}

/** Where the bracket opened at `start` closes, ignoring brackets inside quotes; -1 if it never does. */
function closing(text, start) {
  let depth = 0, quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) return i;
  }
  return -1;
}

/** Three example sentences for one word, showing its different uses, built mostly from words the learner has. */
export function exampleSentences({ word, english, deck, opinions = '' }) {
  return askJson({
    kind: 'examples',
    extra: opinions, // what the learner thought of earlier example sentences
    cache: false,    // asking again should give different sentences; the ones in use are kept in ai_examples
    system: `You write example sentences for one flashcard of an English-speaking learner of the Spanish of Spain. You get the word or phrase, the meaning on their card, and some other words from their deck.

Write 3 short sentences that each use the word. Their purpose is to show how its meaning or job changes with what is around it:
- If the word has clearly different everyday uses (llevar gafas "wear", llevar una caja "carry", llevo dos años aquí "have been"), give each sentence a different one, the most common first.
- If the card's meaning says "(with -se)" or "(without -se)", the verb has two forms with different meanings: show both.
- If it really has one use, vary the situation and the grammar around it instead: a statement, a question, a negative or a casual reply.
- If the card's meaning fits only one of two words with the same spelling (el cura "priest", la cura "cure"), keep to that word.

Put the word in whatever form the sentence needs (verbs conjugated, nouns in the plural), but do not replace it with a relative or a synonym. An accent makes a different word: como is not cómo. If it is a phrase, keep the whole phrase.

Keep them natural, the way people in Spain speak today, and short: 3 to 9 words. If the word itself is only used in Latin America, write as people there speak. Build them as far as you can from the deck words and very common words, so that the word being studied is the hard part.

For each: "spanish" with correct accents and punctuation; "english" a natural translation; "sense" at most 6 English words saying what the word means or does in this sentence, which is what the learner compares across the three. Plain text, no markdown.`,
    user: JSON.stringify({ word, meaning_on_card: english, deck }),
    schema: obj({ examples: { type: 'array', items: obj({ spanish: STR, english: STR, sense: STR }) } }),
    effort: 'medium',
  });
}

/** Retells a recorded etymology as a short story. `facts` comes from storyFacts() in lib/breakdown.js. */
export function tellStory(facts, { extra = '', fresh = false, savedOnly = false } = {}) {
  return askJson({
    kind: 'story', extra, fresh, savedOnly,
    subject: facts.word, // not all the facts: they include relatives, which change as the dictionary is updated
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
    usable: (d) => Boolean(d.story.trim()) || 'The AI returned no story.',
  });
}
