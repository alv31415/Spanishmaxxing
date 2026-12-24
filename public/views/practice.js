// The Practice page: conjugate a verb, or choose between ser/estar and por/para. What is scheduled is
// the pattern (e -> ie in the present), so every question can use a different verb; see lib/practice.js.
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
import { isSubmitEnter } from '../shared/keys.js';

const GRADE_NAMES = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };
const VERDICTS = { ok: 'Correct.', accents: 'Right letters, but check the accents.', no: 'Not quite.' };

export async function practiceView(ctx) {
  let drill = null, counts = null, nextDue = null;
  let free = false;      // practising beyond what is due; nothing is recorded
  let typed = '', verdict = null, answered = false, busy = false;
  let american = false;  // the verb table as used in Latin America

  /** What is read aloud: the whole sentence when there is one. */
  const spoken = () => (drill.sentence ? drill.sentence.before + drill.answer + drill.sentence.after : drill.answer);

  async function load() {
    const r = await api('GET', '/practice/next' + (free ? '?free=1' : ''));
    ({ drill, counts, nextDue } = r);
    typed = ''; verdict = null; answered = false;
    render();
    if (drill) prepare(spoken()); // so that the sound is ready when the answer is shown
  }

  function check(given) {
    typed = given.trim();
    verdict = checkForm(typed, drill.answer); // null when left empty: "I don't know"
    if (!verdict) verdict = 'no';
    answered = true;
    render();
    if (session.settings.autoSpeak) speak(spoken());
  }

  async function grade(rating) {
    if (busy || !answered) return;
    busy = true;
    try {
      if (!drill.free) {
        // 409: it was already answered (a double press, another tab), so just move on
        try { await api('POST', '/practice/answer', { key: drill.key, rating, reps: drill.reps }); } catch (e) { if (e.status !== 409) throw e; }
      }
      await load();
    } finally { busy = false; }
  }

  // ---------- drawing ----------
  function render() {
    if (!drill) renderDone(); else renderDrill();
  }

  function renderDone() {
    ctx.onKey(null);
    fill(ctx.page, h('div', { class: 'done' },
      h('div', { class: 'headline' }, es('¡Muy bien!')),
      h('p', {}, 'No patterns are due.'),
      h('p', { class: 'muted small' }, nextDue ? `Next one ${fmtDue(nextDue)}. ` : '', `${counts.met} of ${counts.total} patterns started; a few new ones are added each day.`),
      h('div', { class: 'row centered' },
        h('button', { class: 'btn primary', onclick: () => { free = true; load(); } }, 'Keep practising'),
        h('a', { class: 'btn', href: '#/settings' }, 'Choose tenses'))));
  }

  /** The sentence with its gap, or with the answer filled in once it was given. */
  const sentence = (s) => h('div', { class: 'gap' },
    es(s.before), answered ? h('b', { class: 'filled' }, es(drill.answer)) : h('span', { class: 'blank' }), es(s.after),
    h('div', { class: 'muted' }, s.english));

  /** The six forms, with the letters that differ from a regular verb underlined. */
  const table = () => h('table', { class: 'forms' }, (american ? latinAmericanRows(drill.table) : drill.table).map((r) => h('tr', { class: r.asked ? 'asked' : '' },
    h('td', { class: 'muted' }, r.person),
    h('td', {}, differences(r.form, r.regular).map(([piece, differs]) => (differs ? h('u', {}, piece) : piece))),
    h('td', { class: 'muted small' }, r.form !== r.regular ? `not ${r.regular}` : ''))));

  function renderDrill() {
    const verb = drill.kind === 'verb';
    const suggested = suggestedGrade(verdict);
    const input = !verb || answered ? null : h('input', {
      type: 'text', class: 'entry', lang: 'es', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, autofocus: true,
      placeholder: 'Type the form, then Enter',
      onkeydown: (e) => { e.stopPropagation(); if (isSubmitEnter(e)) { e.preventDefault(); check(e.target.value); } },
    });
    fill(ctx.page,
      h('div', { class: 'counts' },
        h('span', {}, h('b', {}, counts.due), ' due'), h('span', {}, h('b', {}, counts.new), ' new'),
        drill.free ? h('span', {}, 'extra practice, not recorded') : null),
      h('div', { class: 'card still' },
        h('div', { class: 'muted' }, drill.tense, drill.pattern && (drill.isNew || answered) ? ` · ${drill.pattern}` : ''),
        drill.isNew && !answered ? h('p', { class: 'rule' }, drill.rule) : null, // a pattern met for the first time is explained before it is asked
        verb ? h('div', { class: 'ask' }, h('b', {}, drill.person), ' · ',
          h('button', { class: 'linkword', title: 'Look inside this verb', onclick: () => answered && openPanel({ text: drill.verb }) }, es(drill.verb)),
          h('div', { class: 'muted small' }, drill.gloss)) : null,
        drill.sentence ? sentence(drill.sentence) : answered ? h('div', { class: 'gap' }, h('b', { class: 'filled' }, es(drill.answer))) : null,
        !verb && !answered ? h('div', { class: 'row centered' }, drill.options.map((o, i) => h('button', { class: 'btn choice', onclick: () => check(o) }, o, kbd(i + 1)))) : null,
        answered ? speakButton(spoken(), { shortcut: 'p' }) : null),
      input ? h('div', { class: 'typed' }, input) : null,
      answered ? [
        h('p', { class: `verdict center mt12 ${verdict}` }, VERDICTS[verdict], verdict === 'ok' || !typed ? '' : ` You wrote “${typed}”.`),
        h('p', { class: 'center muted small' }, drill.rule),
        verb ? [regionToggle(american, (v) => { american = v; render(); }, { centered: true }), table()] : null,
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
      const action = reviewKeyAction({ key: e.key, repeat: e.repeat }, { flipped: true, suggested });
      if (action?.do === 'grade') grade(action.rating);
      else if (action?.do === 'speak') speak(spoken());
    });
  }

  await load();
}
