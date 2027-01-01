// The review queue and the study-day calendar (lib/scheduler.js, and the day maths lib/stats.js builds on).
// Run all tests with: npm test
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DAY, MIN, withNotes, quietDay, inZone } from './helpers.js'; // first: it points the app at a throwaway data folder
import { nextCard, nextDue, answer, counts, undo, readyNewNotes, newStreams, dayStart, shiftDay, opensAt } from '../lib/scheduler.js';
import { openDb, getSettings, setSettings } from '../lib/db.js';
import { stats } from '../lib/stats.js';

test('one showing of a card can be answered only once', async () => {
  await withNotes([['ventana', 'regression one']], ({ ids, db, cardOf }) => {
    const now = quietDay(), card = cardOf(ids[0], 'es2en');
    answer(card.id, 3, { now, expectReps: card.reps });
    assert.throws(() => answer(card.id, 3, { now: now + 50, expectReps: card.reps }), (e) => e.status === 409);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM reviews WHERE card_id = ?').get(card.id).n, 1);
    answer(card.id, 3, { now: now + 11 * MIN, expectReps: cardOf(ids[0], 'es2en').reps }); // the next showing is fine
  });
});

test('the new-card count never promises a card the queue will not give', async () => {
  const { setSettings, getSettings } = await import('../lib/db.js');
  const before = getSettings().newPerDay;
  setSettings({ newPerDay: 500 });
  try {
    await withNotes([['perro', 'regression two'], ['azul', 'regression three']], ({ ids, db, cardOf }) => {
      const tag = Number(db.prepare("INSERT INTO tags(name) VALUES('reg-scope')").run().lastInsertRowid);
      ids.forEach((i) => db.prepare('INSERT INTO note_tags(note_id, tag_id) VALUES(?, ?)').run(i, tag));
      const now = quietDay();
      assert.equal(counts(now, db, tag).new, 2); // two phrases with two new cards each: a phrase gives one new card a day
      ids.forEach((i) => answer(cardOf(i, 'es2en').id, 4, { now })); // "easy": both leave the learning queue
      const c = counts(now + 1000, db, tag);
      assert.equal(nextCard(now + 1000, db, tag), null);
      assert.deepEqual([c.new, c.newTotal, c.newHeld, c.limitReached], [0, 2, 2, false]); // held, not "limit reached"
      const tomorrow = counts(now + DAY, db, tag);
      assert.equal(tomorrow.new, 2);
      assert.equal(nextCard(now + DAY, db, tag).direction, 'en2es');
      // studying one direction only: the other direction's cards are neither counted nor offered
      setSettings({ directions: 'es2en' });
      const oneWay = counts(now + DAY, db, tag);
      assert.deepEqual([oneWay.new, oneWay.newTotal, nextCard(now + DAY, db, tag)], [0, 0, null]);
      setSettings({ directions: 'both' });
      db.prepare('DELETE FROM tags WHERE id = ?').run(tag);
    });
  } finally { setSettings({ newPerDay: before }); }
});

test('study days follow the calendar and roll over at 04:00', async () => {
  const { dayStart, shiftDay } = await import('../lib/scheduler.js');
  const at = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min).getTime();
  assert.equal(dayStart(at(2026, 3, 10, 3, 59)), at(2026, 3, 9, 4));    // before 04:00 still belongs to yesterday
  assert.equal(dayStart(at(2026, 3, 10, 4, 0)), at(2026, 3, 10, 4));
  // a whole year of consecutive study days, crossing any clock changes in this time zone
  let day = dayStart(at(2026, 1, 1, 12));
  for (let i = 0; i < 365; i++) {
    const next = shiftDay(day, 1);
    assert.equal(new Date(next).getHours(), 4);
    assert.equal(shiftDay(next, -1), day);
    assert.equal(dayStart(next + 12 * 3600000), next);
    day = next;
  }
  // reviews at 03:30 and 04:30 on the same morning fall on two different study days
  await withNotes([['madrugada', 'small hours']], ({ ids, db, cardOf }) => {
    const card = cardOf(ids[0], 'es2en').id, base = quietDay();
    const morning = new Date(base); morning.setHours(3, 30, 0, 0);
    const log = db.prepare("INSERT INTO reviews(card_id, ts, rating, mode, prev) VALUES(?, ?, 3, 'flip', '{}')");
    log.run(card, morning.getTime());
    log.run(card, morning.getTime() + 3600000);
    const s = stats(morning.getTime() + 2 * 3600000);
    assert.equal(s.totals.streak, 2);
    assert.deepEqual(s.activity.slice(-2).map((d) => d.reviews), [1, 1]);
    assert.equal(s.activity.length, 30);
    assert.equal(s.forecast.length, 14);
  });
});

test('the streak counts every consecutive study day, however many', async () => {
  await withNotes([['lluvia', 'regression four']], ({ ids, db, cardOf }) => {
    const card = cardOf(ids[0], 'es2en').id, now = quietDay();
    const log = db.prepare("INSERT INTO reviews(card_id, ts, rating, mode, prev) VALUES(?, ?, 3, 'flip', '{}')");
    for (let d = 1; d <= 45; d++) log.run(card, now - d * DAY);       // 45 days in a row, none yet today
    assert.equal(stats(now).totals.streak, 45);
    log.run(card, now);
    assert.equal(stats(now).totals.streak, 46);
    assert.equal(stats(now + 2 * DAY).totals.streak, 0);              // a missed day ends it
  });
});

test('two new lookalikes are not introduced on the same day', async () => {
  await withNotes([['cansado', 'tired'], ['casado', 'married'], ['azul', 'blue']], ({ ids, cardOf }) => {
    const now = quietDay();
    assert.equal(counts(now).new, 2); // one of the two lookalikes, and azul
    answer(cardOf(ids[0], 'es2en').id, 4, { now });
    // held: the other side of cansado, and both sides of casado
    assert.deepEqual([counts(now + 1000).new, counts(now + 1000).newHeld, counts(now + 1000).newHeldAlike], [1, 3, 2]);
    assert.equal(nextCard(now + 1000).spanish, 'azul');
    assert.equal(counts(now + DAY).newHeld, 0, 'the next day casado may come');
  });
});

test('the number of new cards is exactly how many you are then shown, in every order and under a limit', async () => {
  const { setSettings, getSettings } = await import('../lib/db.js');
  const before = getSettings().newPerDay;
  const words = [['cansado', 'tired'], ['casado', 'married'], ['cazado', 'hunted'], ['azul', 'blue'], ['hombre', 'man'], ['hambre', 'hunger'], ['perro', 'dog'], ['pero', 'but']];
  /** Studies until nothing new is left, as the page would, and returns how many new cards came by. */
  const studyDay = (now) => {
    let met = 0;
    for (let c = nextCard(now); c; c = nextCard(now)) {
      const promised = counts(now).new;
      answer(c.id, 4, { now });
      // a new card takes one off the number; a review leaves it alone, also when it holds the phrase's new card
      if (c.state === 0) met++;
      assert.equal(counts(now).new, c.state === 0 ? promised - 1 : promised, `after ${c.spanish}`);
    }
    return met;
  };
  try {
    for (const newPerDay of [3, 100]) for (const list of [words, [...words].reverse()]) for (const mixUps of [true, false]) {
      setSettings({ newPerDay, mixUps });
      await withNotes(list, ({ cardOf, ids }) => {
        const now = quietDay();
        // two of the words are known already in one direction, one of them since long ago
        answer(cardOf(ids[1], 'es2en').id, 4, { now: now - 40 * DAY });
        answer(cardOf(ids[5], 'en2es').id, 4, { now: now - 2 * DAY });
        for (const day of [now, now + DAY, now + 2 * DAY]) {
          const promised = counts(day).new;
          assert.ok(promised <= newPerDay && (promised > 0 || day !== now));
          assert.equal(studyDay(day), promised);
        }
      });
    }
  } finally { setSettings({ newPerDay: before, mixUps: true }); }
});

test('only two first meetings are kept apart, and the setting switches the rule off', async () => {
  const { setSettings } = await import('../lib/db.js');
  try {
    await withNotes([['cansado', 'tired'], ['casado', 'married'], ['cazado', 'hunted']], ({ ids, cardOf }) => {
      const now = quietDay();
      answer(cardOf(ids[0], 'es2en').id, 4, { now: now - DAY });        // cansado: known in one direction since yesterday
      assert.equal(counts(now).new, 2, 'cansado, and one of the two not met yet');
      answer(cardOf(ids[1], 'es2en').id, 4, { now });                   // casado: met for the first time today
      const c = counts(now + 1000);
      assert.deepEqual([c.new, c.newHeld, c.newHeldAlike], [1, 3, 2], 'cazado waits; the other side of cansado does not');
      assert.equal(nextCard(now + 1000).note_id, ids[0]);
      answer(cardOf(ids[0], 'en2es').id, 4, { now: now + 1000 });       // not a first meeting, so it holds nothing back
      assert.equal(counts(now + DAY).newHeldAlike, 0);

      setSettings({ mixUps: false });
      const off = counts(now + 2000);
      assert.deepEqual([off.new, off.newHeld, off.newHeldAlike], [1, 1, 0], 'cazado may come today; the other side of casado still waits');
      assert.equal(nextCard(now + 2000).note_id, ids[2]);
    });
  } finally { setSettings({ mixUps: true }); }
});

test("the day's limit counts new cards met, going by what each answer recorded", async () => {
  const { setSettings, getSettings } = await import('../lib/db.js');
  const before = getSettings().newPerDay;
  setSettings({ newPerDay: 2 });
  try {
    await withNotes([['azul', 'blue'], ['perro', 'dog'], ['ventana', 'window']], ({ ids, db, cardOf }) => {
      const now = quietDay();
      // a card that starts its life already known: its first answer is an ordinary review, not a new card
      const known = cardOf(ids[0], 'es2en').id;
      db.prepare('UPDATE cards SET state = 2, stability = 21, difficulty = 5, due = ?, last_review = ? WHERE id = ?').run(now, now - 21 * DAY, known);
      answer(known, 3, { now });
      assert.equal(counts(now).new, 2, 'the limit of 2 is untouched');
      const card = cardOf(ids[1], 'es2en').id;
      answer(card, 1, { now });
      answer(card, 3, { now: now + MIN });                    // the same card again: still one new card
      assert.equal(counts(now + MIN).new, 1);
      answer(cardOf(ids[2], 'es2en').id, 4, { now: now + MIN });
      // everything left is held for the day, so the note says that, and does not blame the limit
      assert.deepEqual([counts(now + MIN).new, counts(now + MIN).limitReached, counts(now + MIN).newHeld], [0, false, 3]);
    });
    await withNotes([['azul', 'blue'], ['perro', 'dog'], ['ventana', 'window']], ({ ids, cardOf }) => {
      const now = Date.now();
      for (const id of ids.slice(0, 2)) answer(cardOf(id, 'es2en').id, 4, { now });
      assert.deepEqual([counts(now).new, counts(now).limitReached], [0, true]);
      undo();                                                 // taking an answer back gives its place back
      assert.deepEqual([counts(now).new, counts(now).limitReached], [1, false]);
    });
  } finally { setSettings({ newPerDay: before }); }
});

test('undo takes back the latest answer, one at a time, and only answers given in the last day', () => withNotes([['deshacer', 'undo'], ['volver', 'go back']], ({ ids, db, cardOf }) => {
  const reviews = () => db.prepare('SELECT COUNT(*) n FROM reviews').get().n, now = (i) => ({ ...cardOf(ids[i], 'es2en') });
  const first = now(0), second = now(1);
  assert.equal(undo(), null, 'nothing has been answered');

  answer(first.id, 3);
  answer(second.id, 1);
  answer(first.id, 4); // the same card a second time
  assert.equal(now(0).reps, 2);
  assert.equal(undo(), first.id, 'the latest answer first');
  assert.equal(now(0).reps, 1, 'back to how the card was after its first answer, not to new');
  assert.equal(undo(), second.id);
  assert.deepEqual(now(1), second, 'exactly as it was before being answered');
  assert.equal(undo(), first.id);
  assert.deepEqual(now(0), first);
  assert.deepEqual([undo(), reviews()], [null, 0], 'every answer taken back');

  // an answer older than a day stays: undo is for a slip of the finger, not for rewriting history
  answer(first.id, 3, { now: Date.now() - DAY - MIN });
  assert.deepEqual([undo(), reviews(), now(0).reps], [null, 1, 1]);
  answer(second.id, 3);
  assert.deepEqual([undo(), undo(), reviews()], [second.id, null, 1]);
}));

test('the number of new cards leaves out a phrase whose other card is due now: answering that one will hold it', async () => {
  const { openDb, setSettings, getSettings } = await import('../lib/db.js');
  const before = getSettings().newPerDay;
  try {
    for (const mixUps of [true, false]) {
      setSettings({ mixUps });
      await withNotes([['el gato', 'the cat'], ['azul', 'blue']], ({ ids, cardOf }) => {
        const db = openDb(), now = quietDay();
        const due = (when) => db.prepare('UPDATE cards SET state = 2, stability = 5, difficulty = 5, reps = 1, last_review = ?, due = ? WHERE id = ?')
          .run(now - 5 * DAY, when, cardOf(ids[0], 'es2en').id);

        // el gato: one card is a review due now, the other is new. azul: both are new.
        due(now - 1000);
        assert.equal(counts(now).new, 1, 'only azul can still give a new card today');
        assert.equal(counts(now).newHeld, 0, 'nothing is held yet');
        const first = nextCard(now);
        assert.deepEqual([first.note_id, first.state], [ids[0], 2], 'what is due comes before anything new');
        answer(first.id, 3, { now });
        const after = counts(now + 1000);
        assert.deepEqual([after.new, after.newHeld], [1, 1], 'the number has not moved: it was right before the review was answered');
        assert.equal(nextCard(now + 1000).note_id, ids[1]);

        // a review due later today is due all day, so it holds the new card just the same; one due tomorrow holds nothing yet
        db.prepare('DELETE FROM reviews').run();
        due(now + 3 * 60 * MIN);
        assert.equal(counts(now).new, 1);
        due(now + DAY);
        assert.equal(counts(now).new, 2);

        // a due card of a direction you switched off will not be shown, so it holds nothing either
        due(now - 1000);
        assert.equal(counts(now).new, 1);
        setSettings({ directions: 'en2es' });
        assert.equal(counts(now).new, 2);
        setSettings({ directions: 'both' });

        // "limit reached" is only said when the limit is the reason: here the one phrase left would be held anyway
        db.prepare('DELETE FROM notes WHERE id = ?').run(ids[1]);
        setSettings({ newPerDay: 0 });
        assert.equal(counts(now).limitReached, false);
        due(now + DAY);
        assert.equal(counts(now).limitReached, true);
        setSettings({ newPerDay: before });
      });
    }
  } finally { setSettings({ mixUps: true, directions: 'both', newPerDay: before }); }
});

test('new cards come phrase by phrase in the order they were made, whichever limit they fall under; a full limit is passed over', async () => {
  const before = getSettings();
  setSettings({ newPerDay: 1, listNewPerDay: 2, oneNewLimit: false, directions: 'both' });
  try {
    await withNotes([['mesa', 'table'], ['lluvia', 'rain'], ['zapato', 'shoe'], ['queso', 'cheese']], ({ ids, db, cardOf }) => {
      const [own1, list1, own2, list2] = ids;
      db.prepare("UPDATE notes SET source = 'list' WHERE id IN (?, ?)").run(list1, list2);
      let now = quietDay();
      const shown = [];
      for (;;) {
        const numbers = counts(now, db), card = nextCard(now, db, null, numbers);
        if (!card) break;
        shown.push([card.note_id, card.direction, numbers.new]);
        answer(card.id, 4, { now }); // "easy": it leaves the queue for today
        now += 60000;
      }
      // zapato waits, because your own limit is 1, and queso, a list word, is reached past it. Each phrase
      // starts with Spanish → English, though the index the cards are read from holds en2es first.
      assert.deepEqual(shown, [[own1, 'es2en', 3], [list1, 'es2en', 2], [list2, 'es2en', 1]]);
      const done = counts(now, db);
      assert.deepEqual([done.new, done.limitReached, done.newTotal, done.newHeld], [0, true, 5, 3]);
      assert.equal(cardOf(own2, 'es2en').state, 0);
    });
  } finally { setSettings(before); }
});

test('the numbers that explain why new cards wait can be left out while there is something to show', async () => {
  await withNotes([['mesa', 'table'], ['lluvia', 'rain']], ({ ids, db, cardOf }) => {
    const now = quietDay();
    const all = counts(now, db), lazy = counts(now, db, null, { why: 'whenDone' });
    assert.deepEqual([all.new, all.newTotal, all.newHeld, all.newHeldAlike], [2, 4, 0, 0]);
    const { newTotal, newHeld, newHeldAlike, ...rest } = all;
    assert.deepEqual(lazy, rest, 'only those three are missing');
    assert.deepEqual(counts(now, db, null, { why: 'never' }), rest);
    assert.deepEqual(nextCard(now, db, null, lazy), nextCard(now, db), 'the same card either way');
    ids.forEach((id) => answer(cardOf(id, 'es2en').id, 4, { now }));
    const after = counts(now + 1000, db); // nothing left to show: the "done" screen needs them, and gets them
    assert.deepEqual([after.new, after.newTotal, after.newHeld], [0, 2, 2]);
    assert.deepEqual(counts(now + 1000, db, null, { why: 'whenDone' }), after);
    assert.equal('newTotal' in counts(now + 1000, db, null, { why: 'never' }), false);
  });
});

test('the new cards are read in the order of an index: no query for them has to fetch and sort the whole pile first', () => {
  const db = openDb();
  for (const tag of [null, 1]) for (const { pool, sql, params } of newStreams({ dir: 'both', listen: 1, tag })) {
    // EXPLAIN QUERY PLAN makes SQLite say how it would answer a query, without running it
    const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(params).map((step) => step.detail);
    assert.ok(!plan.some((step) => /TEMP B-TREE/.test(step)), `${pool}, tag ${tag}: ${plan.join(' | ')}`); // "TEMP B-TREE" is its name for sorting
  }
});

test('counting the phrases in line can stop early, and gives the same number up to there', async () => {
  await withNotes([['mesa', 'table'], ['lluvia', 'rain'], ['zapato', 'shoe']], ({ ids, db, cardOf }) => {
    const now = quietDay();
    db.prepare("UPDATE notes SET source = 'list' WHERE id = ?").run(ids[2]);
    const ready = (options) => readyNewNotes(now, db, options);
    assert.deepEqual([ready(), ready({ atMost: 2 }), ready({ atMost: 0 }), ready({ listOnly: true })], [3, 2, 0, 1]);
    answer(cardOf(ids[0], 'es2en').id, 3, { now });
    assert.equal(ready(), 2, 'a phrase met today is no longer in line');
  });
});

test('minutes today: the time spent on today\'s cards, with at most two minutes for one card', async () => {
  await withNotes([['reloj', 'clock'], ['hora', 'hour'], ['minuto', 'minute']], ({ ids, db, cardOf }) => {
    const now = quietDay();
    const study = (i, durationMs, at) => answer(cardOf(ids[i], 'es2en').id, 3, { now: at, durationMs });
    const today = () => stats(now, db).totals.minutesToday;
    study(0, 90_000, now - DAY);
    assert.equal(today(), 0, 'yesterday does not count');
    study(1, 60_000, now);
    assert.equal(today(), 1);
    study(2, 60 * MIN, now); // left on screen for an hour
    assert.equal(today(), 3);
    study(0, null, now);     // an answer whose time is not known adds nothing
    assert.equal(today(), 3);
  });
});

test('the chance of recall chosen in Settings sets the interval of an answer and the ones shown on the buttons', async () => {
  const before = getSettings().retention;
  try {
    await withNotes([['retener', 'to retain'], ['recordar', 'to remember']], ({ ids, cardOf }) => {
      const now = quietDay();
      setSettings({ retention: 0.8 });
      assert.equal(nextCard(now).intervals[4], '1.3mo', '"easy" on a new card: 38 days when you aim for 80%');
      const card = cardOf(ids[0], 'es2en');
      answer(card.id, 4, { now });
      assert.equal(cardOf(ids[0], 'es2en').due - now, 38 * DAY);
      setSettings({ retention: 0.9 });
      assert.equal(nextCard(now + 1000).intervals[4], '16d', 'and 16 days when you aim for 90%');
      const other = cardOf(ids[1], 'es2en');
      answer(other.id, 4, { now: now + 1000 });
      assert.equal(cardOf(ids[1], 'es2en').due - (now + 1000), 16 * DAY);
    });
  } finally { setSettings({ retention: before }); }
});

test('due cards come in order: learning steps first, the earliest first; then reviews, the most overdue for its stability first', async () => {
  await withNotes([['uno', 'one'], ['dos', 'two'], ['tres', 'three'], ['cuatro', 'four']], ({ ids, db, cardOf }) => {
    const now = quietDay();
    const set = (id, state, due, stability = 1) => db.prepare('UPDATE cards SET state = ?, due = ?, stability = ?, difficulty = 5 WHERE id = ?').run(state, due, stability, id);
    const later = (id) => set(id, 2, now + 100 * DAY, 50);
    for (const id of ids) for (const direction of ['es2en', 'en2es']) later(cardOf(id, direction).id); // nothing else is due or new
    const [a, b, c, d] = ids.map((id) => cardOf(id, 'es2en').id);
    // Two reviews. `a` is ten days late but was remembered for a hundred; `b` is two days late and was
    // remembered for two, so more of it is lost by now: `b` comes first, though `a` is later in days.
    set(a, 2, now - 10 * DAY, 100);
    set(b, 2, now - 2 * DAY, 2);
    assert.equal(nextCard(now).id, b);
    // Two cards in their learning steps, one of them relearning: both come before any review, the earlier one first.
    set(c, 1, now - MIN);
    set(d, 3, now - 5 * MIN);
    assert.deepEqual([counts(now).learning, counts(now).review], [2, 2], 'a card being relearnt is counted with the learning ones');
    const order = [];
    for (let card; (card = nextCard(now)); later(card.id)) order.push(card.id);
    assert.deepEqual(order, [d, c, b, a]);
    // Two reviews due at nine tonight: neither is late yet, and the one remembered for a day still comes before
    // the one remembered for a hundred. (Counted to this minute, their lateness is below zero and the order flips.)
    set(a, 2, now + 9 * 60 * MIN, 100);
    set(b, 2, now + 9 * 60 * MIN, 1);
    assert.equal(nextCard(now).id, b);
    later(a); later(b);
    // Nothing is due. A forgotten card whose step ends in ten minutes is shown now, so that you need not sit and wait
    // for it; one further off than twenty minutes is not. The count says the same as the queue, both times.
    set(d, 3, now + 10 * MIN);
    assert.deepEqual([nextCard(now)?.id, counts(now).learning], [d, 1]);
    set(d, 3, now + 30 * MIN);
    assert.deepEqual([nextCard(now), counts(now).learning], [null, 0]);
  });
});

test('study days stay whole days when the clocks change, whatever time zone this computer is in', () => {
  // The test above walks through a year in this computer's time zone, which proves nothing where the clocks never
  // change. So here the same code runs as a program of its own in two zones where they do: Node reads TZ when it starts.
  const code = `const { dayStart, shiftDay } = await import('./lib/scheduler.js');
    const day = (y, m, d) => { const start = dayStart(new Date(y, m - 1, d, 12).getTime()), next = shiftDay(start, 1);
      return [new Date(start).getHours(), (next - start) / 3600000, new Date(next).getHours(), shiftDay(next, -1) === start]; };
    console.log(JSON.stringify(process.argv.slice(1).map((date) => day(...date.split('-').map(Number)))));`;
  const hours = (zone, ...dates) => {
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', code, ...dates],
      { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', env: { ...process.env, TZ: zone } });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout);
  };
  // the day before the clocks go forward has 23 hours, the day before they go back 25, an ordinary day 24
  assert.deepEqual(hours('Europe/London', '2026-3-28', '2026-10-24', '2026-6-1'), [[4, 23, 4, true], [4, 25, 4, true], [4, 24, 4, true]]);
  assert.deepEqual(hours('America/New_York', '2026-3-7', '2026-10-31', '2026-6-1'), [[4, 23, 4, true], [4, 25, 4, true], [4, 24, 4, true]]);
  assert.deepEqual(hours('Asia/Shanghai', '2026-3-28'), [[4, 24, 4, true]]);
});

test('a review is due for the whole of its day, from 04:00; a card being learnt only when its step ends', async () => {
  const before = getSettings().newPerDay;
  setSettings({ newPerDay: 0 }); // no new cards, so that only what is due is offered
  try {
    await withNotes([['el gato', 'the cat']], ({ ids, db, cardOf }) => {
      // the day's own arithmetic, not sums of hours: on a day when the clocks change, noon is not eight hours after four
      const HOUR = 60 * MIN, noon = quietDay(), four = dayStart(noon), tomorrowAtFour = shiftDay(four, 1);
      const id = cardOf(ids[0], 'es2en').id;
      const set = (state, due) => db.prepare('UPDATE cards SET state = ?, due = ?, stability = 5, difficulty = 5, reps = 1, last_review = ? WHERE id = ?').run(state, due, noon - 5 * DAY, id);
      const at = (now) => [counts(now).review + counts(now).learning, nextCard(now)?.id ?? null];

      // a review due at nine tonight: there from four this morning, and not a minute before
      set(2, noon + 9 * HOUR);
      assert.deepEqual([at(four - MIN), at(four), at(noon)], [[0, null], [1, id], [1, id]]);
      assert.equal(cardOf(ids[0], 'es2en').due, noon + 9 * HOUR, 'the date saved with the card is not touched');
      // the study day ends at four in the morning: due at three tonight is still today, due at four is tomorrow
      set(2, tomorrowAtFour - HOUR);
      assert.deepEqual(at(noon), [1, id]);
      set(2, tomorrowAtFour);
      assert.deepEqual(at(noon), [0, null]);
      // "Next card in …" counts to the moment it opens, not to the hour saved with it
      set(2, tomorrowAtFour + 17 * HOUR);
      assert.deepEqual([at(noon), nextDue(db)], [[0, null], tomorrowAtFour]);
      assert.equal(opensAt(2, tomorrowAtFour + 17 * HOUR), tomorrowAtFour);

      // a card being learnt, or learnt again after being forgotten, keeps its minutes
      for (const state of [1, 3]) {
        set(state, noon + 9 * HOUR);
        assert.deepEqual([at(noon), nextDue(db), at(noon + 9 * HOUR)], [[0, null], noon + 9 * HOUR, [1, id]], `state ${state}`);
      }
    });
  } finally { setSettings({ newPerDay: before }); }
});

test('a review answered today is not due again today, even on the day the clocks go back', () => inZone('Europe/London', () => withNotes([['el reloj', 'the clock']], ({ ids, db, cardOf }) => {
  // In London the clocks go back on 25 October 2026, so the study day that starts on the 24th has 25 hours, and
  // "one day after 04:10" is 03:10 on the 25th: still the same study day. The card must wait for the next one.
  const id = cardOf(ids[0], 'es2en').id;
  const weak = (now) => db.prepare('UPDATE cards SET state = 2, due = ?, stability = 0.5, difficulty = 5, reps = 3, lapses = 0, last_review = ? WHERE id = ?').run(now, now - DAY, id);
  const long = new Date(2026, 9, 24, 4, 10).getTime(), tomorrow = shiftDay(dayStart(long), 1);
  assert.equal(tomorrow - dayStart(long), 25 * 60 * MIN, 'the day has 25 hours');
  weak(long);
  assert.equal(counts(long).review, 1);
  const next = answer(id, 2, { now: long }); // "hard": the next interval is one day
  assert.deepEqual([next.state, next.due, cardOf(ids[0], 'es2en').due], [2, tomorrow, tomorrow], 'moved on to the start of tomorrow');
  assert.deepEqual([counts(long + MIN).review, counts(tomorrow).review], [0, 1]);
  // on any other day the date is the one the memory maths gives, to the millisecond
  const plain = new Date(2026, 5, 1, 4, 10).getTime();
  weak(plain);
  assert.equal(answer(id, 2, { now: plain }).due, plain + DAY);
})));
