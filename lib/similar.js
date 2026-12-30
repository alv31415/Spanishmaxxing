// Words you might mix up. Two sources:
//   - spelling and sound (public/shared/similar.js), compared only with words already in your deck:
//     a lookalike you have never met cannot confuse you, and showing it would create the problem;
//   - your own mistakes: when a typed answer turns out to be another word, the pair is remembered in
//     the mixups table and shown from then on, whether or not the two look alike.
import { openDb, getSettings } from './db.js';
import { lemmasOf, lookupWord } from './dictionary.js';
import { likeness } from '../public/shared/similar.js';
import { bareWord, cardKey, englishAnswers } from '../public/shared/spanish.js';

/** Two forms of one word (hermano / hermana, cansar / cansado) look alike because they are alike: not a trap. */
const sameWord = (a, b) => { const other = lemmasOf(b); return [...lemmasOf(a)].some((l) => other.has(l)); };

/** How two card texts can be confused, { kind, why }, or null. Articles are ignored; phrases never match. */
export function compare(a, b) {
  const found = likeness(bareWord(a), bareWord(b));
  return found && !sameWord(bareWord(a), bareWord(b)) ? found : null;
}
export const isLookalike = (a, b) => Boolean(compare(a, b));

/**
 * The words to show next to `text`, worst offenders first:
 * [{ word, english, noteId, kind, why, times }] where times counts your actual mix-ups.
 *   noteId       the card this text belongs to, if it is one
 *   studiedOnly  only words you have already studied (what a review shows)
 * Empty when the "Easy to mix up" setting is off. Mix-ups are still recorded then (recordMixup below).
 */
export function lookalikes(text, { noteId = null, studiedOnly = false } = {}, db = openDb()) {
  if (!getSettings(db).mixUps) return [];
  const out = new Map(); // bare word -> row
  const notes = db.prepare(`SELECT n.id, n.spanish, n.english, MAX(c.state) AS state FROM notes n JOIN cards c ON c.note_id = n.id
                            WHERE n.id IS NOT ? GROUP BY n.id`).all(noteId);
  for (const n of notes) {
    if (studiedOnly && n.state === 0) continue;
    const found = compare(text, n.spanish);
    if (found) out.set(bareWord(n.spanish), { word: n.spanish, english: n.english, noteId: n.id, ...found, times: 0 });
  }
  if (noteId != null) {
    // mistakes made on this card, and mistakes on other cards where this was the wrong answer given
    const given = db.prepare('SELECT word, count FROM mixups WHERE note_id = ?').all(noteId);
    const taken = db.prepare('SELECT n.spanish AS word, m.count FROM mixups m JOIN notes n ON n.id = m.note_id WHERE m.word = ? AND n.id != ?').all(bareWord(text), noteId);
    for (const m of [...given, ...taken]) {
      const key = bareWord(m.word);
      const row = out.get(key) || (() => {
        const n = notes.find((x) => bareWord(x.spanish) === key);
        return { word: n?.spanish ?? m.word, english: n?.english ?? lookupWord(m.word)?.gloss ?? '', noteId: n?.id ?? null,
          ...(compare(text, m.word) || { kind: 'mixup', why: 'you have given one for the other' }), times: 0 };
      })();
      row.times += m.count;
      out.set(key, row);
    }
  }
  return [...out.values()].sort((a, b) => b.times - a.times).slice(0, 4);
}

/**
 * Called when a typed answer was wrong: was it another word? If so, remembers the pair.
 * Returns { word, english, noteId } for the word that was given, or null if it was just a slip.
 */
export function recordMixup(noteId, typed, direction, db = openDb()) {
  const note = db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId);
  if (!note || !String(typed ?? '').trim()) return null;
  const others = db.prepare('SELECT id, spanish, english FROM notes WHERE id != ?').all(noteId);
  let hit = null;
  if (direction === 'es2en') {
    // the English given belongs to another card: that is the word you took this one for
    const given = englishAnswers(typed).join(' ');
    const n = given && others.find((o) => englishAnswers(o.english).includes(given));
    if (n) hit = { word: n.spanish, english: n.english, noteId: n.id };
  } else {
    const bare = bareWord(typed);
    if (bare === bareWord(note.spanish)) return null; // only the article was wrong
    const n = others.find((o) => cardKey(o.spanish) === cardKey(typed) || bareWord(o.spanish) === bare);
    if (n) hit = { word: n.spanish, english: n.english, noteId: n.id };
    else if (!bare.includes(' ')) {
      const known = lookupWord(bare); // not one of your cards, but a real word that resembles the answer
      if (known && isLookalike(bare, note.spanish)) hit = { word: bare, english: known.how ? `${known.how} of ${known.lemma}: ${known.gloss}` : known.gloss, noteId: null };
    }
  }
  if (!hit) return null;
  db.prepare(`INSERT INTO mixups(note_id, word, last_at) VALUES(?, ?, ?)
              ON CONFLICT(note_id, word) DO UPDATE SET count = count + 1, last_at = excluded.last_at`).run(noteId, bareWord(hit.word), Date.now());
  return hit;
}

/** Every pair you have mixed up, most often first, for the Stats page. */
export const allMixups = (db = openDb()) => db.prepare(`
  SELECT m.note_id, n.spanish, n.english, m.word, m.count FROM mixups m JOIN notes n ON n.id = m.note_id
  ORDER BY m.count DESC, m.last_at DESC LIMIT 20`).all().map((m) => ({ ...m, other: lookupWord(m.word)?.gloss || '' }));
