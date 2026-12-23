// What to learn next.
//   offlineSuggestions(): word families and common words, always available.
//   claudeSuggestions():  semantic links (opposites, sets, phrases), needs the API.
// Both follow one idea: a good next word is common, and hangs off something you already know.
import { openDb } from './db.js';
import { entriesOf, glossOf, lemmasOf, withArticle } from './dictionary.js';
import { deckIndex } from './breakdown.js';
import { isLookalike } from './similar.js';
import { httpError } from './errors.js';
import { suggestWords } from './claude.js';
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
  db.prepare("SELECT * FROM suggestions WHERE status = 'new' AND source = 'claude' ORDER BY id DESC").all();

/** Asks Claude for ideas: for the whole deck, around one card (focusNoteId), or to extend one tag (tagId). */
export async function claudeSuggestions({ focusNoteId = null, tagId = null, count = 12, ask = suggestWords } = {}, db = openDb()) {
  const notes = db.prepare('SELECT id, spanish, english FROM notes ORDER BY id').all();
  if (!notes.length) return { ok: false, reason: 'Add a few cards first.' };
  const focus = focusNoteId ? notes.find((n) => n.id === focusNoteId) : null;
  const exclude = db.prepare('SELECT spanish FROM suggestions').all().map((r) => r.spanish);
  let tag = null;
  if (tagId) {
    const row = db.prepare('SELECT name FROM tags WHERE id = ?').get(tagId);
    if (!row) return { ok: false, reason: 'That tag no longer exists.' };
    const members = db.prepare(`
      SELECT n.spanish, n.english FROM note_tags nt JOIN notes n ON n.id = nt.note_id
      WHERE nt.tag_id = ? ORDER BY n.id`).all(tagId);
    tag = { name: row.name, cards: members };
  }
  const res = await ask({
    deck: notes.map((n) => ({ spanish: n.spanish, english: n.english })), exclude,
    focus: focus ? { spanish: focus.spanish, english: focus.english } : null, tag, count,
  });
  if (!res.ok) return res;
  const have = new Set([...notes.map((n) => bareWord(n.spanish)), ...exclude.map(bareWord)]);
  const ins = db.prepare(`INSERT OR IGNORE INTO suggestions(spanish, english, relation, related_to, reason, source, tag, created_at)
                          VALUES(?, ?, ?, ?, ?, 'claude', ?, ?)`);
  let added = 0;
  for (const s of res.data.suggestions) {
    const spanish = s.spanish.trim();
    if (!hasWord(spanish) || have.has(bareWord(spanish))) continue; // already known or already suggested
    have.add(bareWord(spanish));
    ins.run(spanish, s.english.trim(), s.relation, s.related_to.trim(), s.reason.trim(), tag?.name ?? '', Date.now());
    added++;
  }
  return { ok: true, added };
}

export function dismissSuggestion(spanish, db = openDb()) {
  if (typeof spanish !== 'string' || !hasWord(spanish)) throw httpError(400, 'Nothing to dismiss.');
  const known = db.prepare("SELECT id, spanish FROM suggestions").all().find((s) => cardKey(s.spanish) === cardKey(spanish));
  if (known) db.prepare("UPDATE suggestions SET status = 'dismissed' WHERE id = ?").run(known.id);
  else db.prepare("INSERT INTO suggestions(spanish, source, status, created_at) VALUES(?, 'offline', 'dismissed', ?)").run(spanish, Date.now());
}
