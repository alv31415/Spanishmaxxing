// The Settings page. Each control saves as soon as it changes; only the API keys have a Save button.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { es, session, toast, checkBox, outsideLink, plural } from '../ui/common.js';
import { speakButton } from '../ui/speak.js';
import { lookBox } from '../ui/look.js';
import { DRILLS } from '../shared/verbs.js';
import { STRESS_KINDS, STRESS_NAMES } from '../shared/spanish.js';
import { DEPTHS } from '../shared/tree-depth.js';

const DIRECTIONS = [['both', 'Both directions'], ['es2en', 'Spanish → English only'], ['en2es', 'English → Spanish only']];
const RETENTION = [[0.85, '85% — fewer reviews'], [0.9, '90% — balanced'], [0.95, '95% — more reviews']];
const STRESS_SAMPLES = { aguda: 'canción', llana: 'semana', esdrujula: 'miércoles', sobresdrujula: 'dígamelo' };

export async function settingsView(ctx) {
  const s = session.settings; // fresh: route() reloads it on every navigation

  /** Saves one or more settings. The server validates them and replies with all settings as stored. */
  async function save(patch) {
    session.settings = await api('PUT', '/settings', patch);
    toast('Saved');
  }

  /** The part about AI. Drawn again after every change in it, so it always shows the chosen provider. */
  const aiBox = h('div');
  function drawAi() {
    const settings = session.settings, p = session.providers.find((x) => x.id === settings.provider);
    const keyBox = h('input', { id: 'apikey', class: 'grow', type: 'password', autocomplete: 'off', spellcheck: false, placeholder: p.placeholder });
    /** Saves (or, with '', removes) the key of this provider. */
    async function saveKey(key) {
      try {
        Object.assign(session, await api('PUT', '/key', { provider: p.id, key }));
      } catch (e) {
        return toast(e.message); // not shaped like a key: say so and leave things as they were
      }
      toast(key ? 'Key saved' : 'Key removed');
      drawAi();
    }
    const savePasted = () => (keyBox.value.trim() ? saveKey(keyBox.value) : toast('Paste a key first'));
    const saveModel = async (e) => {
      try { await save({ models: { ...session.settings.models, [p.id]: e.target.value.trim() } }); } catch (err) {
        // 400 is the server refusing the name; anything else (the server stopped) is said as it is
        toast(err.status === 400 ? 'That is not a model name' : err.message);
        drawAi();
      }
    };
    fill(aiBox,
      h('p', { class: 'muted small' }, 'Everything else works without it. With an API key, an AI can also draft translations, explain sentences, tell word stories and suggest words. '
        + 'You pay the provider for what you use. Without a key, “Copy prompt” on the Discover page works with any chatbot.'),
      h('label', { for: 'provider' }, 'Which AI to use'),
      h('select', { id: 'provider', onchange: async (e) => {
        await save({ provider: e.target.value });
        Object.assign(session, await api('GET', '/ai'));
        drawAi();
      } }, session.providers.map((x) => h('option', { value: x.id, selected: x.id === p.id },
        (x.name === x.company ? x.name : `${x.name} (${x.company})`) + (x.keyHint ? ' — key saved' : '')))),
      // The sandbox reads the real app's keys, and the server refuses to change them from there
      // (lib/ai.js). So it gets a sentence saying so instead of a form that could only fail.
      session.sandbox ? h('p', { class: 'muted small mt6' },
        p.keyHint ? `A ${p.name} key is saved (it ends in ${p.keyHint.slice(1)}). ` : `No ${p.name} key is saved. `,
        'This is the sandbox: it uses the keys of the real app, and they can only be changed there.') : [
        h('label', { for: 'apikey' }, p.keyHint ? `Replace the ${p.name} key (the saved one ends in ${p.keyHint.slice(1)})` : `${p.name} API key`),
        h('div', { class: 'row' },
          keyBox,
          h('button', { class: 'btn primary', onclick: savePasted }, 'Save key'),
          p.keyHint ? h('button', { class: 'btn', onclick: () => saveKey('') }, 'Remove key') : null),
        h('p', { class: 'muted small mt6' },
          p.keyHint ? null : ['Create one at ', outsideLink(p.keyUrl, p.keyUrl.replace('https://', '')), '. '],
          `Kept only on this computer (in the .env file of the app folder) and sent only to ${p.company}. You can save a key for each AI and switch between them.`),
      ],
      session.aiOff ? h('p', { class: 'muted small mt6' }, 'The AI is switched off for this run.') : null,
      h('label', { for: 'model' }, 'Model'),
      h('input', { id: 'model', type: 'text', list: 'models', autocomplete: 'off', spellcheck: false, value: settings.models[p.id], onchange: saveModel }),
      h('datalist', { id: 'models' }, p.models.map((m) => h('option', { value: m }))),
      h('p', { class: 'muted small mt6' }, `For example ${p.models.join(', ')}. Any other ${p.company} model name works too.`));
  }
  drawAi();

  // ---------- your opinions of what the AI wrote (thumbs given around the app; lib/opinions.js) ----------
  const opinionsBox = h('div');
  const KIND = { suggestion: 'Suggestion', example: 'Example sentences', story: 'Where it comes from', sentence: 'Sentence explanation' };
  const short = (t, max = 110) => (t.length > max ? t.slice(0, max - 1) + '…' : t);
  async function drawOpinions() {
    const { opinions, told } = await api('GET', '/opinions');
    const remove = async (o) => { await api('DELETE', '/opinions/' + o.id); drawOpinions(); };
    fill(opinionsBox,
      h('p', { class: 'muted small' },
        'The thumbs you give under suggestions and explanations. The 8 most recent liked and the 8 most recent disliked of each kind are told to the AI the next time it writes that kind of thing. Answers already saved do not change, unless you ask for one to be written again.'),
      opinions.length ? h('ul', { class: 'opinions' }, opinions.map((o) => h('li', {},
        h('span', { title: o.verdict > 0 ? 'It helped' : 'It did not help' }, o.verdict > 0 ? '👍' : '👎'),
        h('div', {},
          h('div', {}, h('span', { class: 'muted small' }, KIND[o.kind] + (o.kind !== 'suggestion' && o.context ? ` · ${short(o.context, 30)}` : '') + ': '), short(o.text)),
          o.reason ? h('div', { class: 'muted small' }, `“${o.reason}”`) : null),
        h('button', { class: 'btn quiet small', onclick: () => remove(o) }, 'Remove'))))
        : h('p', { class: 'muted small' }, 'None yet.'),
      // the very text that is sent, so that what an opinion does is not a guess
      told.length ? h('details', {}, h('summary', { class: 'muted small' }, 'See what the AI reads from your opinions'),
        told.map((t) => [
          h('p', { class: 'muted small' }, `Sent whenever it writes this: ${KIND[t.kind]}`),
          h('pre', { class: 'told' }, t.text)])) : null);
  }
  await drawOpinions();

  const options = (pairs, current) => pairs.map(([value, label]) => h('option', { value, selected: current === value }, label));
  const checkbox = (key, label) => checkBox(s[key], (e) => save({ [key]: e.target.checked }), label);
  // What is typed is brought inside 0-500 whole cards, the range the server accepts, and the box then
  // shows the number that was saved (9999 becomes 500). An emptied box saves nothing and gets its
  // number back: empty must not mean 0, which would switch new cards off.
  const limitBox = (key) => h('input', { type: 'number', min: 0, max: 500, value: s[key], onchange: async (e) => {
    const box = e.target, typed = box.value.trim() === '' ? NaN : Number(box.value);
    if (!Number.isFinite(typed)) { box.value = session.settings[key]; return; }
    const n = Math.min(500, Math.max(0, Math.round(typed)));
    box.value = n;
    await save({ [key]: n });
    drawLoad();
  } });
  // What the limits add up to. The factor is a rule of thumb, not a measurement: with the
  // standard 90% recall, each new card a day ends up costing roughly nine reviews a day after a year.
  const load = h('p', { class: 'muted small mt6' });
  function drawLoad() {
    const t = session.settings, perDay = t.newPerDay + (t.oneNewLimit ? 0 : t.listNewPerDay + t.textNewPerDay);
    fill(load, t.oneNewLimit ? `One limit: up to ${plural(perDay, 'new card')} a day in all. ` : `If you use all three, that is up to ${plural(perDay, 'new card')} a day. `,
      `As a rough guide, after a year at ${perDay} a day expect around ${perDay * 9} reviews a day. Lower the numbers if the reviews pile up.`);
  }
  drawLoad();

  function toggleDrill(key, box) {
    const drills = Object.keys(DRILLS).filter((d) => (d === key ? box.checked : session.settings.drills.includes(d)));
    if (!drills.length) { box.checked = true; toast('Keep at least one'); return; }
    save({ drills });
  }

  fill(ctx.page,
    h('h1', {}, 'Settings'),
    h('label', {}, 'New cards per day (your own cards)'),
    limitBox('newPerDay'),
    h('label', {}, 'New cards per day from word lists (the lists you fetch on the Discover page)'),
    limitBox('listNewPerDay'),
    h('label', {}, 'New cards per day from texts (the passages on the Texts page)'),
    limitBox('textNewPerDay'),
    checkBox(s.oneNewLimit, (e) => save({ oneNewLimit: e.target.checked }).then(drawLoad), 'Use one limit for everything: word-list and text cards count inside the first number'),
    h('p', { class: 'muted small mt6' }, 'Kept separate, a word list or a long poem does not slow your own cards down, nor the other way round. With one limit, the oldest cards come first. '
      + 'A word has two cards, Spanish → English and English → Spanish, and meets one of them a day, so 10 cards a day is about 5 new words a day. A line of a text has a third, “what comes next”, so 6 a day is about 2 new lines a day. Listening cards (below) add one more to each. “More now” on a word list adds to the day’s limit.'),
    load,
    h('label', {}, 'Directions to study'),
    h('select', { onchange: (e) => save({ directions: e.target.value }) }, options(DIRECTIONS, s.directions)),
    checkbox('listening', 'Also study listening cards: hear the Spanish, then type what you heard'),
    h('p', { class: 'muted small mt6' }, 'On, every word and line you have, and each one you add, gets one more card. These count in the daily limits above and come oldest word first, '
      + 'so if you have many cards, new words arrive more slowly until the old ones have had theirs. Switched off, the ones you have not studied are removed; the others keep their place for when you switch it on again. '
      + 'They need a Spanish voice: ', speakButton('Hola, ¿empezamos a estudiar?', { label: 'Try it' })),
    h('label', {}, 'Target recall when a card comes due'),
    h('select', { onchange: (e) => save({ retention: Number(e.target.value) }) }, options(RETENTION, s.retention)),
    h('label', {}, 'A breakdown first opens showing (you can open more, or less, on the breakdown itself)'),
    h('select', { onchange: (e) => save({ breakdownDepth: e.target.value }) },
      options(DEPTHS.map(([depth, , longLabel]) => [depth, longLabel]), s.breakdownDepth)),
    h('div', { class: 'spacer' }),
    checkbox('stressColors', 'Colour the stressed syllable'),
    checkbox('showSyllables', 'Split words into syllables (press s during a review to switch)'),
    checkbox('autoSpeak', 'Say the Spanish out loud when the answer is shown'),
    h('p', { class: 'muted small mt6' }, 'On a Mac, this is the computer’s own voice; elsewhere, the browser’s. ', speakButton('Hola, ¿empezamos a estudiar?', { label: 'Try it' })),
    checkbox('mixUps', 'Show “Easy to mix up”: cards of yours that look or sound like the one in front of you'),
    h('p', { class: 'muted small mt6' }, 'On, it also keeps two such words a day apart when they are new: after you meet cansado for the first time, casado waits until the next day.'),
    h('h2', {}, 'Spain and Latin America'),
    checkbox('latinAmerica', 'Show Latin American words'),
    h('div', { class: 'info' },
      h('p', {}, 'This app teaches the Spanish of Spain: its words, its voice, and ', h('b', {}, 'vosotros'), '. Most of it is the same everywhere. The main differences:'),
      h('ul', {},
        h('li', {}, h('b', {}, 'Talking to several people. '), 'In Spain, friends are ', h('i', {}, 'vosotros'), ' (vosotros habláis), and ', h('i', {}, 'ustedes'), ' is formal. '
          + 'In Latin America, everyone is ', h('i', {}, 'ustedes'), ' (ustedes hablan), so vosotros is hardly used. The buttons above each verb table show both.'),
        h('li', {}, h('b', {}, 'Some everyday words. '), 'A car is ', h('i', {}, 'coche'), ' in Spain, ', h('i', {}, 'carro'), ' in Mexico and Colombia, and ', h('i', {}, 'auto'), ' in Argentina. '
          + 'With the box ticked, such words are shown next to yours, with the countries that use them, and the word lists on Discover also bring the American words they have, such as el jugo and el celular. Cards you have are never changed.')),
      h('p', {}, 'Latin America is some twenty countries, so this is a guide to about 100 common words, not a complete list. '
        + 'Argentina, Uruguay and parts of Central America also say ', h('i', {}, 'vos'), ' instead of ', h('i', {}, 'tú'), ', which the tables do not show.')),
    h('h2', {}, 'Practise'),
    Object.entries(DRILLS).map(([key, label]) => checkBox(s.drills.includes(key), (e) => toggleDrill(key, e.target), label)),
    h('h2', {}, 'Look'),
    lookBox(),
    h('h2', {}, 'What the stress colours mean'),
    h('table', {}, Object.keys(STRESS_KINDS).map((kind) => h('tr', {},
      h('td', { class: 'stress-sample' }, es(STRESS_SAMPLES[kind], { syllables: true })),
      h('td', {}, STRESS_NAMES[kind]), h('td', { class: 'muted' }, STRESS_KINDS[kind])))),
    h('h2', {}, 'AI (optional)'),
    aiBox,
    h('div', { class: 'spacer' }),
    checkbox('autoExplain', 'Ask the AI as soon as I open a word or a sentence'),
    h('p', { class: 'muted small mt6' }, 'It tells where a word comes from, and explains how a sentence works. Ticked, each new word or sentence you open is one small paid request. '
      + 'Not ticked, a button asks when you want it. Either way an answer is saved, and free to see again.'),
    h('h2', {}, 'What you told the AI'),
    opinionsBox,
    h('h2', {}, 'Backup'),
    h('p', { class: 'muted small' }, 'Saves a complete copy of your deck as one file in your Downloads folder: every card, its schedule, your review history, tags, texts, word lists and settings. '
      + 'Keep it somewhere other than this computer. It does not contain your AI keys.'),
    // an ordinary link: the browser saves what the server sends instead of showing it
    h('a', { class: 'btn', href: '/api/backup', download: '' }, 'Download a backup'),
    h('details', {}, h('summary', { class: 'muted small' }, 'How do I put a backup back?'),
      h('p', { class: 'muted small' }, 'Stop the app. In the app’s folder, open the folder “data” and delete user.db, and also user.db-wal and user.db-shm if they are there '
        + '(they belong to the old file). Put the backup there and rename it to user.db. Start the app again.')));
}
