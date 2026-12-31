// "Add many from a file", on the Add page: choose or drop a CSV file, see what it holds, then add its cards.
// The server understands the file (lib/csv.js, lib/cardfile.js). This file gets its text there and shows the answer.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { toast, plural, withBusy, deckChanged, session } from './common.js';
import { tagEditor } from './tags.js';
import { textOf } from '../shared/text-of.js';
import { ASK_ABOVE, MAX_FILE } from '../shared/limits.js';

const megabytes = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const small = (...text) => h('div', { class: 'muted' }, text);
const cardLink = (id, text) => h('a', { href: '#/note/' + id }, text);

/** What happens to one row of the file. */
function happens(r) {
  if (r.status === 'bad') return `not added: ${r.why}`;
  if (r.status === 'twice') return 'repeated in the file: the first one counts';
  if (r.status === 'have') return cardLink(r.noteId, 'you already have this card');
  return ['becomes a card', r.like ? small('you also have “', cardLink(r.like.id, r.like.spanish), '”') : null];
}

/** Rows of the file as a table: what the app read in each, and what happens to it. */
const rowTable = (rows) => h('div', { class: 'scroll-x' }, h('table', { class: 'changes' },
  h('tr', {}, ['Line', 'Spanish', 'English', 'What happens'].map((title) => h('th', {}, title))),
  rows.map((r) => h('tr', { class: r.status === 'new' ? '' : 'set-aside' },
    h('td', { class: 'muted small' }, r.line),
    h('td', { lang: 'es' }, r.spanish),
    h('td', { class: 'small' }, r.english, r.guessed ? small('from the dictionary, to check') : null),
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
  let turn = 0; // when a second file is chosen while the first is still being read, the second wins

  async function take(file) {
    if (!file) return;
    const mine = ++turn;
    if (file.size > MAX_FILE) {
      problem(`${file.name} is ${megabytes(file.size)}. A file larger than ${megabytes(MAX_FILE)} is not read: no list of cards should be that large.`);
      return;
    }
    fill(result, h('p', { class: 'muted' }, `Reading ${file.name}…`));
    try {
      const text = textOf(new Uint8Array(await file.arrayBuffer()));
      const seen = await api('POST', '/notes/file/preview', { text });
      if (mine === turn) show(file, text, seen);
    } catch (e) { if (mine === turn) problem(e.message); }
  }

  function show(file, text, seen) {
    const n = seen.counts, tags = tagEditor([], allTags);
    const names = { spanish: 'Spanish', english: 'English', notes: 'Notes', tags: 'Tags' };
    // "Español → Spanish", or just "Spanish" when the file uses the same name
    const read = Object.entries(seen.columns).filter(([, from]) => from).map(([field, from]) => (from === names[field] ? from : `${from} → ${names[field]}`));
    const add = async (button) => {
      const sure = n.new > ASK_ABOVE;
      if (sure && !confirm(`This would add ${n.new.toLocaleString()} cards at once. A deck that large can make the app slower. Add them all?`)) return;
      let done;
      try {
        done = await withBusy(button, 'Adding…', () => api('POST', '/notes/file', { text, tags: tags.get(), sure }));
      } catch (e) { toast(e.message); return; }
      fill(result, h('p', {}, h('b', {}, `${plural(done.added, 'card')} added from ${file.name}. `),
        `They wait as new cards and come up in Review under your daily limit (${session.settings.newPerDay} new cards a day). `, h('a', { href: '#/cards' }, 'See your cards')));
      deckChanged();
    };
    fill(result,
      h('p', {}, h('b', {}, file.name), ` · ${plural(n.rows, 'row')}. `,
        h('span', { class: 'muted' }, seen.headerless ? 'The first line does not name the columns, so they were taken in order: ' : 'Columns read: ', read.join(', '), '.')),
      h('p', {}, h('b', {}, n.new ? `${plural(n.new, 'new card')} would be added.` : 'This file holds no new cards.'),
        n.have ? ` ${n.have} you already have.` : '', n.twice ? ` ${n.twice} repeated in the file.` : '', n.bad ? ` ${plural(n.bad, 'row')} cannot be a card.` : ''),
      n.guessed ? h('p', { class: 'small' }, `${plural(n.guessed, 'card')} would get English from the dictionary, because the file gives none. That is a guess, so the card says to check it.`) : null,
      n.like ? h('p', { class: 'small' }, `${plural(n.like, 'card')} would differ from one of yours only by el or la. Such cards are added, because the two can be different words (mañana, la mañana).`) : null,
      seen.notAdded.length ? h('details', {},
        h('summary', { class: 'small' }, `What would not be added (${n.rows - n.new})`),
        rowTable(seen.notAdded),
        seen.notAdded.length < n.rows - n.new ? h('p', { class: 'muted small' }, `The first ${seen.notAdded.length} are shown.`) : null) : null,
      h('p', { class: 'muted small' }, seen.sample.length < n.rows ? `The first ${seen.sample.length} rows, as the app read them:` : 'Every row, as the app read it:'),
      rowTable(seen.sample),
      n.new ? [h('label', {}, 'Tags for these cards (optional)'), tags.el] : null,
      h('div', { class: 'row mt12' },
        n.new ? h('button', { class: 'btn primary', type: 'button', onclick: (e) => add(e.target) }, `Add ${plural(n.new, 'card')}`) : null,
        h('button', { class: 'btn', type: 'button', onclick: () => { turn++; fill(result); } }, n.new ? 'Cancel' : 'Close')));
  }

  return h('section', { class: 'cardfile' },
    h('h2', {}, 'Add many from a file'),
    h('p', { class: 'muted' }, 'A CSV file with one card per line, which any spreadsheet can save. Its first line names the columns: ',
      h('b', {}, 'Spanish'), ' and, if you have them, ', h('b', {}, 'English'), ', ', h('b', {}, 'Notes'), ' and ', h('b', {}, 'Tags'),
      '. Without English, the dictionary’s meaning is used. Nothing is added until you have seen what the file holds.'),
    zone, result);
}
