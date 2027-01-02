// "Add a list from a link", inside Word lists on the Discover page: paste a link to a CSV file, see what
// it holds, then keep it as a word list like the ready-made ones.
// The server does the downloading and the reading (lib/link.js, lib/list-sources.js). This file asks it, shows
// the answer, and puts the two questions that only you can answer: may the app get lists from this site
// (asked before the site is contacted at all), and, for an enormous file, do you want that many words.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { problem, plural, withBusy, es } from './common.js';
import { AUTO_TRANSLATED, IN_YOUR_CARDS, columnsRead, extraFields, firstLineDoubt } from '../shared/messages.js';
import { latestOnly } from '../shared/latest-only.js';

const small = (text) => h('div', { class: 'muted' }, text);
const table = (titles, rows) => h('div', { class: 'scroll-x' }, h('table', { class: 'changes' }, h('tr', {}, titles.map((t) => h('th', {}, t))), rows));

/** Words of the list: what each would say as a card. */
const wordTable = (words) => table(['Spanish', 'English', ''], words.map((w) => h('tr', {},
  h('td', {}, es(w.spanish)),
  h('td', { class: 'small' }, w.english, w.guessed ? small(AUTO_TRANSLATED) : null),
  h('td', { class: 'muted small' }, w.have ? IN_YOUR_CARDS : ''))));

/** The rows of the file that would not be used, and why. */
const leftOutTable = (rows) => table(['Line', 'Spanish', 'English', 'Why'], rows.map((r) => h('tr', { class: 'set-aside' },
  h('td', { class: 'muted small' }, r.line),
  h('td', { lang: 'es' }, r.spanish),
  h('td', { class: 'small' }, r.english),
  h('td', { class: 'small' }, r.status === 'twice' ? 'repeated in the file: the first one counts' : r.why))));

/** The question about a site, asked once for each: when you preview a list, and when a list you have needs its site (or a new one) allowed. */
const SEES_YOU = 'Like any website you visit, the site will see your IP address.';
const mayContact = (site, from) => confirm((from ? `This link redirects to ${site}. Get the list from there?` : `Get this list from ${site}?`)
  + `\n\nIf you add the list, the app will check it for updates when you open it. ${SEES_YOU}`);
export const mayCheck = (site) => confirm(`Allow ${site}?\n\nThe app will check this list for updates when you open it. ${SEES_YOU}`);

/**
 * The whole part. Returns { el, sites }: its element, made once and kept (what you typed stays while the
 * lists above it are redrawn), and sites(list), which shows the sites you allowed.
 *   checkSwitch  (checked, onchange) => element: the "Check what I already know first" switch of the other lists
 *   added        called with (list, placement) once the list is stored
 *   changed      called after a site was removed, because its lists are then no longer checked
 */
export function listLink({ checkSwitch, added, changed }) {
  const result = h('div', { 'aria-live': 'polite' }); // a screen reader says what appears here
  const allowed = h('div');
  const address = h('input', { type: 'url', placeholder: 'https://…', autocomplete: 'off', spellcheck: false, 'aria-label': 'Link to a word list' });
  const look = h('button', { class: 'btn', type: 'submit' }, 'Preview');
  const beginPreview = latestOnly(); // when a second link is previewed while the first is still downloading, the second wins
  const problem = (message) => fill(result, h('p', { class: 'problem small' }, message));

  /**
   * Sends the request, and asks you about a site when the server says it needs to know: first about the
   * site in the link, then about any that one redirects to. Resolves with null if you said no.
   */
  async function withYourYes(send) {
    const yes = [];
    for (;;) {
      try { return await send(yes); } catch (e) {
        const site = e.status === 409 ? e.data?.askTrust : null;
        if (!site || yes.includes(site)) throw e;
        if (!mayContact(site, yes.at(-1))) return null;
        yes.push(site);
      }
    }
  }

  async function see(e) {
    e.preventDefault();
    const stillLatest = beginPreview();
    fill(result);
    try {
      const seen = await withBusy(look, 'Downloading…', () => withYourYes((trust) => api('POST', '/lists/link/preview', { url: address.value, trust })));
      if (seen && stillLatest()) show(seen);
    } catch (err) { if (stillLatest()) problem(err.message); }
  }

  function show(seen) {
    const n = seen.counts, out = n.twice + n.bad;
    const doubt = firstLineDoubt(seen); // '' when the first line was surely column names
    const close = (label) => h('button', { class: 'btn', type: 'button', onclick: () => { beginPreview(); fill(result); } }, label);
    const read = [['Spanish', seen.columns.spanish], ['English', seen.columns.english]].filter(([, from]) => from).map(([name, from]) => (from === name ? from : `${from} → ${name}`));
    const name = h('input', { type: 'text', value: seen.name, maxLength: 40, id: 'link-list-name' });
    let placement = false;

    const add = async (button) => {
      const many = (words) => confirm(`This list has ${words.toLocaleString()} words, which could slow the app down. Continue?`);
      const send = (sure) => withYourYes((trust) => api('POST', '/lists/link', { url: seen.url, name: name.value, placement, trust, sure }));
      if (seen.askSure && !many(n.words)) return;
      let list;
      try {
        list = await withBusy(button, 'Adding…', async () => {
          try { return await send(seen.askSure); } catch (e) {
            if (e.status !== 409 || !e.data?.askSure) throw e; // else: the file has grown that large since you looked at it
            return many(e.data.askSure) ? send(true) : null;
          }
        });
      } catch (e) { problem(e.message); return; }
      if (!list) return;
      beginPreview(); // a preview still on its way must not appear over the list just added
      address.value = '';
      fill(result);
      added(list, placement);
    };

    fill(result,
      h('p', {}, h('b', {}, `${plural(n.words, 'word')} from ${seen.site}. `),
        h('span', { class: 'muted' }, columnsRead(seen.headerless, read))),
      doubt ? h('p', { class: 'small' }, doubt) : null,
      seen.extra?.count ? h('p', { class: 'small' }, extraFields(seen.extra)) : null,
      n.have ? h('p', { class: 'small' }, `${n.have} of them ${n.have === 1 ? 'is' : 'are'} already in your cards, which won’t change.`) : null,
      n.guessed ? h('details', {},
        h('summary', { class: 'small' }, `${plural(n.guessed, 'word')} without English, so the card will use the dictionary’s translation and be marked for you to check`),
        wordTable(seen.guesses),
        seen.guesses.length < n.guessed ? h('p', { class: 'muted small' }, `The first ${seen.guesses.length} are shown.`) : null) : null,
      out ? h('details', {},
        h('summary', { class: 'small' }, `What would not be added (${out})`),
        leftOutTable(seen.notUsed),
        seen.notUsed.length < out ? h('p', { class: 'muted small' }, `The first ${seen.notUsed.length} are shown.`) : null) : null,
      h('p', { class: 'muted small' }, seen.sample.length < n.words ? `The first ${seen.sample.length} words:` : 'Every word:'),
      wordTable(seen.sample),
      seen.already ? [h('p', {}, 'You already have this list.'), close('Close')] : [
        h('label', { for: 'link-list-name' }, 'Name (also becomes the tag of its cards)'),
        name,
        checkSwitch(false, (e) => { placement = e.target.checked; }),
        h('div', { class: 'row mt12' }, h('button', { class: 'btn primary', type: 'button', onclick: (e) => add(e.target) }, 'Add this list'), close('Cancel')),
      ]);
  }

  /** The sites you allowed, each with a way to take that back. */
  function sites(list = []) {
    const remove = async (site, button) => {
      try { await withBusy(button, 'Removing…', () => api('POST', '/lists/sites/forget', { site })); } catch (e) { problem(e.message); return; }
      await changed();
    };
    fill(allowed, !list.length ? null : h('details', {},
      h('summary', { class: 'muted small' }, `Allowed sites (${list.length})`),
      h('p', { class: 'muted small' }, 'If you remove a site, you’ll keep its lists, but they won’t be checked for updates.'),
      h('ul', { class: 'small' }, list.map((site) => h('li', {}, site, ' ',
        h('button', { class: 'btn quiet small', type: 'button', onclick: (e) => remove(site, e.target) }, 'Remove'))))));
  }

  const el = h('div', { class: 'listlink' },
    h('h3', {}, 'Add a list from a link'),
    h('p', { class: 'muted small' }, 'Paste a link to a Google Sheet or a CSV file with a column named ', h('b', {}, 'Spanish'), ' and, if possible, one named ', h('b', {}, 'English'),
      '. A Google Sheet has to be shared with anyone who has the link.'),
    h('form', { class: 'row', onsubmit: see }, address, look),
    result, allowed);
  return { el, sites };
}
