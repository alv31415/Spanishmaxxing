// The side panel: opens when you click a word in a breakdown, and shows what it means, where it comes
// from, words that share its origin, and its conjugation. Adding a card and opening one of your cards
// also happen here, so that the page behind (a review in progress, say) is left as it is.
import { $, h, add, fill } from './dom.js';
import { api, apiOrNull } from './api.js';
import { session, es, stressNote, problem, askAi, pickChip, outsideLink } from './common.js';
import { cardEditor, memoryTable } from './card-editor.js';
import { cardForm } from './card-form.js';
import { compareBox } from './compare.js';
import { opinionBar, undoRewrite } from './opinion.js';
import { speakButton } from './speak.js';
import { bareWord } from '../shared/spanish.js';
import { examplesBox } from './examples.js';
import { lettersBox } from './letters.js';
import { equivalentsBox, regionToggle } from './equivalents.js';
import { PERSONS, TENSES, latinAmericanRows } from '../shared/verbs.js';
import { latestOnly } from '../shared/latest-only.js';
import { IN_YOUR_CARDS, aiFailed, gone } from '../shared/messages.js';

const panel = $('#panel');
const beginPanel = latestOnly(); // only the newest thing clicked may fill the panel

// ---------- the panel and the keyboard ----------
// Asked for with Enter on a button you reached with Tab, the panel takes the keyboard: the next Tab is then inside
// it, and not wherever the page happens to go on. It keeps the keyboard for as long as keys are what you use in
// it, and closing it gives the keyboard back to that button. Asked for with the mouse, or clicked in, the panel
// leaves the keyboard alone: on Review, space and 1 to 4 must go on grading.
let keyLast = false; // was the last thing used a key (true) or the mouse (false)?
// The `true` at the end: told on the way down to the element, so before the click or key press asks for the panel.
document.addEventListener('mousedown', () => { keyLast = false; }, true);
document.addEventListener('keydown', () => { keyLast = true; }, true);

/**
 * Where the panel is being asked for from, if a key did the asking: a button of the page, or anything in the
 * panel itself (Enter in one of its boxes saves, and shows the panel again). null after a click, and for a
 * shortcut of the page, when no button has the keyboard. To be asked first thing, before anything is waited for.
 */
function keyedFrom() {
  if (!keyLast) return null;
  const at = document.activeElement;
  return panel.contains(at) ? at : at?.closest('button, a, [role="button"]') ?? null;
}

// The button of the page that the panel was asked for from with a key. While there is one, the panel has the
// keyboard, and closing goes back to it.
let opener = null;

/**
 * Shows the panel with `children` in it: the one way anything gets into the panel.
 * `from`: what keyedFrom() said when the panel was asked for.
 */
function showPanel(from, ...children) {
  // A key on a button of the page: the panel has the keyboard from now on. A key inside the panel: nothing
  // changes. The mouse (null): it no longer has.
  if (!(from && panel.contains(from))) opener = from;
  panel.hidden = false;
  // fill(), never the browser's own function for this: that one writes the word "null" for a part that is absent (test/page.test.js keeps it out)
  fill(panel, children);
  if (opener) panel.querySelector('button').focus(); // the first button is Close
}

export function closePanel() {
  beginPanel(); // anything still loading for the panel is now out of date
  // back to where the keyboard came from, if it is still in the panel and that button is still on the page
  if (opener?.isConnected && panel.contains(document.activeElement)) opener.focus();
  opener = null;
  panel.hidden = true;
  fill(panel);
}

/** The top line of the panel: what is being shown, and the Close button. */
const panelHeader = (label) => h('div', { class: 'row spread' },
  h('span', { class: 'muted small' }, label),
  h('button', { class: 'btn quiet', onclick: closePanel }, 'Close'));

/**
 * Where the word comes from. Wiktionary's own text is there at once. An AI can retell it as a short
 * story, which is saved on the server, so each word is told once and shown for free from then on.
 * For a word not told yet, the setting "autoExplain" decides:
 *   on   the AI is asked as soon as the panel opens (one small paid request per new word)
 *   off  a button asks, so that nothing is spent just by looking around
 * The source stays visible and linked, so the story can always be checked against it.
 * Under the AI's story you can say whether it helped, and have it told again.
 */
function originBox(origin) {
  const label = () => h('div', { class: 'why-label' }, 'Where it comes from');
  const source = (text) => h('p', { class: 'why-text' }, text, ' ',
    outsideLink(origin.url, 'Wiktionary ↗', { class: 'muted small' }));
  const box = h('div', { class: 'why' }, label(), source(origin.text));
  const path = '/story?text=' + encodeURIComponent(origin.word);

  const show = (r) => fill(box, label(),
    h('p', { class: 'why-text' }, r.story),
    // "an AI", not its name: a saved story may be by another one than the AI chosen today
    h('details', {}, h('summary', { class: 'muted small' }, 'Retold by an AI from this entry'), source(r.origin.text)),
    opinionBar({
      kind: 'story', text: r.story, context: origin.word, question: 'Does this story help?',
      rewrite: async (another) => {
        const next = await api('POST', '/story/rewrite', { text: origin.word, current: r.story, again: another });
        if (next.source === 'ai') show(next); else problem(next.aiError || aiFailed(session.aiName));
      },
      // a rewrite just made: the one it replaced can be put back, and is then the saved one again
      undo: r.undo ? async () => { await undoRewrite(r.undo); show(await api('GET', path + '&ai=saved')); } : null,
    }));

  const askButton = () => h('button', {
    type: 'button', class: 'btn small mt6',
    onclick: (e) => askAi(e.target, async () => {
      const r = await api('GET', path);
      if (r.source === 'ai') show(r); else problem(r.aiError || aiFailed(session.aiName));
    }).catch((err) => problem(err.message)),
  }, `Ask ${session.aiName} to tell it as a story`);

  // A story told before is shown whatever the setting. With no story, also when asking at once
  // failed, the recorded text stays and the button offers to ask (and says what is wrong if it cannot).
  const atOnce = session.ai && session.settings.autoExplain;
  api('GET', path + (atOnce ? '' : '&ai=saved')).catch((e) => { console.error(e); return {}; }).then((r) => {
    if (r.source === 'ai') show(r); else if (session.ai) box.append(askButton());
  });
  return box;
}

/** The verb table, one tense at a time. */
function verbTable(tables) {
  const box = h('div');
  let tense = 'present', american = false;
  const rows = () => {
    const all = PERSONS.map((person, i) => ({ person, form: tables[tense][i] }));
    return american ? latinAmericanRows(all) : all;
  };
  const draw = () => fill(box,
    h('div', { class: 'tags' }, Object.keys(TENSES).filter((t) => tables[t].some(Boolean)).map((t) =>
      pickChip(t === tense, TENSES[t].replace(/ \(.*/, ''), { onclick: () => { tense = t; draw(); } }))),
    regionToggle(american, (v) => { american = v; draw(); }),
    h('table', {}, rows().map((r) => h('tr', {}, h('td', { class: 'muted', lang: 'es' }, r.person), h('td', {}, es(r.form))))));
  draw();
  return box;
}

/** Opens the panel for a tree node, or for anything shaped like one: { text }. */
export async function openPanel(node) {
  const stillLatest = beginPanel();
  const text = node.text;
  showPanel(keyedFrom(), panelHeader(/^-|-$/.test(text) ? 'word part' : 'word'));
  panel.scrollTop = 0;
  const d = await api('GET', '/word/' + encodeURIComponent(text));
  if (!stillLatest()) return; // something else was clicked, or the panel was closed, while this loaded

  // Adding or opening a card happens here in the panel, so the page behind it (a review in
  // progress, say) is left alone. Afterwards the panel shows this same item again.
  const back = () => openPanel(node);
  const addHere = (spanish) => showAddForm(spanish, { onSaved: back, onCancel: back });
  const openCard = (noteId) => h('button', { class: 'btn', onclick: () => openCardPanel(noteId, { back }) }, 'Open card');
  const look = (word) => h('button', { class: 'linkword', onclick: () => openPanel({ text: word }) }, es(word));
  const wordRow = (w) => h('div', { class: 'wordrow' }, look(w.word), h('span', { class: 'muted' }, w.gloss),
    w.noteId ? h('span', { class: 'chip' }, IN_YOUR_CARDS) : h('button', { class: 'btn quiet', title: 'Add', onclick: () => addHere(w.add) }, '+'));

  const affix = /^-|-$/.test(text), known = d.entries.length > 0 || d.forms.length > 0;
  const gender = { m: 'masculine', f: 'feminine' };
  add(panel,
    h('div', { class: 'glyph' }, es(d.add.toLowerCase().endsWith(text.toLowerCase()) ? d.add : text), affix ? null : speakButton(d.add)),
    affix ? null : h('p', { class: 'muted small' }, es(text, { syllables: true }), ' · ', stressNote(text) || 'one syllable'),
    affix ? null : lettersBox(text),
    d.entries.map((e) => h('p', {}, h('i', { class: 'muted' }, e.pos, gender[e.gender] ? `, ${gender[e.gender]}` : ''),
      h('ul', { class: 'senses' }, e.senses.map((s) => h('li', {}, s.label ? h('span', { class: 'muted' }, `(${s.label}) `) : '', s.gloss))))),
    d.forms.map((f) => h('p', {}, h('i', { class: 'muted' }, f.how + ' of '), look(f.lemma), f.gloss ? `: ${f.gloss}` : '')),
    known ? null : h('p', { class: 'muted' }, 'Not in the dictionary.'),
    d.falseFriend ? h('p', {}, h('b', {}, 'False friend. '), `It looks like “${d.falseFriend.looksLike}”, but means “${d.falseFriend.means}”.`) : null,
    affix ? null : h('div', { class: 'row' }, d.noteId ? openCard(d.noteId) : known ? h('button', { class: 'btn', onclick: () => addHere(d.add) }, 'Add as card') : null),
    equivalentsBox(d.equivalents),
    d.lookalikes.length ? compareBox(text, d.lookalikes) : null,
    d.origin ? originBox(d.origin) : null,
    d.english.length ? h('p', { class: 'small' }, h('span', { class: 'muted' }, 'English relatives: '), d.english.join(', ')) : null,
    d.sameOrigin.map((g) => [h('h2', {}, `Also from ${g.lang} ${g.term}`), g.words.map(wordRow)]),
    d.family.length ? [h('h2', {}, 'Word family'), d.family.map(wordRow)] : null,
    d.conjugation ? [h('h2', {}, `Conjugation of ${d.lemma}`), verbTable(d.conjugation)] : null,
    d.examples.length ? [h('h2', {}, 'In a sentence'), d.examples.map((x) =>
      h('p', { class: 'example' }, es(x.spanish), speakButton(x.spanish), h('br'), h('span', { class: 'muted small' }, x.english)))] : null,
    d.notes.length ? [
      h('h2', {}, d.notes.length === 1 ? 'In another of your cards' : `In ${d.notes.length} other cards of yours`),
      h('div', { class: 'pills' }, d.notes.map((n) =>
        h('button', { class: 'pill', title: n.english, onclick: () => openCardPanel(n.id, { back }) }, n.spanish))),
    ] : null);
}

/** Replaces the panel's content with the form for adding `spanish`. onSaved gets the new card; onCancel redraws what was there before. */
async function showAddForm(spanish, { onSaved, onCancel }) {
  const stillLatest = beginPanel();
  const from = keyedFrom();
  const form = await cardForm({ text: bareWord(spanish) && spanish, onSaved, onCancel });
  if (!stillLatest()) return;
  showPanel(from, panelHeader('new card'),
    form.el);
  form.focus();
}

/**
 * Shows one of your cards in the panel: how well you remember it, and the form to edit it.
 *   back   what Save and Cancel return to; by default the panel closes
 *   focus  true to put the cursor in the form straight away (the Edit button on the Review page)
 */
export async function openCardPanel(noteId, { back = closePanel, focus = false } = {}) {
  const stillLatest = beginPanel();
  const from = keyedFrom();
  const data = await apiOrNull('/notes/' + noteId);
  if (!data) {
    if (stillLatest()) problem(gone('card'));
    return;
  }
  const { note, examples } = data;
  // After a delete there is nothing to go back to: the item behind may be the deleted card itself.
  const editor = await cardEditor({ note, onSaved: back, onCancel: back, onDeleted: closePanel });
  if (!stillLatest()) return;
  showPanel(from,
    panelHeader('your card'),
    h('div', { class: 'glyph' }, es(note.spanish), speakButton(note.spanish)),
    h('p', {}, note.english),
    examplesBox(note.id, examples, note.spanish),
    h('h2', {}, 'Memory'),
    memoryTable(note),
    h('h2', {}, 'Edit'),
    editor.el,
    h('p', { class: 'mt20' },
      h('a', { class: 'muted small', href: '#/note/' + note.id, onclick: closePanel }, 'Open the full page (leaves this one) →')));
  if (focus) editor.focus();
}
