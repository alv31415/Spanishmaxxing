// The Practice page: conjugate a verb, or choose between ser/estar and por/para. What is scheduled is
// the pattern (e -> ie in the present), so every question can use a different verb; see lib/practice.js.
// A new pattern is taught first (the rule and one verb in full), then asked; the rule can be called up again.
// Like Review, the page keeps a few variables and redraws itself from them.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { es, session, kbd, fmtDue } from '../ui/common.js';
import { prepare, speak, speakButton } from '../ui/speak.js';
import { openPanel } from '../ui/panel.js';
import { regionToggle } from '../ui/equivalents.js';
import { checkForm, latinAmericanRows } from '../shared/verbs.js';
import { differences } from '../shared/similar.js';
import { reviewKeyAction, suggestedGrade } from '../shared/review-logic.js';
import { latestOnly } from '../shared/latest-only.js';
import { oneAtATime } from '../shared/one-at-a-time.js';
import { isSubmitEnter, keyOf } from '../shared/keys.js';
import { whenClockReaches, soonest } from '../shared/when.js';

const GRADE_NAMES = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };
const VERDICTS = { ok: 'Correct.', accents: 'Right letters, but check the accents.', no: 'Not quite.' };

export async function practiceView(ctx) {
  let drill = null, counts = null, nextDue = null;
  let dayEnds = 0;        // when today ends (04:00 tomorrow): new patterns can come then
  let stopWaiting = () => {}; // ends the "done" screen's wait for the next pattern (see renderDone)
  let free = false;      // practising beyond what is due; nothing is recorded
  let typed = '', verdict = null, answered = false;
  const saving = oneAtATime();    // an answer is being saved: a second press must not count twice
  const beginLoad = latestOnly(); // only the newest "next question" may be drawn
  let learning = false;  // showing the lesson of a new pattern, before its first question
  let american = false;  // the verb table as used in Latin America

  /** What is read aloud: the whole sentence when there is one. */
  const spoken = () => (drill.sentence ? drill.sentence.before + drill.answer + drill.sentence.after : drill.answer);

  async function load() {
    const stillLatest = beginLoad();
    const r = await api('GET', '/practice/next' + (free ? '?free=1' : ''));
    if (!stillLatest()) return;
    ({ drill, counts, nextDue, dayEnds } = r);
    typed = ''; verdict = null; answered = false;
    learning = Boolean(drill?.isNew);
    render();
    if (drill) prepare(spoken()); // so that the sound is ready when the answer is shown
  }

  function check(given) {
    typed = given.trim();
    verdict = checkForm(typed, drill.answer, drill.key.split(':')[0]); // null when left empty: "I don't know"
    if (!verdict) verdict = 'no';
    answered = true;
    render();
    if (session.settings.autoSpeak) speak(spoken(), { auto: true });
  }

  async function grade(rating) {
    if (!answered) return;
    await saving.run(async () => {
      if (!drill.free) {
        // 409: it was already answered (another tab), so just move on
        try { await api('POST', '/practice/answer', { key: drill.key, rating, reps: drill.reps }); } catch (e) { if (e.status !== 409) throw e; }
      }
      await load();
    });
  }

  // ---------- drawing ----------
  function render() {
    stopWaiting(); // whatever is drawn next, the "done" screen's wait is over (it starts a new one if it is drawn again)
    if (!drill) renderDone(); else if (learning) renderLesson(); else renderDrill();
  }

  function renderDone() {
    ctx.onKey(null);
    // This screen says "Next one in 3 h", and would still say so the next morning. So it looks again when
    // that pattern is due, and when the day ends (new patterns come then), whichever is first.
    stopWaiting = whenClockReaches(soonest([nextDue, dayEnds]), ctx.isCurrent, () => { if (!drill) load(); });
    fill(ctx.page, h('div', { class: 'done' },
      h('div', { class: 'headline' }, es('¡Muy bien!')),
      h('p', {}, 'No patterns are due.'),
      h('p', { class: 'muted small' }, nextDue ? `Next one ${fmtDue(nextDue)}. ` : '', `You’ve started ${counts.met} of ${counts.total} patterns. A few new ones are added each day.`),
      h('div', { class: 'row centered' },
        h('button', { class: 'btn primary', onclick: () => { free = true; load(); } }, 'Keep practising'),
        h('a', { class: 'btn', href: '#/settings/grammar' }, 'Choose tenses'))));
  }

  /** The sentence with its gap, or with the answer filled in once it was given. */
  const sentence = (s) => h('div', { class: 'gap' },
    es(s.before), answered ? h('b', { class: 'filled' }, es(drill.answer)) : h('span', { class: 'blank' }), es(s.after),
    h('div', { class: 'muted' }, s.english));

  /** The six forms, with the letters that differ from a regular verb underlined; or, given the stem of a regular verb, with the endings bold. */
  const table = (all, stem = '') => h('table', { class: 'forms' }, (american ? latinAmericanRows(all) : all).map((r) => h('tr', { class: r.asked ? 'asked' : '' },
    h('td', { class: 'muted', lang: 'es' }, r.person),
    h('td', { lang: 'es' }, stem ? [stem, h('b', {}, r.form.slice(stem.length))] : differences(r.form, r.regular).map(([piece, differs]) => (differs ? h('u', {}, piece) : piece))),
    h('td', { class: 'muted small' }, r.form !== r.regular ? `not ${r.regular}` : ''))));

  /** The rule with an example: the whole lesson of a new pattern, and what "Show the rule" opens. */
  function lesson() {
    const l = drill.lesson;
    const irregular = l.table?.some((r) => r.form !== r.regular);
    // a regular verb: what there is to learn is the ending, so that is made bold
    const stem = l.table && !irregular ? (l.table[0].form.startsWith(l.verb) ? l.verb : l.verb.slice(0, -2)) : '';
    return [
      l.use ? h('p', { class: 'rule muted' }, l.use) : null,
      h('p', { class: 'rule' }, drill.rule),
      l.table ? h('div', {},
        h('p', { class: 'muted small' }, 'For example ', es(l.verb), `, ${l.gloss}`, irregular ? ' (underlined: what differs from a regular verb)' : ' (bold: the endings)'),
        table(l.table, stem)) : null,
      l.examples.map(([spanish, english]) => h('div', { class: 'small' },
        h('span', { lang: 'es' }, spanish.split('*').map((piece, i) => (i % 2 ? h('b', {}, piece) : piece))), h('span', { class: 'muted' }, ' ' + english))),
    ];
  }

  const countsLine = () => [
    h('div', { class: 'counts' },
      h('span', {}, h('b', {}, counts.due), ' due'), h('span', {}, h('b', {}, counts.new), ' new'),
      drill.free ? h('span', {}, 'extra practice (doesn’t affect your schedule)') : null)];

  function renderLesson() {
    const start = () => { learning = false; render(); };
    fill(ctx.page, countsLine(),
      h('div', { class: 'card still' },
        h('div', { class: 'muted small' }, 'New pattern: read it first'),
        h('div', { class: 'lesson-title' }, drill.tense, drill.pattern ? ` · ${drill.pattern}` : ''),
        lesson()),
      h('div', { class: 'row centered mt16' }, h('button', { class: 'btn primary', onclick: start }, 'Try it', kbd('space'))));
    ctx.onKey((e) => {
      if ((e.key !== ' ' && e.key !== 'Enter') || e.repeat) return;
      e.preventDefault();
      start();
    });
  }

  function renderDrill() {
    const verb = drill.kind === 'verb';
    const suggested = suggestedGrade(verdict);
    const input = !verb || answered ? null : h('input', {
      type: 'text', class: 'entry', 'aria-label': 'Your answer', lang: 'es', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, autofocus: true,
      placeholder: 'Type the form, then Enter',
      onkeydown: (e) => {
        if (e.key === 'Escape') return; // not text: it goes on to close the side panel, as anywhere else (app.js)
        e.stopPropagation(); // keys typed here are text, not shortcuts
        if (isSubmitEnter(e)) { e.preventDefault(); check(e.target.value); }
      },
    });
    // Opened in place, without drawing the page again, so that a half-typed answer stays.
    const ruleBox = h('div', { class: 'info lesson', hidden: true }, answered ? null : lesson());
    const ruleButton = h('button', { class: 'btn quiet', onclick: () => {
      ruleBox.hidden = !ruleBox.hidden;
      ruleButton.textContent = ruleBox.hidden ? 'Show the rule' : 'Hide the rule';
      input?.focus();
    } }, 'Show the rule');
    fill(ctx.page, countsLine(),
      h('div', { class: 'card still' },
        h('div', { class: 'muted' }, drill.tense, drill.pattern ? ` · ${drill.pattern}` : ''),
        verb ? h('div', { class: 'ask' }, h('b', { lang: 'es' }, drill.person), ' · ',
          h('button', { class: 'linkword', title: 'Look inside this verb', onclick: () => answered && openPanel({ text: drill.verb }) }, es(drill.verb)),
          h('div', { class: 'muted small' }, drill.gloss)) : null,
        drill.sentence ? sentence(drill.sentence) : answered ? h('div', { class: 'gap' }, h('b', { class: 'filled' }, es(drill.answer))) : null,
        !verb && !answered ? h('div', { class: 'row centered' }, drill.options.map((o, i) => h('button', { class: 'btn choice', onclick: () => check(o) }, o, kbd(i + 1)))) : null,
        answered ? speakButton(spoken(), { shortcut: 'p' }) : null),
      input ? h('div', { class: 'typed' }, input) : null,
      answered ? null : [h('div', { class: 'row centered mt12' }, ruleButton), ruleBox],
      answered ? [
        h('p', { class: `verdict center mt12 ${verdict}` }, VERDICTS[verdict], verdict === 'ok' || !typed ? '' : ` You wrote “${typed}”.`),
        h('p', { class: 'center muted small' }, drill.rule),
        verb ? [regionToggle(american, (v) => { american = v; render(); }, { centered: true }), table(drill.table)] : null,
        drill.free
          ? h('div', { class: 'row centered mt16' }, h('button', { class: 'btn primary', onclick: () => grade(3) }, 'Next', kbd('space')))
          : h('div', { class: 'grades' }, [1, 2, 3, 4].map((g) => h('button', { class: 'btn' + (g === suggested ? ' suggested' : ''), onclick: () => grade(g) },
            h('b', {}, GRADE_NAMES[g], kbd(g)), h('span', {}, drill.intervals[g])))),
      ] : null);
    input?.focus();

    ctx.onKey((e) => {
      if (e.target.tagName === 'INPUT') return;
      if (e.key === ' ' || e.key === 'Enter') e.preventDefault();
      if (!answered) {
        if (!verb && !e.repeat && drill.options[Number(e.key) - 1]) check(drill.options[Number(e.key) - 1]);
        return;
      }
      const action = reviewKeyAction({ key: keyOf(e), repeat: e.repeat }, { flipped: true, suggested }); // "p" also with Caps Lock on
      if (action?.do === 'grade') grade(action.rating);
      else if (action?.do === 'speak') speak(spoken());
    });
  }

  // "Practice" clicked in the top bar while "no patterns are due" is on screen: look again. (Not during a question: it would be replaced by another.)
  ctx.onSamePage(() => { if (!drill) load(); });
  await load();
}
