// Everyday words that differ between Spain and Latin America: coche there, carro or auto here.
//
// Chosen by hand, starting from the region labels in Wiktionary. The app teaches the Spanish of Spain;
// with "Show Latin American equivalents" on in Settings, these are shown next to your words.
// It is a guide, not a complete list: Latin America is some twenty countries, each with words of its
// own, so countries are named wherever one word does not serve for most of them.
import { formsOf, lemmasOf } from './dictionary.js';
import { wordsOf } from '../public/shared/spanish.js';

const MOST = 'most countries';

// Spain's word (or phrase): [the meaning that differs, { their word: where }, a warning if there is one]
const WORDS = {
  // getting around
  coche: ['car', { carro: MOST, auto: 'Argentina, Chile, Uruguay' }],
  conducir: ['to drive', { manejar: MOST }],
  'carné de conducir': ['driving licence', { 'licencia de conducir': MOST }],
  conductor: ['driver', { chofer: MOST }],
  chófer: ['driver', { chofer: `${MOST}, stressed on the last syllable` }],
  autobús: ['bus', { bus: MOST, camión: 'Mexico', colectivo: 'Argentina', guagua: 'Cuba, Puerto Rico, Dominican Republic', micro: 'Chile', ómnibus: 'Peru, Uruguay' }],
  metro: ['underground train', { subte: 'Argentina' }],
  billete: ['ticket', { boleto: MOST }],
  aparcar: ['to park', { estacionar: MOST, parquear: 'Colombia, Cuba, Central America' }],
  aparcamiento: ['car park', { estacionamiento: MOST, parqueadero: 'Colombia' }],
  maletero: ['boot (of a car)', { cajuela: 'Mexico', baúl: 'Argentina, Colombia, Uruguay' }],
  matrícula: ['number plate', { placa: MOST, patente: 'Argentina, Chile' }],
  neumático: ['tyre', { llanta: MOST }],
  gasolina: ['petrol', { nafta: 'Argentina, Paraguay, Uruguay', bencina: 'Chile' }],
  gasolinera: ['petrol station', { gasolinería: 'Mexico', bencinera: 'Chile', grifo: 'Peru', bomba: 'Colombia, Venezuela' }],
  atasco: ['traffic jam', { embotellamiento: MOST, trancón: 'Colombia', taco: 'Chile' }],
  acera: ['pavement', { banqueta: 'Mexico, Guatemala', vereda: 'Argentina, Chile, Peru, Uruguay', andén: 'Colombia' }],
  maleta: ['suitcase', { valija: 'Argentina, Uruguay' }],
  coger: ['to take, to catch', { tomar: MOST, agarrar: MOST }, 'In Mexico, Argentina and several other countries, coger is a vulgar word for having sex.'],
  // food and drink
  zumo: ['juice', { jugo: MOST }],
  patata: ['potato', { papa: MOST }],
  melocotón: ['peach', { durazno: MOST }],
  cacahuete: ['peanut', { maní: MOST, cacahuate: 'Mexico' }],
  plátano: ['banana', { banana: 'Argentina, Uruguay', banano: 'Colombia, Central America', cambur: 'Venezuela' }],
  aguacate: ['avocado', { palta: 'Argentina, Chile, Peru, Uruguay' }],
  fresa: ['strawberry', { frutilla: 'Argentina, Chile, Uruguay' }],
  piña: ['pineapple', { ananá: 'Argentina, Uruguay' }],
  tomate: ['tomato', { jitomate: 'Mexico' }],
  guisante: ['pea', { arveja: 'South America', chícharo: 'Mexico' }],
  alubia: ['bean', { frijol: 'Mexico, Central America, Colombia', poroto: 'Argentina, Chile, Uruguay', caraota: 'Venezuela' }],
  'judía verde': ['green bean', { ejote: 'Mexico, Guatemala', habichuela: 'Colombia', chaucha: 'Argentina, Uruguay', 'poroto verde': 'Chile' }],
  gamba: ['prawn', { camarón: MOST }],
  ternera: ['beef', { 'carne de res': 'Mexico, Central America, Colombia' }],
  cerdo: ['pig, pork', { puerco: 'Mexico', chancho: 'South America' }],
  pavo: ['turkey', { guajolote: 'Mexico' }],
  soja: ['soya', { soya: 'Mexico, Colombia, Chile' }],
  mantequilla: ['butter', { manteca: 'Argentina, Paraguay, Uruguay' }],
  nata: ['cream', { crema: MOST }],
  tarta: ['cake', { pastel: 'Mexico', torta: 'South America' }],
  bocadillo: ['sandwich', { sándwich: MOST, torta: 'Mexico' }],
  refresco: ['fizzy drink', { gaseosa: 'Argentina, Colombia, Peru', bebida: 'Chile' }],
  palomitas: ['popcorn', { pochoclo: 'Argentina', crispetas: 'Colombia', cabritas: 'Chile', canchita: 'Peru' }],
  pajita: ['drinking straw', { popote: 'Mexico', pitillo: 'Colombia, Venezuela', bombilla: 'Chile' }],
  beber: ['to drink', { tomar: MOST }],
  camarero: ['waiter', { mesero: 'Mexico, Central America, Colombia', mozo: 'Argentina, Peru, Uruguay', mesonero: 'Venezuela' }],
  // at home
  piso: ['flat', { departamento: 'Mexico, Argentina, Chile, Peru', apartamento: 'Colombia, Venezuela, Central America' }],
  salón: ['living room', { sala: MOST, living: 'Argentina, Chile, Uruguay' }],
  habitación: ['bedroom', { cuarto: MOST, recámara: 'Mexico' }],
  dormitorio: ['bedroom', { cuarto: MOST, recámara: 'Mexico' }],
  aseo: ['toilet', { baño: MOST }],
  frigorífico: ['fridge', { refrigerador: 'Mexico, Chile', heladera: 'Argentina, Paraguay, Uruguay', refrigeradora: 'Peru, Central America', nevera: 'Colombia, Venezuela' }],
  lavadora: ['washing machine', { lavarropas: 'Argentina, Paraguay, Uruguay' }],
  grifo: ['tap', { llave: 'Mexico, Chile', canilla: 'Argentina, Paraguay, Uruguay' }],
  bañera: ['bath', { tina: 'Mexico, Chile' }],
  ducha: ['shower', { regadera: 'Mexico' }],
  manta: ['blanket', { cobija: 'Mexico, Colombia, Venezuela', frazada: 'Argentina, Chile, Peru, Uruguay' }],
  bombilla: ['light bulb', { foco: 'Mexico, Ecuador, Peru', bombillo: 'Colombia, Venezuela', ampolleta: 'Chile' }],
  cerilla: ['match', { fósforo: MOST, cerillo: 'Mexico' }],
  mechero: ['lighter', { encendedor: MOST }],
  mando: ['remote control', { 'control remoto': MOST }],
  encender: ['to switch on', { prender: MOST }],
  tirar: ['to throw away', { botar: MOST }],
  alquilar: ['to rent', { rentar: 'Mexico', arrendar: 'Chile, Colombia' }],
  alquiler: ['rent', { renta: 'Mexico', arriendo: 'Chile, Colombia' }],
  ascensor: ['lift', { elevador: 'Mexico' }],
  piscina: ['swimming pool', { alberca: 'Mexico', pileta: 'Argentina, Paraguay, Uruguay' }],
  césped: ['lawn', { pasto: MOST }],
  // devices, study and work
  móvil: ['mobile phone', { celular: MOST }],
  ordenador: ['computer', { computadora: MOST, computador: 'Chile, Colombia' }],
  portátil: ['laptop', { laptop: MOST, notebook: 'Argentina, Chile' }],
  ratón: ['computer mouse', { mouse: MOST }],
  altavoz: ['loudspeaker', { parlante: 'South America', bocina: 'Mexico' }],
  bolígrafo: ['pen', { pluma: 'Mexico', birome: 'Argentina, Uruguay', lapicero: 'Peru, Central America', esfero: 'Colombia, Ecuador' }],
  rotulador: ['felt-tip pen', { marcador: MOST, plumón: 'Mexico, Chile' }],
  sello: ['stamp', { estampilla: 'South America', timbre: 'Mexico' }],
  deberes: ['homework', { tarea: MOST }],
  instituto: ['secondary school', { preparatoria: 'Mexico', liceo: 'Chile, Uruguay, Venezuela' }],
  suspender: ['to fail an exam', { reprobar: MOST }],
  paro: ['unemployment', { desempleo: MOST, cesantía: 'Chile' }],
  dependiente: ['shop assistant', { vendedor: MOST }],
  fontanero: ['plumber', { plomero: MOST, gasfitero: 'Ecuador, Peru' }],
  contable: ['accountant', { contador: MOST }],
  dinero: ['money', { plata: 'South America, in conversation' }],
  coste: ['cost', { costo: MOST }],
  escaparate: ['shop window', { aparador: 'Mexico', vidriera: 'Argentina, Uruguay', vitrina: 'Chile, Colombia' }],
  // clothes
  gafas: ['glasses', { lentes: MOST, anteojos: 'Argentina, Uruguay' }],
  chaqueta: ['jacket', { chamarra: 'Mexico', campera: 'Argentina, Uruguay', casaca: 'Peru' }],
  camiseta: ['T-shirt', { playera: 'Mexico', remera: 'Argentina, Paraguay, Uruguay', polera: 'Chile', franela: 'Venezuela' }],
  jersey: ['jumper', { suéter: MOST, chompa: 'Bolivia, Peru' }],
  falda: ['skirt', { pollera: 'Argentina, Paraguay, Uruguay' }],
  bañador: ['swimsuit', { 'traje de baño': MOST, malla: 'Argentina, Uruguay' }],
  zapatilla: ['trainer', { tenis: 'Mexico, Colombia' }],
  bolso: ['handbag', { cartera: MOST, bolsa: 'Mexico' }],
  pendiente: ['earring', { arete: MOST, aro: 'Argentina, Chile' }],
  chándal: ['tracksuit', { buzo: 'Chile, Peru', sudadera: 'Colombia', pants: 'Mexico' }],
  // people, feelings, free time
  vosotros: ['you (several people)', { ustedes: `everywhere, with the verb form of ellos` }],
  enfadado: ['angry', { enojado: MOST }],
  enfadar: ['to make angry', { enojar: MOST }],
  'echar de menos': ['to miss someone', { extrañar: MOST }],
  enhorabuena: ['congratulations', { felicitaciones: MOST, felicidades: 'Mexico' }],
  guay: ['cool', { chévere: 'Colombia, Peru, Venezuela', chido: 'Mexico', bacán: 'Chile, Peru', copado: 'Argentina' }],
  chaval: ['kid, lad', { chavo: 'Mexico', pibe: 'Argentina, Uruguay', chamo: 'Venezuela' }],
  baloncesto: ['basketball', { básquetbol: MOST, básquet: 'Argentina' }],
  portero: ['goalkeeper', { arquero: 'South America' }],
  cometa: ['kite', { papalote: 'Mexico', barrilete: 'Argentina', volantín: 'Chile' }],
  'tienda de campaña': ['tent', { carpa: 'South America', 'casa de campaña': 'Mexico' }],
  fiable: ['reliable', { confiable: MOST }],
};

// The other way round, for a card such as "el carro": what is it in Spain? Left out are words that Spain
// uses every day too, mostly with another meaning (camión: a lorry), where the answer would mislead.
const ALSO_IN_SPAIN = new Set(['bus', 'camión', 'micro', 'baúl', 'placa', 'patente', 'grifo', 'bomba', 'taco', 'andén', 'tomar', 'agarrar', 'banana',
  'puerco', 'manteca', 'crema', 'pastel', 'torta', 'sándwich', 'gaseosa', 'bebida', 'bombilla', 'pitillo', 'mozo', 'departamento', 'apartamento', 'sala', 'cuarto',
  'baño', 'refrigerador', 'nevera', 'llave', 'tina', 'foco', 'fósforo', 'encendedor', 'prender', 'botar', 'renta', 'arrendar', 'pasto', 'bocina', 'pluma',
  'marcador', 'timbre', 'tarea', 'desempleo', 'vendedor', 'contador', 'plata', 'aparador', 'vitrina', 'lentes', 'malla', 'tenis', 'bolsa', 'cartera', 'aro',
  'sudadera', 'pants', 'extrañar', 'felicidades', 'felicitaciones', 'arquero', 'carpa', 'habichuela', 'liceo', 'embotellamiento', 'ustedes', 'franela',
  'traje de baño', 'soya', 'laptop', 'guagua', 'bacán', 'control remoto', 'suéter', 'auto', 'mouse', 'costo', 'cabritas', 'estacionar']);

const FROM_AMERICA = new Map(); // their word -> [[Spain's word, meaning], …]
for (const [spain, [english, there]] of Object.entries(WORDS)) {
  for (const word of Object.keys(there)) {
    if (ALSO_IN_SPAIN.has(word)) continue;
    if (!FROM_AMERICA.has(word)) FROM_AMERICA.set(word, []);
    FROM_AMERICA.get(word).push([spain, english]);
  }
}
const KEYS = [...Object.keys(WORDS), ...FROM_AMERICA.keys()].map((key) => [key, key.split(' ')])
  .sort((a, b) => b[1].length - a[1].length); // phrases first: "carné de conducir" before "conducir"

// Words of the lists above in another meaning, which is the same everywhere. What is matched is the text in
// lower case without punctuation or numbers, so "5 metros" is just "metros".
const SAME_EVERYWHERE = {
  metro: /(?<!\p{L})(?:un|medio|por) metro(?!\p{L})|metro (?:cuadrado|cúbico|y medio)|(?<!\p{L})metros(?!\p{L})/u, // the length
  papa: /(?<!\p{L})(?:el|al|del|un|los) papas?(?!\p{L})/u,        // the Pope; the potato is la papa
  cometa: /(?<!\p{L})(?:el|al|del|un|los|unos) cometas?(?!\p{L})/u, // a comet; the kite is la cometa
  paro: /paro card[ií]aco/u,
  matrícula: /matrículas? de honor/u,
  mando: /(?<!\p{L})al mando(?!\p{L})/u,                            // in command
  tirar: /(?<!\p{L})t[ií]r\p{L}* del?(?!\p{L})/u,                   // tirar de: to pull
  suspender: /(?:partido|vuelo|clase|concierto|viaje)s? suspend/u,
};
// Nouns of the lists that are everyday adjectives too: estoy pendiente de ti.
const ADJECTIVES_TOO = new Set(['pendiente', 'pendientes', 'portátil', 'portátiles', 'móvil', 'móviles']);
const BEFORE_VERB = new Set(('yo tú él ella usted nosotros nosotras vosotros vosotras ellos ellas ustedes no me te se nos os lo le les '
  + 'que si cuando ya siempre nunca también hoy ahora aquí').split(' '));
const AFTER_NOUN = new Set(['de', 'del', 'en', 'y', 'con', 'para', 'sin']);
const isVerb = (key) => /(?:[aeií]r|^echar de menos)$/.test(key) && formsOf(key).every((f) => f.lemma !== key);
/**
 * Is the word at place `i` really the noun `key`? Some nouns are spelled like a form of a verb: paro is unemployment,
 * but yo paro is "I stop". The word before it usually tells; at the start of a text, the word after it does.
 */
function asNoun(raw, i, key) {
  if (raw.length === 1 || isVerb(key)) return true;
  if (ADJECTIVES_TOO.has(raw[i])) return !(i && (lemmasOf(raw[i - 1]).has('estar') || lemmasOf(raw[i - 1]).has('ser')));
  if (!formsOf(raw[i]).some((f) => f.lemma !== key && /indicative|subjunctive|imperative/.test(f.how))) return true;
  return i ? !BEFORE_VERB.has(raw[i - 1]) : AFTER_NOUN.has(raw[1]);
}

/**
 * The words in `text` that are different on the other side of the Atlantic, in any form (coches, aparqué):
 * [{ word, english, place, others: [{ word, where }], warning }]. `place` says where the others are used.
 */
export function equivalents(text) {
  const raw = wordsOf(text), whole = raw.join(' ');
  const words = raw.map((w) => new Set([w, ...lemmasOf(w)]));
  const out = [], used = new Set();
  for (const [key, parts] of KEYS) {
    if (Object.hasOwn(SAME_EVERYWHERE, key) && SAME_EVERYWHERE[key].test(whole)) continue;
    const at = words.findIndex((_, i) => parts.every((p, j) => words[i + j]?.has(p) && !used.has(i + j)) && (parts.length > 1 || asNoun(raw, i, key)));
    if (at < 0) continue;
    parts.forEach((_, j) => used.add(at + j));
    if (Object.hasOwn(WORDS, key)) {
      const [english, there, warning = ''] = WORDS[key];
      out.push({ at, word: key, english, place: 'Latin America', others: Object.entries(there).map(([word, where]) => ({ word, where })), warning });
    } else {
      const found = FROM_AMERICA.get(key);
      out.push({ at, word: key, english: found[0][1], place: 'Spain', others: found.map(([word]) => ({ word, where: '' })), warning: '' });
    }
  }
  return out.sort((a, b) => a.at - b.at).map(({ at, ...item }) => item);
}
