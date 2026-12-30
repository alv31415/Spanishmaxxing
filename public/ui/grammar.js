// "How this sentence works": the patterns a sentence is built from and what each word does in it
// (lib/grammar.js). Shown under a breakdown, for anything longer than one word.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { es, session, toast, deckChanged, askAi } from './common.js';
import { openPanel } from './panel.js';
import { WORD } from '../shared/spanish.js';
import { opinionBar, undoRewrite } from './opinion.js';

/**
 * Returns a box that fills itself in. An explanation the AI wrote before is saved on the server and
 * shown straight away, for free. Otherwise the offline notes are shown, and the setting "autoExplain"
 * decides: on, the AI is asked at once and its answer takes their place; off, a button asks.
 * Under the AI's answer you can say whether it helped, and have it written again.
 * The box stays empty, and takes no room, for a single word or when there is nothing to say.
 *   onWords(words)  called when the AI's per-word roles arrive, so the caller can put them in the tree
 */
export function grammarBox(text, { onWords = () => {} } = {}) {
  const box = h('div', { class: 'grammar', hidden: true });
  const path = '/grammar?text=' + encodeURIComponent(text);

  /**
   * One "Say it yourself" sentence. Each word is a button that opens the side panel on it, where it
   * can be looked into and added as a card; "Add as card" adds the whole sentence as the AI wrote it.
   */
  const reuseRow = (e) => {
    // the sentence, word by word; what lies between the words (spaces, punctuation) is printed as it is
    const pieces = [];
    let end = 0;
    for (const m of e.spanish.matchAll(WORD)) {
      if (m.index > end) pieces.push(e.spanish.slice(end, m.index));
      pieces.push(h('button', { type: 'button', class: 'linkword', lang: 'es', title: 'Look inside, or add it as a card', onclick: () => openPanel({ text: m[0] }) }, m[0]));
      end = m.index + m[0].length;
    }
    pieces.push(e.spanish.slice(end));
    const have = () => h('span', { class: 'muted small' }, 'In your cards');
    const addCard = async (ev) => {
      const button = ev.target;
      button.disabled = true; // a second press has nothing left to do
      try {
        await api('POST', '/notes', { spanish: e.spanish, english: e.english, source: 'ai' });
        toast(`Added ${e.spanish}`);
        deckChanged(); // the page behind recounts its cards
      } catch (err) {
        if (err.status !== 409) { toast(err.message); button.disabled = false; return; } // 409: it is a card already, which is what was wanted
      }
      button.replaceWith(have());
    };
    return h('div', { class: 'reuse' },
      h('div', { class: 'es' }, pieces),
      h('div', { class: 'row' }, h('span', { class: 'muted' }, e.english),
        e.noteId ? have() : h('button', { type: 'button', class: 'btn quiet small', onclick: addCard }, 'Add as card')));
  };

  // The AI's explanation as one text: what an opinion is attached to, and what a rewrite is told you have.
  const asText = (notes) => [...notes.patterns.map((p) => `${p.pattern}: ${p.note}`), ...notes.words.map((w) => `${w.text} = ${w.role}`)].join(' | ');
  const rewrite = async (notes, another) => {
    const next = await api('POST', '/grammar/rewrite', { text, current: asText(notes), again: another });
    if (next.source !== 'ai') { toast(next.aiError || 'The AI could not write another one.'); return; }
    show(next);
  };
  // After a rewrite: puts back the explanation it replaced, which is then the saved one again.
  const goBack = async (notes) => {
    await undoRewrite(notes.undo);
    const saved = await api('GET', path + '&ai=saved');
    show(saved);
  };

  // The button for the fuller explanation: asks the AI, then shows its answer in place of the notes.
  const askFuller = (e) => askAi(e.target, async () => {
    const full = await api('GET', path + '&ai=1');
    if (full.source === 'ai') show(full); else toast(full.aiError || 'The AI could not explain it.');
  }).catch((err) => toast(err.message));

  /** Draws the notes, and hands the AI's per-word roles to the page around the box. */
  const show = (notes) => {
    draw(notes);
    if (notes.words.length) onWords(notes.words);
  };

  /** `waiting`: the AI is being asked at this moment. */
  const draw = (notes, waiting = false) => {
    if (notes.source === 'none') return;
    const canAsk = notes.source === 'dictionary' && session.ai && !waiting; // not explained by the AI yet, and it could be
    if (!notes.patterns.length && !notes.words.length && !notes.reuse?.length && !waiting && !canAsk) { box.hidden = true; return; }
    box.hidden = false;
    fill(box,
      h('h2', {}, 'How this sentence works'),
      notes.patterns.map((p) => h('div', { class: 'pattern' },
        h('div', { class: 'name', lang: 'es' }, p.pattern),
        h('div', { class: 'muted' }, p.note))),
      notes.reuse?.length ? [
        h('div', { class: 'why-label mt16' }, 'Say it yourself'),
        notes.reuse.map(reuseRow),
        h('p', { class: 'muted small' }, 'Click a word to look inside it or add just that word; “Add as card” adds the whole sentence.'),
      ] : null,
      notes.words.length ? [
        h('div', { class: 'why-label mt16' }, 'Each word here'),
        h('div', { class: 'roles' }, notes.words.map((w) => [h('span', {}, es(w.text)), h('span', { class: 'muted' }, w.role)])),
      ] : null,
      waiting ? h('p', { class: 'muted small' }, `Asking ${session.aiName} for a fuller explanation…`) : null,
      notes.source === 'dictionary' && notes.patterns.length && !waiting ? h('p', { class: 'muted small' },
        'These are general notes on patterns found in it.',
        session.ai ? null : ' With an AI set up in Settings, you can ask for an explanation of this very sentence.') : null,
      canAsk ? h('div', { class: 'row mt12' },
        h('button', { type: 'button', class: 'btn', onclick: askFuller, title: 'What each word is doing in this sentence, in plain words' },
          `Ask ${session.aiName} to explain this sentence`)) : null,
      notes.source === 'ai' ? opinionBar({
        kind: 'sentence', text: asText(notes), context: text, question: 'Did this explanation help?', rewrite: (another) => rewrite(notes, another),
        undo: notes.undo ? () => goBack(notes) : null,
      }) : null);
  };

  (async () => {
    const notes = await api('GET', path + '&ai=saved'); // the AI's answer if it was asked before, else the offline notes
    if (notes.source === 'none') return;
    if (notes.source === 'ai' || !session.ai || !session.settings.autoExplain) { show(notes); return; }
    draw(notes, true);
    // the AI unreachable or its answer unusable: the offline notes stay, now with the button to try again
    const full = await api('GET', path + '&ai=1').catch(() => notes);
    show(full);
  })().catch((e) => { console.error(e); box.hidden = true; });

  return box;
}
