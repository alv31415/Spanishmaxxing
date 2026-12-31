// "Backup", on the Settings page: download a copy of the deck, upload one, and go back to a deck that was replaced.
// The server does the work (lib/backup.js). This file shows what would happen and asks before it does.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { plural, toast, withBusy } from './common.js';
import { MAX_BACKUP } from '../shared/limits.js';

const dateOf = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const timeOf = (ms) => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
/** "240 cards, 1032 reviews, the last on 28 December 2026" */
const describe = (d) => `${plural(d.cards, 'card')}, ${plural(d.reviews, 'review')}`
  + (d.lastReview ? `, the last on ${dateOf(d.lastReview)}` : d.lastAdded ? `, last card added on ${dateOf(d.lastAdded)}` : '');

/** The deck is another one now, so everything on the page is about cards that are gone: start afresh, here and in other tabs (app.js). */
function startAfresh(message) {
  try {
    sessionStorage.setItem('message', message); // shown once the page is back
    localStorage.setItem('deckReplaced', String(Date.now()));
  } catch { /* storage unavailable: no message, but the page still starts afresh */ }
  location.hash = '#/cards';
  location.reload();
}

export function backupBox() {
  const result = h('div', { 'aria-live': 'polite' }), earlier = h('div');
  const problem = (message) => fill(result, h('p', { class: 'problem' }, message));
  const input = h('input', { type: 'file', accept: '.db', hidden: true, onchange: () => { take(input.files[0]); input.value = ''; } }); // emptied, so that the same file can be chosen again
  let turn = 0; // when a second file is chosen while the first is still being read, the second wins

  async function take(file) {
    if (!file) return;
    const mine = ++turn;
    if (file.size > MAX_BACKUP) { problem(`${file.name} is larger than any backup of this app should be, so it was not read.`); return; }
    fill(result, h('p', { class: 'muted' }, `Reading ${file.name}…`));
    try {
      const seen = await api('POST', '/backup/preview', file);
      if (mine === turn) show(file, seen);
    } catch (e) { if (mine === turn) problem(e.message); }
  }

  function show(file, { backup, now }) {
    const empty = !now.cards && !now.reviews;
    const upload = async (button) => {
      try {
        const done = await withBusy(button, 'Uploading…', () => api('POST', '/backup', file));
        startAfresh(`Backup uploaded: ${plural(done.now.cards, 'card')}`);
      } catch (e) { problem(e.message); }
    };
    fill(result, h('div', { class: 'changed' },
      h('table', {},
        h('tr', {}, h('td', { class: 'muted' }, 'The backup'), h('td', {}, describe(backup))),
        h('tr', {}, h('td', { class: 'muted' }, 'Your deck now'), h('td', {}, empty ? 'empty' : describe(now)))),
      empty ? null : h('p', { class: 'small mt12' }, h('b', {}, 'The backup replaces your deck; the two are not mixed. '),
        'What you added or reviewed since the backup was made will not be in it. A copy of your deck as it is now is kept, and you can go back to it from here.'),
      h('div', { class: 'row mt12' },
        h('button', { class: 'btn primary', type: 'button', onclick: (e) => upload(e.target) }, empty ? 'Use this backup' : 'Replace my deck with this backup'),
        h('button', { class: 'btn', type: 'button', onclick: () => { turn++; fill(result); } }, 'Cancel'))));
  }

  async function drawEarlier() {
    const { decks } = await api('GET', '/backup/earlier');
    if (!decks.length) return;
    const goBack = async (deck, button) => {
      if (!confirm(`Go back to the deck with ${describe(deck)}?\n\nYour deck as it is now is kept in the same way.`)) return;
      try {
        await withBusy(button, 'Going back…', () => api('POST', `/backup/earlier/${deck.at}`));
        startAfresh(`Your earlier deck is back: ${plural(deck.cards, 'card')}`);
      } catch (e) { toast(e.message); }
    };
    fill(earlier,
      h('label', {}, 'Decks you replaced (the last five are kept)'),
      h('table', {}, decks.map((deck) => h('tr', {},
        h('td', { class: 'small' }, `Replaced ${timeOf(deck.at)}: ${describe(deck)}`),
        h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: (e) => goBack(deck, e.target) }, 'Go back to it'))))));
  }
  drawEarlier().catch(console.error); // the rest of the page does not wait for it

  return h('div', {},
    h('p', { class: 'muted small' }, 'A backup is a complete copy of your deck in one file: every card, its schedule, your review history, tags, texts, word lists and settings. '
      + 'Keep it somewhere other than this computer. It does not contain your AI keys, nor the colours chosen under Look.'),
    h('div', { class: 'row' },
      // an ordinary link: the browser saves what the server sends instead of showing it
      h('a', { class: 'btn', href: '/api/backup', download: '' }, 'Download a backup'),
      h('button', { class: 'btn', type: 'button', onclick: () => input.click() }, 'Upload a backup'), input),
    h('p', { class: 'muted small mt6' }, 'Uploading first shows what the backup holds. Nothing changes until you confirm.'),
    result, earlier);
}
