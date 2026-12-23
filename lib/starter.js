// A small example deck offered to first-time users, so there is something to review straight away.
// It is chosen to show the app off: the days share an origin, hombre / hambre, cansado / casado and
// semana / mañana are lookalikes, and the words cover every kind of stress.
import { openDb } from './db.js';
import { createNote } from './notes.js';

// Some examples carry tags and some do not, on purpose: a new user sees what tags look like
// and still has untagged cards to practise tagging on.
export const STARTER = [
  ['hola', 'hello', ['greetings']],
  ['gracias', 'thank you; thanks', ['greetings']],
  ['¿Qué tal?', "How's it going?", ['greetings']],
  ['el lunes', 'Monday', ['days']],
  ['el martes', 'Tuesday', ['days']],
  ['el miércoles', 'Wednesday', ['days']],
  ['la semana', 'week'],
  ['la mañana', 'morning'],
  ['el hombre', 'man'],
  ['el hambre', 'hunger'],
  ['cansado', 'tired', ['adjectives']],
  ['casado', 'married', ['adjectives']],
  ['hablar', 'to speak; to talk', ['verbs']],
  ['tener', 'to have', ['verbs']],
  ['el teléfono', 'telephone; phone'],
  ['la canción', 'song'],
  ['Tengo hambre', "I'm hungry"],
  ['Estoy aprendiendo español', "I'm learning Spanish"],
];

/** Adds the example cards. Cards that already exist are skipped, so calling it twice is harmless. */
export function addStarterDeck(db = openDb()) {
  let added = 0;
  for (const [spanish, english, tags = []] of STARTER) {
    try { createNote({ spanish, english, tags, source: 'starter' }, db); added++; }
    catch (e) { if (e.status !== 409) throw e; }
  }
  return { added };
}
