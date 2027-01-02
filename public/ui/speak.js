// Saying Spanish out loud. The server makes the sound with the Mac's own voice (lib/speech.js) and
// this file plays it. Where the server cannot, the browser's Spanish voice is used instead.
// Both work offline and cost nothing.
//
// Every sound in the app goes through speak().
import { h } from './dom.js';
import { problem } from './common.js';
import { NO_VOICE } from '../shared/messages.js';

const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
const Sound = globalThis.AudioContext;
synth?.getVoices(); // some browsers only start loading their voices when first asked

/** False in the rare browser that cannot make sound; the play buttons are then left out. */
export const canSpeak = () => Boolean(Sound || synth);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- the Mac's voice, through the server ----------
const sounds = new Map(); // what was asked for -> a promise of the sound file, or of null if there is none
const KEEP = 60;

/** Starts making the sound for `text`, which takes the Mac about a second, so that speak() can play it at once. */
export function prepare(text, { slow = false } = {}) {
  if (!Sound || !text) return Promise.resolve(null);
  const key = [slow, text].join('|');
  if (!sounds.has(key)) {
    const sound = fetch('/api/speech?' + new URLSearchParams({ text, slow: slow ? '1' : '' }))
      .then((res) => (res.ok ? res.arrayBuffer() : null), () => null);
    sounds.set(key, sound);
    sound.then((data) => { if (!data) sounds.delete(key); }); // a failure is tried again next time
    if (sounds.size > KEEP) sounds.delete(sounds.keys().next().value); // the oldest
  }
  return sounds.get(key);
}

let context, playing = null;
let turn = 0; // goes up with every speak() and hush(), so that a sound that arrives late is not played

/**
 * Says `text` in the Spanish of Spain, cutting off anything still being said. Resolves with whether there was sound.
 *   auto   true when the app speaks by itself, not because you pressed something. If this computer has no voice,
 *          you are then told once, not at every card; a button you press always says so.
 * A browser refuses to make sound on a page you have not clicked or typed on yet; in that case
 * nothing happens, and the play button works as soon as you press it.
 */
export async function speak(text, { slow = false, auto = false } = {}) {
  if (!text) return false;
  hush();
  return say(text, slow, turn, auto);
}

/** Says several pieces one after the other (the lines of a text), until the last one or until something else is said or hushed. */
export async function speakAll(texts) {
  hush();
  const mine = turn;
  for (const [i, text] of texts.entries()) {
    const said = say(text, false, mine);
    prepare(texts[i + 1]); // made while this one is being said, so that there is no gap
    if (!await said || mine !== turn) return;
  }
}

/** Says one piece as part of turn `mine`. Resolves when it has been said: true, or false when there was no sound. */
async function say(text, slow, mine, auto = false) {
  let allowed = null;
  if (Sound) {
    context ??= new Sound();
    allowed = context.resume().catch(() => {}); // before any waiting: it only counts as part of your click if asked for now
  }
  const data = await prepare(text, { slow });
  if (mine !== turn) return false;
  if (!data) return browserSpeak(text, slow, mine, auto);
  const buffer = await context.decodeAudioData(data.slice(0)); // a copy, because decoding uses up what it is given
  await Promise.race([allowed, wait(500)]);
  if (mine !== turn || context.state !== 'running') return false;
  playing = context.createBufferSource();
  playing.buffer = buffer;
  playing.connect(context.destination);
  const ended = new Promise((resolve) => { playing.onended = () => resolve(true); }); // also called when hush() stops it
  playing.start();
  return ended;
}

/** Stops whatever is being said (when leaving a page, say). */
export function hush() {
  turn++;
  playing?.stop();
  playing = null;
  synth?.cancel();
}

// ---------- the browser's voice, where the server has none ----------
// Best first. The others a computer lists are often joke voices.
const PREFERRED = [/m[oó]nica|jorge|paulina|juan/i, /google/i, /elvira|dalia|helena|sabina/i, /./];
function bestVoice(lang) {
  const spanish = synth.getVoices().filter((v) => /^es\b/i.test(v.lang.replace('_', '-')));
  const local = spanish.filter((v) => v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase());
  for (const voices of [local, spanish]) {
    for (const name of PREFERRED) {
      const voice = voices.find((v) => name.test(v.name));
      if (voice) return voice;
    }
  }
  return null;
}

let told = false; // you know that there is no voice, until the page is loaded again
async function browserSpeak(text, slow, mine, auto) {
  if (!synth) return false;
  for (let i = 0; i < 10 && !synth.getVoices().length; i++) await wait(100); // the list can arrive late
  if (mine !== turn) return false;
  const voice = bestVoice('es-ES');
  // better silent than Spanish read by an English voice
  if (!voice) {
    if (!auto || !told) problem(NO_VOICE);
    told = true;
    return false;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = slow ? 0.55 : 0.9; // a little under normal speed: easier to hear where the stress falls
  const ended = new Promise((resolve) => { utterance.onend = utterance.onerror = () => resolve(true); });
  synth.speak(utterance);
  return ended;
}

/**
 * A small play button for `text`. Shift-click says it slowly. `shortcut` draws a key next to it.
 * Returns null where sound is unavailable, which h() and fill() skip.
 */
export function speakButton(text, { label = '', shortcut = '', cls = '' } = {}) {
  if (!canSpeak()) return null;
  return h('button', {
    type: 'button', class: `btn quiet speak ${cls}`, title: 'Hear it (shift-click: slowly)', 'aria-label': 'Hear it',
    onclick: (e) => { e.stopPropagation(); speak(text, { slow: e.shiftKey }); },
  }, '🔊', label ? ' ' + label : '', shortcut ? h('kbd', {}, shortcut) : null);
}
