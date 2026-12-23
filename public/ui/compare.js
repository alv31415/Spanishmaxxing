// The "easy to mix up" box: a word next to the ones it is confused with, with the letters that tell
// them apart underlined. Shown with the answer in Review, on a card's page, and on the Add form.
import { h } from './dom.js';
import { speakButton } from './speak.js';
import { bareWord } from '../shared/spanish.js';
import { differences } from '../shared/similar.js';

const marked = (word, other) => h('span', { class: 'es', lang: 'es' },
  differences(word, other).map(([piece, differs]) => (differs ? h('u', {}, piece) : piece)));

/**
 *   word    the word in question
 *   others  rows from lookalikes() in lib/similar.js: { word, english, why, times }
 *   english the meaning of `word`; given, it gets a line of its own above the others
 */
export function compareBox(word, others, { english = '', title = 'Easy to mix up' } = {}) {
  const mine = bareWord(word);
  const row = (text, against, meaning, note) => h('div', { class: 'cmp' },
    marked(text, against), h('span', {}, meaning), h('span', { class: 'muted small' }, note), speakButton(text));
  return h('div', { class: 'compare' },
    h('div', { class: 'why-label' }, title),
    english ? row(mine, bareWord(others[0].word), english, '') : null,
    others.map((o) => row(bareWord(o.word), mine, o.english, o.times > 1 ? `${o.why} · mixed up ${o.times} times` : o.why)));
}
