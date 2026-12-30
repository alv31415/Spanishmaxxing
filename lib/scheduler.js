// Decides which card to show next, and records answers. The memory maths lives in fsrs.js;
// this file is the "queue" around it.
import { openDb, tx, getSettings, DIRECTION_ORDER } from './db.js';
import { schedule, preview, humanInterval, DAY, MEMORY_FIELDS } from './fsrs.js';
import { httpError } from './errors.js';
import { isLookalike } from './similar.js';
import { cueFor } from './texts.js';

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

// ---------- which cards are in scope ----------
// Every queue query ends with SCOPE, which narrows it by two things:
//   :dir  the "directions to study" setting ('both', 'es2en' or 'en2es'). The "what comes next" cards
//         of a text are studied whatever it says: adding the text asked for them
//   :tag  a tag id when reviewing one tag, or NULL for all cards
// Reviewing "by tag" only filters which cards are offered. Each card still has a single schedule,
// so a card reviewed under one tag is also done under every other tag it carries.
//
// The values are passed as named parameters (:dir, :tag, …), never pasted into the SQL text.
// SQLite then treats them strictly as data, which is what makes SQL injection impossible.
/** "Is this a kind of card you study?", for the card called `card` in a query (c, or o for another card of the same phrase). */
const studied = (card) => `(:dir = 'both' OR ${card}.direction = :dir OR ${card}.direction = 'next')`;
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
// two first meetings are kept apart. The "Easy to mix up" setting (:apart is 1 or 0) switches it off.

// "Not met yet": no card of the phrase has ever been studied. For a query where the phrase is `n`.
const UNMET = 'NOT EXISTS (SELECT 1 FROM cards o WHERE o.note_id = n.id AND o.state != 0)';

// The ids of the phrases that wait for this reason. Comparing two words for likeness is the slow part,
// so first_met narrows it down beforehand: it is the short list of words first met today. MATERIALIZED
// tells SQLite to work that list out once and keep it; left to itself it compared every new card with
// every card of the deck first, which took minutes on a big deck.
const HELD_ALIKE = `
    WITH first_met AS MATERIALIZED (
      SELECT m.id, m.spanish FROM notes m
      WHERE :apart = 1
        AND m.id IN (SELECT o.note_id FROM reviews r JOIN cards o ON o.id = r.card_id WHERE r.ts >= :start AND ${WAS_NEW})
        AND NOT EXISTS (SELECT 1 FROM reviews r JOIN cards o ON o.id = r.card_id WHERE o.note_id = m.id AND r.ts < :start))
    SELECT n.id FROM first_met CROSS JOIN notes n
    WHERE ${UNMET} AND lookalike(first_met.spanish, n.spanish)`;

// A new card is "held" for the day if another card of the same phrase was studied today:
// seeing hola → hello and then hello → ? minutes later would give the answer away.
// It is also held if it looks like a word met for the first time today: see HELD_ALIKE above.
// counts() and nextCard() must both use this one rule, or the page would promise cards that never come.
const NOT_HELD = ` AND NOT EXISTS (SELECT 1 FROM cards o JOIN reviews r ON r.card_id = o.id
                                   WHERE o.note_id = c.note_id AND o.id != c.id AND r.ts >= :start)
  AND c.note_id NOT IN (${HELD_ALIKE})`;

// A new card that is not held yet, but will be before its turn comes: another card of the same phrase
// is due right now. Cards that are due always come before new ones (see nextCard), so that one will be
// answered first, and from then on NOT_HELD holds this one for the day. Counting it as showable would
// promise a card that cannot come. Only the count needs this; nextCard reaches the due card first anyway.
// (A card due only later today does not matter: the new one can be shown before it. Nor does a due card
// of a direction you switched off in Settings: it will not be shown, so it holds nothing.)
const NOT_ABOUT_TO_BE_HELD = `NOT EXISTS (SELECT 1 FROM cards o WHERE o.note_id = c.note_id AND o.id != c.id
                                          AND o.state != 0 AND o.due <= :now AND ${studied('o')})`;

/** The directions of a word you study, going by Settings. A word of a list has this many cards to get through. */
export const wordDirections = (settings) => (settings.directions === 'both' ? ['es2en', 'en2es'] : [settings.directions]);
/**
 * Every kind of card you study: the same choice SCOPE makes, as a list of names. For code that counts
 * cards outside the queue (the Stats page), so that it counts the cards Review will actually offer
 * and not the ones of a direction you switched off.
 */
export const studiedDirections = (settings) => [...wordDirections(settings), 'next'];

const scopeOf = (settings, tagId) => ({ dir: settings.directions, tag: tagId ?? null });
/** The values the holding rule (NOT_HELD) needs: when today began, and whether lookalikes are kept apart. */
const holdingOf = (settings, now) => ({ start: dayStart(now), apart: settings.mixUps ? 1 : 0 });

// New cards come from three pools, each with its own daily limit, so that a word list or a long poem does
// not eat into the new cards of your own deck (and the other way round):
//   own   cards you made yourself, by any route             limit: newPerDay
//   list  cards a word list made (notes.source 'list')      limit: listNewPerDay, plus today's "More now"
//   text  the lines of a text (notes.source 'text'), and every "what comes next" card, also when the
//         line was a card of yours already                  limit: textNewPerDay
// With the setting oneNewLimit on there is one limit, newPerDay, for all of them together.
const POOL = "CASE WHEN c.direction = 'next' OR n.source = 'text' THEN 'text' WHEN n.source = 'list' THEN 'list' ELSE 'own' END";
// The order new cards are met in: the oldest phrase first, and of one phrase understanding before producing.
const NEW_ORDER = `n.created_at, n.id, ${DIRECTION_ORDER}`;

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

/**
 * How many phrases are in line for one of today's remaining new-card slots: they have a new card, and
 * none of their cards was met as a new card today. Phrases, not cards: a phrase gives one new card a
 * day (see NOT_HELD). lib/wordlists.js uses it to decide how many more list words to turn into cards.
 *
 * A phrase whose new card is held today only because an ordinary review of it was answered still
 * counts as in line. It cannot be shown today, but if it did not count, the word list would send a
 * fresh word in its place every time that happens, and words would arrive faster than the pace says.
 */
export function readyNewNotes(now = Date.now(), db = openDb(), { listOnly = false } = {}) {
  return db.prepare(`SELECT COUNT(DISTINCT c.note_id) AS n FROM cards c JOIN notes n ON n.id = c.note_id
    WHERE c.state = 0 AND NOT EXISTS (SELECT 1 FROM cards o JOIN reviews r ON r.card_id = o.id
                                      WHERE o.note_id = c.note_id AND r.ts >= :start AND ${WAS_NEW})
      ${listOnly ? `AND ${POOL} = 'list'` : ''}${SCOPE}`).get({ ...scopeOf(getSettings(db), null), start: dayStart(now) }).n;
}

/**
 * How many new cards can still be shown today, at most what the daily limits leave (`left`, see
 * allowances()). This is fewer than the new cards that are not held right now, because showing one makes others wait: the other cards of the same
 * phrase, and the unmet lookalikes of a word met for the first time. So it goes through the cards in the
 * order nextCard() takes them, one per phrase, and skips a phrase that an earlier one would hold back.
 * (Cards, not phrases: a phrase can have cards in two pools, when a line of a text was a card of yours already.)
 * A phrase whose other card is due right now is left out from the start (see NOT_ABOUT_TO_BE_HELD).
 */
function showableNew(left, scope, holding, now, db) {
  const room = left.shared ? { all: left.own } : { own: left.own, list: left.list, text: left.text };
  const anyRoom = () => Object.values(room).some((n) => n > 0);
  if (!anyRoom()) return 0;
  const inLine = db.prepare(`
    SELECT n.id, n.spanish, ${POOL} AS pool, ${UNMET} AS unmet
    FROM cards c JOIN notes n ON n.id = c.note_id
    WHERE c.state = 0${NOT_HELD} AND ${NOT_ABOUT_TO_BE_HELD}${SCOPE}
    ORDER BY ${NEW_ORDER}`).all({ ...scope, ...holding, now });
  const firstMeetings = []; // the words that will be met for the first time today: only those hold others back
  const shown = new Set(); // the phrases that have given their card for today
  for (const { id, spanish, pool, unmet } of inLine) {
    if (!anyRoom()) break;
    if (shown.has(id)) continue;
    const from = left.shared ? 'all' : pool;
    if (room[from] <= 0) continue;
    if (holding.apart && unmet && firstMeetings.some((word) => isLookalike(word, spanish))) continue;
    shown.add(id);
    room[from]--;
    if (unmet) firstMeetings.push(spanish);
  }
  return shown.size;
}

export function counts(now = Date.now(), db = openDb(), tagId = null) {
  const s = getSettings(db), scope = scopeOf(s, tagId), holding = holdingOf(s, now), { start } = holding;
  const count = (where, params) => db.prepare(`SELECT COUNT(*) n FROM cards c WHERE ${where}${SCOPE}`).get({ ...scope, ...params }).n;
  const learning = count('c.state IN (1,3) AND c.due <= :until', { until: now + LEARN_AHEAD });
  const review = count('c.state = 2 AND c.due <= :until', { until: now });
  const newTotal = count('c.state = 0', {});
  const notHeld = count(`c.state = 0${NOT_HELD}`, holding);
  // the daily limits on new cards are shared by every scope, so they deliberately ignore the tag
  const left = allowances(now, db, s);
  const showable = showableNew(left, scope, holding, now, db);
  // Is there a pool whose limit is used up while it has cards that would otherwise still come today?
  const stopped = () => db.prepare(`SELECT DISTINCT ${POOL} AS pool FROM cards c JOIN notes n ON n.id = c.note_id
    WHERE c.state = 0${NOT_HELD} AND ${NOT_ABOUT_TO_BE_HELD}${SCOPE}`).all({ ...scope, ...holding, now }).some((r) => left[r.pool] === 0);
  return {
    learning, review,
    new: showable,                        // new cards you will actually be shown today
    newTotal,                             // every card never studied
    newHeld: newTotal - notHeld,          // waiting for tomorrow because of the holding rule (NOT_HELD)
    newHeldAlike: count(`c.state = 0 AND c.note_id IN (${HELD_ALIKE})`, holding), // of those, the ones that wait because they look like a word first met today
    limitReached: showable === 0 && stopped(), // a limit, and not the holding rule, is why nothing new is shown
    doneToday: db.prepare('SELECT COUNT(*) n FROM reviews WHERE ts >= ?').get(start).n,
  };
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
  // 2. reviews that are due — most overdue relative to their stability first
  card ||= pick('c.state = 2 AND c.due <= :now', '(:now - c.due) / MAX(c.stability, 0.1) DESC', { now });
  // 3. a new card, within today's limit and not held back (see NOT_HELD above)
  if (!card && (numbers ?? counts(now, db, tagId)).new > 0) {
    const left = allowances(now, db, s); // only from a pool that still has room today
    card = pick(`c.state = 0${NOT_HELD} AND CASE ${POOL} WHEN 'list' THEN :list WHEN 'text' THEN :text ELSE :own END > 0`,
      NEW_ORDER, { ...holdingOf(s, now), own: left.own, list: left.list, text: left.text });
  }
  // 4. nothing else: pull a learning card forward a little
  card ||= pick('c.state IN (1,3) AND c.due <= :until', 'c.due', { until: now + LEARN_AHEAD });
  if (!card) return null;
  const p = preview(card, now, s.retention);
  if (card.direction === 'next') card.cue = cueFor(card.note_id, db); // the lines before it are the question
  card.intervals = Object.fromEntries(Object.entries(p).map(([g, ms]) => [g, humanInterval(ms)]));
  return card;
}

/** When the next already-started card comes due (for "Next card in 3 h"), or null. */
export function nextDue(db = openDb(), tagId = null) {
  return db.prepare(`SELECT MIN(c.due) AS due FROM cards c WHERE c.state != 0${SCOPE}`).get(scopeOf(getSettings(db), tagId)).due;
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
  if (!card) throw httpError(404, 'No such card.');
  if (expectReps != null && card.reps !== expectReps) throw httpError(409, 'That card was already answered.');
  const next = schedule(card, rating, now, getSettings(db).retention);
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
