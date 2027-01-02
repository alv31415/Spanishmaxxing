// The form for adding a card. There is one form and two places that show it: the Add page, and the
// side panel when you press "Add as card" in a breakdown. Both call cardForm(), so a change made
// here appears in both.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { session, toast, problem, formValues, saveOnEnter, escapeTo, deckChanged, askAi, labelled } from './common.js';
import { tagEditor } from './tags.js';
import { hasWord, tidySpanish } from '../shared/spanish.js';
import { compareBox } from './compare.js';
import { equivalentsBox } from './equivalents.js';
import { latestOnly } from '../shared/latest-only.js';
import { oneAtATime } from '../shared/one-at-a-time.js';
import { HAVE_CARD } from '../shared/messages.js';
import { draftedBoxes } from '../shared/draft.js';

/**
 * Builds the form.
 *   text         Spanish to start with
 *   onBreakdown  called with the breakdown tree of what is typed (or null), for a page that draws it
 *   onSaved      called with the new card after saving. Without it the form empties itself, ready
 *                for the next card (what the Add page wants).
 *   onCancel     if given, a Cancel button is shown, and Escape cancels too
 *   autofocus    true on a page of its own: the router puts the cursor in the Spanish box
 * Returns { el, focus(), refresh() }: put `el` on the page.
 */
export async function cardForm({ text = '', onBreakdown = () => {}, onSaved = null, onCancel = null, autofocus = false } = {}) {
  const fields = {
    spanish: h('input', { type: 'text', class: 'entry', lang: 'es', 'aria-label': 'Spanish', placeholder: 'Escribe en español…', autofocus, value: text }),
    english: h('input', { type: 'text' }),
    notes: h('textarea', { rows: 2 }),
  };
  const tags = tagEditor([], await api('GET', '/tags'));
  const status = h('span', { class: 'muted small' });
  const draftButton = h('button', { class: 'btn', onclick: draft }, `Draft with ${session.aiName}`);
  const saveButton = h('button', { class: 'btn primary', onclick: save }, 'Save card');

  const advice = h('div', { class: 'advice' }); // article, false friend and lookalike notes about what is typed

  // The English is filled in automatically while you type the Spanish, but only until you edit it yourself.
  let edited = false;
  fields.english.oninput = () => { edited = true; };

  /** Things worth knowing before saving: the noun's article, a false friend, cards it resembles. */
  function showAdvice(r) {
    fill(advice,
      r.withArticle ? h('p', {}, 'Nouns are easier to learn with their article: ',
        h('button', { type: 'button', class: 'btn', onclick: () => { fields.spanish.value = r.withArticle; awaitingLookup = true; lookUp(); } }, `Use “${r.withArticle}”`)) : null,
      r.otherNoteId ? h('p', {}, 'You already have this word with a different article.') : null,
      r.falseFriend ? h('p', {}, h('b', {}, 'False friend: '), `it does not mean “${r.falseFriend}”.`) : null,
      equivalentsBox(r.equivalents),
      r.lookalikes.length ? compareBox(typedText(), r.lookalikes, { title: 'Easy to mix up with a card you have' }) : null);
  }
  const typedText = () => tidySpanish(fields.spanish.value);

  const beginLookup = latestOnly(); // if you keep typing, only the newest lookup may update the form
  // True from the moment the Spanish changes until its lookup has answered. During that time the
  // English on screen still belongs to the text before (that of "casa", while the box says "casado").
  let awaitingLookup = false;

  async function lookUp() {
    const typed = tidySpanish(fields.spanish.value);
    const stillLatest = beginLookup();
    if (!hasWord(typed)) {
      onBreakdown(null);
      fill(advice);
      status.textContent = '';
      saveButton.disabled = false;
      awaitingLookup = false;
      return;
    }
    const r = await api('GET', '/breakdown?text=' + encodeURIComponent(typed)).catch((e) => { console.error(e); return null; });
    if (!r || !stillLatest()) return;
    awaitingLookup = false;
    if (!edited) fields.english.value = r.english;
    if (r.noteId) status.textContent = HAVE_CARD;
    else if (r.exact) status.textContent = 'Filled from the dictionary.';
    else status.textContent = 'This is a guess from the dictionary, so check it.';
    saveButton.disabled = Boolean(r.noteId);
    showAdvice(r);
    onBreakdown(r.tree);
  }

  async function draft() {
    const spanish = tidySpanish(fields.spanish.value);
    if (!spanish) return;
    await askAi(draftButton, async () => {
      const r = await api('POST', '/draft', { spanish });
      if (typedText() !== spanish) return; // the Spanish was changed meanwhile: this draft is for other text
      const boxes = draftedBoxes(formValues(fields), r);
      const yours = edited && boxes.english === fields.english.value; // the AI failed, and your own wording was left alone
      fields.english.value = boxes.english;
      fields.notes.value = boxes.notes;
      if (r.source === 'ai') {
        edited = true; // keep the draft even if the dictionary lookup returns later
        status.textContent = `Drafted by ${session.aiName} — edit freely.`;
      } else status.textContent = yours ? r.aiError : `${r.aiError} Used the dictionary.`;
    }).catch((e) => problem(e.message));
  }

  const saving = oneAtATime(); // so that pressing Enter twice cannot send the card twice
  async function save() {
    if (saveButton.disabled) return;
    // `note` stays empty if the save failed, or if this press was the second one and did nothing
    const note = await saving.run(async () => {
      const values = formValues(fields);
      // Saved before the lookup answered (a fast Enter): the automatic English is the previous
      // text's, so it is left out. The server fills an empty box from the dictionary itself, and
      // marks the translation as one to check.
      if (awaitingLookup && !edited) values.english = '';
      try { return await api('POST', '/notes', { ...values, tags: tags.get() }); } catch (e) { problem(e.message); return null; }
    });
    if (!note) return;
    toast(`Added ${note.spanish}`);
    session.deckSize += 1;
    deckChanged(); // tell whichever page is on screen (Review recounts its "new" cards)
    if (onSaved) { onSaved(note); return; }
    // Clear the text for the next card, but keep the chosen tags: adding a run of "colours" cards
    // then needs the tag picked only once.
    beginLookup(); // a lookup still on its way was for the card just saved; it must not refill the boxes
    clearTimeout(timer);
    awaitingLookup = false;
    for (const el of Object.values(fields)) el.value = '';
    edited = false;
    onBreakdown(null);
    fill(advice);
    status.textContent = '';
    fields.spanish.focus();
  }

  // Look up as you type, after a 200 ms pause.
  let timer;
  fields.spanish.oninput = () => {
    edited = false; // new text: the automatic translation applies again
    awaitingLookup = true;
    clearTimeout(timer);
    timer = setTimeout(lookUp, 200);
  };

  saveOnEnter([fields.spanish, fields.english], save);

  const el = h('div', { class: 'cardform' },
    fields.spanish, advice,
    labelled('English', fields.english),
    labelled('Notes (optional)', fields.notes),
    h('label', {}, 'Tags (optional)'), tags.el,
    h('div', { class: 'row mt16' },
      saveButton,
      onCancel ? h('button', { class: 'btn', onclick: onCancel }, 'Cancel') : null,
      session.ai ? draftButton : null,
      status));

  if (onCancel) escapeTo(el, onCancel);

  if (fields.spanish.value) lookUp();
  return {
    el,
    /** Puts the cursor where you most likely want to type: the Spanish if empty, otherwise the English. */
    focus: () => (fields.spanish.value ? fields.english : fields.spanish).focus(),
    /** Looks the typed text up again, for when the deck changed while the form was open. */
    refresh: lookUp,
  };
}
