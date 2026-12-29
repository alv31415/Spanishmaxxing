// The Practice page: conjugation, and choosing between ser/estar and por/para.
//
// What is scheduled here is a PATTERN, not a verb form. "present: e -> ie" is one item with one
// memory (the same FSRS maths as cards), and each time it comes due it is asked with a different
// verb and person. Spanish has hundreds of thousands of verb forms but only a few dozen patterns.
//
// The verbs come from your deck first, then from the most common verbs of Spanish. When Wiktionary has
// an example sentence using the form, the question is that sentence with a gap.
import { openDb, tx, getSettings } from './db.js';
import { entriesOf, glossOf, lemmasOf } from './dictionary.js';
import { schedule, preview, humanInterval } from './fsrs.js';
import { dayStart } from './scheduler.js';
import { httpError } from './errors.js';
import { wordsOf } from '../public/shared/spanish.js';
import { TENSES, TENSE_USES, CONTRASTS, PERSONS, PATTERNS, PATTERN_ORDER, patternOf, regularForms } from '../public/shared/verbs.js';

const NEW_PER_DAY = 4;                // new patterns introduced per day
const SOON = 20 * 60 * 1000;          // show a pattern still being learned up to 20 minutes early
const FIELDS = ['state', 'due', 'stability', 'difficulty', 'reps', 'lapses', 'last_review'];
const pick = (list, random) => list[Math.floor(random() * list.length)];

// ---------- verbs and their patterns (fixed while the app runs) ----------
let _common, _patterns = new Map();
const tablesOf = (verb) => { const r = openDb().prepare('SELECT tables FROM ref.conj WHERE verb = ?').get(verb); return r ? JSON.parse(r.tables) : null; };
/** The 150 most frequent verbs, without haber (its everyday use, hay, is not in the table) and soler (no full set of tenses). */
const commonVerbs = () => (_common ||= openDb().prepare(`SELECT c.verb FROM ref.conj c JOIN ref.words w ON w.word = c.verb AND w.pos = 'verb'
  WHERE w.rank IS NOT NULL AND c.verb NOT IN ('haber', 'soler') GROUP BY c.verb ORDER BY MIN(w.rank) LIMIT 160`).all().map((r) => r.verb)
  .filter((v) => !entriesOf(v)[0].senses[0].vulgar));

function patternFor(verb, tense) {
  const key = verb + ' ' + tense;
  if (!_patterns.has(key)) {
    const t = tablesOf(verb);
    _patterns.set(key, t && t[tense].every(Boolean) ? patternOf(verb, tense, t) : null);
  }
  return _patterns.get(key);
}

/** The verbs in your deck that have a conjugation table. */
function deckVerbs(db) {
  const lemmas = new Set(db.prepare('SELECT spanish FROM notes').all().flatMap((n) => wordsOf(n.spanish)).flatMap((w) => [...lemmasOf(w)]));
  return [...lemmas].filter((l) => l !== 'haber' && l !== 'soler' && db.prepare('SELECT 1 FROM ref.conj WHERE verb = ?').get(l) && entriesOf(l)[0]?.pos === 'verb');
}

/** Pattern key -> verbs, for the drills switched on in Settings, in the order they are introduced. */
function menu(settings, db) {
  const mine = new Set(deckVerbs(db)), verbs = [...new Set([...mine, ...commonVerbs()])];
  const out = new Map();
  for (const tense of Object.keys(TENSES).filter((t) => settings.drills.includes(t))) {
    const groups = new Map();
    for (const v of verbs) {
      const p = patternFor(v, tense);
      if (p) { if (!groups.has(p)) groups.set(p, []); groups.get(p).push(v); }
    }
    for (const p of PATTERN_ORDER) if (groups.has(p)) out.set(`${tense}:${p}`, groups.get(p));
  }
  for (const c of Object.keys(CONTRASTS)) if (settings.drills.includes(c)) out.set(`choice:${c}`, []);
  return { patterns: out, mine };
}

// ---------- sentences ----------
let _sentences; // lower-case word -> example sentences containing it
function sentencesWith(word) {
  if (!_sentences) {
    _sentences = new Map();
    for (const x of openDb().prepare('SELECT word, spanish, english, quote FROM ref.examples').all()) {
      const words = wordsOf(x.spanish);
      if (words.length < 3) continue; // "pensar en algo" is a pattern, not much of a sentence, but fine; two words are not
      for (const w of new Set(words)) { if (!_sentences.has(w)) _sentences.set(w, []); _sentences.get(w).push({ ...x, words }); }
    }
  }
  return _sentences.get(word) || [];
}
/** Splits a sentence around one word: { before, after, english }. null if the word is not there exactly once. */
function gap(sentence, word) {
  if (sentence.words.filter((w) => w === word).length !== 1) return null;
  const m = new RegExp(`(?<!\\p{L})${word}(?!\\p{L})`, 'iu').exec(sentence.spanish.normalize('NFC'));
  return m && { before: sentence.spanish.slice(0, m.index), after: sentence.spanish.slice(m.index + m[0].length), english: sentence.english };
}
/** Sentences written as examples are clearer than lines quoted from books, which are used only when there is nothing else. */
const simplest = (list) => { const plainOnes = list.filter((s) => !s.quote); return plainOnes.length ? plainOnes : list; };
function sentenceFor(verb, form, random) {
  // A spelling shared with another word (fue: ser or ir; trabajo: work) is only trusted in an example filed under this verb.
  const alone = lemmasOf(form).size === 1;
  const found = sentencesWith(form).filter((s) => alone || s.word === verb);
  const usable = simplest(found).map((s) => gap(s, form)).filter(Boolean);
  return usable.length ? pick(usable, random) : null;
}

// ---------- questions ----------
const tableRows = (verb, tense, asked = -1) => {
  const forms = tablesOf(verb)[tense], regular = regularForms(verb, tense);
  return PERSONS.map((person, i) => ({ person, form: forms[i], regular: regular[i], asked: i === asked }));
};
/** Patterns whose rule does not say what the forms are: knowing tuve does not give you hice. */
const BY_HEART = new Set(['yo', 'strong', 'irregular-stem', 'mixed', 'irregular']);

/**
 * What the page teaches before a pattern's first question, and shows again under "Show the rule":
 * when the tense is used, and one verb in full. That is another verb than the one asked, so that the
 * rule has to be applied. Only a new pattern that must be learned by heart shows the asked verb itself.
 * Without a verb to show (the only one is the one asked), `table` is null.
 */
function verbLesson(tense, pattern, verbs, asked, isNew) {
  const other = verbs.find((v) => v !== asked);
  const verb = isNew && (BY_HEART.has(pattern) || !other) ? asked : pattern === 'irregular' ? null : other;
  return { use: TENSE_USES[tense], examples: [], ...(verb ? { verb, gloss: verbGloss(verb), table: tableRows(verb, tense) } : { verb: null, table: null }) };
}
const verbGloss = (verb) => glossOf(entriesOf(verb).find((e) => e.pos === 'verb'));

function verbQuestion(key, verbs, mine, random, isNew) {
  const [tense, pattern] = key.split(':');
  const own = verbs.filter((v) => mine.has(v));
  const verb = pick(own.length && random() < 0.6 ? own : verbs, random);
  const forms = tablesOf(verb)[tense], regular = regularForms(verb, tense);
  const persons = [0, 1, 2, 3, 4, 5];
  // mostly ask where the pattern shows; now and then where it does not (nosotros pensamos, not "piensamos")
  const telling = persons.filter((i) => forms[i] !== regular[i]);
  const person = pick(telling.length && random() < 0.75 ? telling : persons, random);
  return {
    kind: 'verb', tense: TENSES[tense], pattern: PATTERNS[pattern][0], rule: PATTERNS[pattern][1],
    lesson: verbLesson(tense, pattern, verbs, verb, isNew),
    verb, gloss: verbGloss(verb), person: PERSONS[person], answer: forms[person],
    sentence: sentenceFor(verb, forms[person], random),
    table: tableRows(verb, tense, person),
  };
}

const CHOICE_RULES = {
  'por-para': 'para looks ahead: a goal, a deadline, a destination, who something is for.\npor looks back or around: a cause, an exchange, a duration, the way through.',
  'ser-estar': 'ser says what something is: identity, origin, material, time.\nestar says how or where it is: a state, a feeling, a location, an action in progress.',
};
/** Two sentences for each of the two words; the word itself is between asterisks. */
const CHOICE_EXAMPLES = {
  'por-para': [['Este regalo es *para* ti.', 'This present is for you.'], ['Lo necesito *para* mañana.', 'I need it for tomorrow.'],
    ['Gracias *por* venir.', 'Thank you for coming.'], ['Dimos un paseo *por* el parque.', 'We went for a walk through the park.']],
  'ser-estar': [['*Es* de Madrid.', 'She is from Madrid.'], ['La mesa *es* de madera.', 'The table is made of wood.'],
    ['*Estoy* cansado.', 'I am tired.'], ['El banco *está* en la plaza.', 'The bank is in the square.']],
};
/** For ser/estar: pairs of matching forms, [['soy', 'estoy'], …], leaving out fui, which could also be ir. */
function pairs(name) {
  if (name === 'por-para') return [['por', 'para']];
  const ser = tablesOf('ser'), estar = tablesOf('estar');
  return ['present', 'imperfect', 'future', 'conditional', 'subjunctive'].flatMap((t) => ser[t].map((f, i) => [f, estar[t][i]]));
}
function choiceQuestion(key, random) {
  const name = key.split(':')[1], all = pairs(name), either = new Set(all.flat());
  const found = [];
  for (const side of [0, 1]) { // the two answers equally often, whatever the examples hold more of
    const list = new Map();
    for (const p of all) for (const s of sentencesWith(p[side])) {
      if (s.quote || s.words.filter((w) => either.has(w)).length !== 1 || s.words.length < 4) continue; // one gap, one answer
      const g = gap(s, p[side]);
      if (g) list.set(s.spanish, { ...g, answer: p[side], options: [...p] });
    }
    if (list.size) found.push([...list.values()]);
  }
  if (!found.length) return null;
  const q = pick(pick(found, random), random);
  return { kind: 'choice', tense: CONTRASTS[name], pattern: '', rule: CHOICE_RULES[name], lesson: { use: '', examples: CHOICE_EXAMPLES[name], verb: null, table: null }, answer: q.answer, options: q.options, sentence: { before: q.before, after: q.after, english: q.english } };
}

// ---------- the queue ----------
const blank = { state: 0, due: 0, stability: 0, difficulty: 0, reps: 0, lapses: 0, last_review: null };

/**
 * The next question, or null when nothing is due.
 * free: keep practising beyond what is due (weakest patterns most often); the answer is then not recorded.
 */
export function nextDrill({ free = false, now = Date.now(), random = Math.random } = {}, db = openDb()) {
  const settings = getSettings(db), { patterns, mine } = menu(settings, db);
  const rows = db.prepare('SELECT * FROM drills').all().filter((r) => patterns.has(r.key));
  const met = new Set(rows.map((r) => r.key));
  const introduced = rows.filter((r) => r.first_at >= dayStart(now)).length;
  const fresh = [...patterns.keys()].filter((k) => !met.has(k));
  const due = rows.filter((r) => r.due <= now).sort((a, b) => a.due - b.due);
  const counts = { due: due.length, new: Math.min(fresh.length, Math.max(0, NEW_PER_DAY - introduced)), met: met.size, total: patterns.size };
  let row = null;
  if (free) {
    const weakest = [...rows].sort((a, b) => a.stability - b.stability);
    row = weakest.length ? pick(weakest.slice(0, Math.max(3, Math.ceil(weakest.length / 2))), random) : fresh.length ? { ...blank, key: fresh[0] } : null;
  } else {
    row = due[0] || (counts.new ? { ...blank, key: fresh[0] } : null)
      || rows.filter((r) => r.state !== 2 && r.due <= now + SOON).sort((a, b) => a.due - b.due)[0] || null;
  }
  const nextDue = rows.length ? Math.min(...rows.map((r) => r.due)) : null;
  if (!row) return { drill: null, counts, nextDue };
  const question = row.key.startsWith('choice:') ? choiceQuestion(row.key, random) : verbQuestion(row.key, patterns.get(row.key), mine, random, row.state === 0);
  if (!question) return { drill: null, counts, nextDue };
  const intervals = Object.fromEntries(Object.entries(preview(row, now, settings.retention)).map(([g, ms]) => [g, humanInterval(ms)]));
  return { drill: { key: row.key, reps: row.reps, isNew: row.state === 0, free, intervals, ...question }, counts, nextDue };
}

/** Records how a pattern went. `expectReps` guards against counting one answer twice, as for cards. */
export function answerDrill(key, rating, { now = Date.now(), expectReps = null } = {}, db = openDb()) {
  if (![1, 2, 3, 4].includes(rating)) throw httpError(400, 'rating must be 1-4');
  const [skill, pattern] = String(key).split(':');
  if (!(Object.hasOwn(TENSES, skill) && Object.hasOwn(PATTERNS, pattern ?? '')) && !(skill === 'choice' && Object.hasOwn(CONTRASTS, pattern ?? ''))) throw httpError(400, 'No such drill.');
  const row = db.prepare('SELECT * FROM drills WHERE key = ?').get(key) || { ...blank, key, first_at: now };
  if (expectReps != null && row.reps !== expectReps) throw httpError(409, 'That was already answered.');
  const next = schedule(row, rating, now, getSettings(db).retention);
  tx(db, () => db.prepare(`INSERT OR REPLACE INTO drills(key, first_at, ${FIELDS.join(', ')}) VALUES(?, ?, ${FIELDS.map(() => '?').join(', ')})`)
    .run(key, row.first_at, ...FIELDS.map((k) => next[k])));
  return next;
}

/** Every pattern met so far with how well it is remembered, for the Stats page. */
export const drillStats = (db = openDb()) => db.prepare('SELECT * FROM drills ORDER BY stability').all().map((r) => {
  const [skill, pattern] = r.key.split(':');
  return { name: skill === 'choice' ? CONTRASTS[pattern] : TENSES[skill], pattern: skill === 'choice' ? '' : PATTERNS[pattern][0], reps: r.reps, lapses: r.lapses, stability: r.stability, due: r.due };
});
