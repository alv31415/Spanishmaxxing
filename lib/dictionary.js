// Looking Spanish up in the reference data (data/reference.db): what a word means, which dictionary
// word an inflected form belongs to (casando -> casar), and the gender of nouns.
// Nothing here knows about your cards. Origins and the breakdown tree are in lib/breakdown.js.
import { openDb } from './db.js';
import { bareWord, cardKey, isArticle, stress, tidySpanish, KEY_WORD } from '../public/shared/spanish.js';

/** Cuts text to `max` characters, ending in … when something was cut. */
export const shorten = (s, max = 60) => (s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s);

// Little grammar words come first when a spelling has several entries: "para" is "for" before it is a noun.
const GRAMMAR = new Set(['prep', 'conj', 'pron', 'article', 'det', 'contraction', 'num']);
const PLAIN = new Set(['noun', 'verb', 'adj', 'adv', 'intj', 'phrase', 'proverb', 'prep_phrase']);
const weight = (e) => (e.senses.every((s) => s.old) ? 3 : GRAMMAR.has(e.pos) ? 0 : PLAIN.has(e.pos) ? 1 : 2);

const POS_NAMES = { adj: 'adjective', adv: 'adverb', prep: 'preposition', conj: 'conjunction', pron: 'pronoun', det: 'determiner', intj: 'interjection', num: 'number', name: 'proper name' };
export const posName = (pos) => POS_NAMES[pos] || pos.replace('_', ' ');

// Common words, said plainly: [part of speech, meaning]. The dictionary describes these instead of
// translating them ("used as an emphatic pronoun or as an expletive"), or puts a rare use first.
// At most 60 characters, and the first meaning short: it stands for the word in a word-by-word translation.
const SMALL_WORDS = {
  el: ['article', 'the'], la: ['article', 'the'], los: ['article', 'the'], las: ['article', 'the'],
  un: ['article', 'a, an'], una: ['article', 'a, an'], unos: ['article', 'some'], unas: ['article', 'some'],
  al: ['contraction', 'to the'], del: ['contraction', 'of the'], yo: ['pron', 'I'],
  mi: ['det', 'my'], mis: ['det', 'my'], tu: ['det', 'your'], tus: ['det', 'your'], su: ['det', 'his/her/its/their'], sus: ['det', 'his/her/its/their'],
  desde: ['prep', 'from, since'], luego: ['adv', 'then, later'], plata: ['noun', 'silver'],
  me: ['pron', 'me, to me, myself'], te: ['pron', 'you, to you, yourself'], nos: ['pron', 'us, to us, ourselves'],
  os: ['pron', 'you, to you, yourselves: several people, in Spain'], se: ['pron', 'himself, herself, itself, themselves'],
  lo: ['pron', 'it, him'], le: ['pron', 'to him, to her, to it'], les: ['pron', 'to them'],
  bien: ['adv', 'well, fine'], hay: ['verb', 'there is, there are'], ya: ['adv', 'already, now'],
  // little words
  de: ['prep', 'of, from'], por: ['prep', 'for, because of, by, through'], sobre: ['prep', 'on, about, over'], entre: ['prep', 'between, among'], durante: ['prep', 'during'],
  él: ['pron', 'he, him'], mí: ['pron', 'me (after a preposition)'], usted: ['pron', 'you (formal)'], ustedes: ['pron', 'you (plural)'], esto: ['pron', 'this'],
  nuestro: ['det', 'our'], tan: ['adv', 'so, as'], muy: ['adv', 'very'], mismo: ['adj', 'same'], ni: ['conj', 'nor, not even'], pues: ['conj', 'well, then'],
  sí: ['adv', 'yes'], ahora: ['adv', 'now'], donde: ['adv', 'where'], pronto: ['adv', 'soon'], incluso: ['adv', 'even, including'], siquiera: ['adv', 'even, at least'],
  acerca: ['adv', 'about (acerca de)'], solo: ['adj', 'only; alone'], vale: ['intj', 'okay'],
  don: ['noun', 'Mr (before a first name)'], san: ['adj', 'Saint'],
  // verbs
  sé: ['verb', 'I know; be!'], había: ['verb', 'there was, there were; had'], hace: ['verb', 'does, makes; ago (hace un año)'],
  venir: ['verb', 'to come'], llamar: ['verb', 'to call, to phone'], gustar: ['verb', 'to like (word for word: to please)'], encontrar: ['verb', 'to find, to meet'], dejar: ['verb', 'to leave, to let'],
  llevar: ['verb', 'to carry, to take, to wear'], quedar: ['verb', 'to stay, to be left; to arrange to meet'],
  // everyday words
  seguro: ['adj', 'sure, safe'], cierto: ['adj', 'true, certain'], listo: ['adj', 'ready; clever'], primero: ['adj', 'first'], mayor: ['adj', 'older, bigger'],
  extraño: ['adj', 'strange, odd'], vez: ['noun', 'time (una vez: once)'], veces: ['noun', 'times (a veces: sometimes)'], estado: ['noun', 'state, condition'],
  policía: ['noun', 'police, police officer'], señora: ['noun', 'lady, Mrs, madam'], chico: ['noun', 'boy'], chica: ['noun', 'girl'], tío: ['noun', 'uncle; guy'], tía: ['noun', 'aunt; woman'],
  novio: ['noun', 'boyfriend, groom'], novia: ['noun', 'girlfriend, bride'], caballero: ['noun', 'gentleman; knight'], enemigo: ['noun', 'enemy'], asesino: ['noun', 'murderer'],
  cuidado: ['noun', 'care; watch out!'], cuenta: ['noun', 'bill, account'], clase: ['noun', 'class'], juego: ['noun', 'game'], historia: ['noun', 'history, story'], tierra: ['noun', 'earth, land'],
  tienda: ['noun', 'shop, store; tent'], carrera: ['noun', 'race; degree; career'], partido: ['noun', 'match, game; political party'], sentido: ['noun', 'sense, meaning'],
  sueño: ['noun', 'dream; sleep'], piso: ['noun', 'floor; flat, apartment'], noticia: ['noun', 'piece of news'], papa: ['noun', 'potato; pope'], cerdo: ['noun', 'pig; pork'],
  dedo: ['noun', 'finger, toe'], bailarina: ['noun', 'dancer'], mierda: ['noun', 'shit'],
};

// Nouns that are one word with el and another with la, where the dictionary gives no gender to tell them by:
// { word: { m: meaning, f: meaning } }. (Most such nouns need no entry here: cura, cometa and frente have a
// gender on each entry.)
const BY_GENDER = { papa: { m: 'pope', f: 'potato' } };

// Forms that are also a rarer word of their own: "son" is nearly always "they are" and not a kind of
// music, "pasa" is not a raisin. They are read as the form, unless an
// article shows that a verb form is the other word (la llama: the flame; but las flores: still the plural of flor).
const FORMS_FIRST = new Set(('son era va van vaya ve he haya puede sabes pasa mira dije digo diga di deja venga llama toma escucha habla espera queda dan haz '
  + 'sale salga llegue toca cuesta gana juro bebe viste anda siga leo acabo pienso llegado dejado matado traído extraña '
  + 'mía tuya mala loca nueva vieja abierta blanca alta santa primera segunda partes flores damas huevos clases').split(' '));

/** Every dictionary entry spelled exactly like this, the most useful first. */
export function entriesOf(word) {
  const rows = openDb().prepare('SELECT * FROM ref.words WHERE word = ? ORDER BY id').all(word);
  const entries = rows.map((r) => ({ ...r, senses: JSON.parse(r.senses) })).sort((a, b) => weight(a) - weight(b) || a.id - b.id);
  if (!Object.hasOwn(SMALL_WORDS, word)) return entries;
  const [pos, gloss] = SMALL_WORDS[word];
  const same = entries.find((e) => e.pos === pos) ?? { id: 0, word, pos, gender: '', senses: [], etymology: '', rank: null };
  return [{ ...same, senses: [{ gloss, asWritten: true, vulgar: same.senses[0]?.vulgar }, ...same.senses] }, ...entries.filter((e) => e !== same)];
}

/**
 * Which dictionary words this is a form of: "fue" -> [{ lemma: 'ser', how: '…' }, { lemma: 'ir', … }]
 * A form that is also a command comes as the statement first: gusta is "he, she or it" far more often than "like!".
 */
export const formsOf = (word) => openDb().prepare(`
  SELECT f.lemma, f.how, MIN(COALESCE(w.rank, 99999)) AS rank FROM ref.forms f JOIN ref.words w ON w.word = f.lemma
  WHERE f.form = ? AND f.lemma != f.form GROUP BY f.lemma, f.how ORDER BY rank, f.lemma, f.how LIKE '%imperative%', f.how`).all(word);

const lemmaCache = new Map(); // the dictionary does not change while the app runs
/** All dictionary words a spelling can stand for, itself included if it is one. "cansado" -> cansado, cansar */
export function lemmasOf(word) {
  if (lemmaCache.has(word)) return lemmaCache.get(word);
  const out = new Set(formsOf(word).map((f) => f.lemma));
  if (openDb().prepare('SELECT 1 FROM ref.words WHERE word = ?').get(word)) out.add(word);
  lemmaCache.set(word, out);
  return out;
}

/** A meaning without its explanations: "dog (the species Canis familiaris (…))" -> "dog". A short bracket in the middle stays: "to know (a person), to meet". */
function withoutBrackets(gloss) {
  let out = '', depth = 0, start = 0, nested = false;
  for (let i = 0; i < gloss.length; i++) {
    if (gloss[i] === '(') { if (depth) nested = true; else { start = i; nested = false; } depth++; } else if (gloss[i] === ')' && depth) {
      depth--;
      const last = !gloss.slice(i + 1).replace(/[\s.]/g, '');
      if (!depth && !last && !nested && i - start < 30) out += gloss.slice(start, i + 1);
    } else if (!depth) out += gloss[i];
  }
  return out.replace(/\s+/g, ' ').replace(/ ([,;.])/g, '$1').trim();
}

/** The first current meaning of an entry, short enough for a card. One that is too long ends after a whole meaning if it can: "thus; so; there…" -> "thus; so". */
export function glossOf(entry, max = 60) {
  const { gloss = '', asWritten } = entry?.senses.find((s) => !s.old) || entry?.senses[0] || {};
  if (asWritten && gloss.length <= max) return gloss; // ours (SMALL_WORDS): nothing to tidy
  const cut = (withoutBrackets(gloss).replace(/[;,][^;,]*(female|male) equivalent.*$/, '').trim() || gloss).replace(/[;,.]$/, '');
  if (cut.length <= max) return cut;
  const whole = cut.slice(0, max + 1).replace(/[;,][^;,]*$/, '');
  return whole.length <= max && !/\([^)]*$/.test(whole) ? whole : shorten(cut, max);
}

/**
 * The best reading of one word: { word, lemma, how, pos, gender, gloss, rank } or null.
 * `how` says which form it is ("gerund"), or '' when the word is itself a dictionary word.
 * noun: read it as a noun if it can be one, as after an article: la mañana is the morning, not tomorrow.
 * gender: 'm' or 'f' when the article says which noun it is: el cura is the priest, la cura the cure.
 * itself: read it as the word spelled like this, even where the form is the usual reading (FORMS_FIRST).
 */
export function lookupWord(raw, { noun = false, itself = false, gender = '' } = {}) {
  const word = String(raw).normalize('NFC');
  // The noun among the entries of `w`: the one of the article's gender if there is one, else the first. "mf…" is
  // a noun of both genders (el policía, la policía).
  // el and un also stand before a feminine noun that starts with a stressed a (el agua, un ala), so there the
  // article says nothing and the first noun the dictionary lists is taken: el ala is the wing (feminine, before
  // the winger), and el haz the bundle (masculine, before the face).
  const nounOf = (entries, w) => {
    const genders = gender && !(gender === 'm' && takesEl(w)) ? [gender] : [];
    for (const g of genders) {
      if (BY_GENDER[w]?.[g]) return { ...entries.find((e) => e.pos === 'noun'), gender: g, senses: [{ gloss: BY_GENDER[w][g], asWritten: true }] };
      const found = entries.find((e) => e.pos === 'noun' && (e.gender.startsWith(g) || e.gender.startsWith('mf')));
      if (found) return found;
    }
    return entries.find((e) => e.pos === 'noun');
  };
  for (const w of new Set([word, word.toLowerCase()])) {
    const entries = entriesOf(w);
    const own = (noun && nounOf(entries, w)) || entries[0], form = formsOf(w)[0];
    // A spelling can be both. Its own entry wins unless that entry is a letter, a name or out of use.
    const formFirst = form && !itself && FORMS_FIRST.has(w) && !(noun && /indicative|subjunctive|imperative|participle/.test(form.how));
    if (own && !formFirst && (weight(own) < 2 || !form)) return { word: w, lemma: w, how: '', pos: own.pos, gender: own.gender, gloss: glossOf(own), rank: own.rank };
    if (form) {
      const of = entriesOf(form.lemma), e = (noun && gender && of[0].pos === 'noun' && nounOf(of, form.lemma)) || of[0]; // los curas: the priests
      return { word: w, lemma: form.lemma, how: form.how, pos: e.pos, gender: e.gender, gloss: glossOf(e), rank: e.rank };
    }
  }
  return null;
}

/** Does this noun take el and un though it is feminine? One that starts with a stressed a does: el agua, un ala. */
const takesEl = (noun) => /^h?[aá]/.test(noun) && stress(noun).index <= 0;

/** A noun with its article: ('gato', 'm') -> "el gato". A feminine noun starting with a stressed a takes el: el agua. */
export function putArticle(noun, gender, plural = false) {
  if (plural) return (gender === 'f' ? 'las ' : 'los ') + noun;
  return (gender === 'f' && !takesEl(noun) ? 'la ' : 'el ') + noun;
}

/**
 * The noun with its article, which is how a noun is best learned: "gato" -> "el gato", "mano" -> "la mano".
 * '' when the word is not a noun first of all.
 */
export function withArticle(word) {
  const w = lookupWord(word);
  if (!w || w.how || w.pos !== 'noun') return '';
  const [, gender, plural] = /^([mf])(-?p)?/.exec(w.gender) ?? [];
  return gender ? putArticle(w.word, gender, Boolean(plural)) : '';
}

/** The gender an article gives the noun after it: 'm', 'f', or '' when the word is not an article. */
const genderFrom = (article) => ({ el: 'm', un: 'm', los: 'm', unos: 'm', la: 'f', una: 'f', las: 'f', unas: 'f' })[String(article ?? '').toLowerCase()] ?? '';

/**
 * Offline English guess: the dictionary meaning of a word, else word by word.
 * A noun after an article is read as the noun of that gender: el cura is "priest" and la cura "cure", el cometa
 * "comet" and la cometa "kite".
 * Numbers and words with a digit in them are kept as written: "el 3D" is "the · 3D", not "the" and whatever D is.
 * At least one word must be known to the dictionary, or there is no guess ('').
 */
export function autoEnglish(text) {
  const key = cardKey(text), bare = bareWord(text);
  const tokens = tidySpanish(text).match(KEY_WORD) || []; // the words and numbers, as written
  const whole = lookupWord(key) || lookupWord(bare, { noun: bare !== key, gender: bare !== key ? genderFrom(tokens[0]) : '' });
  if (whole?.how) return { english: `${whole.gloss} (${whole.how} of ${whole.lemma})`, exact: false }; // casando: the meaning is that of casar
  if (whole) return { english: whole.gloss, exact: true };
  let known = 0; // how many of the words the dictionary knows
  const parts = tokens.map((t, i) => {
    if (/[\p{N}+#]/u.test(t)) return t; // "3D", "C++": kept as written
    // every other word in small letters: with its capital, "Sol" at the start of a phrase is a woman's name before it is the sun
    const gloss = (lookupWord(t.toLowerCase(), { noun: isArticle(tokens[i - 1]), gender: genderFrom(tokens[i - 1]) })?.gloss || '').split(/[;,:]/)[0].trim();
    if (gloss) known++;
    return gloss;
  }).filter(Boolean);
  // Numbers alone are no meaning: for "covid-19" the dictionary knows nothing, and "19" would be a card that says so.
  return { english: known ? parts.join(' · ') : '', exact: false };
}
