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
import { bareWord, cardKey, hasWord } from '../public/shared/spanish.js';

const USEFUL = new Set(['noun', 'verb', 'adj', 'adv']);

/** The word as it would go on a card, or null if it is not worth suggesting (a name, an inflected form, out of use). */
function candidate(word) {
  const e = entriesOf(word)[0];
  if (!e || !USEFUL.has(e.pos) || e.senses.every((s) => s.old) || e.senses[0].vulgar || lemmasOf(word).size > 1) return null;
  return { spanish: withArticle(word) || word, english: glossOf(e), rank: e.rank };
}

export function offlineSuggestions(limit = 24, db = openDb()) {
  const idx = deckIndex(db);
  const hidden = new Set(db.prepare("SELECT spanish FROM suggestions WHERE status != 'new'").all().map((r) => bareWord(r.spanish)));
  // Words still being learned. A lookalike of one of these would be confusing now; later it is fine.
  const fresh = db.prepare('SELECT n.spanish FROM notes n JOIN cards c ON c.note_id = n.id GROUP BY n.id HAVING MAX(c.state) < 2').all().map((n) => n.spanish);
  const offered = new Set();
  const usable = (word) => {
    if (idx.byLemma.has(word) || hidden.has(word) || offered.has(word)) return null;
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
    if (own.r != null && own.r <= 60) continue; // de, que, ser, …: related to everything, so it says nothing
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

/** What the AI is told: for the whole deck, around one card (focusNoteId), or to extend one tag (tagId). */
function requestFor({ focusNoteId = null, tagId = null }, db) {
  const notes = db.prepare('SELECT id, spanish, english FROM notes ORDER BY id').all();
  if (!notes.length) throw httpError(400, 'Add a few cards first.');
  const focus = focusNoteId ? notes.find((n) => n.id === focusNoteId) : null;
  const { interests, suggestPrompt } = getSettings(db);
  let tag = null;
  if (tagId) {
    tag = { name: tagName(tagId, db), cards: db.prepare(`
      SELECT n.spanish, n.english FROM note_tags nt JOIN notes n ON n.id = nt.note_id
      WHERE nt.tag_id = ? ORDER BY n.id`).all(tagId) };
  }
  return {
    deck: notes.map((n) => ({ spanish: n.spanish, english: n.english })),
    exclude: db.prepare('SELECT spanish FROM suggestions').all().map((r) => r.spanish),
    focus: focus ? { spanish: focus.spanish, english: focus.english } : null, tag,
    interests: interests.trim(), instructions: suggestPrompt.trim(),
    opinions: opinionSection('suggestion', db), // which earlier suggestions you liked or not, and why
  };
}

function tagName(tagId, db) {
  const row = db.prepare('SELECT name FROM tags WHERE id = ?').get(tagId);
  if (!row) throw httpError(404, 'That tag no longer exists.');
  return row.name;
}

/** Keeps the ideas that are new to you. Returns how many. */
function store(ideas, tag, db) {
  const have = new Set(db.prepare('SELECT spanish FROM notes UNION SELECT spanish FROM suggestions').all().map((r) => bareWord(r.spanish)));
  const ins = db.prepare(`INSERT OR IGNORE INTO suggestions(spanish, english, relation, related_to, reason, source, tag, created_at)
                          VALUES(?, ?, ?, ?, ?, 'ai', ?, ?)`);
  let added = 0;
  for (const s of ideas) {
    const spanish = s.spanish.trim();
    if (!hasWord(spanish) || have.has(bareWord(spanish))) continue; // already known or already suggested
    have.add(bareWord(spanish));
    ins.run(spanish, s.english.trim(), s.relation, s.related_to.trim(), s.reason.trim(), tag, Date.now());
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
  if (!ideas) throw httpError(400, 'No suggestions found in that text. Copy the chatbot\'s whole answer and paste it again.');
  return { added: store(ideas, tagId ? tagName(tagId, db) : '', db) };
}

export function dismissSuggestion(spanish, db = openDb()) {
  if (typeof spanish !== 'string' || !hasWord(spanish)) throw httpError(400, 'Nothing to dismiss.');
  const known = db.prepare("SELECT id, spanish FROM suggestions").all().find((s) => cardKey(s.spanish) === cardKey(spanish));
  if (known) db.prepare("UPDATE suggestions SET status = 'dismissed' WHERE id = ?").run(known.id);
  else db.prepare("INSERT INTO suggestions(spanish, source, status, created_at) VALUES(?, 'offline', 'dismissed', ?)").run(spanish, Date.now());
}
