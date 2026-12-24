// Spain and Latin America: the box that says what a word is called on the other side (coche: carro),
// and the switch above a verb table. The words come from lib/latin-american.js.
import { h } from './dom.js';
import { es, session } from './common.js';

/** The box for what equivalents() found in a text, or null when there is nothing or it is switched off in Settings. */
export function equivalentsBox(items) {
  if (!session.settings.latinAmerica || !items?.length) return null;
  return h('div', { class: 'equivalents' }, items.map((item) => h('div', {},
    h('div', { class: 'why-label' }, `In ${item.place}`),
    h('p', {}, es(item.word), h('span', { class: 'muted' }, ` (${item.english}) → `),
      item.others.map((o, i) => [i ? ', ' : '', es(o.word), o.where ? h('span', { class: 'muted small' }, ` ${o.where}`) : null])),
    item.warning ? h('p', { class: 'small' }, item.warning) : null)));
}

/** Two buttons over a verb table: Spain's persons, or Latin America's. `set` receives true for Latin America. */
export const regionToggle = (american, set, { centered = false } = {}) => h('div', { class: 'region' + (centered ? ' centered' : '') },
  [['Spain', false], ['Latin America', true]].map(([label, value]) => h('button', {
    type: 'button', class: 'chip pick' + (american === value ? ' on' : ''), 'aria-pressed': String(american === value), onclick: () => set(value),
  }, label)),
  american ? h('span', { class: 'muted small' }, 'ustedes instead of vosotros') : null);
