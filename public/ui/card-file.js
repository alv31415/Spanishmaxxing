// "Import cards from a file", on the Add page: choose or drop a CSV file, see what it holds, then add its cards.
// The server understands the file (lib/csv.js, lib/cardfile.js). This file gets its text there and shows the answer.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { problem, plural, withBusy, deckChanged, session } from './common.js';
import { tagEditor } from './tags.js';
import { textOf } from '../shared/text-of.js';
import { ASK_ABOVE, MAX_FILE } from '../shared/limits.js';
import { AUTO_TRANSLATED, IN_YOUR_CARDS, columnsRead, extraFields, firstLineDoubt } from '../shared/messages.js';
import { latestOnly } from '../shared/latest-only.js';

const megabytes = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const small = (...text) => h('div', { class: 'muted' }, text);
const cardLink = (id, text) => h('a', { href: '#/note/' + id }, text);

/** What happens to one row of the file. */
function happens(r) {
  if (r.status === 'bad') return `not added: ${r.why}`;
  if (r.status === 'twice') return 'repeated in the file: the first one counts';
  if (r.status === 'have') return cardLink(r.noteId, IN_YOUR_CARDS);
  return ['becomes a card', r.like ? small('you also have “', cardLink(r.like.id, r.like.spanish), '”') : null];
}

/** Rows of the file as a table: what the app read in each, and what happens to it. */
const rowTable = (rows) => h('div', { class: 'scroll-x' }, h('table', { class: 'changes' },
  h('tr', {}, ['Line', 'Spanish', 'English', 'What happens'].map((title) => h('th', {}, title))),
  rows.map((r) => h('tr', { class: r.status === 'new' ? '' : 'set-aside' },
    h('td', { class: 'muted small' }, r.line),
    h('td', { lang: 'es' }, r.spanish),
    h('td', { class: 'small' }, r.english, r.guessed ? small(AUTO_TRANSLATED) : null),
    h('td', { class: 'small' }, happens(r))))));

/** The whole part of the page. `allTags`: every tag that exists (GET /api/tags), for the tag picker. */
export function cardFile(allTags = []) {
  const result = h('div', { 'aria-live': 'polite' });
  // Emptying the value lets you choose the same file again after correcting it: the browser only reports a change.
  const input = h('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv,text/plain', hidden: true, onchange: () => { take(input.files[0]); input.value = ''; } });
  const zone = h('div', { class: 'dropzone',
    ondragover: (e) => { e.preventDefault(); zone.classList.add('over'); }, // without preventDefault the browser would open the file itself
    ondragleave: () => zone.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); zone.classList.remove('over'); take(e.dataTransfer.files[0]); },
  }, 'Drop a file here, or ', h('button', { class: 'btn', type: 'button', onclick: () => input.click() }, 'Choose a file'), input);
  const problem = (message) => fill(result, h('p', { class: 'problem' }, message));
  const beginReading = latestOnly(); // when a second file is chosen while the first is still being read, the second wins

  async function take(file) {
    if (!file) return;
    const stillLatest = beginReading();
    if (file.size > MAX_FILE) {
      problem(`${file.name} is ${megabytes(file.size)}. The limit is ${megabytes(MAX_FILE)}.`);
      return;
    }
    fill(result, h('p', { class: 'muted' }, `Reading ${file.name}…`));
    try {
      const text = textOf(new Uint8Array(await file.arrayBuffer()));
      const seen = await api('POST', '/notes/file/preview', { text });
      if (stillLatest()) show(file, text, seen);
    } catch (e) { if (stillLatest()) problem(e.message); }
  }

  function show(file, text, seen) {
    const n = seen.counts, tags = tagEditor([], allTags);
    const doubt = firstLineDoubt(seen); // '' when the first line was surely column names
    const names = { spanish: 'Spanish', english: 'English', notes: 'Notes', tags: 'Tags' };
    // "Español → Spanish", or just "Spanish" when the file uses the same name
    const read = Object.entries(seen.columns).filter(([, from]) => from).map(([field, from]) => (from === names[field] ? from : `${from} → ${names[field]}`));
    const add = async (button) => {
      const sure = n.new > ASK_ABOVE;
      if (sure && !confirm(`This will add ${n.new.toLocaleString()} cards, which could slow the app down. Continue?`)) return;
      let done;
      try {
        done = await withBusy(button, 'Adding…', () => api('POST', '/notes/file', { text, tags: tags.get(), sure }));
      } catch (e) { problem(e.message); return; }
      fill(result, h('p', {}, h('b', {}, `${plural(done.added, 'card')} added from ${file.name}. `),
        `You’ll see them in Review, up to ${plural(session.settings.newPerDay, 'new card')} a day. `, h('a', { href: '#/cards' }, 'See your cards')));
      deckChanged();
    };
    fill(result,
      h('p', {}, h('b', {}, file.name), ` · ${plural(n.rows, 'row')}. `,
        h('span', { class: 'muted' }, columnsRead(seen.headerless, read))),
      doubt ? h('p', { class: 'small' }, doubt) : null,
      seen.extra?.count ? h('p', { class: 'small' }, extraFields(seen.extra)) : null,
      h('p', {}, h('b', {}, n.new ? `${plural(n.new, 'new card')} would be added.` : 'This file holds no new cards.'),
        n.have ? ` ${n.have} you already have.` : '', n.twice ? ` ${n.twice} repeated in the file.` : '', n.bad ? ` ${plural(n.bad, 'row')} cannot be a card.` : ''),
      n.guessed ? h('p', { class: 'small' }, `${plural(n.guessed, 'card')} ${n.guessed === 1 ? 'has no English, so it’ll' : 'have no English, so they’ll'} use the dictionary’s translation. ${n.guessed === 1 ? 'It’ll' : 'They’ll'} be marked for you to check.`) : null,
      n.like ? h('p', { class: 'small' }, `${plural(n.like, 'card')} ${n.like === 1 ? 'matches' : 'match'} one you already have except for el or la. ${n.like === 1 ? 'It’ll' : 'They’ll'} still be added, since the meaning can differ (mañana, la mañana).`) : null,
      seen.notAdded.length ? h('details', {},
        h('summary', { class: 'small' }, `What would not be added (${n.rows - n.new})`),
        rowTable(seen.notAdded),
        seen.notAdded.length < n.rows - n.new ? h('p', { class: 'muted small' }, `The first ${seen.notAdded.length} are shown.`) : null) : null,
      h('p', { class: 'muted small' }, seen.sample.length < n.rows ? `The first ${seen.sample.length} rows, as the app read them:` : 'Every row, as the app read it:'),
      rowTable(seen.sample),
      n.new ? [h('label', {}, 'Tags for these cards (optional)'), tags.el] : null,
      h('div', { class: 'row mt12' },
        n.new ? h('button', { class: 'btn primary', type: 'button', onclick: (e) => add(e.target) }, `Add ${plural(n.new, 'card')}`) : null,
        h('button', { class: 'btn', type: 'button', onclick: () => { beginReading(); fill(result); } }, n.new ? 'Cancel' : 'Close')));
  }

  return h('section', { class: 'cardfile' },
    h('h2', {}, 'Import cards from a file'),
    h('p', { class: 'muted' }, 'Upload a CSV file with one card per line. The first line should name the columns: ',
      h('b', {}, 'Spanish'), ', and optionally ', h('b', {}, 'English'), ', ', h('b', {}, 'Notes'), ' and ', h('b', {}, 'Tags'),
      '. Missing translations are filled in from the dictionary. You’ll see a preview before anything is added.'),
    zone, result);
}
