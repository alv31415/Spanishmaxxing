// What to learn next.
//   offlineSuggestions(): word families and common words, always available.
//   aiSuggestions():      semantic links (opposites, sets, phrases), needs an API key; or, without one,
//   suggestionPrompt() gives a text to paste into any chatbot and pasteSuggestions() reads its answer.
// Both follow one idea: a good next word is common, and hangs off something you already know.
import { openDb, getSettings } from './db.js';
import { entriesOf, glossOf, lemmasOf, withArticle } from './dictionary.js';
import { deckIndex } from './breakdown.js';
import { isLookalike } from './similar.js';
import { httpError } from './errors.js';
import { parseSuggestions, suggestPromptText, suggestWords } from './prompts.js';
import { opinionSection } from './opinions.js';
import { DAY } from './fsrs.js';
import { bareWord, cardKey, hasWord, tidySpanish } from '../public/shared/spanish.js';
import { tidyLine } from '../public/shared/tidy.js';
import { gone } from '../public/shared/messages.js';

const USEFUL = new Set(['noun', 'verb', 'adj', 'adv']);
const TOO_COMMON = 60; // the 60 most frequent words (de, que, ser, …) are related to everything, so that says nothing

/** The word as it would go on a card, or null if it is not worth suggesting (a name, an inflected form, out of use). */
function candidate(word) {
  const e = entriesOf(word)[0];
  if (!e || !USEFUL.has(e.pos) || e.senses.every((s) => s.old) || e.senses[0].vulgar || lemmasOf(word).size > 1) return null;
  return { spanish: withArticle(word) || word, english: glossOf(e), rank: e.rank };
}

/** The words of the lists you fetched, without their articles. */
const listWords = (db) => new Set(db.prepare('SELECT spanish FROM offered_words').all().map((r) => bareWord(r.spanish)));

export function offlineSuggestions(limit = 24, db = openDb()) {
  const idx = deckIndex(db);
  const hidden = new Set(db.prepare("SELECT spanish FROM suggestions WHERE status != 'new'").all().map((r) => bareWord(r.spanish)));
  // Words still being learned. A lookalike of one of these would be confusing now; later it is fine.
  const fresh = db.prepare('SELECT n.spanish FROM notes n JOIN cards c ON c.note_id = n.id GROUP BY n.id HAVING MAX(c.state) < 2').all().map((n) => n.spanish);
  // a word of a list you fetched arrives as a card by itself (lib/wordlists.js): no need to suggest it
  const inLists = listWords(db);
  const offered = new Set();
  const usable = (word) => {
    if (idx.byLemma.has(word) || hidden.has(word) || inLists.has(word) || offered.has(word)) return null;
    const c = candidate(word);
    return c && ![...fresh, ...offered].some((f) => isLookalike(f, word)) ? c : null;
  };
  const make = (word, c, from, reason) => {
    offered.add(word);
    return { ...c, relation: from ? 'family' : '', related_to: from, reason, source: 'offline' };
  };

  // 1. relatives of words you have: listed as related, or from the same older word
  const relatives = db.prepare(`
    SELECT l.other AS word, '' AS root, MIN(d.rank) AS rank FROM ref.links l JOIN ref.words d ON d.word = l.other
      WHERE l.word = :w AND d.rank < 12000 GROUP BY l.other
    UNION ALL
    SELECT b.word, a.lang || ' ' || a.term, MIN(d.rank) FROM ref.roots a JOIN ref.roots b ON b.term = a.term AND b.word != a.word
      JOIN ref.words d ON d.word = b.word WHERE a.word = :w AND a.lang != 'English cousin' AND b.lang != 'English cousin' AND d.rank < 12000 GROUP BY b.word
    ORDER BY rank LIMIT 12`);
  const pool = [];
  for (const [lemma, notes] of idx.byLemma) {
    const own = db.prepare('SELECT MIN(rank) AS r, MIN(pos) AS pos FROM ref.words WHERE word = ?').get(lemma);
    if (own.r != null && own.r <= TOO_COMMON) continue;
    for (const r of relatives.all({ w: lemma })) pool.push({ ...r, lemma, from: notes[0].spanish });
  }
  pool.sort((a, b) => a.rank - b.rank);
  const family = [], perWord = new Map();
  for (const p of pool) {
    if (family.length >= Math.ceil(limit * 2 / 3)) break;
    if ((perWord.get(p.lemma) || 0) >= 2) continue; // at most two ideas hanging off one known word
    const c = usable(p.word);
    if (!c) continue;
    perWord.set(p.lemma, (perWord.get(p.lemma) || 0) + 1);
    family.push(make(p.word, c, p.from, p.root ? `Shares its origin with ${p.lemma}: both go back to ${p.root}.` : `Same family as ${p.lemma}.`));
  }

  // 2. the most frequent words you do not have yet
  const common = [];
  for (const { word, rank } of db.prepare('SELECT word, MIN(rank) AS rank FROM ref.words WHERE rank IS NOT NULL GROUP BY word ORDER BY rank LIMIT 4000').all()) {
    if (common.length >= limit - family.length) break;
    const c = word.length > 2 && usable(word);
    if (c) common.push(make(word, c, '', `One of the ${Math.ceil(rank / 100) * 100} most frequent words in Spanish.`));
  }
  return [...family, ...common];
}

export const storedSuggestions = (db = openDb()) =>
  db.prepare("SELECT * FROM suggestions WHERE status = 'new' AND source = 'ai' ORDER BY id DESC").all();

// ---------- which cards the AI is shown ----------
// Not the whole deck: at a few thousand cards that is tens of thousands of tokens on every click,
// and more text than many chatbots accept. The AI needs the deck for two things only: to see what
// you collect and at what level, and to have cards to hang its ideas on. A selection does both.
// (Leaving out what you already have needs no AI: store() below drops those.)
const DECK_BUDGET = 150;      // cards sent with one request (for a big tag, LEVEL_SAMPLE more)
const RECENT_DAYS = 30;       // "added lately" …
const RECENT_MAX = 50;        // … and how many of those go first, so one big import cannot fill the budget
const NEIGHBOURS_MAX = 40;    // around a focus card: cards related to it
const LEVEL_SAMPLE = 30;      // with a tag: at least this many cards from outside it, to show your level
const EXCLUDED_MAX = 200;     // earlier ideas the AI is told not to repeat

/**
 * For every card, the cards it is related to: Map(note id -> Set of note ids). Two cards are related
 * when they contain the same dictionary word in any form (cansada / estoy cansado), or words that
 * Wiktionary lists as relatives (comer / la comida). The few dozen commonest words (de, que, ser, …)
 * do not count: they are in half of all phrases, so sharing one says nothing.
 */
function relatedCards(db) {
  const { byLemma } = deckIndex(db);
  const rank = db.prepare('SELECT MIN(rank) AS r FROM ref.words WHERE word = ?');
  const relatives = db.prepare('SELECT other FROM ref.links WHERE word = ?');
  const telling = new Map([...byLemma].filter(([lemma]) => (rank.get(lemma).r ?? Infinity) > TOO_COMMON));
  const related = new Map();
  for (const [lemma, notes] of telling) {
    const near = [lemma, ...relatives.all(lemma).map((r) => r.other)].flatMap((word) => telling.get(word) || []);
    for (const n of notes) {
      if (!related.has(n.id)) related.set(n.id, new Set());
      for (const other of near) if (other.id !== n.id) related.get(n.id).add(other.id);
    }
  }
  return related;
}

/**
 * Picks the cards to send, at most `budget`. In this order, until the budget is full:
 *   1. with a focus card: that card and the cards related to it
 *   2. your own cards added in the last month, newest first: the best sign of what you want now
 *   3. your own cards you have studied, then 4. your other own cards, then 5. list and text cards you have studied
 * "Your own" is every card that did not come from a word list or a text. A list card says nothing about your
 * taste (A1 is the same for everyone), and one you have not studied yet is not something you know,
 * so those are never sent: the AI is given the name of the list instead. The lines of a text are treated
 * the same: a song of forty lines, pasted in one go, would otherwise fill the group of recent cards.
 *
 * Inside 3, 4 and 5, when not all of a group fits, its cards are taken two ways in turn:
 *   - the least explored one: a card related to few other cards, and that few earlier suggestions
 *     were hung on. This pulls ideas towards the corners of the deck nothing has grown from yet,
 *     and it shifts by itself as suggestions pile up around a card;
 *   - one drawn at random, so the selection also looks like the deck as a whole, and two requests
 *     in a row do not show the AI exactly the same cards.
 * `skip` holds ids to leave out (the cards of the tag, which are sent separately). `random` can
 * be replaced in tests, to make the draw predictable.
 */
export function deckSelection({ focusNoteId = null, budget = DECK_BUDGET, skip = new Set(), now = Date.now(), random = Math.random } = {}, db = openDb()) {
  const notes = db.prepare(`
    SELECT n.id, n.spanish, n.english, n.source NOT IN ('list', 'text') AS own, n.created_at,
           EXISTS (SELECT 1 FROM cards c WHERE c.note_id = n.id AND c.state != 0) AS studied
    FROM notes n ORDER BY n.id`).all();
  const related = relatedCards(db), relatedTo = (n) => related.get(n.id) || new Set();
  const hung = new Map(); // card -> how many earlier suggestions name it as what they relate to
  for (const { related_to } of db.prepare("SELECT related_to FROM suggestions WHERE related_to != ''").all()) {
    const key = cardKey(related_to);
    hung.set(key, (hung.get(key) || 0) + 1);
  }
  const explored = new Map(notes.map((n) => [n, relatedTo(n).size + 3 * (hung.get(cardKey(n.spanish)) || 0)]));
  /** The group's cards in the order they are taken: least explored, random, least explored, random, … */
  const inTurns = (group) => {
    const corners = [...group].sort((a, b) => explored.get(a) - explored.get(b) || b.id - a.id);
    const drawn = [...group];
    for (let i = drawn.length - 1; i > 0; i--) { // a shuffle: each card swaps places with a random earlier one
      const j = Math.floor(random() * (i + 1));
      [drawn[i], drawn[j]] = [drawn[j], drawn[i]];
    }
    return corners.flatMap((card, i) => [card, drawn[i]]); // a card met twice is only counted once (the Set below)
  };

  const focus = focusNoteId ? notes.find((n) => n.id === focusNoteId) : null;
  const around = focus ? [focus, ...notes.filter((n) => relatedTo(focus).has(n.id)).reverse().slice(0, NEIGHBOURS_MAX)] : [];
  const recent = notes.filter((n) => n.own && n.created_at >= now - RECENT_DAYS * DAY).reverse().slice(0, RECENT_MAX);
  const picked = new Set();
  for (const n of [...around, ...recent,
    ...inTurns(notes.filter((n) => n.own && n.studied)), ...inTurns(notes.filter((n) => n.own && !n.studied)), ...inTurns(notes.filter((n) => !n.own && n.studied))]) {
    if (picked.size >= budget) break;
    if (!skip.has(n.id)) picked.add(n);
  }
  return {
    cards: [...picked].sort((a, b) => a.id - b.id).map((n) => ({ spanish: n.spanish, english: n.english })),
    total: notes.length, focus,
  };
}

/** What the AI is told: for the whole deck, around one card (focusNoteId), or to extend one tag (tagId). */
function requestFor({ focusNoteId = null, tagId = null }, db) {
  if (!db.prepare('SELECT 1 FROM notes LIMIT 1').get()) throw httpError(400, 'Add a few cards first.');
  const { interests, suggestPrompt } = getSettings(db);
  let tag = null, skip = new Set(), budget = DECK_BUDGET;
  if (tagId) {
    // the tag's cards, the newest ones if there are more than the budget; the more of them the AI sees,
    // the less likely it is to suggest one the tag already has
    const cards = db.prepare(`
      SELECT n.id, n.spanish, n.english FROM note_tags nt JOIN notes n ON n.id = nt.note_id
      WHERE nt.tag_id = ? ORDER BY n.id DESC LIMIT ?`).all(tagId, DECK_BUDGET).reverse();
    tag = { name: tagName(tagId, db), cards: cards.map((n) => ({ spanish: n.spanish, english: n.english })) };
    skip = new Set(cards.map((n) => n.id));
    budget = Math.max(LEVEL_SAMPLE, DECK_BUDGET - cards.length);
  }
  const { cards: deck, total, focus } = deckSelection({ focusNoteId, budget, skip }, db);
  return {
    deck, total,
    // Ideas still waiting on the Discover page and ones you dismissed. Not the ones you added: those are cards.
    exclude: db.prepare("SELECT spanish FROM suggestions WHERE status != 'added' ORDER BY id DESC LIMIT ?").all(EXCLUDED_MAX).map((r) => r.spanish),
    // The ready-made lists you added, by name (an AI cannot know what is on a list from a link): every word of them reaches you anyway. Not when the request is to grow that very list's tag.
    lists: db.prepare("SELECT title, tag FROM word_lists WHERE url = '' ORDER BY added_at").all().filter((l) => l.tag !== tag?.name).map((l) => l.title),
    focus: focus ? { spanish: focus.spanish, english: focus.english } : null, tag,
    interests: interests.trim(), instructions: suggestPrompt.trim(),
    opinions: opinionSection('suggestion', db), // which earlier suggestions you liked or not, and why
  };
}

function tagName(tagId, db) {
  const row = db.prepare('SELECT name FROM tags WHERE id = ?').get(tagId);
  if (!row) throw httpError(404, gone('tag'));
  return row.name;
}

/**
 * Keeps the ideas that are new to you. Returns how many. The AI is shown only part of the deck, so this
 * is where "not something you already have, were offered before, or will get from a word list" is enforced.
 */
function store(ideas, tag, db) {
  const have = new Set(db.prepare('SELECT spanish FROM notes UNION SELECT spanish FROM suggestions').all().map((r) => bareWord(r.spanish)));
  for (const word of listWords(db)) have.add(word);
  const ins = db.prepare(`INSERT OR IGNORE INTO suggestions(spanish, english, relation, related_to, reason, source, tag, created_at)
                          VALUES(?, ?, ?, ?, ?, 'ai', ?, ?)`);
  let added = 0;
  for (const s of ideas) {
    const spanish = tidySpanish(s.spanish);
    if (!hasWord(spanish) || have.has(bareWord(spanish))) continue; // already known or already suggested
    have.add(bareWord(spanish));
    ins.run(spanish, tidyLine(s.english), s.relation, tidyLine(s.related_to), tidyLine(s.reason), tag, Date.now());
    added++;
  }
  return added;
}

/** Asks the AI for ideas. */
export async function aiSuggestions({ focusNoteId = null, tagId = null, ask = suggestWords } = {}, db = openDb()) {
  const request = requestFor({ focusNoteId, tagId }, db);
  const res = await ask(request);
  return res.ok ? { ok: true, added: store(res.data.suggestions, request.tag?.name ?? '', db) } : res;
}

/** The same request as a text to paste into any chatbot, for use without an API key. */
export const suggestionPrompt = (target = {}, db = openDb()) => suggestPromptText(requestFor(target, db));

/** Takes the chatbot's answer, pasted back. */
export function pasteSuggestions(text, { tagId = null } = {}, db = openDb()) {
  const ideas = parseSuggestions(text);
  if (!ideas) throw httpError(400, 'No suggestions found. Make sure you copied the chatbot’s whole answer.');
  return { added: store(ideas, tagId ? tagName(tagId, db) : '', db) };
}

export function dismissSuggestion(spanish, db = openDb()) {
  if (typeof spanish !== 'string' || !hasWord(spanish)) throw httpError(400, 'Nothing to dismiss.');
  const known = db.prepare("SELECT id, spanish FROM suggestions").all().find((s) => cardKey(s.spanish) === cardKey(spanish));
  if (known) db.prepare("UPDATE suggestions SET status = 'dismissed' WHERE id = ?").run(known.id);
  else db.prepare("INSERT INTO suggestions(spanish, source, status, created_at) VALUES(?, 'offline', 'dismissed', ?)").run(spanish, Date.now());
}
