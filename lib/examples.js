// Words in context: sentences that use a card's word, shown under "In context" on its answer side.
// A word learned alone is recognised alone. Seeing it inside sentences is what teaches how it is
// used, and how its meaning shifts with what is around it (llevar gafas "wear glasses", llevar un año
// aquí "have been here a year").
//
// The sentences come from three places, shown in this order:
//   the AI         on request, three short sentences built mostly from words you have. They are
//                  saved in the table `ai_examples`, so each word is paid for once.
//   your own deck  any longer card that contains the word. Nothing is stored for these: they are
//                  looked for each time, so they are never out of date.
//   your texts     a line of a passage on the Texts page. Lines are cards too, so they are found the
//                  same way; they come with the title of the text.
// (Not from the dictionary: its sentences do not say when they are slang or Mexican, which would
// mislead on a card. The side panel shows them, beside everything else about the word.)
//
// The hard part is "contains the word". Spanish words change (dormir: duermo, durmió), so the text
// cannot simply be searched; each word of the sentence is taken back to its dictionary form. And one
// spelling can be two words (se casa "gets married", la casa "the house"). The
// neighbouring words usually tell which it is (readingsAt); when they do not, the sentence is not used.
//
// A card that is a sentence itself (isSentence in public/shared/spanish.js) is simpler. The AI is not asked,
// and only what is found by itself is shown: a longer card or a line of a text that holds the whole sentence
// as it is written.
import { openDb, tx } from './db.js';
import { formsOf, lemmasOf, lookupWord, putArticle } from './dictionary.js';
import { exampleSentences } from './prompts.js';
import { httpError } from './errors.js';
import { aiState } from './ai.js';
import { opinionSection } from './opinions.js';
import { cardKey, cardWords, isArticle, isSentence, wordsOf } from '../public/shared/spanish.js';
import { aiFailed, gone } from '../public/shared/messages.js';

const FROM_DECK = 4;      // at most this many sentences taken from your own cards
const DECK_SAMPLE = 150;  // how many of your words the AI is shown to pick familiar ones from

// ---------- does this sentence contain that word? ----------
const set = (words) => new Set(words.split(' '));
const PRONOUNS = set('me te se nos os');
const FEMININE = set('la una las unas'), MASCULINE = set('el un los unos');
const ATTACHED = /^(\p{L}{2,}?)(?:(?:me|te|se|nos|os)?(?:lo|la|los|las|le|les)|me|te|se|nos|os)$/u;

const known = new Map(); // spelling -> readings: the dictionary does not change while the app runs
/** The dictionary words a spelling can stand for. Pronouns stuck to a verb are taken off first if need be: dímelo -> di -> decir. */
function readings(word) {
  if (!known.has(word)) known.set(word, findReadings(word));
  return known.get(word);
}
/** The dictionary also lists hacer as a form of "hacerse el tonto", and es as the plural of the letter e: neither is ever meant. */
const isOneWord = (lemma) => lemma.length > 1 && !lemma.includes(' ');
function findReadings(word) {
  const found = new Set([...lemmasOf(word)].filter((l) => l === word || isOneWord(l)));
  if (found.size) return found;
  const stem = ATTACHED.exec(word)?.[1];
  if (!stem) return found;
  const bare = stem.normalize('NFD').replace(/\u0301/g, '').normalize('NFC'); // the accent was only there because of the pronoun: dí-melo, dándo-me
  // pronouns are only stuck to commands, -ndo forms and infinitives, so di is "say!" here and not "I gave"
  return new Set([stem, bare].flatMap((w) => [...formsOf(w).filter((f) => /imperative|gerund/.test(f.how)).map((f) => f.lemma), ...(/[aeií]r$/.test(w) ? lemmasOf(w) : [])]));
}

// One spelling, two words: what the neighbours say. A verb comes after these whatever the other word is (yo como, no para) …
const SUBJECT = { yo: /first-person singular|first\/third/, tú: /second-person singular/, él: /third-person singular/, ella: /third-person singular/, usted: /third-person singular/,
  nosotros: /first-person plural/, nosotras: /first-person plural/, vosotros: /second-person plural/, vosotras: /second-person plural/, ellos: /third-person plural/, ellas: /third-person plural/, ustedes: /third-person plural/ };
const BEFORE_A_VERB = set('me te se nos os le les no nunca qué');
// … and after these if the other word is a noun (siempre cuenta, eso cuesta).
const VERB_NOT_NOUN = set('siempre también tampoco ya aún hoy ahora que si cuando porque donde quien eso esto lo pero');
const DETERMINER = set('el la los las un una unos unas mi mis tu tus su sus este esta estos estas ese esa esos esas aquel aquella nuestro nuestra nuestros nuestras vuestro vuestra otro otra cada mucho mucha muchos muchas');
const HAVE = set('he has ha hemos habéis han había habías habíamos habían haber');
const AFTER_THIS_AN_ADJECTIVE = set('es son era eran está están estoy estás estaba estaban muy tan más');
const RARE = 50000; // a verb that is not even among this many most common words does not compete with an everyday word
const FINITE = /indicative|subjunctive|conditional/, VERB_FORM = /indicative|subjunctive|conditional|imperative|gerund|participle|infinitive/;
const OTHER_WORDS = set('noun adj adv prep conj pron det article num'); // an entry of another kind (an exclamation, "vamos") is the verb itself
const WENT = { me: 'fui', te: 'fuiste', se: 'fue fueron', nos: 'fuimos', os: 'fuisteis' };

/** fui, fue, fueron… are both ser and ir: "fue al cine", "se fue" is ir, "fue un error" is ser. '' when the neighbours do not say. */
function serOrIr(word, before, after, next) {
  if (WENT[before]?.split(' ').includes(word)) return 'ir';
  if (after === 'al' || (after === 'a' && next !== 'las')) return 'ir';   // but "fue a las ocho": it was at eight
  return /^(un|una|el|la|los|las|muy|mi|tu|su)$/.test(after ?? '') ? 'ser' : '';
}

/**
 * Which dictionary word the word at place `i` of a sentence is, as a set: one word, or none when the
 * neighbours do not tell. None is the right answer then: no example is better than a wrong one.
 */
export function readingsAt(words, i) {
  const word = words[i], all = readings(word), one = (lemma) => new Set(lemma ? [lemma] : []);
  if (all.size < 2) return all;
  if (DETERMINER.has(word)) return one(lookupWord(word)?.lemma); // una is never "that he unite" (unir)
  const before = words[i - 1], after = words[i + 1];
  if (all.has('ser') && all.has('ir')) return one(serOrIr(word, before, after, words[i + 2]));
  const forms = formsOf(word).filter((f) => isOneWord(f.lemma)), usual = lookupWord(word, { itself: true }); // the forms come with the most common verb first
  if (HAVE.has(before)) { // he hecho: I have done, not "I have a fact"
    const done = forms.find((f) => /participle/.test(f.how));
    if (done) return one(done.lemma);
  }
  let verbs = forms.filter((f) => FINITE.test(f.how) || (i === 0 && /imperative/.test(f.how))); // a command opens its sentence: ¡Sal de aquí!
  const agreeing = verbs.filter((f) => SUBJECT[before]?.test(f.how)); // ella viste: vestir (she dresses), not ver (you saw)
  if (agreeing.length) verbs = agreeing;
  let verb = verbs[0]?.lemma;
  if (word === 'di' && i === 0) return new Set(); // "say!" or "I gave"
  if (word === 'sé') return one(i === 0 && !/^(que|lo|cómo|dónde|quién)$/.test(after ?? '') ? '' : 'saber'); // I know; as a command it is ser (sé bueno)
  if (verb === 'sentir' && all.has('sentar') && PRONOUNS.has(before) && /^(en|a|al|aquí|ahí|allí|junto|con)$/.test(after ?? '')) verb = 'sentar'; // me siento en la silla; but me siento bien
  const described = AFTER_THIS_AN_ADJECTIVE.has(before) && forms.find((f) => !VERB_FORM.test(f.how) && lookupWord(f.lemma)?.pos === 'adj');
  if (described) return one(described.lemma); // está limpia: clean, not "she cleans"
  const afterNoun = !DETERMINER.has(before) && lookupWord(before ?? '')?.pos === 'noun';
  const adjective = !verb && afterNoun && usual.pos === 'noun' && forms.find((f) => !VERB_FORM.test(f.how) && lookupWord(f.lemma)?.pos === 'adj');
  if (adjective) return one(adjective.lemma); // piel morena: dark, not a moray eel (la morena)
  // The other word, which is not a verb: the spelling itself (vino), or one it is a form of (dudas: plural of duda).
  const itself = !usual.how && OTHER_WORDS.has(usual.pos), changed = forms.find((f) => !VERB_FORM.test(f.how));
  const other = itself ? usual : changed && { lemma: changed.lemma, pos: lookupWord(changed.lemma)?.pos };
  if (!other) return one(verb ?? usual.lemma);
  if (!verb || verbs[0].rank > RARE) return one(other.lemma); // nobody means asir (to seize) by así
  if (BEFORE_A_VERB.has(before) || agreeing.length) return one(verb);
  if (other.pos === 'noun') {
    // A noun has something before it: el trabajo, mucho trabajo, de vino. Not nothing, and not another noun (mi primo vino).
    if (i === 0 || VERB_NOT_NOUN.has(before) || afterNoun) return one(verb);
    return /^[yeou]$|^ni$/.test(before) ? new Set() : one(other.lemma);
  }
  if (other.pos === 'pron' && afterNoun) return one(verb); // mi hermano nada: he swims
  if (other.pos === 'prep' && /^(a|en|de|por|aquí|ahí)$/.test(after ?? '')) return one(verb); // el coche para en la esquina: no preposition is followed by another
  return i === 0 || VERB_NOT_NOUN.has(before) ? new Set() : one(other.lemma); // "Como…", "Hoy como…" can be "I eat" or "like"
}

/**
 * What to look for on behalf of a card: { words, article, reflexive }, or null for a card that is a
 * whole sentence. "el gato" -> gato, after no la or una; "levantarse" -> levantar, with me, te, se…
 */
export function targetOf(spanish) {
  const { article, words } = cardWords(spanish);
  if (!words.length || isSentence(spanish)) return null;
  const feminineEl = article === 'el' && words.length === 1 && lookupWord(words[0], { noun: true })?.gender.startsWith('f') && putArticle(words[0], 'f') === `${article} ${words[0]}`; // el agua, but las aguas
  return { words: words.map((w) => ({ word: w, lemma: lookupWord(w, { noun: Boolean(article) && words.length === 1 })?.lemma ?? w })), article, feminineEl, reflexive: words.length === 1 && /[aeií]rse$/.test(words[0]) };
}

/**
 * Does the sentence use the card's word, in any form? A card of several words must have them all, in order: "tener hambre" is in "tengo
 * mucha hambre".
 *   loose  for a sentence written for this very word: any possible reading counts, and me may have become te
 */
function uses(sentence, { words: wanted, article, feminineEl, reflexive }, { loose = false } = {}) {
  const words = wordsOf(sentence);
  const is = (i, { word, lemma }) => {
    const w = words[i];
    if (loose && PRONOUNS.has(word) && PRONOUNS.has(w)) return true;
    if (!lemmasOf(word).size) return w === word || w === word + 's' || w === word + 'es'; // slang the dictionary does not have
    const here = loose ? readings(w) : readingsAt(words, i);
    if (!here.has(lemma) && !(w === word && (loose || here.has(word)))) return false;
    // el cura (priest) is no example of la cura (cure)
    return !article || !(FEMININE.has(article) ? MASCULINE : FEMININE).has(words[i - 1]) || (feminineEl && FEMININE.has(words[i - 1]));
  };
  let from = 0;
  for (const target of wanted) {
    let at = from;
    while (at < words.length && !is(at, target)) at++;
    if (at === words.length) return false;
    from = at + 1;
  }
  return loose || !reflexive || words.some((w) => PRONOUNS.has(w)) || /[aeiouáéíóú](?:me|te|se|nos|os)$/.test(words[from - 1]);
}

// ---------- where the sentences come from ----------
const savedOnes = (noteId, target, db) => db.prepare('SELECT spanish, english, sense FROM ai_examples WHERE note_id = ? ORDER BY id').all(noteId)
  .filter((e) => uses(e.spanish, target, { loose: true })) // if you changed the card to another word, its old sentences are not shown
  .map((e) => ({ ...e, noteId: null, source: 'ai' }));

/** Your cards and the lines of your texts that use a card's word. */
function usingWord(noteId, target, db) {
  // First a quick look, which leaves few cards: does it have the card's last word at all, in any reading? Then the close one.
  const last = target.words.at(-1), maybe = (text) => wordsOf(text).some((w) => w === last.word || readings(w).has(last.lemma) || w.startsWith(last.word));
  return db.prepare('SELECT id, spanish, english FROM notes WHERE id != ?').all(noteId)
    .filter((n) => maybe(n.spanish) && sizeOf(n.spanish) > target.words.length && uses(n.spanish, target));
}

/**
 * Those that hold a whole sentence, word for word. Capitals and punctuation do not matter: the card keys are
 * compared (cardKey in public/shared/spanish.js). Other forms of its words do not count: in a sentence of
 * five words or more, a looser match would mostly find sentences that say something else.
 * The spaces around both keys make the match start and end at a word: "… con Ana" is not in "… con Anabel".
 */
const holdingSentence = (noteId, spanish, db) => db.prepare(`SELECT id, spanish, english FROM notes
  WHERE id != ? AND instr(' ' || card_key || ' ', ' ' || ? || ' ') > 0`).all(noteId, cardKey(spanish))
  .filter((n) => sizeOf(n.spanish) > sizeOf(spanish));

const sizeOf = (text) => { const w = wordsOf(text); return w.length - (w.length > 1 && isArticle(w[0]) ? 1 : 0); }; // without its article: "el gato" is no longer than "gato"

/** Notes found in the deck as examples: the shortest few, each saying where it is from. */
function asExamples(notes, db) {
  const titleOf = db.prepare('SELECT t.title FROM text_lines l JOIN texts t ON t.id = l.text_id WHERE l.note_id = ? ORDER BY t.id LIMIT 1');
  return notes.sort((a, b) => a.spanish.length - b.spanish.length || a.id - b.id).slice(0, FROM_DECK)
    .map((n) => {
      const title = titleOf.get(n.id)?.title ?? null; // a line of a text says which one
      return { spanish: n.spanish, english: n.english, sense: '', noteId: n.id, source: title ? 'text' : 'card', title };
    });
}

/**
 * The example sentences for one card. Null means "show no box": the card is gone, or it is a sentence itself
 * and nothing holds it. For a word with no examples yet the list is empty, and the box says so.
 * AI sentences saved while a card was still a word are not shown once it is a sentence. They are kept, so
 * changing the card back brings them back.
 */
export function examplesFor(noteId, db = openDb()) {
  const note = db.prepare('SELECT spanish FROM notes WHERE id = ?').get(noteId);
  if (!note) return null;
  if (isSentence(note.spanish)) {
    const found = asExamples(holdingSentence(noteId, note.spanish, db), db);
    return found.length ? found : null;
  }
  const target = targetOf(note.spanish);
  if (!target) return null;
  const saved = savedOnes(noteId, target, db), written = new Set(saved.map((e) => cardKey(e.spanish)));
  return [...saved, ...asExamples(usingWord(noteId, target, db), db).filter((e) => !written.has(cardKey(e.spanish)))]; // a sentence of the AI's that you made a card of comes once
}

/**
 * Asks the AI for example sentences for one card and saves them, in place of the ones saved before
 * (asking again is how you get different ones). Returns { ok: true, examples } or { ok: false, reason }.
 */
export async function generateExamples(noteId, { ask = exampleSentences, db = openDb() } = {}) {
  const note = db.prepare('SELECT spanish, english FROM notes WHERE id = ?').get(noteId);
  if (!note) throw httpError(404, gone('card'));
  const target = targetOf(note.spanish);
  // The page has no button for a sentence. This is the check itself, for a request made any other way.
  if (!target) throw httpError(400, 'That card is a sentence already. Examples are for words and short phrases.');
  // Words only, not whole sentences. The ones you have studied come first, so that the word being
  // learned is the hard part of the sentence; then the newest, which are the ones worth rehearsing.
  // A card made by a word list or a text that you have not studied yet is not a word you have.
  const deck = db.prepare(`SELECT n.spanish, EXISTS (SELECT 1 FROM cards c WHERE c.note_id = n.id AND c.state != 0) AS studied
    FROM notes n
    WHERE n.id != ? AND length(n.card_key) - length(replace(n.card_key, ' ', '')) <= 1
      AND (studied OR n.source NOT IN ('list', 'text'))
    ORDER BY studied DESC, n.created_at DESC, n.id DESC LIMIT ?`).all(noteId, DECK_SAMPLE).map((n) => n.spanish);
  const res = await ask({ word: note.spanish, english: note.english, deck, opinions: opinionSection('example', db) });
  if (!res.ok) return res;
  const usable = res.data.examples.map((e) => ({ spanish: e.spanish.trim(), english: e.english.trim(), sense: e.sense.trim() }))
    .filter((e) => e.english && uses(e.spanish, target, { loose: true })); // a sentence without the word is no example of it
  if (!usable.length) return { ok: false, reason: aiFailed(aiState().aiName) };
  tx(db, () => {
    // the answer took a while: the card may have been deleted meanwhile
    if (!db.prepare('SELECT 1 FROM notes WHERE id = ?').get(noteId)) throw httpError(404, gone('card'));
    db.prepare('DELETE FROM ai_examples WHERE note_id = ?').run(noteId);
    const add = db.prepare('INSERT INTO ai_examples(note_id, spanish, english, sense, created_at) VALUES(?, ?, ?, ?, ?)');
    for (const e of usable) add.run(noteId, e.spanish, e.english, e.sense, Date.now());
  });
  return { ok: true, examples: examplesFor(noteId, db) ?? [] }; // [] if the card was made a sentence meanwhile
}
