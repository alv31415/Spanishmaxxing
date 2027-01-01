// Statistics. Everything is computed on demand from notes, cards and the review log —
// nothing here is stored, so the numbers can never drift out of sync with your data.
import { openDb, getSettings } from './db.js';
import { lookupWord } from './dictionary.js';
import { deckIndex } from './breakdown.js';
import { allMixups } from './similar.js';
import { drillStats } from './practice.js';
import { STRESS_KINDS, stress, wordsOf } from '../public/shared/spanish.js';
import { dayStart, dayEnd, shiftDay, studiedDirections } from './scheduler.js';

export function stats(now = Date.now(), db = openDb()) {
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const start = dayStart(now);
  const notes = db.prepare('SELECT id, spanish, english FROM notes').all();

  // --- the words across the deck: how they are stressed, and which older languages they come from ---
  const words = new Set(notes.flatMap((n) => wordsOf(n.spanish)));
  const lemmas = new Set([...words].map((w) => lookupWord(w)?.lemma).filter(Boolean));
  const group = (map, key, word) => { if (!map.has(key)) map.set(key, []); map.get(key).push(word); };
  const byStress = new Map(Object.keys(STRESS_KINDS).map((k) => [k, []])), byOrigin = new Map();
  for (const w of words) if (byStress.has(stress(w).kind)) byStress.get(stress(w).kind).push(w);
  const langs = db.prepare("SELECT DISTINCT lang FROM ref.roots WHERE word = ? AND lang != 'English cousin'");
  for (const l of lemmas) for (const { lang } of langs.all(l)) group(byOrigin, lang, l);
  const bars = (map) => [...map].map(([key, list]) => ({ key, count: list.length, words: list.slice(0, 12) }));

  // --- review activity ---
  // Days are study days (04:00 to 04:00) found with dayStart/shiftDay, never "24 hours ago", so the
  // chart, the forecast and the streak all agree with each other and stay right when the clocks change.
  const reviews = db.prepare('SELECT ts, rating FROM reviews').all();
  const perDay = new Map(); // start of a study day -> { reviews, correct }
  for (const r of reviews) {
    const day = dayStart(r.ts);
    const e = perDay.get(day) || { reviews: 0, correct: 0 };
    e.reviews++;
    if (r.rating > 1) e.correct++;
    perDay.set(day, e);
  }
  const activity = [];
  for (let d = -29; d <= 0; d++) {
    const day = shiftDay(start, d);
    activity.push({ day, reviews: perDay.get(day)?.reviews || 0, correct: perDay.get(day)?.correct || 0 });
  }
  // Cards are counted only in the directions you study (Settings), as Review does. Otherwise
  // switching a direction off would leave its cards "due" here for ever, with Review never offering them.
  // What you answered in the past (reviews, streak, recall, cards by difficulty) is history and stays whole.
  // (The names come from a fixed list in lib/scheduler.js, never from user text, so they can go into the SQL.)
  const STUDIED = `direction IN (${studiedDirections(getSettings(db)).map((d) => `'${d}'`).join(', ')})`;
  const forecast = [];
  for (let d = 0; d < 14; d++) {
    const from = d === 0 ? 0 : shiftDay(start, d); // today's bar includes everything already overdue
    const due = one(`SELECT COUNT(*) n FROM cards WHERE state != 0 AND ${STUDIED} AND due >= ? AND due < ?`, from, shiftDay(start, d + 1)).n;
    forecast.push({ day: shiftDay(start, d), due });
  }
  // Streak: consecutive study days with at least one review, counted back from today. A day with no
  // reviews yet does not break it (you may still study today). It is not limited to the 30 days charted above.
  let streak = 0, day = perDay.has(start) ? start : shiftDay(start, -1);
  while (perDay.has(day)) { streak++; day = shiftDay(day, -1); }

  const mature = one('SELECT COUNT(*) n, SUM(rating > 1) ok FROM reviews r WHERE json_extract(prev, \'$.state\') = 2');
  const cardsByState = Object.fromEntries(db.prepare(`SELECT state, COUNT(*) n FROM cards WHERE ${STUDIED} GROUP BY state`).all().map((r) => [r.state, r.n]));

  const cards = db.prepare(`
    SELECT n.id AS note_id, n.spanish, n.english, c.direction, c.state, c.stability, c.difficulty, c.lapses, c.due,
           COUNT(r.id) AS attempts, COALESCE(SUM(r.rating = 1), 0) AS failures, COALESCE(AVG(r.duration_ms), 0) AS avg_ms
    FROM cards c JOIN notes n ON n.id = c.note_id LEFT JOIN reviews r ON r.card_id = c.id
    GROUP BY c.id HAVING attempts > 0 ORDER BY failures * 1.0 / attempts DESC, attempts DESC LIMIT 25`).all();

  // How much of everyday Spanish the deck covers: of the N most frequent spellings, how many are a form of a word you have.
  const known = deckIndex(db).byLemma; // every dictionary word that a card contains in some form
  const top = db.prepare('SELECT word, MIN(rank) AS rank FROM ref.words WHERE rank <= 5000 GROUP BY word').all();
  const frequency = [100, 500, 1000, 2000, 5000].map((limit) => {
    const inBand = top.filter((w) => w.rank <= limit);
    return { limit, total: inBand.length, known: inBand.filter((w) => known.has(w.word)).length };
  });

  // --- per tag: how far along each of your groups is ---
  const reviewsByTag = new Map(db.prepare(`
    SELECT nt.tag_id AS id, COUNT(*) AS attempts, SUM(r.rating > 1) AS recalled
    FROM note_tags nt JOIN cards c ON c.note_id = nt.note_id JOIN reviews r ON r.card_id = c.id GROUP BY nt.tag_id`).all().map((r) => [r.id, r]));
  const tags = db.prepare(`
    SELECT t.id, t.name, COUNT(DISTINCT nt.note_id) AS notes,
           SUM(c.state = 0) AS new, SUM(c.state IN (1, 3)) AS learning, SUM(c.state = 2) AS review,
           SUM(CASE c.state WHEN 0 THEN 0 WHEN 2 THEN c.due < ? ELSE c.due <= ? END) AS due -- a review is due all of its day (lib/scheduler.js)
    FROM tags t JOIN note_tags nt ON nt.tag_id = t.id JOIN cards c ON c.note_id = nt.note_id AND c.${STUDIED}
    GROUP BY t.id ORDER BY t.name COLLATE NOCASE`).all(dayEnd(now), now).map((t) => {
    const r = reviewsByTag.get(t.id);
    return { ...t, attempts: r?.attempts || 0, recall: r?.attempts ? r.recalled / r.attempts : null };
  });

  return {
    tags,
    totals: {
      notes: notes.length,
      words: lemmas.size,
      reviews: one('SELECT COUNT(*) n FROM reviews').n,
      reviewsToday: one('SELECT COUNT(*) n FROM reviews WHERE ts >= ?', start).n,
      // The time each card was on screen. At most 2 minutes count per card: longer means you walked away.
      minutesToday: Math.round((one('SELECT COALESCE(SUM(MIN(duration_ms, 120000)), 0) n FROM reviews WHERE ts >= ?', start).n) / 60000),
      retention: mature.n ? mature.ok / mature.n : null,
      streak,
      new: cardsByState[0] || 0, learning: (cardsByState[1] || 0) + (cardsByState[3] || 0), review: cardsByState[2] || 0,
    },
    activity, forecast,
    stress: bars(byStress),
    origins: bars(byOrigin).sort((a, b) => b.count - a.count),
    mixups: allMixups(db), drills: drillStats(db),
    cards, frequency,
  };
}
