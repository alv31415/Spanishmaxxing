// The Settings page. Each control saves as soon as it changes; only the API key has a Save button.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { es, session, toast } from '../ui/common.js';
import { speakButton } from '../ui/speak.js';
import { DRILLS } from '../shared/verbs.js';
import { STRESS_KINDS, STRESS_NAMES } from '../shared/spanish.js';
import { DEPTHS } from '../shared/tree-depth.js';

const DIRECTIONS = [['both', 'Both directions'], ['es2en', 'Spanish → English only'], ['en2es', 'English → Spanish only']];
const RETENTION = [[0.85, '85% — fewer reviews'], [0.9, '90% — balanced'], [0.95, '95% — more reviews']];
const ACCENTS = [['es-ES', 'Spain (with vosotros)'], ['es-MX', 'Latin America (without vosotros)']];
const STRESS_SAMPLES = { aguda: 'canción', llana: 'semana', esdrujula: 'miércoles', sobresdrujula: 'dígamelo' };

export async function settingsView(ctx) {
  const s = session.settings; // fresh: route() reloads it on every navigation

  /** Saves one or more settings. The server validates them and replies with all settings as stored. */
  async function save(patch) {
    session.settings = await api('PUT', '/settings', patch);
    toast('Saved');
  }

  const keyBox = h('input', { id: 'apikey', class: 'grow', type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'sk-ant-…' });
  /** Saves (or, with '', removes) the API key and redraws the page to show the result. */
  async function saveKey(key) {
    try {
      Object.assign(session, await api('PUT', '/key', { key }));
    } catch (e) {
      return toast(e.message); // not shaped like a key: say so and leave things as they were
    }
    toast(key ? 'Key saved' : 'Key removed');
    settingsView(ctx);
  }
  const savePasted = () => (keyBox.value.trim() ? saveKey(keyBox.value) : toast('Paste a key first'));

  const options = (pairs, current) => pairs.map(([value, label]) => h('option', { value, selected: current === value }, label));
  const checkbox = (key, label) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: s[key], onchange: (e) => save({ [key]: e.target.checked }) }),
    label);
  // keep what was typed inside 0-500 whole cards, the range the server accepts
  const saveNewPerDay = (e) => save({ newPerDay: Math.min(500, Math.max(0, Math.round(Number(e.target.value)) || 0)) });

  function toggleDrill(key, box) {
    const drills = Object.keys(DRILLS).filter((d) => (d === key ? box.checked : session.settings.drills.includes(d)));
    if (!drills.length) { box.checked = true; toast('Keep at least one'); return; }
    save({ drills });
  }

  fill(ctx.page,
    h('h1', {}, 'Settings'),
    h('label', {}, 'New cards per day'),
    h('input', { type: 'number', min: 0, max: 500, value: s.newPerDay, onchange: saveNewPerDay }),
    h('label', {}, 'Directions to study'),
    h('select', { onchange: (e) => save({ directions: e.target.value }) }, options(DIRECTIONS, s.directions)),
    h('label', {}, 'Target recall when a card comes due'),
    h('select', { onchange: (e) => save({ retention: Number(e.target.value) }) }, options(RETENTION, s.retention)),
    h('label', {}, 'A breakdown first opens showing (you can open more, or less, on the breakdown itself)'),
    h('select', { onchange: (e) => save({ breakdownDepth: e.target.value }) },
      options(DEPTHS.map(([depth, , longLabel]) => [depth, longLabel]), s.breakdownDepth)),
    h('div', { class: 'spacer' }),
    checkbox('stressColors', 'Colour the stressed syllable'),
    checkbox('showSyllables', 'Split words into syllables (press s during a review to switch)'),
    checkbox('autoSpeak', 'Say the Spanish out loud when the answer is shown'),
    h('label', {}, 'Which Spanish to hear and conjugate'),
    h('select', { onchange: (e) => save({ accent: e.target.value }) }, options(ACCENTS, s.accent)),
    h('p', { class: 'muted small mt6' }, 'On a Mac, this is the computer’s own voice; elsewhere, the browser’s. ', speakButton('Hola, ¿empezamos a estudiar?', { label: 'Try it' })),
    h('h2', {}, 'Practise'),
    Object.entries(DRILLS).map(([key, label]) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: s.drills.includes(key), onchange: (e) => toggleDrill(key, e.target) }), label)),
    h('h2', {}, 'Stress colours'),
    h('table', {}, Object.keys(STRESS_KINDS).map((kind) => h('tr', {},
      h('td', { class: 'stress-sample' }, es(STRESS_SAMPLES[kind], { syllables: true })),
      h('td', {}, STRESS_NAMES[kind]), h('td', { class: 'muted' }, STRESS_KINDS[kind])))),
    h('h2', {}, 'Claude (optional)'),
    h('p', { class: 'muted small' }, session.keyHint
      ? `An API key is set up (it ends in ${session.keyHint.slice(1)}).${session.ai ? '' : ' Claude is switched off for this run.'}`
      : ['Everything else works without it. With an API key (you pay Anthropic for what you use), Claude can also draft translations, tell word stories and suggest words. Create a key at ',
        h('a', { href: 'https://platform.claude.com', target: '_blank', rel: 'noopener' }, 'platform.claude.com'), ' and paste it here.']),
    h('label', { for: 'apikey' }, session.keyHint ? 'Replace the API key' : 'API key'),
    h('div', { class: 'row' },
      keyBox,
      h('button', { class: 'btn primary', onclick: savePasted }, 'Save key'),
      session.keyHint ? h('button', { class: 'btn', onclick: () => saveKey('') }, 'Remove key') : null),
    h('p', { class: 'muted small mt6' }, 'Kept only on this computer (in the .env file of the app folder) and sent only to Anthropic.'));
}
