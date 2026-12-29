// The Review page: shows the next due card, lets you flip and grade it, and repeats.
// It keeps a little state in local variables (which card, flipped or not, …) and redraws the whole
// page from that state with render() whenever something changes. That is simpler to reason about
// than patching individual elements: the page always matches the variables.
import { h, fill } from '../ui/dom.js';
import { api, apiOrNull } from '../ui/api.js';
import { session, toast, es, kbd, fmtDue, directionLabel, recall, remember } from '../ui/common.js';
import { treeView } from '../ui/tree.js';
import { openCardPanel } from '../ui/panel.js';
import { prepare, speak, speakButton } from '../ui/speak.js';
import { compareBox } from '../ui/compare.js';
import { equivalentsBox } from '../ui/equivalents.js';
import { lettersBox } from '../ui/letters.js';
import { grammarBox } from '../ui/grammar.js';
import { applyRoles } from '../shared/tree-roles.js';
import { checkTyped } from '../shared/spanish.js';
import { reviewKeyAction, suggestedGrade, waitingNote, deckChangeAction } from '../shared/review-logic.js';
import { latestOnly } from '../shared/latest-only.js';
import { isSubmitEnter } from '../shared/keys.js';
import { newTreeState } from '../shared/tree-depth.js';

const GRADE_NAMES = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };

export async function reviewView(ctx) {
  const { page } = ctx;
  let mode = recall('mode') === 'type' ? 'type' : 'flip'; // flip and self-grade, or type the answer
  let scope = Number(recall('scope')) || 0;               // 0 = all cards, otherwise a tag id
  let tags = [];
  let card = null, counts = null, nextDue = null;
  let flipped = false;   // is the answer side showing?
  let verdict = null;    // result of checking a typed answer: 'ok' | 'accents' | 'article' | 'no' | null
  let mixup = null;      // the word you gave instead, when a wrong typed answer was really another word
  let tree = null;       // the breakdown, once "Break down" was pressed
  let started = 0;       // when this card was shown, to record how long the answer took
  let busy = false;      // true while an answer is being saved, so a second press cannot grade the same card again
  const beginTree = latestOnly(); // a breakdown that arrives after the card has changed is dropped
  let treeState = null;  // how far this card's breakdown is opened; kept while the card stays on screen
  // "How this sentence works" for this card. The box is made once per card, not on every redraw,
  // because making it asks the server (and, the first time, the AI). `roles` is what each word
  // does in the sentence, once known; it replaces the dictionary meanings in the tree.
  let grammar = null, roles = null;

  // ---------- actions ----------
  async function load() {
    const r = await api('GET', '/review/next' + (scope ? '?tag=' + scope : ''));
    // Any breakdown requested before this point was for the card we are leaving, including one
    // asked for while the line above was waiting. Cancelling here, after the wait, covers every
    // way of changing card: grading, undo and switching tag.
    beginTree();
    tags = r.tags;
    scope = r.tag || 0; // the server answers with tag = null if that tag no longer exists
    card = r.card;
    counts = r.counts;
    nextDue = r.nextDue;
    flipped = false;
    verdict = null;
    mixup = null;
    tree = null;
    grammar = null;
    roles = null;
    treeState = newTreeState(session.settings.breakdownDepth);
    started = Date.now();
    render();
    prepare(card?.spanish); // so that the sound is ready when the answer is shown
  }

  function flip() {
    flipped = true;
    render();
    if (session.settings.autoSpeak) speak(card.spanish);
  }

  /** Splits words into syllables, or joins them again; kept as the setting. */
  async function toggleSyllables() {
    session.settings = await api('PUT', '/settings', { showSyllables: !session.settings.showSyllables });
    render();
  }

  async function grade(rating) {
    if (!card || !flipped || busy) return;
    busy = true;
    try {
      // `reps` tells the server which version of the card we saw. It answers 409 if the card was
      // answered since (a double press, another tab); then there is nothing to save, just move on.
      const answer = { cardId: card.id, rating, mode, durationMs: Date.now() - started, reps: card.reps };
      try { await api('POST', '/review/answer', answer); } catch (e) { if (e.status !== 409) throw e; }
      await load();
    } finally {
      busy = false;
    }
  }

  async function undo() {
    const r = await api('POST', '/review/undo');
    if (!r.cardId) { toast('Nothing to undo'); return; }
    toast('Undid the last answer');
    await load();
  }

  function checkAnswer(typed) {
    verdict = checkTyped(typed, card, card.direction);
    flip();
    if (verdict !== 'no' && verdict !== 'accents') return;
    // Wrong, but perhaps a real word you took it for: the server knows, and remembers the pair.
    const shown = card;
    api('POST', '/review/mixup', { noteId: shown.note_id, typed, direction: shown.direction }).then((r) => {
      if (!r.mixup || card !== shown) return;
      mixup = r.mixup;
      render();
    });
  }

  function toggleMode() {
    mode = mode === 'type' ? 'flip' : 'type';
    remember('mode', mode);
    render();
  }

  async function toggleTree() {
    if (busy) return; // an answer is being saved: the card on screen is about to be replaced
    const stillLatest = beginTree();
    if (tree) { tree = null; render(); return; }
    const loaded = (await api('GET', '/notes/' + card.note_id)).tree;
    if (!stillLatest()) return;
    tree = loaded;
    applyRoles(tree, roles);
    const shown = card;
    grammar ||= grammarBox(card.spanish, {
      onWords: (words) => {
        if (card !== shown) return; // the answer came back after the card changed
        roles = words;
        if (tree && applyRoles(tree, roles)) render();
      },
    });
    render();
  }

  function chooseScope(e) {
    scope = Number(e.target.value);
    remember('scope', scope);
    load();
  }

  async function addStarter() {
    const r = await api('POST', '/starter');
    session.deckSize = r.added;
    toast(`Added ${r.added} example cards`);
    ctx.hint('review');
    await load();
  }

  /**
   * A card was added, edited or deleted in the side panel while reviewing.
   * deckChangeAction (shared/review-logic.js) decides what to do; this function carries it out.
   */
  async function deckChanged() {
    const shown = card;
    let numbers = null, data = null;
    if (shown) {
      numbers = await api('GET', '/review/counts' + (scope ? '?tag=' + scope : ''));
      data = await apiOrNull('/notes/' + shown.note_id); // null: the card on screen is the one that was deleted
    }
    const action = deckChangeAction({ shown, current: card, busy, noteFound: Boolean(data) });
    if (action === 'ignore') return;
    if (action === 'reload') { await load(); return; }
    counts = numbers.counts;
    nextDue = numbers.nextDue;
    tags = numbers.tags;
    scope = numbers.tag || 0;
    const { spanish, english, notes, needs_check } = data.note;
    if (spanish !== card.spanish) { grammar = null; roles = null; tree = null; } // another sentence: its breakdown is asked for afresh
    Object.assign(card, { spanish, english, notes, needs_check });
    if (tree) { tree = data.tree; applyRoles(tree, roles); } // a part you just added is now drawn as "already in your cards"
    render();
  }

  // ---------- drawing ----------
  /** The menu that switches between all cards and one tag. Nothing is drawn until a tag exists. */
  function scopePicker() {
    if (!tags.length) return null;
    return h('select', { class: 'scope', title: 'Review all cards, or only one tag', onchange: chooseScope },
      h('option', { value: 0, selected: !scope }, 'All cards'),
      tags.map((t) => h('option', { value: t.id, selected: t.id === scope }, `${t.name} (${t.count})`)));
  }

  function render() {
    if (!card && !session.deckSize) return renderWelcome();
    if (!card) return renderDone();
    renderCard();
  }

  /** Empty deck: a first-time user. */
  function renderWelcome() {
    ctx.onKey(null);
    ctx.hint(null);
    fill(page, h('div', { class: 'welcome' },
      h('div', { class: 'headline' }, es('¡Hola!')),
      h('p', {}, 'Welcome. This is a flashcard app for learning Spanish.'),
      h('ul', {},
        h('li', {}, h('b', {}, 'Review words. '), 'Cards come back just before you would forget them.'),
        h('li', {}, h('b', {}, 'Practise grammar. '), 'Verb forms by pattern, ser or estar, por or para.'),
        h('li', {}, h('b', {}, 'Break down. '), 'See how words are built, where they come from, and which ones share an origin.'),
        h('li', {}, h('b', {}, 'Grow. '), 'Get relatives of the words you already know.')),
      h('div', { class: 'row centered' },
        h('button', { class: 'btn primary', onclick: addStarter }, `Start with ${session.starterCount} example cards`),
        h('a', { class: 'btn', href: '#/add' }, 'Add my own first card')),
      h('p', { class: 'muted small mt16' },
        'The examples are ordinary cards: you can edit or delete them later.')));
  }

  /** Nothing to study right now. */
  function renderDone() {
    ctx.onKey((e) => { if (e.key === 'u' && !e.repeat) undo(); });
    const scopeName = tags.find((t) => t.id === scope)?.name;
    let headline = 'Nothing is due.';
    if (scope) headline = `Nothing is due in “${scopeName}”.`;
    else if (counts.doneToday) headline = `Done for now — ${counts.doneToday} reviews today.`;
    fill(page, h('div', { class: 'done' },
      h('div', { class: 'headline' }, es('¡Listo!')),
      h('p', {}, headline),
      scope ? h('p', {}, scopePicker()) : null, // so you can switch back to all cards
      h('p', { class: 'muted small' }, nextDue ? `Next card ${fmtDue(nextDue)}. ` : '', waitingNote(counts)),
      h('div', { class: 'row centered' },
        h('a', { class: 'btn', href: '#/add' }, 'Add a word'),
        h('a', { class: 'btn', href: '#/practice' }, 'Practise grammar'),
        h('a', { class: 'btn', href: '#/discover' }, 'Discover'))));
  }

  function renderCard() {
    const es2en = card.direction === 'es2en';
    const typing = mode === 'type' && !flipped;
    const suggested = suggestedGrade(verdict);

    // Stress shows on the question side too: spelling already gives it away, so it is help, not a hint.
    const spanish = () => es(card.spanish, { cls: 'big' + (card.spanish.length > 14 ? ' long' : '') });
    const english = () => h('div', { class: 'en' + (card.english.length > 60 ? ' long' : '') }, card.english);
    const answer = !flipped ? null : [
      h('hr'),
      es2en ? english() : spanish(),
      speakButton(card.spanish, { shortcut: 'p' }),
      card.notes && h('div', { class: 'muted small' }, card.notes),
      card.needs_check ? h('div', { class: 'chip flag' }, 'translation was auto-filled — check it') : null,
    ];
    // the word you just gave instead comes first, then known lookalikes
    const confusable = !flipped ? [] : [...(mixup ? [{ ...mixup, times: 1, why: 'you just gave this one' }] : []),
      ...card.lookalikes.filter((l) => l.word !== mixup?.word)];

    const input = !typing ? null : h('input', {
      type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, autofocus: true,
      placeholder: es2en ? 'Type the English, then Enter' : 'Type the Spanish, then Enter',
      onkeydown: (e) => {
        e.stopPropagation(); // keys typed here are text, not shortcuts
        if (!isSubmitEnter(e)) return;
        e.preventDefault();
        checkAnswer(e.target.value);
      },
    });

    const verdictText = { ok: 'Correct.', accents: 'Right letters, but check the accents.', article: 'Right word, but check el or la.', no: 'Not quite.' }[verdict];
    const gradeButton = (g) => h('button', { class: 'btn' + (g === suggested ? ' suggested' : ''), onclick: () => grade(g) },
      h('b', {}, GRADE_NAMES[g], kbd(g)),
      h('span', {}, card.intervals[g])); // when the card would come back, e.g. "10m" or "4d"

    fill(page,
      h('div', { class: 'counts' },
        h('span', {}, h('b', {}, counts.new), ' new'),
        h('span', {}, h('b', {}, counts.learning), ' learning'),
        h('span', {}, h('b', {}, counts.review), ' to review'),
        h('span', {}, directionLabel(card.direction)),
        scopePicker()),
      h('div', { class: 'card', onclick: () => { if (!flipped && !typing) flip(); } },
        es2en ? spanish() : english(),
        answer,
        !flipped && !typing ? h('div', { class: 'hint' }, 'Recall it, then press space') : null),
      typing ? h('div', { class: 'typed' }, input) : null,
      flipped && verdict ? h('p', { class: `verdict center mt12 ${verdict}` }, verdictText) : null,
      flipped ? equivalentsBox(card.equivalents) : null,
      confusable.length ? compareBox(card.spanish, confusable, { english: card.english }) : null,
      flipped ? h('div', { class: 'grades' }, [1, 2, 3, 4].map(gradeButton)) : null,
      h('div', { class: 'row spread under' },
        h('div', { class: 'row' },
          h('button', { class: 'btn quiet', onclick: toggleMode }, `Typing mode: ${mode === 'type' ? 'on' : 'off'}`, kbd('t')),
          h('button', { class: 'btn quiet', onclick: undo }, 'Undo', kbd('u')),
          h('button', { class: 'btn quiet', onclick: toggleSyllables }, `Syllables: ${session.settings.showSyllables ? 'on' : 'off'}`, kbd('s'))),
        flipped ? h('div', { class: 'row' },
          h('button', { class: 'btn quiet', onclick: toggleTree }, tree ? 'Hide breakdown' : 'Break down', kbd('b')),
          h('button', { class: 'btn quiet', onclick: () => openCardPanel(card.note_id, { focus: true }) }, 'Edit')) : null),
      tree ? [treeView(tree, treeState), lettersBox(card.spanish), grammar] : null);
    input?.focus();

    ctx.onKey((e) => {
      const inTextBox = e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA';
      if ((e.key === ' ' || e.key === 'Enter') && !inTextBox) e.preventDefault(); // stop space from scrolling the page
      const action = reviewKeyAction({ key: e.key, repeat: e.repeat, typing: inTextBox }, { flipped, suggested });
      if (!action) return;
      if (action.do === 'flip') flip();
      else if (action.do === 'grade') grade(action.rating);
      else if (action.do === 'undo') undo();
      else if (action.do === 'mode') toggleMode();
      else if (action.do === 'tree') toggleTree();
      else if (action.do === 'syllables') toggleSyllables();
      else if (action.do === 'speak') speak(card.spanish);
    });
  }

  ctx.onDeckChanged(deckChanged);
  await load();
}
