// "How this sentence works": what each word is doing in a sentence, and the patterns it is built
// from. The breakdown tree answers "what is this piece?" from the dictionary, one word at a time.
// That cannot say why it is "me gusta" and not "yo gusto"; this file is for those questions.
//
// Two sources, as everywhere else in the app:
//   the AI      reads the whole sentence: one line per word on its job here, and a few patterns.
//               The answer is kept in ai_cache, so each sentence is asked about once.
//   offline     the table of common patterns below. Each has a test that looks at the words and
//               their forms. When unsure a test says no: a missing note is better than a wrong one.
import { openDb } from './db.js';
import { entriesOf, formsOf } from './dictionary.js';
import { explainSentence, rolesFit } from './prompts.js';
import { freshFor, undoOf } from './ai.js';
import { httpError } from './errors.js';
import { opinionsFor } from './opinions.js';
import { cardKey, hasWord, WORD } from '../public/shared/spanish.js';

// ---------- reading a sentence ----------
/** One word as the tests below see it: `forms` holds every dictionary word it can be a form of, and which form. */
function read(shown) {
  const text = shown.toLowerCase(), forms = formsOf(text);
  const entries = entriesOf(text);
  if (entries.some((e) => e.pos === 'verb') && /[aeiíu]r$/.test(text)) forms.push({ lemma: text, how: 'infinitive' });
  return { shown, text, forms, entries };
}
const set = (words) => new Set(words.split(' '));
const isForm = (w, how, lemmas = null) => Boolean(w?.forms.some((f) => how.test(f.how) && (!lemmas || lemmas.has(f.lemma))));
const FINITE = /indicative|subjunctive|conditional/, SUBJUNCTIVE = /subjunctive/, THIRD = /third-person (singular|plural)|first\/third-person/;
const isVerb = (w, lemmas = null) => isForm(w, FINITE, lemmas);
const isInfinitive = (w) => isForm(w, /^infinitive/);
const isGerund = (w) => isForm(w, /^gerund/);
const isParticiple = (w) => isForm(w, /participle/) || /^(hecho|dicho|visto|puesto|escrito|abierto|roto|vuelto|muerto|sido|ido)$/.test(w?.text ?? '');
/** Subjunctive and nothing else, read as its commonest verb: vengas is from venir, though vengar has it too. */
const isSubjunctive = (w, how = SUBJUNCTIVE) => {
  const main = w?.forms.filter((f) => f.lemma === w.forms[0].lemma) ?? [];
  return main.some((f) => how.test(f.how)) && !main.some((f) => /indicative/.test(f.how));
};
const PRESENT_SUBJ = /present subjunctive/, PAST_SUBJ = /imperfect subjunctive/;
const TO_WHOM = set('me te le nos os les'), OBJECT = set('me te lo la le nos os los las les'), REFLEXIVE = set('me te se nos os');
const PLEASE = set('gustar encantar interesar doler molestar faltar importar apetecer sobrar preocupar fascinar aburrir');
const BY_ACCIDENT = set('olvidar caer perder romper acabar quemar escapar morir ocurrir estropear parar pasar ir');
const FEELINGS = set('hambre sed sueño frío calor prisa miedo razón suerte ganas cuidado vergüenza celos');
const TIME = set('segundo segundos minuto minutos hora horas día días semana semanas mes meses año años tiempo rato');
const PEOPLE = /^(mi|mis|tu|tus|su|sus|nuestro|nuestra|vuestro|vuestra|alguien|nadie|quien|quién)$/;
const SEES_PEOPLE = set('ver conocer querer buscar llamar ayudar esperar visitar invitar escuchar mirar encontrar amar odiar entender acompañar');

// Each test receives the words and a position, and says whether the pattern starts there.
// The order is the order of importance: only the first few that fit are shown.
const at = (w, i, word) => w[i]?.text === word;
/** The first position after `i`, at most `far` words on, where `ok` holds; -1 if there is none. */
const ahead = (w, i, far, ok) => { for (let j = i + 1; j <= i + far && j < w.length; j++) if (ok(w[j], j)) return j; return -1; };
const verbThen = (lemmas, middle, ok) => (w, i) => isForm(w[i], /./, set(lemmas)) && at(w, i + 1, middle) && ok(w[i + 2]);

const PATTERNS = [
  ['echar de menos a + person', 'A fixed expression, “to miss someone”. Its words do not add up to that meaning, so learn it whole.',
    (w, i) => w[i].forms.some((f) => f.lemma === 'echar') && at(w, i + 1, 'de') && at(w, i + 2, 'menos')],
  ['me, te, le… + caer + bien / mal', 'How someone strikes you: “me cae bien” is “I like him or her”, literally “falls well to me”. The person you like is the subject.',
    (w, i) => TO_WHOM.has(w[i].text) && isForm(w[i + 1], THIRD, set('caer')) && /^(bien|mal|fatal|genial)$/.test(w[i + 2]?.text ?? '')],
  ['me, te, le… + gusta / gustan + thing', 'Turned round from English: the thing is the subject and it “pleases” you. So the verb agrees with the thing (gusta el café, gustan los gatos), and me, te, le say to whom. Encantar, doler, interesar and faltar work the same way.',
    (w, i) => TO_WHOM.has(w[i].text) && isForm(w[i + 1], THIRD, PLEASE)],
  ['se + me, te, le… + verb', 'For something that happens to you without meaning to: “se me ha olvidado” is “it slipped my mind”. The thing is the subject; me, te, le say who is affected.',
    (w, i) => at(w, i, 'se') && TO_WHOM.has(w[i + 1]?.text) && ahead(w, i + 1, 2, (x) => (isForm(x, THIRD, BY_ACCIDENT) || isForm(x, /participle/, BY_ACCIDENT))) > 0],
  ['se + lo, la, los, las', 'Here se simply means le or les (to him, to her, to them). Spanish does not say “le lo”, so le turns into se.',
    (w, i) => at(w, i, 'se') && /^(lo|la|los|las)$/.test(w[i + 1]?.text ?? '') && (isVerb(w[i + 2]) || isSubjunctive(w[i + 2]))],
  ['si + past subjunctive, … conditional', 'An imagined situation: “si tuviera dinero, viajaría” is “if I had money, I would travel”. In standard Spanish the conditional goes in the other half, not after si.',
    (w, i) => at(w, i, 'si') && ahead(w, i, 4, (x) => isSubjunctive(x, PAST_SUBJ)) > 0],
  ['cuando + subjunctive', 'After cuando, something that has not happened yet goes in the subjunctive: “cuando llegues” is “when you arrive” (later on). For habits and the past, the ordinary forms are used.',
    (w, i) => at(w, i, 'cuando') && ahead(w, i, 4, (x) => isSubjunctive(x, PRESENT_SUBJ)) > 0],
  ['ojalá + subjunctive', '“I hope” or “if only”. It is always followed by the subjunctive, because it is a wish and not a fact.',
    (w, i) => at(w, i, 'ojalá') && ahead(w, i, 5, (x) => isSubjunctive(x)) > 0],
  ['para que + subjunctive', '“So that”. What you want to happen is not a fact yet, so the verb is in the subjunctive.',
    (w, i) => at(w, i, 'para') && at(w, i + 1, 'que') && ahead(w, i + 1, 4, (x) => isSubjunctive(x)) > 0],
  ['… que + subjunctive', 'The first half is a wish, a feeling, a doubt or a judgement about the second half, so the verb after que is in the subjunctive: “quiero que vengas” is “I want you to come”.',
    (w, i) => i > 0 && at(w, i, 'que') && !/^(para|lo|más|menos)$/.test(w[i - 1].text) && ahead(w, i, 4, (x) => isSubjunctive(x)) > 0],
  ['que + subjunctive, on its own', 'A wish for someone, with “I hope” left out: “que tengas un buen día” is “have a nice day”.',
    (w, i) => i === 0 && at(w, i, 'que') && ahead(w, i, 3, (x) => isSubjunctive(x, PRESENT_SUBJ)) > 0],
  ['no + subjunctive', 'This is how you tell someone not to do something: “habla” (speak), but “no hables” (don’t speak). Pronouns go before the verb.',
    (w, i) => i === 0 && at(w, i, 'no') && ahead(w, i, 3, (x, j) => isSubjunctive(x, PRESENT_SUBJ) && w.slice(i + 1, j).every((y) => OBJECT.has(y.text) || y.text === 'se')) > 0],
  ['llevar + time + -ando / -iendo', 'How long something has been going on: “llevo dos años viviendo aquí” is “I have been living here for two years”. The verb is in the present, because it is still true.',
    (w, i) => isVerb(w[i], set('llevar')) && ahead(w, i, 4, (x) => TIME.has(x.text)) > 0 && ahead(w, i, 7, isGerund) > 0],
  ['hace + time', 'Counts back from now: “hace dos años” is “two years ago”. With que, or as desde hace, it is “for two years”, and the verb is in the present if it is still going on.',
    (w, i) => at(w, i, 'hace') && ((ahead(w, i, 3, (x) => TIME.has(x.text)) > 0 && !/^(buen|mal)$/.test(w[i + 1].text))
      || (TIME.has(w[i - 1]?.text) && at(w, i + 1, 'que')))],
  ['hace + weather', 'Weather uses hacer, “to make”: hace frío, hace calor, hace sol. English says “it is”.',
    (w, i) => isForm(w[i], THIRD, set('hacer')) && ahead(w, i, 2, (x) => /^(frío|calor|sol|viento|fresco|tiempo)$/.test(x.text)) > 0 && ahead(w, i, 2, (x) => /^(que|un|una|dos|tres)$/.test(x.text)) < 0],
  ['tener que + infinitive', '“To have to”. The que has no meaning of its own here; it belongs to tener que.', verbThen('tener', 'que', isInfinitive)],
  ['hay que + infinitive', '“One has to”, “you need to”: a need that applies to anyone, without saying who.', (w, i) => at(w, i, 'hay') && at(w, i + 1, 'que') && isInfinitive(w[i + 2])],
  ['tener + hambre, frío, 20 años…', 'Spanish “has” many things that English “is”: tener hambre (to be hungry), tener razón (to be right), tener 20 años (to be 20).',
    (w, i) => isForm(w[i], /./, set('tener')) && (ahead(w, i, 2, (x) => FEELINGS.has(x.text)) > 0 || ahead(w, i, 3, (x) => /^años?$/.test(x.text)) > 0)],
  ['acabar de + infinitive', '“To have just done”: “acabo de llegar” is “I have just arrived”. The verb acabar is in the present.', verbThen('acabar', 'de', isInfinitive)],
  ['volver a + infinitive', '“To do again”: “volver a empezar” is “to start again”.', verbThen('volver', 'a', isInfinitive)],
  ['dejar de + infinitive', '“To stop doing”: “dejar de fumar” is “to give up smoking”.', verbThen('dejar', 'de', isInfinitive)],
  ['ir a + infinitive', 'What is going to happen, as in English: “voy a comer” is “I am going to eat”. Do not leave out the a.', verbThen('ir', 'a', isInfinitive)],
  ['soler + infinitive', '“To usually do”: “suelo comer a las dos” is “I usually have lunch at two”. English uses an adverb, Spanish a verb.',
    (w, i) => isVerb(w[i], set('soler')) && isInfinitive(w[i + 1])],
  ['seguir + -ando / -iendo', '“To still be doing” or “to keep doing”: “sigo trabajando” is “I am still working”.', (w, i) => isVerb(w[i], set('seguir')) && isGerund(w[i + 1])],
  ['estar + -ando / -iendo', 'In the middle of doing: “estoy comiendo” is “I am eating” right now. For habits, and for plans, Spanish uses the plain present instead.',
    (w, i) => isVerb(w[i], set('estar')) && isGerund(w[i + 1])],
  ['haber + -ado / -ido', '“To have done”. Haber is only a helper here (tener is “to have” something). The second word never changes its ending, and nothing goes between the two.',
    (w, i) => isVerb(w[i], set('haber')) && isParticiple(w[i + 1])],
  ['al + infinitive', '“On doing”, “when doing”: “al llegar” is “on arriving”.', (w, i) => at(w, i, 'al') && isInfinitive(w[i + 1]) && !w[i + 1].entries.some((e) => e.pos === 'noun')],
  ['no + verb + nada, nadie, nunca…', 'Two negatives do not cancel out in Spanish. If nada, nadie, nunca or ninguno comes after the verb, no has to stand before it.',
    (w, i) => at(w, i, 'no') && ahead(w, i, 6, (x) => /^(nada|nadie|nunca|ningún|ninguno|ninguna|tampoco|jamás)$/.test(x.text)) > 0],
  ['lo que + verb', '“What”, in the sense of “the thing that”: “lo que quiero” is “what I want”. Qué is for questions.', (w, i) => at(w, i, 'lo') && at(w, i + 1, 'que')],
  ['más / menos … que', 'Comparing: “más alto que yo” is “taller than me”.', (w, i) => /^(más|menos)$/.test(w[i].text) && !at(w, i + 1, 'que') && ahead(w, i, 3, (x) => x.text === 'que') > 0],
  ['tan … como', '“As … as”: “tan alto como yo” is “as tall as me”.', (w, i) => at(w, i, 'tan') && ahead(w, i, 3, (x) => x.text === 'como') > 0],
  ['verb + a + person', 'When the object of the verb is a person, Spanish puts a before it: “veo a mi hermana”. It has no translation in English.',
    (w, i) => isVerb(w[i], SEES_PEOPLE) && at(w, i + 1, 'a') && Boolean(w[i + 2]) && !isInfinitive(w[i + 2]) && (PEOPLE.test(w[i + 2].text) || /^\p{Lu}/u.test(w[i + 2].shown))],
  ['me, te, se… + verb', 'The person does it to, or for, themselves: me llamo, te levantas. The dictionary lists such verbs with -se (llamarse, levantarse), and the pronoun changes with the person. Between several people it can also mean “each other”: nos vemos.',
    (w, i) => (at(w, i, 'me') && isForm(w[i + 1], /first-person singular/)) || (at(w, i, 'te') && isForm(w[i + 1], /second-person singular (present|preterite|imperfect|future|conditional)/))
      || (at(w, i, 'nos') && isForm(w[i + 1], /first-person plural/)) || (at(w, i, 'os') && isForm(w[i + 1], /second-person plural (present|preterite|imperfect|future|conditional)/))],
  ['se + verb', 'Either people do it to themselves (se levanta, he or she gets up), or nobody in particular does it (se habla español, Spanish is spoken). Which one depends on the rest of the sentence.',
    (w, i) => at(w, i, 'se') && isForm(w[i + 1], THIRD)],
  ['pronoun + verb', 'Me, te, lo, la, le and the like go before the verb, not after it as in English: “lo veo” is “I see it”.',
    (w, i) => /^(me|te|lo|le|nos|os|les)$/.test(w[i].text) && (isVerb(w[i + 1]) || (OBJECT.has(w[i + 1]?.text) && isVerb(w[i + 2])))],
  ['verb + pronoun, in one word', 'After an infinitive, a command or an -ando / -iendo form, pronouns are joined to the end: irme, llámame, diciéndolo.',
    (w, i) => /(me|te|se|lo|la|le|nos|os|los|las|les)$/.test(w[i].text) && w[i].text.length > 3 && !w[i].entries.length && isForm(w[i], /^(infinitive|gerund)|imperative/) && !isVerb(w[i])],
];
const MOST = 3; // more than this is a lecture

/** The patterns of the table that a list of words fits, the most important first. */
export function offlinePatterns(words) {
  const w = words.map(read), out = [], used = new Set();
  for (const [pattern, note, fits] of PATTERNS) {
    const i = w.findIndex((_, j) => fits(w, j));
    // one note per place: "me gusta" is already explained and does not also need "pronoun + verb"
    if (i < 0 || used.has(i)) continue;
    used.add(i);
    if (OBJECT.has(w[i].text) || w[i].text === 'se') for (let j = i + 1; OBJECT.has(w[j]?.text); j++) used.add(j); // nor does the me of "se me ha…"
    out.push({ pattern, note });
    if (out.length === MOST) break;
  }
  return out;
}

/**
 * The notes for a piece of Spanish text:
 *   { words: [{ text, role }], patterns: [{ pattern, note }], reuse: [{ spanish, english, noteId }],
 *     source: 'ai' | 'dictionary' | 'none' }
 * `reuse` is from the AI too: two new sentences built on the same pattern, to try it yourself. Each
 * can be added as a card from the page; `noteId` is set when it is one already.
 * `words` has one entry per word of the breakdown tree, in the same order, and is filled only by
 * the AI. A single word, with or without its article, is not a sentence: it gets source 'none'.
 * `ai`: false skips the AI. 'saved' gives its explanation only if one is saved, and never sends a
 * request; the page asks that way first, so it has something to show at once and at no cost. true asks.
 * `rewrite`: the explanation you have now, as text, when you asked for another one. The AI is asked
 * again, told what you have and what you said of it, and its new answer replaces the saved one.
 */
export async function sentenceNotes(rawText, { ai = true, ask = explainSentence, db = openDb(), rewrite = '', again = false } = {}) {
  const text = String(rawText ?? '').normalize('NFC').trim();
  if (!hasWord(text)) throw httpError(400, 'Nothing to explain.');
  const words = text.match(WORD) || [];
  if (words.length < 2 || (words.length === 2 && /^(el|la|los|las|un|una|unos|unas)$/i.test(words[0]))) return { words: [], patterns: [], reuse: [], source: 'none' };
  const offline = { words: [], patterns: offlinePatterns(words), reuse: [], source: 'dictionary' };
  if (!ai) return offline;
  // If this is one of your cards, its meaning tells the AI how you understand the sentence.
  const card = db.prepare('SELECT spanish, english FROM notes').all().find((n) => cardKey(n.spanish) === cardKey(text));
  const res = await ask({ sentence: text, english: card?.english || '', words },
    { extra: opinionsFor('sentence', { rewrite }, db), fresh: freshFor(rewrite, again), savedOnly: ai === 'saved' });
  if (res.unasked) return offline; // nothing went wrong: the AI was simply not asked
  if (!res.ok) return { ...offline, aiError: res.reason };
  // One role per word, in order; if the AI split the sentence differently, the roles cannot be
  // matched to the tree, so only its patterns are used.
  const roles = res.data.words;
  const aligned = rolesFit(roles, words);
  const cards = new Map(db.prepare('SELECT id, spanish FROM notes').all().map((n) => [cardKey(n.spanish), n.id]));
  const reuse = (res.data.reuse || []) // absent in an answer saved before sentences to try existed
    .map((e) => ({ spanish: String(e.spanish ?? '').normalize('NFC').trim(), english: String(e.english ?? '').trim() }))
    .filter((e) => hasWord(e.spanish) && e.english).slice(0, 3)
    .map((e) => ({ ...e, noteId: cards.get(cardKey(e.spanish)) ?? null }));
  return {
    reuse,
    words: aligned ? roles.map((r) => ({ text: r.text, role: r.role.trim() })) : [],
    patterns: res.data.patterns.map((p) => ({ pattern: p.pattern.trim(), note: p.note.trim() })).filter((p) => p.pattern && p.note),
    source: 'ai', ...undoOf(res),
  };
}
