// "How this sentence works": the patterns a sentence is built from and what each word does in it
// (lib/grammar.js). Shown under a breakdown, for anything longer than one word.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { es, session, toast, deckChanged } from './common.js';
import { openPanel } from './panel.js';
import { WORD } from '../shared/spanish.js';
import { opinionBar, undoRewrite } from './opinion.js';

/**
 * Returns a box that fills itself in. It shows the offline notes at once, then swaps in the AI's
 * fuller answer when that arrives (saved on the server, so each sentence is asked about once).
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
      try {
        await api('POST', '/notes', { spanish: e.spanish, english: e.english, source: 'ai' });
        toast(`Added ${e.spanish}`);
        deckChanged(); // the page behind recounts its cards
      } catch (err) {
        if (err.status !== 409) { toast(err.message); return; } // 409: it is a card already, which is what was wanted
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
    draw(next, false);
    if (next.words.length) onWords(next.words);
  };
  // After a rewrite: puts back the explanation it replaced, which is then the saved one again.
  const goBack = async (notes) => {
    await undoRewrite(notes.undo);
    const saved = await api('GET', path + '&ai=1'); // answered from what is saved: nothing is sent
    draw(saved, false);
    if (saved.words.length) onWords(saved.words);
  };

  const draw = (notes, waiting) => {
    if (notes.source === 'none') return;
    if (!notes.patterns.length && !notes.words.length && !notes.reuse?.length && !waiting) { box.hidden = true; return; }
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
      notes.source === 'dictionary' && !waiting ? h('p', { class: 'muted small' },
        'These are general notes on patterns found in it. With an AI set up in Settings, the explanation is about this sentence.') : null,
      notes.source === 'ai' ? opinionBar({
        kind: 'sentence', text: asText(notes), context: text, question: 'Did this explanation help?', rewrite: (another) => rewrite(notes, another),
        undo: notes.undo ? () => goBack(notes) : null,
      }) : null);
  };

  (async () => {
    const offline = await api('GET', path + '&ai=0');
    if (offline.source === 'none') return;
    draw(offline, session.ai);
    if (!session.ai) return;
    const full = await api('GET', path + '&ai=1').catch(() => offline); // the AI unreachable: keep the offline notes
    draw(full, false);
    if (full.words.length) onWords(full.words);
  })().catch(() => { box.hidden = true; });

  return box;
}
