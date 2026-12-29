// "How it is said": the letters of a word that are not said the way they look (public/shared/letters.js).
// Shown where the stress is explained: in the side panel, and with the breakdown of a card.
import { h } from './dom.js';
import { es } from './common.js';
import { textLetterNotes } from '../shared/letters.js';

/** The notes for a text, or null when every letter is said as expected. */
export function lettersBox(text) {
  const notes = textLetterNotes(text);
  if (!notes.length) return null;
  const several = new Set(notes.flatMap((n) => n.words)).size > 1; // then say which word each note is about
  return h('div', { class: 'letters' },
    h('div', { class: 'why-label' }, 'How it is said'),
    h('div', { class: 'roles' }, notes.map((n) => [
      h('b', { lang: 'es' }, n.letters),
      h('span', { class: 'muted' }, n.how, several ? [' (', n.words.map((w, i) => [i ? ', ' : '', es(w)]), ')'] : ''),
    ])));
}
