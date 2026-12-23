// The Discover page: ideas for what to learn next. Two lists: Claude's (connected by meaning) and
// the offline one (word families and common words).
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { session, toast, es, goAdd, withBusy } from '../ui/common.js';

export async function discoverView(ctx) {
  const box = h('div');

  // "Ask Claude" can aim at the whole deck or at one tag ("give me more colours").
  // Arriving from "Suggest more" on the Cards page preselects that tag (?tag=3 in the address).
  const tags = session.ai ? await api('GET', '/tags') : [];
  const wanted = Number(ctx.params.get('tag')) || 0;
  const target = !tags.length ? null : h('select', { class: 'scope', title: 'Ideas for the whole deck, or to grow one tag' },
    h('option', { value: 0 }, 'for the whole deck'),
    tags.map((t) => h('option', { value: t.id, selected: t.id === wanted }, `for “${t.name}”`)));
  const askButton = h('button', { class: 'btn primary', onclick: generate }, 'Ask Claude for ideas');

  async function generate() {
    const request = { tagId: Number(target?.value) || null };
    const r = await withBusy(askButton, 'Thinking…', () =>
      api('POST', '/suggestions/generate', request).catch((e) => ({ ok: false, reason: e.message })));
    if (!r.ok) { toast(r.reason); return; }
    toast(`${r.added} new ideas`);
    await draw();
  }

  async function addCard(s) {
    try {
      await api('POST', '/notes', {
        spanish: s.spanish, english: s.english,
        notes: s.source === 'claude' ? s.reason : '', // keep Claude's explanation on the card
        source: 'suggestion',
        tags: s.tag ? [s.tag] : [],                   // an idea requested for a tag joins that tag
      });
    } catch (e) {
      toast(e.message);
      return;
    }
    toast(`Added ${s.spanish}`);
    await draw();
  }

  async function dismiss(s) {
    await api('POST', '/suggestions/dismiss', { spanish: s.spanish });
    await draw();
  }

  const chip = (text, attrs = {}) => h('span', { class: 'chip', ...attrs }, text);
  const suggestion = (s) => h('div', { class: 'sugg' },
    h('div', {},
      h('div', {}, es(s.spanish)),
      h('div', {}, s.english),
      h('div', { class: 'why' }, s.reason),
      h('div', { class: 'row mt6' },
        s.tag ? chip('tag: ' + s.tag, { class: 'chip tag', title: 'Adding this card gives it this tag' }) : null,
        s.relation ? chip(s.relation) : null,
        s.related_to ? chip('↔ ' + s.related_to) : null,
        s.rank ? chip('top ' + Math.ceil(s.rank / 100) * 100, { title: 'How common it is in Spanish' }) : null)),
    h('div', { class: 'row top' },
      h('button', { class: 'btn', onclick: () => addCard(s) }, 'Add'),
      h('button', { class: 'btn quiet', title: 'See what it is made of', onclick: () => goAdd(s.spanish) }, 'Look'),
      h('button', { class: 'btn quiet', title: 'Do not suggest again', onclick: () => dismiss(s) }, 'Dismiss')));

  async function draw() {
    const d = await api('GET', '/suggestions');
    const noClaudeIdeas = d.ai
      ? 'Ask Claude for opposites, missing members of sets, and useful phrases based on your cards.'
      : 'Claude is not set up, so only dictionary-based ideas are shown below.';
    fill(box,
      h('h2', {}, 'Connected to what you know'),
      d.claude.length ? d.claude.map(suggestion) : h('p', { class: 'muted' }, noClaudeIdeas),
      h('h2', {}, 'Relatives of your words, and common words'),
      h('p', { class: 'muted small' },
        'From the dictionary, works offline. Words that look like one you are still learning are left out until you know it.'),
      d.offline.map(suggestion));
  }

  fill(ctx.page,
    h('div', { class: 'row spread' },
      h('h1', {}, 'Discover'),
      session.ai ? h('div', { class: 'row nowrap' }, target, askButton) : null),
    box);
  await draw();
}
