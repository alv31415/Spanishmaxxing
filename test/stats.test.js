// The numbers on the Stats page (lib/stats.js), on a small deck whose every answer is written down here.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MIN } from './helpers.js'; // first: it points the app at a throwaway data folder
import { openDb, setSettings } from '../lib/db.js';
import { createNote, getNote } from '../lib/notes.js';
import { dayStart, shiftDay } from '../lib/scheduler.js';
import { stats } from '../lib/stats.js';
import { answerDrill } from '../lib/practice.js';

test('the Stats page counts what this deck holds, number by number', () => {
  const db = openDb();
  setSettings({ directions: 'both' });
  // noon on a quiet day, far ahead; the study day it belongs to began at 04:00
  const noon = new Date(Date.now() + 2000 * DAY); noon.setHours(12, 0, 0, 0);
  const now = noon.getTime(), today = dayStart(now);
  const card = (spanish, english, tags) => getNote(createNote({ spanish, english, tags })).cards.find((c) => c.direction === 'es2en').id;
  const mesa = card('la mesa', 'table', ['casa']), silla = card('la silla', 'chair', ['casa']), perro = card('el perro', 'dog', ['animales']), gato = card('el gato', 'cat', ['animales']);
  const set = (id, state, due, lapses = 0) => db.prepare('UPDATE cards SET state = ?, due = ?, stability = 5, difficulty = 5, lapses = ? WHERE id = ?').run(state, due, lapses, id);
  set(mesa, 2, now - 3 * DAY);                    // in review, overdue: counts as due today
  set(silla, 3, now - MIN, 2);                     // forgotten and being relearnt: due today
  set(perro, 2, shiftDay(today, 2) + 3600000);    // in review, due the day after tomorrow
  set(gato, 1, shiftDay(today, 1) + 3600000);     // in its first steps, due tomorrow
  // every answer ever given: [card, when, grade, the state the card was in, time on screen]
  const log = db.prepare("INSERT INTO reviews(card_id, ts, rating, mode, prev, duration_ms) VALUES(?, ?, ?, 'flip', json_object('state', ?), ?)");
  const answers = [
    [mesa, today + 3600000, 3, 2, 30000],              // today: a review remembered
    [mesa, today + 2 * 3600000, 2, 2, 30000],          // today: "hard" is still remembered
    [silla, today + 3 * 3600000, 1, 2, 600000],        // today: a review forgotten, with the card left on screen for ten minutes
    [silla, today - 3600000, 1, 2, 60000],             // yesterday, an hour before the day turned: forgotten
    [silla, today - 2 * 3600000, 3, 0, 60000],         // yesterday: a first meeting, which is not a review
    [perro, shiftDay(today, -1) - 3600000, 4, 2, 60000], // the day before yesterday
    [gato, shiftDay(today, -1) - 2 * 3600000, 3, 1, 60000], // the day before yesterday: a card in its first steps
  ];
  for (const a of answers) log.run(...a);

  // a grammar pattern practised twice: right long ago, wrong yesterday
  answerDrill('present:e-ie', 4, { now: now - 40 * DAY });
  answerDrill('present:e-ie', 1, { now: now - DAY });

  const s = stats(now), t = s.totals;
  assert.deepEqual([t.notes, t.reviews, t.reviewsToday, t.minutesToday], [4, 7, 3, 3], 'the ten minutes count as two: longer than that, you had walked away');
  assert.equal(t.retention, 3 / 5, 'of the five answers to a card in review, three were remembered');
  assert.equal(t.streak, 3);
  // the cards of the directions you study, by where they are: the other direction of each phrase is still new
  assert.deepEqual([t.new, t.learning, t.review], [4, 2, 2], 'a card being relearnt counts as learning');
  // the last three days of the chart: how many answers, and how many of them remembered
  assert.deepEqual(s.activity.slice(-3).map((d) => [d.day, d.reviews, d.correct]),
    [[shiftDay(today, -2), 2, 2], [shiftDay(today, -1), 2, 1], [today, 3, 2]]);
  // what comes due: today (with everything overdue), tomorrow, the day after
  assert.deepEqual(s.forecast.slice(0, 4).map((d) => [d.day, d.due]), [[today, 2], [shiftDay(today, 1), 1], [shiftDay(today, 2), 1], [shiftDay(today, 3), 0]]);
  // the hardest cards: the one forgotten most often, for the times it was asked, comes first
  assert.deepEqual(s.cards.map((c) => [c.spanish, c.attempts, c.failures]), [['la silla', 3, 2], ['la mesa', 2, 0], ['el perro', 1, 0], ['el gato', 1, 0]]);
  // with each of them: how long it was on screen on average, how often it was forgotten, and when it is due
  const hardest = s.cards[0];
  assert.deepEqual([hardest.avg_ms, hardest.lapses, hardest.due, hardest.direction], [(600000 + 60000 + 60000) / 3, 2, now - MIN, 'es2en']);
  // by tag: the cards of each, and how often an answer to one of them was right
  const tag = (name) => { const { notes, learning, review, due, attempts, recall, new: unmet } = s.tags.find((x) => x.name === name); return { notes, unmet, learning, review, due, attempts, recall }; };
  assert.deepEqual(tag('casa'), { notes: 2, unmet: 2, learning: 1, review: 1, due: 2, attempts: 5, recall: 3 / 5 });
  assert.deepEqual(tag('animales'), { notes: 2, unmet: 2, learning: 1, review: 1, due: 0, attempts: 2, recall: 1 });
  // studying one direction only: the cards of the other are not counted, here the four that were still new
  setSettings({ directions: 'es2en' });
  const oneWay = stats(now).totals;
  assert.deepEqual([oneWay.new, oneWay.learning, oneWay.review], [0, 2, 2]);
  setSettings({ directions: 'both' });
  // the grammar patterns practised: which, how often, and how often forgotten
  assert.deepEqual(s.drills.map((d) => [d.name, d.pattern, d.reps, d.lapses]), [['Present', 'e → ie', 2, 1]]);
  // the different words in the deck, and the older languages they come from, the commonest first
  assert.equal(t.words, 6);
  assert.deepEqual(s.origins.map((o) => [o.key, o.count]), [['Latin', 5], ['French', 1]]);
  // how much of everyday Spanish the deck covers: a few of the hundred commonest words, and no more than it holds
  const [hundred, , , , fiveThousand] = s.frequency;
  assert.deepEqual([hundred.limit, fiveThousand.limit], [100, 5000]);
  assert.ok(hundred.total >= 50 && hundred.total <= 100, `the 100 commonest spellings are fewer words: ${hundred.total}`);
  assert.ok(hundred.known >= 1 && hundred.known <= 4, `"el" and "la" are among them, "perro" is not: ${hundred.known}`);
  assert.ok(fiveThousand.known >= hundred.known + 3 && fiveThousand.known <= 12, `mesa, silla, perro and gato are among the 5000: ${fiveThousand.known}`);
  // "Due" beside a tag counts a review for the whole of its day, as Review does, and a card being learnt from its minute
  const dueIn = (name) => stats(now).tags.find((x) => x.name === name).due;
  set(perro, 2, now + 3 * 3600000);
  assert.equal(dueIn('animales'), 1, 'a review due at three this afternoon is due today');
  set(perro, 1, now + 3 * 3600000);
  assert.equal(dueIn('animales'), 0, 'a card being learnt is not due until then');
  // A word in two forms is one word: after "la mesa", the card "las mesas" brings one new word and not two. The
  // dictionary lists "las" by itself, and "mesas" under "mesa", which the deck has already. (Last, so that the
  // numbers above stay those of the four cards.)
  card('las mesas', 'the tables', ['casa']);
  const more = stats(now).totals;
  assert.deepEqual([more.notes, more.words], [5, 7]);
});
