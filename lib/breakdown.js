// How Spanish words are built and where they come from, and how that meets your deck:
//   - the breakdown tree (phrase -> words -> dictionary word -> prefix, base, ending);
//   - everything the side panel shows about one word: meanings, origin, family, lookalikes, verb table.
// Every origin comes from Wiktionary's etymology of the word, never from guesswork.
import { openDb } from './db.js';
import { entriesOf, formsOf, lemmasOf, lookupWord, glossOf, posName, shorten, withArticle } from './dictionary.js';
import { lookalikes } from './similar.js';
import { FALSE_FRIENDS } from './false-friends.js';
import { equivalents } from './latin-american.js';
import { bareWord, cardKey, isArticle, wordsOf, WORD } from '../public/shared/spanish.js';

/**
 * An index of the deck: exact (a card's key -> its id), bare (the same without el/la -> id), and
 * byLemma (dictionary word -> the notes containing any form of it).
 *
 * Building it reads every card, and it is wanted on every keystroke of a lookup, so the last one
 * built is kept and handed out again for as long as the database has not changed. Two numbers
 * SQLite keeps tell us that: total_changes() counts the rows this program has written, and
 * data_version moves when another program writes (a second copy of the app, say). If neither moved,
 * the cards are the same and so is the index. Treat what you get as read-only: others share it.
 */
const kept = new WeakMap(); // database connection -> { stamp, index }
export function deckIndex(db = openDb()) {
  // Inside a transaction nothing is kept: if it were rolled back, the counter would not go back with it.
  if (db.isTransaction) return buildIndex(db);
  const stamp = `${db.prepare('SELECT total_changes() AS n').get().n}/${db.prepare('PRAGMA data_version').get().data_version}`;
  const last = kept.get(db);
  if (last?.stamp === stamp) return last.index;
  const index = buildIndex(db);
  kept.set(db, { stamp, index });
  return index;
}

function buildIndex(db) {
  const exact = new Map(), bare = new Map(), byLemma = new Map();
  for (const n of db.prepare('SELECT id, spanish, english FROM notes ORDER BY id').all()) {
    exact.set(cardKey(n.spanish), n.id);
    if (!bare.has(bareWord(n.spanish))) bare.set(bareWord(n.spanish), n.id);
    const lemmas = new Set(wordsOf(n.spanish).flatMap((w) => [...lemmasOf(w)]));
    for (const l of lemmas) {
      if (!byLemma.has(l)) byLemma.set(l, []);
      byLemma.get(l).push(n);
    }
  }
  return { exact, bare, byLemma };
}
const noteFor = (word, idx) => idx.exact.get(cardKey(word)) ?? idx.bare.get(bareWord(word)) ?? null;
const notesWith = (word, idx) => {
  const seen = new Map();
  for (const l of lemmasOf(word)) for (const n of idx.byLemma.get(l) || []) seen.set(n.id, n);
  return [...seen.values()];
};

// ---------- what a word is built from ----------
const inDictionary = (w) => Boolean(openDb().prepare('SELECT 1 FROM ref.words WHERE word = ?').get(w));
const isAffix = (w) => w.startsWith('-') || w.endsWith('-');
const PIECE = String.raw`-?[\p{L}]+-?(?: \([^)]*\))?`;
const SUM = new RegExp(String.raw`(?:^|\s)(${PIECE}(?: \+ ${PIECE})+)`, 'u');
const FROM_WORD = /\b(past participle|deverbal|clipping|diminutive|augmentative|feminine|apocopic form|noun use|substantivi[sz]ed)\b[^.,;]*? (?:of|from) ([\p{L}]+)/iu;

/** The parts Wiktionary gives for a word: "in- + cansable" -> [{ text, role }]. [] when it is not built from Spanish parts. */
export function partsOf(word) {
  const all = entriesOf(word);
  // Only the entry the app shows for this word: "para" (for) must not be explained as short for paramilitar.
  for (const e of all.filter((x) => x.pos === all[0].pos).slice(0, 2)) {
    const sum = SUM.exec(e.etymology);
    if (sum) {
      const parts = sum[1].split(' + ').map((p) => p.replace(/ \(.*$/, ''));
      // They must be Spanish parts: "ventus + -āna" explains the Latin word, not this one. A base may
      // lack an entry of its own (cansable in incansable) as long as it is visibly inside the word.
      const spanish = parts.every((p) => inDictionary(p) || (!isAffix(p) && parts.some(isAffix) && word.includes(p.slice(0, 4))));
      if (spanish && !parts.includes(word)) {
        return parts.map((text) => ({ text, role: text.startsWith('-') ? 'ending' : text.endsWith('-') ? 'prefix' : 'base' }));
      }
    }
    const from = FROM_WORD.exec(e.etymology);
    if (from && from[2] !== word && inDictionary(from[2])) return [{ text: from[2], role: from[1].toLowerCase() + ' of' }];
  }
  return [];
}

function partNode({ text, role }, idx, depth, above) {
  const info = lookupWord(text);
  const notes = isAffix(text) ? [] : notesWith(text, idx);
  return {
    type: 'part', text, role, gloss: /^-[aei]r$/.test(text) ? 'makes a verb' : info?.gloss || '', seen: notes.length, noteId: isAffix(text) ? null : noteFor(text, idx),
    children: depth > 3 || isAffix(text) ? [] : partsOf(text).filter((p) => !above.includes(p.text)).map((p) => partNode(p, idx, depth + 1, [...above, text])),
  };
}

/** The breakdown tree for any text. */
export function breakdown(text, idx = deckIndex()) {
  const wordNode = (shown, i, all) => {
    const word = shown.toLowerCase(), info = lookupWord(shown, { noun: isArticle(all?.[i - 1]) });
    const inflected = info?.how ? [{ text: info.lemma, role: info.how }] : null;
    return {
      type: 'word', text: shown, gloss: info?.gloss || '', seen: notesWith(word, idx).length, noteId: noteFor(word, idx),
      children: (inflected || partsOf(info?.word ?? word)).map((p) => partNode(p, idx, 1, [word])),
    };
  };
  const words = String(text).normalize('NFC').match(WORD) || [];
  if (words.length === 1) return wordNode(words[0]);
  return { type: 'phrase', text: text.trim(), gloss: '', seen: 0, noteId: idx.exact.get(cardKey(text)) ?? null, children: words.map(wordNode) };
}

// ---------- where a word comes from ----------
/** The dictionary words whose origin explains this word: itself, or the word it is a form of. */
function originWord(word) {
  const info = lookupWord(word);
  return !info ? word : info.word !== info.lemma || !entriesOf(info.word)[0]?.etymology ? info.lemma : info.word;
}

const wiktionaryUrl = (word) => `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}#Spanish`;

/** { word, text, url } — Wiktionary's own etymology — or null when it has none. */
export function originOf(word) {
  const w = originWord(word);
  const text = entriesOf(w).find((e) => e.etymology && !e.senses.every((s) => s.old))?.etymology;
  return text ? { word: w, text, url: wiktionaryUrl(w) } : null;
}

/**
 * Words that go back to the same older word, grouped by it: lunes, martes, … under Latin dies.
 * Only words among the 50,000 most frequent, the commonest first; the closest-knit groups first.
 */
export function sameOrigin(word, idx = deckIndex()) {
  const db = openDb(), w = originWord(word);
  const groups = [], shown = new Set([w]);
  const roots = db.prepare(`SELECT term, MIN(lang) AS lang, (SELECT COUNT(DISTINCT x.word) FROM ref.roots x WHERE x.term = r.term) AS size
    FROM ref.roots r WHERE word = ? AND lang != 'English cousin' GROUP BY term ORDER BY size`).all(w);
  for (const { term, lang } of roots) {
    const words = db.prepare(`SELECT r.word, MIN(d.rank) AS rank FROM ref.roots r JOIN ref.words d ON d.word = r.word
      WHERE r.term = ? AND r.lang != 'English cousin' AND d.rank IS NOT NULL GROUP BY r.word ORDER BY rank LIMIT 24`).all(term)
      .filter((x) => !shown.has(x.word) && ![...lemmasOf(x.word)].includes(w)).slice(0, 10);
    if (!words.length) continue;
    words.forEach((x) => shown.add(x.word));
    groups.push({ lang, term, words: words.map((x) => describeWord(x.word, idx)) });
  }
  return groups;
}

/** Spanish relatives Wiktionary lists (cansar -> cansado, cansancio, descansar), the commonest first. */
export function familyOf(word, idx = deckIndex(), limit = 12) {
  const w = originWord(word);
  return openDb().prepare(`SELECT l.other AS word, MIN(d.rank) AS rank FROM ref.links l JOIN ref.words d ON d.word = l.other
    WHERE l.word IN (?, ?) AND l.other NOT IN (?, ?) AND d.rank IS NOT NULL GROUP BY l.other ORDER BY rank LIMIT ?`)
    .all(w, word, w, word, limit + 6).filter((x) => !entriesOf(x.word)[0].senses[0].vulgar).slice(0, limit).map((x) => describeWord(x.word, idx));
}

const describeWord = (word, idx) => ({ word, add: withArticle(word) || word, gloss: shorten(lookupWord(word)?.gloss || '', 50), noteId: noteFor(word, idx) });

/** Everything known about one word, for the side panel. */
export function wordDetail(raw, idx = deckIndex()) {
  const db = openDb(), word = String(raw).normalize('NFC');
  const info = lookupWord(word), noteId = isAffix(word) ? null : noteFor(word, idx);
  const base = info?.lemma ?? word;
  const conj = db.prepare('SELECT tables FROM ref.conj WHERE verb = ?').get(base);
  const own = info ? entriesOf(info.word) : [];
  const examples = db.prepare('SELECT spanish, english FROM ref.examples WHERE word = ? ORDER BY quote, length(spanish) LIMIT 4').all(base);
  return {
    text: word, noteId, add: withArticle(word) || word, gloss: info?.gloss || '', lemma: base, rank: info?.rank ?? null,
    entries: own.slice(0, 4).map((e) => ({ pos: posName(e.pos), gender: e.gender, senses: e.senses.filter((s) => !s.old).slice(0, 4).map((s) => ({ ...s, gloss: shorten(s.gloss, 140) })) }))
      .filter((e) => e.senses.length),
    forms: formsOf(info?.word ?? word).slice(0, 4).map((f) => ({ ...f, gloss: lookupWord(f.lemma)?.gloss || '' })),
    parts: partsOf(info?.word ?? word),
    origin: isAffix(word) ? null : originOf(word),
    sameOrigin: isAffix(word) ? [] : sameOrigin(word, idx),
    family: familyOf(word, idx),
    english: db.prepare("SELECT DISTINCT term FROM ref.roots WHERE word = ? AND lang = 'English cousin' LIMIT 4").all(originWord(word)).map((r) => r.term),
    falseFriend: FALSE_FRIENDS[word.toLowerCase()] ? { looksLike: FALSE_FRIENDS[word.toLowerCase()], means: info?.gloss || '' } : null,
    lookalikes: isAffix(word) ? [] : lookalikes(word, { noteId }),
    equivalents: isAffix(word) ? [] : equivalents(word),
    notes: isAffix(word) ? [] : notesWith(word, idx).filter((n) => n.id !== noteId).slice(0, 12),
    conjugation: conj ? JSON.parse(conj.tables) : null,
    examples,
  };
}

/** What the AI is given to tell the story of a word: the recorded etymologies, and nothing else. */
export function storyFacts(word, idx = deckIndex()) {
  const origin = originOf(word);
  if (!origin) return null;
  const relatives = [...sameOrigin(word, idx).flatMap((g) => g.words.slice(0, 7).map((w) => ({ ...w, shared: `${g.lang} ${g.term}` })))].slice(0, 8);
  return {
    word: origin.word, meaning: lookupWord(origin.word)?.gloss || '', etymology: origin.text,
    relatives: relatives.map((r) => ({ word: r.word, meaning: r.gloss, shares: r.shared, etymology: shorten(originOf(r.word)?.text || '', 240) })),
  };
}
