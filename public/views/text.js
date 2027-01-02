// One text's page: its lines in order, the words in it you have no card for, and deleting it.
import { h, fill } from '../ui/dom.js';
import { api, apiOrNull } from '../ui/api.js';
import { toast, problem, es, plural, reviewTag } from '../ui/common.js';
import { openPanel, openCardPanel } from '../ui/panel.js';
import { speakAll, speakButton, canSpeak } from '../ui/speak.js';
import { gone } from '../shared/messages.js';

export async function textView(ctx) {
  const text = await apiOrNull('/texts/' + ctx.arg);
  if (!text) {
    fill(ctx.page, h('p', {}, gone('text'), ' ', h('a', { href: '#/texts' }, 'Back to texts')));
    return;
  }
  // A card edited, added or deleted in the side panel can change a line or the missing words.
  ctx.onDeckChanged(ctx.reload);

  const linked = text.lines.filter((l) => l.next_state === 2).length;
  const line = (l, i) => h('div', { class: 'line' },
    h('span', { class: 'n' }, i + 1),
    h('button', { type: 'button', class: 'body', title: 'Open this line’s card', onclick: () => openCardPanel(l.note_id) },
      es(l.spanish),
      h('div', { class: 'muted small' }, l.english, l.needs_check ? h('span', { class: 'chip flag' }, 'check') : null)),
    speakButton(l.spanish));

  // Shown only after "Delete" is pressed: the two ways of deleting, spelled out.
  const deleteChoice = h('div', { class: 'row', hidden: true },
    h('span', { class: 'muted small' }, 'Delete this text and…'),
    h('button', { class: 'btn', onclick: () => remove(false) }, 'keep its cards'),
    h('button', { class: 'btn danger', title: 'Cards you had before this text are kept', onclick: () => remove(true) }, 'delete its cards too'),
    h('button', { class: 'btn quiet', onclick: () => { deleteChoice.hidden = true; } }, 'Cancel'));
  let deleting = false; // a second press would ask to delete a text that is gone
  async function remove(cards) {
    if (deleting) return;
    deleting = true; // stays on once it is deleted, until the page is left
    try { await api('DELETE', '/texts/' + text.id + (cards ? '?cards=1' : '')); } catch (e) {
      deleting = false;
      problem(e.message);
      return;
    }
    toast(`Deleted “${text.title}”`);
    if (ctx.isCurrent()) location.hash = '#/texts'; // not if you went to another page while it was being deleted
  }

  fill(ctx.page,
    h('p', {}, h('a', { class: 'muted small', href: '#/texts' }, '← Texts')),
    h('h1', { lang: 'es' }, text.title),
    h('p', { class: 'muted' }, `${plural(text.lines.length, 'line')} · ${linked} linked to the line before`),
    h('div', { class: 'row' },
      text.tagId ? h('button', { class: 'btn primary', onclick: () => reviewTag(text.tagId, text.tag) }, 'Review this text') : null,
      canSpeak() && text.lines.length ? h('button', { class: 'btn', onclick: () => speakAll(text.lines.map((l) => l.spanish)) }, '🔊 Play it all') : null),

    h('div', { class: 'passage-lines' }, text.lines.map(line)),

    text.missing.length ? [
      h('h2', {}, `${plural(text.missing.length, 'word')} here you have no card for`),
      h('p', { class: 'muted small' }, 'Click a word to see it or add it as a card. Common words like ', h('i', { lang: 'es' }, 'de'), ' and ', h('i', { lang: 'es' }, 'que'), ' are left out.'),
      h('div', { class: 'pills' }, text.missing.map((w) =>
        h('button', { class: 'pill', title: w.gloss, onclick: () => openPanel({ text: w.word, type: 'word' }) }, es(w.text)))),
    ] : null,

    h('div', { class: 'row mt20' },
      h('button', { class: 'btn quiet danger', onclick: () => { deleteChoice.hidden = false; } }, 'Delete text')),
    deleteChoice);
}
