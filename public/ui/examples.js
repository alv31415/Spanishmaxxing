// "In context": the example sentences of a card (see lib/examples.js for where they come from).
// One list, shown in three places: a card's page, the card in the side panel, and the answer side
// of a card being reviewed.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { session, es, toast, askAi, deckChanged } from './common.js';
import { speakButton } from './speak.js';
import { opinionBar } from './opinion.js';
import { isSentence } from '../shared/spanish.js';

/** One sentence: the Spanish, a play button, the English, and what the word means here. */
const sentence = (e) => h('div', { class: 'context' },
  h('div', {}, es(e.spanish), speakButton(e.spanish)),
  h('div', { class: 'muted small' },
    e.english,
    e.sense ? h('span', { class: 'chip', title: 'What the word means in this sentence' }, e.sense) : null,
    e.source === 'card' ? h('span', { class: 'chip', title: 'This sentence is one of your own cards' }, 'your card') : null,
    e.source === 'text' ? h('span', { class: 'chip', title: 'A line of this text' }, e.title) : null));

/** The plain list, for the answer side of a review card. Null when there is nothing to show. */
export const exampleList = (examples) => (examples?.length ? h('div', {}, examples.map(sentence)) : null);

/**
 * The heading and the list and, when an AI is set up, a button that asks for new sentences. The AI's
 * sentences can be judged as a set; what you say is told to it the next time it writes examples, for
 * any card. A card that is a sentence itself has no button, and no box when nothing was found (`examples`
 * is then null).
 *   word  what the card says, told to the AI along with your opinion
 */
export function examplesBox(noteId, examples, word) {
  if (!examples) return null;
  const box = h('div');
  const draw = (list) => {
    const ask = (e) => askAi(e.target, async () => {
      const r = await api('POST', `/notes/${noteId}/examples`).catch((err) => ({ ok: false, reason: err.message }));
      if (!r.ok) { toast(r.reason); return; }
      draw(r.examples);
      deckChanged(); // the Review page behind the side panel shows them too
    });
    const fromAi = list.filter((e) => e.source === 'ai');
    fill(box,
      h('h2', {}, 'In context'),
      exampleList(list) || h('p', { class: 'muted small' },
        'No examples yet. Longer cards of yours and lines of your texts that use this word, in any form, show up here by themselves.'),
      session.ai && !isSentence(word) ? h('div', { class: 'row mt12' },
        h('button', { type: 'button', class: 'btn', onclick: ask, title: 'Three short sentences showing its different uses' + (fromAi.length ? '. They replace the ones above' : '') },
          fromAi.length ? `Ask ${session.aiName} for different ones` : `Ask ${session.aiName} for examples`)) : null,
      fromAi.length ? opinionBar({
        kind: 'example', text: fromAi.map((e) => e.spanish).join(' / '), context: word,
        question: `Are ${session.ai ? session.aiName : 'the AI'}’s sentences useful?`,
      }) : null);
  };
  draw(examples);
  return box;
}
