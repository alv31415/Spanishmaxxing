// Decides which card to show next, and records answers. The memory maths lives in fsrs.js;
// this file is the "queue" around it.
import { openDb, tx, getSettings, ALL_DIRECTIONS } from './db.js';
import { schedule, preview, humanInterval, DAY, MEMORY_FIELDS } from './fsrs.js';
import { httpError } from './errors.js';
import { isLookalike } from './similar.js';
import { cueFor } from './texts.js';
import { ANSWERED, gone } from '../public/shared/messages.js';

const LEARN_AHEAD = 20 * 60 * 1000; // if nothing else is due, show learning cards up to 20 min early

/** Start of the current "study day". The day rolls over at 04:00 so late-night reviews count as today. */
export function dayStart(now = Date.now()) {
  const d = new Date(now);
  if (d.getHours() < 4) d.setDate(d.getDate() - 1);
  d.setHours(4, 0, 0, 0);
  return d.getTime();
}

/**
 * The start of the study day `days` after (or, if negative, before) the one starting at `start`.
 * It moves by calendar days, not by 24 hours: on the two days a year when the clocks change, a
 * day is 23 or 25 hours long, and adding 24 hours would land in the wrong day.
 */
export function shiftDay(start, days) {
  const d = new Date(start);
  d.setDate(d.getDate() + days);
  d.setHours(4, 0, 0, 0);
  return d.getTime();
}

// ---------- when a card opens ----------
// A card you are still learning comes back after minutes, and is due at the minute its step ends. A card in
// review comes back after days, and for those the hour says nothing: answered at 21:00 and due tomorrow, it
// should be there tomorrow morning, not only from 21:00 on. So a review is due for the whole of its study
// day, from 04:00. The date saved with the card stays as exact as it was: only the question "is it due yet?"
// looks at the day and not at the hour. The Stats page counts its "due" bars by day in the same way.
const REVIEW = 2; // cards.state of a card in review (State.Review in lib/fsrs.js)

/** The moment from which a card can be studied: for a review the start of the study day it is due on, else the time it is due. */
export const opensAt = (state, due) => (state === REVIEW ? dayStart(due) : due);
/** Is this card (or grammar pattern: anything with a state and a due date) due now? */
export const isDue = (row, now) => opensAt(row.state, row.due) <= now;
/** The end of the study day that `now` is in. A review is due today exactly when its date is before this, which is how the queries below ask. */
export const dayEnd = (now) => shiftDay(dayStart(now), 1);
/** "Is it due?" as SQL, for the card called `card` in a query. Needs the values :now and :dayEnd (see dueAt). */
const DUE = (card) => `(CASE WHEN ${card}.state = ${REVIEW} THEN ${card}.due < :dayEnd ELSE ${card}.due <= :now END)`;
const dueAt = (now) => ({ now, dayEnd: dayEnd(now) });

/**
 * The memory of a card (or of anything else with a state and a due date) after an answer: the maths of
 * lib/fsrs.js, with one thing added. A review is due for the whole of its day, so one answered today must not
 * be due again before tomorrow. Its next date is at least a day away, and that is tomorrow on every day of the
 * year but one: the day the clocks go back has 25 hours, so a card answered in its first hour and due "a day
 * later" would still fall inside it, and come straight back. Then the date is moved on to the start of
 * tomorrow, which is less than an hour later.
 */
export function reschedule(row, rating, now, retention) {
  const next = schedule(row, rating, now, retention), tomorrow = dayEnd(now);
  return next.state === REVIEW && next.due < tomorrow ? { ...next, due: tomorrow } : next;
}

// ---------- which cards are in scope ----------
// Every queue query ends with SCOPE, which narrows it by two things:
//   :dir  the "directions to study" setting ('both', 'es2en' or 'en2es'). The "what comes next" cards
//         of a text are studied whatever it says: adding the text asked for them
//   :listen  1 if listening cards are switched on, else 0. A switch of its own, whatever :dir says
//   :tag  a tag id when reviewing one tag, or NULL for all cards
// Reviewing "by tag" only filters which cards are offered. Each card still has a single schedule,
// so a card reviewed under one tag is also done under every other tag it carries.
//
// The values are passed as named parameters (:dir, :tag, …), never pasted into the SQL text.
// SQLite then treats them strictly as data, which is what makes SQL injection impossible.
/** "Is this a kind of card you study?", for the card called `card` in a query (c, or o for another card of the same phrase). */
const studied = (card) => `CASE ${card}.direction WHEN 'next' THEN 1 WHEN 'listen' THEN :listen ELSE :dir IN ('both', ${card}.direction) END`;
const SCOPE = ` AND ${studied('c')}
  AND (:tag IS NULL OR EXISTS (SELECT 1 FROM note_tags nt WHERE nt.note_id = c.note_id AND nt.tag_id = :tag))`;

// "Was this answer the card's first showing as a new card?" Every answer stores what the card was
// like just before it (reviews.prev, kept for undo), so the answer is prev.state = 0. This is how
// "new cards met today" is counted: only today's answers are read (the index reviews_ts finds them),
// so it stays quick however long your review history grows.
const WAS_NEW = "json_extract(r.prev, '$.state') = 0";

// ---------- lookalikes are met a day apart ----------
// Learning cansado (tired) and casado (married) on the same day is what makes people confuse them. So
// when a word is met for the first time, the words it is easily taken for (lib/similar.js) wait until
// tomorrow, if you have not met them yet either. A word you already study is never held by this: only
// two first meetings are kept apart. The "Easy to mix up" setting switches it off.

// "Not met yet": no card of the phrase has ever been studied. For a query where the phrase is `n`.
const UNMET = 'NOT EXISTS (SELECT 1 FROM cards o WHERE o.note_id = n.id AND o.state != 0)';

/**
 * The words met for the first time today: a card of theirs was shown as new today, and none was ever
 * answered before today. This list is short (today's limits see to that), so it is worked out first, and
 * the waiting words are then compared with it one by one, by isLookalike() in lib/similar.js.
 */
const firstMetToday = (db, start) => db.prepare(`
  SELECT m.spanish FROM notes m
  WHERE m.id IN (SELECT o.note_id FROM reviews r JOIN cards o ON o.id = r.card_id WHERE r.ts >= :start AND ${WAS_NEW})
    AND NOT EXISTS (SELECT 1 FROM reviews r JOIN cards o ON o.id = r.card_id WHERE o.note_id = m.id AND r.ts < :start)`).all({ start }).map((r) => r.spanish);

// ---------- one new card of a phrase a day ----------
// A new card is "held" for the day if another card of the same phrase was studied today:
// seeing hola → hello and then hello → ? minutes later would give the answer away.
const SIBLING_TODAY = `EXISTS (SELECT 1 FROM cards o JOIN reviews r ON r.card_id = o.id
                               WHERE o.note_id = c.note_id AND o.id != c.id AND r.ts >= :start)`;

// A new card that is not held yet, but will be before its turn comes: another card of the same phrase
// is due right now. Cards that are due always come before new ones (see nextCard), so that one will be
// answered first, and from then on SIBLING_TODAY holds this one for the day. Counting it as showable would
// promise a card that cannot come. Only the count needs this; nextCard reaches the due card first anyway.
// (A card being learnt whose step ends only later today does not matter: the new one can be shown before it. Nor does a due card
// of a direction you switched off in Settings: it will not be shown, so it holds nothing.)
const SIBLING_DUE = `EXISTS (SELECT 1 FROM cards o WHERE o.note_id = c.note_id AND o.id != c.id
                             AND o.state != 0 AND ${DUE('o')} AND ${studied('o')})`;

/** The directions of a word you study, going by Settings. A word of a list has this many cards to get through. */
export const wordDirections = (settings) => [...(settings.directions === 'both' ? ['es2en', 'en2es'] : [settings.directions]), ...(settings.listening ? ['listen'] : [])];
/**
 * Every kind of card you study: the same choice SCOPE makes, as a list of names. For code that counts
 * cards outside the queue (the Stats page), so that it counts the cards Review will actually offer
 * and not the ones of a direction you switched off.
 */
export const studiedDirections = (settings) => [...wordDirections(settings), 'next'];

const scopeOf = (settings, tagId) => ({ dir: settings.directions, listen: settings.listening ? 1 : 0, tag: tagId ?? null });

// New cards come from three pools, each with its own daily limit, so that a word list or a long poem does
// not eat into the new cards of your own deck (and the other way round):
//   own   cards you made yourself, by any route             limit: newPerDay
//   list  cards a word list made (notes.source 'list')      limit: listNewPerDay, plus today's "More now"
//   text  the lines of a text (notes.source 'text'), and every "what comes next" card, also when the
//         line was a card of yours already                  limit: textNewPerDay
// With the setting oneNewLimit on there is one limit, newPerDay, for all of them together.
const POOL = "CASE WHEN c.direction = 'next' OR n.source = 'text' THEN 'text' WHEN n.source = 'list' THEN 'list' ELSE 'own' END";
const POOLS = ['own', 'list', 'text'];

/** How many new cards may still be introduced today, from each pool: { own, list, text, shared }. */
export function allowances(now = Date.now(), db = openDb(), s = getSettings(db)) {
  const start = dayStart(now), done = { own: 0, list: 0, text: 0 }; // new cards met today, per pool
  for (const r of db.prepare(`
    SELECT ${POOL} AS pool, COUNT(*) AS n FROM reviews r JOIN cards c ON c.id = r.card_id JOIN notes n ON n.id = c.note_id
    WHERE r.ts >= ? AND ${WAS_NEW} GROUP BY pool`).all(start)) done[r.pool] = r.n;
  const extra = db.prepare('SELECT COALESCE(SUM(extra_cards), 0) AS n FROM word_lists WHERE extra_day = ?').get(start).n;
  if (s.oneNewLimit) {
    const left = Math.max(0, s.newPerDay + extra - done.own - done.list - done.text);
    return { own: left, list: left, text: left, shared: true };
  }
  return {
    own: Math.max(0, s.newPerDay - done.own),
    list: Math.max(0, s.listNewPerDay + extra - done.list),
    text: Math.max(0, s.textNewPerDay - done.text),
    shared: false,
  };
}

// ---------- the new cards, walked in order ----------
// Most of the queue is found by the database through an index: "cards due now" is one short stretch of
// cards_due, however large the deck. New cards are different. Whether one can be shown depends on rules no
// index can answer (was another card of its phrase studied today? does its word resemble one met today?),
// and thousands of them can be waiting. So they are never all examined. They are read one at a time in the
// order they will be offered, each is checked only when it is reached, and the reading stops as soon as the
// question is answered: today's limits are full, or a card was found. The work then follows today's limits,
// not the size of the pile.
//
// The order is the oldest phrase first (by note id: a new note always gets a higher number than every note
// there is), and of one phrase understanding before producing (ALL_DIRECTIONS in lib/db.js).
//
// One thing would spoil this. Each pool has its own limit, so once your own is full the reading would go on
// in search of a list card, and in a deck that has none it would go through the whole pile to find that out.
// So each pool is read as a stream of its own, through an index that leads straight to its cards, and the
// streams are merged back into the one order. A pool nobody asks about is not read, and an empty one ends at once:
//   own   the index cards_new (every new card, phrase by phrase), leaving out the phrases of lists and texts
//   list  the phrases a list made (index notes_source), each asked for its new cards
//   text  the same for the lines of texts, and as a fourth stream the "what comes next" cards (index cards_new_next)
// When reviewing one tag, your own cards are read from the tag's phrases (index note_tags_order), so that a
// pile outside the tag is not gone through either.
const rank = (row) => ALL_DIRECTIONS.indexOf(row.direction);

/** The streams of new cards: [{ pool, sql, params }], each giving its cards in the order of the phrases. (Exported for the tests.) */
export function newStreams({ dir, listen, tag }) {
  const cols = 'c.id AS cardId, c.note_id AS id, c.direction, n.spanish';
  const inTag = tag == null ? '' : ' AND EXISTS (SELECT 1 FROM note_tags nt WHERE nt.note_id = c.note_id AND nt.tag_id = :tag)';
  const values = tag == null ? {} : { tag }; // SQLite refuses a value the query has no place for
  const word = `c.state = 0 AND c.direction != 'next' AND ${studied('c')}`;
  // CROSS JOIN tells SQLite to read the tables in the order written, and INDEXED BY which index to use.
  // Left to choose, it might start elsewhere, and would then have to fetch and sort every card before
  // giving the first one.
  const madeBy = (source) => ({ pool: source, params: { ...values, dir, listen }, sql: `
    SELECT ${cols} FROM notes n INDEXED BY notes_source CROSS JOIN cards c INDEXED BY cards_new ON c.note_id = n.id
    WHERE n.source = '${source}' AND ${word}${inTag} ORDER BY n.id` });
  const own = tag == null
    ? `SELECT ${cols} FROM cards c INDEXED BY cards_new CROSS JOIN notes n ON n.id = c.note_id
       WHERE ${word} AND n.source NOT IN ('list', 'text') ORDER BY c.note_id`
    : `SELECT ${cols} FROM note_tags t INDEXED BY note_tags_order CROSS JOIN cards c INDEXED BY cards_new ON c.note_id = t.note_id
       CROSS JOIN notes n ON n.id = c.note_id
       WHERE t.tag_id = :tag AND ${word} AND n.source NOT IN ('list', 'text') ORDER BY t.note_id`;
  return [
    { pool: 'own', params: { ...values, dir, listen }, sql: own },
    madeBy('list'),
    madeBy('text'),
    { pool: 'text', params: values, sql: `
      SELECT ${cols} FROM cards c INDEXED BY cards_new_next CROSS JOIN notes n ON n.id = c.note_id
      WHERE c.state = 0 AND c.direction = 'next'${inTag} ORDER BY c.note_id` },
  ];
}

/**
 * The new cards of the pools that are wanted, in the order they are offered: { cardId, id, direction,
 * spanish, pool }, where id is the phrase's. `wants(pool)` is asked again at every step, so a pool that has
 * filled up is no longer read.
 *
 * The * makes this a "generator": a function that hands out its results one at a time (yield) and waits in
 * between until the caller asks for another. When the caller's loop stops, so does the reading.
 */
function* newCardsInOrder(db, scope, wants) {
  // One reader per stream, opened when its pool is first wanted. A stream gives the phrases in order, but the
  // few cards of one phrase in the order of the index, which is alphabetical (en2es before es2en). So a
  // reader takes one whole phrase at a time and puts its cards in our own order:
  //   phrase  the cards of the phrase being handed out; the first is the reader's next card
  //   ahead   the first card of the phrase after it: it had to be read to see where this one ends
  const readers = newStreams(scope).map((stream) => ({ ...stream, rows: null, phrase: [], ahead: null, ended: false }));
  const nextOf = (reader) => {
    if (reader.phrase.length || reader.ended) return reader.phrase[0];
    reader.rows ??= db.prepare(reader.sql).iterate(reader.params); // iterate() fetches a row when asked; all() would fetch every one
    if (reader.ahead) reader.phrase.push(reader.ahead);
    reader.ahead = null;
    while (!reader.ahead && !reader.ended) {
      const { done, value } = reader.rows.next();
      if (done) reader.ended = true;
      else if (reader.phrase.length && value.id !== reader.phrase[0].id) reader.ahead = value;
      else reader.phrase.push(value);
    }
    reader.phrase.sort((a, b) => rank(a) - rank(b));
    return reader.phrase[0];
  };
  try {
    for (;;) {
      let first = null; // the reader whose next card comes earliest: by phrase, then by direction
      for (const reader of readers) {
        const card = wants(reader.pool) && nextOf(reader);
        if (!card) continue;
        const best = first?.phrase[0];
        if (!best || card.id < best.id || (card.id === best.id && rank(card) < rank(best))) first = reader;
      }
      if (!first) return;
      yield { ...first.phrase.shift(), pool: first.pool };
    }
  } finally {
    for (const reader of readers) reader.rows?.return(); // done, or the caller stopped early: let go of the queries
  }
}

/** Wraps a question so that each answer is remembered, and asking the same thing twice costs nothing. */
const remembered = (ask) => {
  const answers = new Map();
  return (key, ...rest) => { if (!answers.has(key)) answers.set(key, ask(key, ...rest)); return answers.get(key); };
};

/**
 * The new cards for one moment and one scope, with the rules that hold them back:
 *   apart           whether lookalikes are met on different days (the "Easy to mix up" setting)
 *   met             the words first met today, which hold their lookalikes back (none when `apart` is off)
 *   rows(wants)     the cards in order, read only as far as the caller goes (newCardsInOrder above)
 *   unmet(row)      no card of the phrase has ever been studied
 *   offerable(row)  it is not held: what nextCard() asks
 *   ready(row)      it is not about to be held either: what the count asks. (nextCard() has no need to: it
 *                   reaches the card that is due before it looks at new ones.)
 * counts() and nextCard() must both use these, or the page would promise cards that never come.
 */
function newCards(db, scope, now, s) {
  const start = dayStart(now), apart = Boolean(s.mixUps), met = apart ? firstMetToday(db, start) : [];
  const siblingToday = db.prepare(`SELECT ${SIBLING_TODAY} AS yes FROM cards c WHERE c.id = :card`);
  const siblingDue = db.prepare(`SELECT ${SIBLING_DUE} AS yes FROM cards c WHERE c.id = :card`);
  const neverStudied = db.prepare(`SELECT ${UNMET} AS yes FROM notes n WHERE n.id = :id`);
  const studiedToday = remembered((card) => siblingToday.get({ card, start }).yes === 1);
  const aboutToBe = remembered((card) => siblingDue.get({ card, ...dueAt(now), dir: scope.dir, listen: scope.listen }).yes === 1);
  const unmetNote = remembered((id) => neverStudied.get({ id }).yes === 1);
  const resembles = remembered((id, spanish) => met.some((word) => isLookalike(word, spanish)));
  const unmet = (row) => unmetNote(row.id);
  const offerable = (row) => !studiedToday(row.cardId) && !(met.length && unmet(row) && resembles(row.id, row.spanish));
  return { apart, met, rows: (wants) => newCardsInOrder(db, scope, wants), unmet, offerable, ready: (row) => offerable(row) && !aboutToBe(row.cardId) };
}

/**
 * How many phrases are in line for one of today's remaining new-card slots: they have a new card, and
 * none of their cards was met as a new card today. Phrases, not cards: a phrase gives one new card a
 * day (see SIBLING_TODAY). lib/wordlists.js uses it to decide how many more list words to turn into cards.
 * `atMost`: stop counting there, for a caller to whom a higher number would make no difference.
 *
 * A phrase whose new card is held today only because an ordinary review of it was answered still
 * counts as in line. It cannot be shown today, but if it did not count, the word list would send a
 * fresh word in its place every time that happens, and words would arrive faster than the pace says.
 */
export function readyNewNotes(now = Date.now(), db = openDb(), { listOnly = false, atMost = Infinity } = {}) {
  const metToday = new Set(db.prepare(`SELECT DISTINCT c.note_id AS id FROM reviews r JOIN cards c ON c.id = r.card_id
    WHERE r.ts >= ? AND ${WAS_NEW}`).all(dayStart(now)).map((r) => r.id));
  const inLine = new Set();
  if (atMost <= 0) return 0;
  for (const { id } of newCardsInOrder(db, scopeOf(getSettings(db), null), (pool) => !listOnly || pool === 'list')) {
    if (!metToday.has(id)) inLine.add(id);
    if (inLine.size >= atMost) break;
  }
  return inLine.size;
}

/**
 * How many new cards can still be shown today, at most what the daily limits leave (`left`, see
 * allowances()). This is fewer than the new cards that are not held right now, because showing one makes
 * others wait: the other cards of the same phrase, and the unmet lookalikes of a word met for the first
 * time. So it goes through the cards in the order nextCard() takes them, one per phrase, skips a phrase
 * that an earlier one would hold back, and stops when the limits are full.
 * A phrase whose other card is due right now is left out from the start (see SIBLING_DUE).
 */
function showableNew(cards, left) {
  const room = left.shared ? { all: left.own } : { own: left.own, list: left.list, text: left.text };
  const slot = (pool) => (left.shared ? 'all' : pool);
  const firstMeetings = []; // the words that will be met for the first time today: only those hold others back
  const shown = new Set(); // the phrases that have given their card for today
  for (const row of cards.rows((pool) => room[slot(pool)] > 0)) {
    if (shown.has(row.id) || !cards.ready(row)) continue;
    const unmet = cards.unmet(row);
    if (cards.apart && unmet && firstMeetings.some((word) => isLookalike(word, row.spanish))) continue;
    shown.add(row.id);
    room[slot(row.pool)]--;
    if (unmet) firstMeetings.push(row.spanish);
  }
  return shown.size;
}

/** Is there a new card in these pools that could still be shown today? Stops at the first. */
function anyReady(cards, wants) {
  for (const row of cards.rows(wants)) if (cards.ready(row)) return true;
  return false;
}

const walked = new WeakMap(); // the numbers counts() gave -> the new cards it looked at, for nextCard() to go on with

/**
 * The numbers of the queue. `why` says when to work out the three that explain why new cards are waiting
 * (newTotal, newHeld, newHeldAlike): 'always'; 'whenDone', only when there is nothing to show now; or 'never'.
 * They need every new card counted and every waiting word compared with today's, so they take longer the
 * larger the deck is, and only the "done" screen shows them. When not worked out they are left out.
 */
export function counts(now = Date.now(), db = openDb(), tagId = null, { why = 'always' } = {}) {
  const s = getSettings(db), scope = scopeOf(s, tagId), start = dayStart(now);
  const count = (where, params) => db.prepare(`SELECT COUNT(*) n FROM cards c WHERE ${where}${SCOPE}`).get({ ...scope, ...params }).n;
  const learning = count('c.state IN (1,3) AND c.due <= :until', { until: now + LEARN_AHEAD });
  const review = count('c.state = 2 AND c.due < :dayEnd', { dayEnd: dayEnd(now) }); // every review of today's study day
  // the daily limits on new cards are shared by every scope, so they deliberately ignore the tag
  const left = allowances(now, db, s), cards = newCards(db, scope, now, s);
  const showable = showableNew(cards, left);
  const full = (pool) => left[pool] === 0;
  const numbers = {
    learning, review,
    new: showable,                        // new cards you will actually be shown today
    // a limit, and not the holding rule, is why nothing new is shown: a pool whose limit is used up has a card that would otherwise still come today
    limitReached: showable === 0 && POOLS.some(full) && anyReady(cards, full),
    doneToday: db.prepare('SELECT COUNT(*) n FROM reviews WHERE ts >= ?').get(start).n,
  };
  if (why === 'always' || (why === 'whenDone' && learning + review + showable === 0)) {
    // Waiting for tomorrow: the lookalikes of a word first met today, and the other cards of the phrases
    // studied today. The second are counted starting from today's answers, which are few, and not from the pile.
    const alike = !cards.met.length ? [] : db.prepare(`SELECT n.id, n.spanish FROM notes n WHERE ${UNMET}`).all()
      .filter((n) => cards.met.some((word) => isLookalike(word, n.spanish))).map((n) => n.id);
    const ids = JSON.stringify(alike), LISTED = 'c.note_id IN (SELECT value FROM json_each(:ids))'; // a list as one value: json_each makes it a table again
    numbers.newTotal = count('c.state = 0', {}); // every card never studied
    numbers.newHeldAlike = count(`c.state = 0 AND ${LISTED}`, { ids });
    numbers.newHeld = numbers.newHeldAlike + count(`c.state = 0 AND NOT ${LISTED} AND ${SIBLING_TODAY}
      AND c.note_id IN (SELECT o.note_id FROM reviews r JOIN cards o ON o.id = r.card_id WHERE r.ts >= :start)`, { ids, start });
  }
  walked.set(numbers, { cards, left, now, tagId });
  return numbers;
}

/**
 * The next card to study, or null when you are done for now. `numbers` is what counts() says for the same
 * moment and tag; give it if you have it already, so that it is not worked out twice.
 */
export function nextCard(now = Date.now(), db = openDb(), tagId = null, numbers = null) {
  const s = getSettings(db), scope = scopeOf(s, tagId);
  const pick = (where, order, params) => db.prepare(`
    SELECT c.*, n.spanish, n.english, n.notes, n.needs_check
    FROM cards c JOIN notes n ON n.id = c.note_id
    WHERE ${where}${SCOPE} ORDER BY ${order} LIMIT 1`).get({ ...scope, ...params });

  // 1. cards in a learning step that are due
  let card = pick('c.state IN (1,3) AND c.due <= :until', 'c.due', { until: now });
  // 2. reviews that are due, which is all of today's (see "when a card opens" above): most overdue relative to their
  //    stability first. How late a card is counts to the end of today, not to this minute: a card due tonight is
  //    not late yet, and counted to now its lateness would be below zero, which puts the strongest memory first.
  card ||= pick('c.state = 2 AND c.due < :dayEnd', '(:dayEnd - c.due) / MAX(c.stability, 0.1) DESC', { dayEnd: dayEnd(now) });
  // 3. a new card, within today's limits and not held back: the first one from a pool that still has room
  if (!card) {
    const known = numbers ?? counts(now, db, tagId, { why: 'never' }), kept = walked.get(known);
    // the count has just read these cards and checked them: go on with its answers if they are for the same moment and tag
    const { cards, left } = kept?.now === now && kept.tagId === tagId ? kept : { cards: newCards(db, scope, now, s), left: allowances(now, db, s) };
    if (known.new > 0) for (const row of cards.rows((pool) => left[pool] > 0)) {
      if (!cards.offerable(row)) continue;
      card = pick('c.id = :id', 'c.id', { id: row.cardId });
      break;
    }
  }
  // 4. nothing else: pull a learning card forward a little
  card ||= pick('c.state IN (1,3) AND c.due <= :until', 'c.due', { until: now + LEARN_AHEAD });
  if (!card) return null;
  const p = preview(card, now, s.retention);
  if (card.direction === 'next') card.cue = cueFor(card.note_id, db); // the lines before it are the question
  card.intervals = Object.fromEntries(Object.entries(p).map(([g, ms]) => [g, humanInterval(ms)]));
  return card;
}

/**
 * When the next already-started card can be studied (for "Next card in 3 h"), or null. For a card being
 * learnt that is when its step ends, and for a review it is 04:00 on the day it is due.
 */
export function nextDue(db = openDb(), tagId = null) {
  const scope = scopeOf(getSettings(db), tagId);
  const first = (where) => db.prepare(`SELECT MIN(c.due) AS due FROM cards c WHERE ${where}${SCOPE}`).get(scope).due;
  const learning = first('c.state IN (1,3)'), review = first('c.state = 2');
  const times = [learning, review == null ? null : opensAt(REVIEW, review)].filter((t) => t != null);
  return times.length ? Math.min(...times) : null;
}

/** Writes a card's memory: after an answer the new one, after an undo the one from before. */
export function setMemory(cardId, memory, db) {
  db.prepare(`UPDATE cards SET ${MEMORY_FIELDS.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...MEMORY_FIELDS.map((k) => memory[k]), cardId);
}

/**
 * Records an answer and reschedules the card.
 * expectReps: how many times the card had been answered when the page showed it. If the card has been
 * answered since (a double press, or two tabs), the answer is refused instead of being counted twice.
 */
export function answer(cardId, rating, { mode = 'flip', durationMs = null, now = Date.now(), expectReps = null } = {}, db = openDb()) {
  if (![1, 2, 3, 4].includes(rating)) throw httpError(400, 'rating must be 1-4');
  const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(cardId);
  if (!card) throw httpError(404, gone('card'));
  if (expectReps != null && card.reps !== expectReps) throw httpError(409, ANSWERED);
  const next = reschedule(card, rating, now, getSettings(db).retention);
  const prev = Object.fromEntries(MEMORY_FIELDS.map((k) => [k, card[k]]));
  tx(db, () => {
    setMemory(cardId, next, db);
    db.prepare('INSERT INTO reviews(card_id, ts, rating, mode, duration_ms, prev) VALUES(?, ?, ?, ?, ?, ?)')
      .run(cardId, now, rating, mode, durationMs, JSON.stringify(prev));
  });
  return next;
}

/** Undo the most recent answer (for mis-clicks). */
export function undo(db = openDb()) {
  const last = db.prepare('SELECT * FROM reviews ORDER BY id DESC LIMIT 1').get();
  if (!last || Date.now() - last.ts > DAY) return null;
  tx(db, () => {
    setMemory(last.card_id, JSON.parse(last.prev), db);
    db.prepare('DELETE FROM reviews WHERE id = ?').run(last.id);
  });
  return last.card_id;
}
