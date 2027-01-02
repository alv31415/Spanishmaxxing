// The Review page: shows the next due card, lets you flip and grade it, and repeats.
// It keeps a little state in local variables (which card, flipped or not, …) and redraws the whole
// page from that state with render() whenever something changes. That is simpler to reason about
// than patching individual elements: the page always matches the variables.
import { h, fill } from '../ui/dom.js';
import { api, apiOrNull } from '../ui/api.js';
import { session, toast, problem, es, kbd, fmtDue, directionLabel, recall, remember, reviewScope, plural } from '../ui/common.js';
import { treeView } from '../ui/tree.js';
import { openCardPanel } from '../ui/panel.js';
import { prepare, speak, speakButton } from '../ui/speak.js';
import { compareBox } from '../ui/compare.js';
import { equivalentsBox } from '../ui/equivalents.js';
import { lettersBox } from '../ui/letters.js';
import { exampleList } from '../ui/examples.js';
import { grammarBox } from '../ui/grammar.js';
import { applyRoles } from '../shared/tree-roles.js';
import { checkTyped } from '../shared/spanish.js';
import { sameSound } from '../shared/letters.js';
import { compareTyped, MARKS_EXPLAINED } from '../shared/typed-marks.js';
import { reviewKeyAction, suggestedGrade, waitingNote, deckChangeAction, sameCardAsLeft, faceOf } from '../shared/review-logic.js';
import { latestOnly } from '../shared/latest-only.js';
import { oneAtATime } from '../shared/one-at-a-time.js';
import { isSubmitEnter, keyOf } from '../shared/keys.js';
import { whenClockReaches, soonest } from '../shared/when.js';
import { newTreeState } from '../shared/tree-depth.js';
import { AUTO_TRANSLATED } from '../shared/messages.js';

const GRADE_NAMES = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };

// Where you were when you left the Review page, to come back to it. The function below runs afresh each
// time the Review page is opened, so its own variables start empty; this one lives outside it and
// survives. It is only in the page's memory: reloading the browser tab forgets it.
let left = null;

export async function reviewView(ctx) {
  const { page } = ctx;
  let mode = recall('mode') === 'type' ? 'type' : 'flip'; // flip and self-grade, or type the answer
  let scope = reviewScope.get();                          // 0 = all cards, otherwise a tag id
  let scopeName = reviewScope.name();                     // that tag's name, sent with it: see reviewScope
  let tags = [];
  let card = null, counts = null, nextDue = null;
  let dayEnds = 0;        // when today ends (04:00 tomorrow): new cards can come then
  let stopWaiting = () => {}; // ends the "done" screen's wait for the next card (see renderDone)
  let listProblem = null; // why today's words from your word lists could not be added, if they could not
  let elsewhere = 0;     // while reviewing one tag: cards that could be studied now outside it
  let flipped = false;   // is the answer side showing?
  let verdict = null;    // result of checking a typed answer: 'ok' | 'accents' | 'article' | 'sound' | 'no' | null
  let typedParts = [];   // what was typed, cut into pieces marked right or wrong, to show beside the answer
  let draft = '';        // what is in the answer box, not yet checked
  let mixup = null;      // the word you gave instead, when a wrong typed answer was really another word
  let tree = null;       // the breakdown, once "Break down" was pressed
  let started = 0;       // when this card was shown, to record how long the answer took
  const saving = oneAtATime(); // an answer or an undo is being saved: a second press must not act a second time
  const beginTree = latestOnly(); // a breakdown that arrives after the card has changed is dropped
  const beginLoad = latestOnly(); // the same for the next card, when another was asked for meanwhile
  let treeState = null;  // how far this card's breakdown is opened; kept while the card stays on screen
  // "How this sentence works" for this card. The box is made once per card, not on every redraw,
  // because making it asks the server (and, the first time, the AI). `roles` is what each word
  // does in the sentence, once known; it replaces the dictionary meanings in the tree.
  let grammar = null, roles = null;

  // ---------- actions ----------
  /** Notes where you are on this card, for coming back to it from another page (see `left` above). */
  function keepPlace() {
    if (!ctx.isCurrent()) return; // an answer that arrives after you left must not overwrite what the newer page noted
    left = !card ? null : {
      cardId: card.id, reps: card.reps, face: faceOf(card),
      flipped, verdict, typedParts, draft, mixup, treeState, treeOpen: Boolean(tree),
      spent: Date.now() - started, // time on the card so far; the time spent elsewhere is not counted
    };
  }

  /**
   * Takes over what the server says about the queue (it comes with the next card, and again when
   * the deck changes): the counts, when the next card is due, how many cards wait outside the tag, and the tags with the one in force.
   */
  function takeNumbers(r) {
    counts = r.counts;
    nextDue = r.nextDue;
    dayEnds = r.dayEnds;
    elsewhere = r.elsewhere;
    listProblem = r.listProblem;
    tags = r.tags;
    // The server answers with tag = null if that tag no longer exists (deleted here in the panel, or
    // in another tab). The remembered choice is then dropped at once. If it was remembered without
    // its name, the name is added now that it is known. See reviewScope.
    const name = tags.find((t) => t.id === r.tag)?.name || '';
    if (scope && (!r.tag || name !== scopeName)) reviewScope.set(r.tag, name);
    scope = r.tag || 0;
    scopeName = name;
  }

  /** `resume` true: this is the page being opened, so pick up the card you left if it is still the next one. */
  async function load({ resume = false } = {}) {
    // Switching tag twice in a row starts two of these. Only the newer one may draw: if the older
    // answer came back last, it would show a card of the tag you had just switched away from.
    const stillLatest = beginLoad();
    const r = await api('GET', '/review/next' + reviewScope.query(scope, scopeName));
    if (!stillLatest()) return;
    // Any breakdown requested before this point was for the card we are leaving, including one
    // asked for while the line above was waiting. Cancelling here, after the wait, covers every
    // way of changing card: grading, undo and switching tag.
    beginTree();
    takeNumbers(r);
    card = r.card;
    flipped = false;
    verdict = null;
    typedParts = [];
    draft = '';
    mixup = null;
    tree = null;
    grammar = null;
    roles = null;
    treeState = newTreeState(session.settings.breakdownDepth);
    started = Date.now();
    prepare(card?.spanish); // so that the sound is ready when it is wanted
    let reopen = false;
    if (resume && sameCardAsLeft(left, card)) {
      ({ flipped, verdict, typedParts, draft, mixup, treeState, treeOpen: reopen } = left);
      started = Date.now() - left.spent;
    }
    render();
    if (card?.direction === 'listen' && !flipped && ctx.isCurrent()) speak(card.spanish, { auto: true }); // the sound is the question (not if you have left the page meanwhile)
    if (reopen) await toggleTree();
  }

  function flip() {
    flipped = true;
    render();
    if (session.settings.autoSpeak) speak(card.spanish, { auto: true });
  }

  /** Splits words into syllables, or joins them again; kept as the setting. */
  async function toggleSyllables() {
    session.settings = await api('PUT', '/settings', { showSyllables: !session.settings.showSyllables });
    render();
  }

  async function grade(rating) {
    if (!card || !flipped) return;
    await saving.run(async () => {
      // `reps` tells the server which version of the card we saw. It answers 409 if the card was
      // answered since (a double press, another tab), and 404 if the card was deleted there. Either way
      // there is nothing to save, just move on.
      const answered = card.direction === 'listen' ? 'type' : mode; // a listening card is always typed
      const answer = { cardId: card.id, rating, mode: answered, durationMs: Date.now() - started, reps: card.reps };
      try { await api('POST', '/review/answer', answer); } catch (e) {
        if (e.status === 404) problem(e.message); // say it: you graded a card, and it is gone
        else if (e.status !== 409) throw e;
      }
      await load();
    });
  }

  // The same guard as grade(): without it, a double press would take back two answers.
  const undo = () => saving.run(async () => {
    const r = await api('POST', '/review/undo');
    if (!r.cardId) { toast('Nothing to undo'); return; }
    toast('Undid the last answer');
    await load();
  });

  function checkAnswer(typed) {
    verdict = checkTyped(typed, card, card.direction);
    // by ear, vaca and baca are the same word: a spelling to learn, not something you misheard
    if (verdict === 'no' && card.direction === 'listen' && sameSound(typed, card.spanish)) verdict = 'sound';
    typedParts = compareTyped(typed, card, card.direction);
    flip();
    if (!['no', 'accents', 'sound'].includes(verdict)) return;
    // Wrong, but perhaps a real word you took it for: the server knows, and remembers the pair.
    const shown = card;
    api('POST', '/review/mixup', { noteId: shown.note_id, typed, direction: shown.direction }).then((r) => {
      if (!r.mixup || card !== shown) return;
      mixup = r.mixup;
      render();
    }).catch(console.error); // the review goes on without it
  }

  function toggleMode() {
    mode = mode === 'type' ? 'flip' : 'type';
    remember('mode', mode);
    render();
  }

  async function toggleTree() {
    if (saving.busy) return; // an answer is being saved: the card on screen is about to be replaced
    const stillLatest = beginTree();
    if (tree) { tree = null; render(); return; }
    const loaded = (await api('GET', '/notes/' + card.note_id)).tree;
    if (!stillLatest()) return;
    tree = loaded;
    applyRoles(tree, roles);
    grammar ||= explain();
    render();
  }

  /** The "How this sentence works" box for the card on screen. Its word roles go into the tree when they arrive. */
  function explain() {
    const shown = card, text = card.spanish;
    return grammarBox(text, {
      onWords: (words) => {
        if (card !== shown || card.spanish !== text) return; // the card changed, or its Spanish was edited
        roles = words;
        if (tree && applyRoles(tree, roles)) render();
      },
    });
  }

  /** Switches to one tag, or to all cards (0). */
  function chooseScope(id) {
    scope = id;
    scopeName = tags.find((t) => t.id === id)?.name || '';
    reviewScope.set(scope, scopeName);
    load();
  }

  const starting = oneAtATime(); // a double click must not ask twice: the second answer would be "0 added"
  const addStarter = () => starting.run(async () => {
    const r = await api('POST', '/starter');
    session.deckSize += r.added;
    toast(`Added ${r.added} example cards`);
    ctx.hint('review');
    await load();
  });

  /**
   * A card was added, edited or deleted in the side panel while reviewing.
   * deckChangeAction (shared/review-logic.js) decides what to do; this function carries it out.
   */
  async function deckChanged() {
    const shown = card;
    let numbers = null, data = null;
    if (shown) {
      numbers = await api('GET', '/review/counts' + reviewScope.query(scope, scopeName));
      data = await apiOrNull('/notes/' + shown.note_id); // null: the card on screen is the one that was deleted
    }
    const action = deckChangeAction({ shown, current: card, busy: saving.busy, noteFound: Boolean(data) });
    if (action === 'ignore') return;
    if (action === 'reload') { await load(); return; }
    takeNumbers(numbers);
    const { spanish, english, notes, needs_check } = data.note;
    const retexted = spanish !== card.spanish;
    Object.assign(card, { spanish, english, notes, needs_check, examples: data.examples });
    // The Spanish itself was edited: the explanation and the word roles on screen describe the old
    // sentence, so they are dropped and the explanation is looked up again, for the new one.
    if (retexted) { roles = null; grammar = tree ? explain() : null; }
    if (tree) { tree = data.tree; applyRoles(tree, roles); } // a part you just added is now drawn as "already in your cards"
    render();
  }

  // ---------- drawing ----------
  /** The menu that switches between all cards and one tag. Nothing is drawn until a tag exists. */
  function scopePicker() {
    if (!tags.length) return null;
    return h('select', { class: 'scope', title: 'Review all cards, or only one tag', 'aria-label': 'Review all cards, or only one tag', onchange: (e) => chooseScope(Number(e.target.value)) },
      h('option', { value: 0, selected: !scope }, 'All cards'),
      tags.map((t) => h('option', { value: t.id, selected: t.id === scope }, `${t.name} (${t.count})`)));
  }

  function render() {
    keepPlace(); // every change of state ends in a redraw, so this is the one place that needs it
    stopWaiting(); // whatever is drawn next, the "done" screen's wait is over (it starts a new one if it is drawn again)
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
      h('p', {}, 'Welcome to Spanishmaxxing!'),
      h('ul', {},
        h('li', {}, h('b', {}, 'Review words. '), 'Cards come back just before you’d forget them.'),
        h('li', {}, h('b', {}, 'Practise grammar. '), 'Verb forms, ser or estar, por or para.'),
        h('li', {}, h('b', {}, 'Break down words. '), 'See how a word is built, where it comes from and what it’s related to.'),
        h('li', {}, h('b', {}, 'Discover new words. '), 'Add a word list from A1 to B2, or get suggestions based on the words you know.')),
      h('div', { class: 'row centered' },
        h('button', { class: 'btn primary', onclick: addStarter }, `Start with ${session.starterCount} example cards`),
        h('a', { class: 'btn', href: '#/add' }, 'Add my own first card'),
        h('a', { class: 'btn', href: '#/discover' }, 'Add a word list')),
      h('p', { class: 'muted small mt16' },
        'You can edit or delete the examples later.')));
  }

  /** Nothing to study right now. */
  function renderDone() {
    ctx.onKey((e) => { if (keyOf(e) === 'u' && !e.repeat && e.target.tagName !== 'SELECT') undo(); });
    // This screen says "Next card in 3 h", and would still say so the next morning. So it looks again when
    // that card is due, and when the day ends (new cards come then), whichever is first.
    stopWaiting = whenClockReaches(soonest([nextDue, dayEnds]), ctx.isCurrent, () => load());
    const scopeName = tags.find((t) => t.id === scope)?.name;
    let headline = 'Nothing is due.';
    if (scope) headline = `Nothing is due in “${scopeName}”.`;
    else if (counts.doneToday) headline = `Done for now — ${plural(counts.doneToday, 'review')} today.`;
    fill(page, h('div', { class: 'done' },
      h('div', { class: 'headline' }, es('¡Listo!')),
      h('p', {}, headline),
      scope ? h('p', {}, scopePicker()) : null, // so you can switch back to all cards
      // the tag is remembered between visits, so without this line "nothing is due" could hide a full queue
      scope && elsewhere ? h('p', {}, `${plural(elsewhere, 'card')} ${elsewhere === 1 ? 'is' : 'are'} waiting outside this tag. `,
        h('button', { class: 'btn primary', onclick: () => chooseScope(0) }, 'Review all cards')) : null,
      listProblem ? h('p', { class: 'problem small' }, listProblem) : null,
      h('p', { class: 'muted small' }, nextDue ? `Next card ${fmtDue(nextDue)}. ` : '', waitingNote(counts)),
      h('div', { class: 'row centered' },
        h('a', { class: 'btn', href: '#/add' }, 'Add a word'),
        h('a', { class: 'btn', href: '#/practice' }, 'Practise grammar'),
        h('a', { class: 'btn', href: '#/discover' }, 'Discover'),
        // the last answer can be taken back here too: "Again" pressed by mistake on the last card brings you to this screen
        h('button', { class: 'btn quiet', onclick: undo }, 'Undo', kbd('u')))));
  }

  function renderCard() {
    const es2en = card.direction === 'es2en', next = card.direction === 'next', listen = card.direction === 'listen';
    // Writing down what you heard is what a listening card is for, so it has the box in either mode.
    // Enter on an empty box shows the answer, as on every typed card.
    const typing = (mode === 'type' || listen) && !flipped;
    const suggested = suggestedGrade(verdict);

    // Stress shows on the question side too: spelling already gives it away, so it is help, not a hint.
    const spanish = () => es(card.spanish, { cls: 'big' + (card.spanish.length > 14 ? ' long' : '') });
    const english = () => h('div', { class: 'en' + (card.english.length > 60 ? ' long' : '') }, card.english);
    // A listening card: the sound is the question. The button stays when the answer shows, to compare the two.
    const heard = () => h('div', { class: 'listen' },
      speakButton(card.spanish, { label: 'Play', shortcut: flipped ? 'p' : '↑', cls: 'loud' }) || h('p', { class: 'problem small' }, 'This browser cannot play sound.'),
      flipped ? null : h('div', { class: 'hint' }, 'Type what you hear. ↑ plays it again, shift + ↑ plays it slowly.'));
    // A "what comes next" card of a text: the lines before it are the question, and the line is the answer.
    const cue = card.cue;
    const linesBefore = () => h('div', { class: 'cue' },
      cue ? h('div', { class: 'muted small' }, `${cue.title} · line ${cue.line} of ${cue.of}`) : null,
      cue?.since ? es(cue.since, { cls: 'prev since' }) : null, // after a refrain: which verse it followed
      cue?.skipped ? h('div', { class: 'muted small', title: `${plural(cue.skipped, 'line')} left out here` }, '⋯') : null,
      cue?.before.map((line) => es(line, { cls: 'prev' })),
      h('div', { class: 'ask-next' }, cue && !cue.before.length ? 'How does it begin?' : 'What comes next?'));
    const answer = !flipped ? null : [
      h('hr'),
      es2en ? english() : spanish(),
      next || listen ? english() : null, // the two kinds of card whose question shows no meaning
      listen ? null : speakButton(card.spanish, { shortcut: 'p' }), // a listening card has its own already
      card.notes && h('div', { class: 'muted small' }, card.notes),
      card.needs_check ? h('div', { class: 'chip flag' }, AUTO_TRANSLATED) : null,
    ];
    // the word you just gave instead comes first, then known lookalikes
    const confusable = !flipped ? [] : [...(mixup ? [{ ...mixup, times: 1, why: 'you just gave this one' }] : []),
      ...card.lookalikes.filter((l) => l.word !== mixup?.word)];

    const input = !typing ? null : h('input', {
      type: 'text', 'aria-label': 'Your answer', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, autofocus: true,
      lang: es2en ? null : 'es', // every answer but the English one is Spanish
      value: draft, oninput: (e) => { draft = e.target.value; keepPlace(); },
      placeholder: listen ? 'Type what you hear, then Enter' : next ? 'Type the line, then Enter' : es2en ? 'Type the English, then Enter' : 'Type the Spanish, then Enter',
      onkeydown: (e) => {
        if (e.key === 'Escape') return; // not text: it goes on to close the side panel, as anywhere else (app.js)
        e.stopPropagation(); // keys typed here are text, not shortcuts
        if (listen && e.key === 'ArrowUp') { e.preventDefault(); if (!e.repeat) speak(card.spanish, { slow: e.shiftKey }); return; } // hear it again without leaving the box
        if (!isSubmitEnter(e)) return;
        e.preventDefault();
        checkAnswer(e.target.value);
      },
    });

    const verdictText = { ok: 'Correct.', accents: 'Right letters, but check the accents.', article: 'Right word, but check el or la.', sound: 'Sounds the same, but it’s spelled differently.', no: 'Not quite.' }[verdict];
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
        listen ? heard() : next ? linesBefore() : es2en ? spanish() : english(),
        answer,
        !flipped && !typing ? h('div', { class: 'hint' }, 'Recall it, then press space') : null),
      typing ? h('div', { class: 'typed' }, input) : null,
      // What you typed, right under the answer so that the two can be compared, with every letter marked.
      flipped && verdict ? h('div', { class: 'typed-back center mt12' },
        h('div', { class: 'marks', title: MARKS_EXPLAINED },
          typedParts.map((part) => h('span', { class: part.mark || '' }, part.text))),
        h('div', { class: `verdict ${verdict}` }, verdictText)) : null,
      flipped ? equivalentsBox(card.equivalents) : null,
      confusable.length ? compareBox(card.spanish, confusable, { english: card.english }) : null,
      flipped ? h('div', { class: 'grades' }, [1, 2, 3, 4].map(gradeButton)) : null,
      h('div', { class: 'row spread under' },
        h('div', { class: 'row' },
          listen ? null : h('button', { class: 'btn quiet', onclick: toggleMode }, `Typing mode: ${mode === 'type' ? 'on' : 'off'}`, kbd('t')),
          h('button', { class: 'btn quiet', onclick: undo }, 'Undo', kbd('u')),
          h('button', { class: 'btn quiet', onclick: toggleSyllables }, `Syllables: ${session.settings.showSyllables ? 'on' : 'off'}`, kbd('s'))),
        flipped ? h('div', { class: 'row' },
          h('button', { class: 'btn quiet', onclick: toggleTree }, tree ? 'Hide breakdown' : 'Break down', kbd('b')),
          h('button', { class: 'btn quiet', onclick: () => openCardPanel(card.note_id, { focus: true }) }, 'Edit')) : null),
      flipped && card.examples?.length ? [h('h2', {}, 'In context'), exampleList(card.examples.slice(0, 4))] : null, // the AI's three, if there are any, and one of yours,
      tree ? [treeView(tree, treeState), lettersBox(card.spanish), grammar] : null);
    input?.focus();

    ctx.onKey((e) => {
      const inTextBox = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName); // a menu takes letters and arrows too
      if ((e.key === ' ' || e.key === 'Enter') && !inTextBox) e.preventDefault(); // stop space from scrolling the page
      const action = reviewKeyAction({ key: keyOf(e), repeat: e.repeat, typing: inTextBox }, { flipped, suggested, listen });
      if (!action) return;
      if (action.do === 'flip') flip();
      else if (action.do === 'grade') grade(action.rating);
      else if (action.do === 'undo') undo();
      else if (action.do === 'mode') { e.preventDefault(); toggleMode(); } // the answer box gets the cursor at once, and would get the "t" too
      else if (action.do === 'tree') toggleTree();
      else if (action.do === 'syllables') toggleSyllables();
      else if (action.do === 'speak') speak(card.spanish);
    });
  }

  ctx.onDeckChanged(deckChanged);
  // "Review" clicked in the top bar while the "done" screen is showing: look again. (Not while a card is
  // on screen: another one that has come due meanwhile would take its place, and what you typed would be lost.)
  ctx.onSamePage(() => { if (!card) load(); });
  await load({ resume: true });
}
