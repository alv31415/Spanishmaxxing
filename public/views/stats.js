// The Stats page. All numbers come from one request, GET /api/stats (lib/stats.js); this file only draws them.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { dayLabel, directionLabel, es, fmtDue, plural } from '../ui/common.js';
import { openPanel } from '../ui/panel.js';
import { STRESS_KINDS, STRESS_NAMES } from '../shared/spanish.js';

const percent = (fraction) => Math.round(fraction * 100) + '%';
const headerRow = (...titles) => h('tr', {}, titles.map((title) => h('th', {}, title)));

const tile = (number, label) => h('div', { class: 'tile' }, h('b', {}, number), h('span', {}, label));

/** A row of vertical bars, one per day, with the first and last date underneath. */
function dayBars(rows, value, tooltip) {
  const max = Math.max(1, ...rows.map(value));
  // The two style: attributes in this file are the only ones in the page code (besides colours of your own, theme.js). They set a bar's
  // size from the data, which a fixed rule in style.css cannot do.
  const bar = (r) => h('div', { 'data-tip': tooltip(r) }, h('i', { style: `height:${(value(r) / max) * 100}%` }));
  return h('div', {},
    h('div', { class: 'bars' }, rows.map(bar)),
    h('div', { class: 'axis' }, h('span', {}, dayLabel(rows[0].day)), h('span', {}, dayLabel(rows[rows.length - 1].day))));
}

/** Horizontal bars with a label, a count and the words behind it. */
function wordBars(rows, label) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return rows.map((r) => h('div', { class: 'hbar', 'data-tip': r.words.join(', ') || 'none yet' },
    h('span', {}, label(r.key)),
    h('span', { class: 'track' }, h('i', { style: `width:${(r.count / max) * 100}%` })),
    h('span', { class: 'n' }, r.count)));
}

export async function statsView(ctx) {
  ctx.page.className = 'wide';
  const s = await api('GET', '/stats');
  const t = s.totals;
  // A card added, edited or deleted in the side panel changes the numbers: draw the page again.
  // (The router keeps the panel open and the page where you had scrolled.)
  ctx.onDeckChanged(ctx.reload);

  // ---------- tables ----------
  const tagRow = (g) => h('tr', {},
    h('td', {}, g.name), h('td', {}, g.notes), h('td', {}, g.new), h('td', {}, g.learning), h('td', {}, g.review), h('td', {}, g.due),
    h('td', { 'data-tip': g.attempts ? `${plural(g.attempts, 'answer')} so far` : 'No reviews yet' }, g.recall == null ? '—' : percent(g.recall)));
  const byTag = !s.tags.length ? null : [
    h('h2', {}, 'By tag'),
    h('p', { class: 'muted small' },
      'Cards with several tags are counted under each one.'),
    h('table', {}, headerRow('Tag', 'Phrases', 'New', 'Learning', 'Long-term', 'Due now', 'Recalled'), s.tags.map(tagRow)),
  ];

  const difficultyRow = (c) => h('tr', {},
    h('td', {}, h('a', { href: '#/note/' + c.note_id }, es(c.spanish))),
    h('td', {}, directionLabel(c.direction)),
    h('td', {}, c.attempts),
    h('td', {}, c.failures),
    h('td', {}, (c.avg_ms / 1000).toFixed(1) + ' s'),
    h('td', {}, c.stability ? c.stability.toFixed(1) + ' d' : '—'));
  const byDifficulty = s.cards.length
    ? h('table', {}, headerRow('Card', 'Direction', 'Attempts', 'Forgot', 'Avg. time', 'Stability'), s.cards.map(difficultyRow))
    : h('p', { class: 'muted' }, 'Appears after your first reviews.');

  const mixupRow = (m) => h('tr', {},
    h('td', {}, h('a', { href: '#/note/' + m.note_id }, es(m.spanish))), h('td', { class: 'muted' }, m.english),
    h('td', {}, h('button', { class: 'pill', onclick: () => openPanel({ text: m.word, type: 'word' }) }, es(m.word))), h('td', { class: 'muted' }, m.other),
    h('td', {}, m.count));
  const drillRow = (d) => h('tr', {}, h('td', {}, d.name), h('td', {}, d.pattern), h('td', {}, d.reps), h('td', {}, d.lapses), h('td', {}, fmtDue(d.due)));

  const activityTip = (r) => {
    const recalled = r.reviews ? `, ${percent(r.correct / r.reviews)} recalled` : '';
    return `${dayLabel(r.day)}: ${plural(r.reviews, 'review')}${recalled}`;
  };

  const named = (n, one, many) => tile(n, n === 1 || n === '<1' ? one : many); // "1 review today", "2 reviews today"

  fill(ctx.page,
    h('h1', {}, 'Stats'),
    h('div', { class: 'tiles' },
      named(t.notes, 'phrase', 'phrases'),
      named(t.words, 'different word', 'different words'),
      named(t.reviewsToday, 'review today', 'reviews today'),
      // rounded to whole minutes, so a few quick answers would show as 0: "<1" says there was something
      named(t.minutesToday || (t.reviewsToday ? '<1' : 0), 'minute today', 'minutes today'),
      named(t.reviews, 'review in total', 'reviews in total'),
      tile(t.retention == null ? '—' : percent(t.retention), 'recall on mature cards'),
      tile(t.streak, 'day streak')),
    h('p', { class: 'muted small mt12' },
      `Cards: ${t.new} new · ${t.learning} learning · ${t.review} in long-term review.`),

    h('h2', {}, 'Reviews per day, last 30 days'),
    dayBars(s.activity, (r) => r.reviews, activityTip),
    h('h2', {}, 'Cards coming due, next 14 days'),
    dayBars(s.forecast, (r) => r.due, (r) => `${dayLabel(r.day)}: ${r.due} due`),

    s.mixups.length ? [h('h2', {}, 'Words you mix up'),
      h('table', {}, headerRow('Card', '', 'You answered', '', 'Times'), s.mixups.map(mixupRow))] : null,
    s.drills.length ? [h('h2', {}, 'Verb and grammar patterns, weakest first'),
      h('table', {}, headerRow('Grammar', 'Pattern', 'Answers', 'Lapses', 'Next'), s.drills.map(drillRow))] : null,
    s.origins.length ? [h('h2', {}, 'Where your words come from'),
      h('p', { class: 'muted small' }, 'A word can count towards more than one language.'),
      wordBars(s.origins, (lang) => lang)] : null,
    h('h2', {}, 'How your words are stressed'), wordBars(s.stress, (kind) => h('span', { lang: 'es', 'data-tip': STRESS_KINDS[kind] }, STRESS_NAMES[kind])),
    byTag,
    h('h2', {}, 'Cards by difficulty'), byDifficulty,
    h('h2', {}, 'Common words you have'),
    h('table', {}, headerRow('Most frequent', 'You have', 'In the dictionary'), s.frequency.map((f) => h('tr', {}, h('td', {}, 'top ' + f.limit), h('td', {}, f.known), h('td', {}, f.total)))));
}
