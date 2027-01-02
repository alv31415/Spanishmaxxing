// Opens every page of the app in a real browser and says what is wrong with any of them.
//
//   npm run check-pages
//
// Run it after changing how a page looks or works. It takes under a minute, and needs Chrome (see
// browser.js). Each page is opened four times: light and dark, as wide as a computer and as narrow as a phone.
// A page fails when
//   - its code throws an error, or prints one in the browser's console
//   - something it asks the server for fails. "Not found" is an ordinary answer from /api (a card
//     that was deleted, say), but not for a file of the page itself
//   - it shows text that was never filled in: "undefined", "NaN" or "[object Object]"
//   - something is wider than the window
// Then it is named, and the script ends with code 1. It looks at no colours and presses no buttons
// that change anything, so a page that passes can still be wrong: this does not replace trying it.
// (It does try two things about keys in Review; see the end of this file.)
//
// The deck is a throwaway one in a temporary folder, the AI is off and the word list is a pretend
// one, so nothing is sent anywhere and your own cards are never touched.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, openBrowser, sleep, throwaway } from './browser.js';
import { DAY } from '../lib/fsrs.js'; // only numbers and sums in that file: it opens no deck

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOOKS = [['light', 1100], ['dark', 1100], ['light', 390], ['dark', 390]]; // 390: a phone
const chrome = findChrome();

const tmp = throwaway('spanish-pages-');

// ---------- the app, with something to show on every page ----------
Object.assign(process.env, {
  SPANISH_DATA_DIR: tmp, SPANISH_REF_DB: path.join(ROOT, 'data', 'reference.db'), SPANISH_ENV_FILE: path.join(tmp, 'none.env'),
  SPANISH_NO_AI: '1', SPANISH_NO_BROWSER: '1', SPANISH_NO_LIST_CHECK: '1',
});
const { start } = await import('../server.js'); // imported only now, so it sees the variables set above
const { openDb, setSettings } = await import('../lib/db.js');
const { addStarterDeck } = await import('../lib/starter.js');
const { answer } = await import('../lib/scheduler.js');
const { answerDrill } = await import('../lib/practice.js');
const { createText } = await import('../lib/texts.js');
const { addLink } = await import('../lib/wordlists.js');
const { playNetwork } = await import('../lib/link.js');

addStarterDeck();
// listNewPerDay: so few that some of the pretend list below is still waiting, and the second pass of its check (?rest=1) has words to ask about.
setSettings({ autoSpeak: false, latinAmerica: true, listNewPerDay: 2 });
const note = (spanish) => openDb().prepare('SELECT id FROM notes WHERE spanish = ?').get(spanish).id;
const card = (spanish) => openDb().prepare("SELECT id FROM cards WHERE note_id = ? AND direction = 'es2en'").get(note(spanish)).id;
answer(card('Estoy aprendiendo español'), 4, { now: Date.now() - 45 * DAY }); // the longest overdue, so Review shows it first
answer(card('el hambre'), 4, { now: Date.now() - 40 * DAY });
answer(card('el hombre'), 4, { now: Date.now() - DAY });
answerDrill('present:e-ie', 4, { now: Date.now() - 40 * DAY });
const text = createText({ title: 'Caminante, no hay camino', lines: [
  { spanish: 'Caminante, son tus huellas', english: 'Traveller, your footprints are' },
  { spanish: 'el camino y nada más;', english: 'the path and nothing more;' },
] });
// lib/link.js is given a pretend internet that answers every address with this list. "aprender" and "estar"
// are in the deck in another form, so the check of the list has something to ask about.
const WORDS = 'Spanish,English\naprender,to learn\nestar,to be\nel camarero,waiter\nla cuenta,bill\nla servilleta,napkin\nla propina,tip\n';
playNetwork({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], request: async () => ({ status: 200, headers: {}, body: Buffer.from(WORDS) }) });
const list = await addLink('https://lists.example/words.csv', { name: 'My list', placement: true, trust: true });
const server = await start(0); // 0: any free port, so it can run while the app is open
const home = `http://localhost:${server.address().port}`;

// ---------- the browser, and what it reports ----------
const { send, run, until, press, on } = await openBrowser({ chrome, dir: path.join(tmp, 'chrome'), width: 1100, height: 900 });
let found = new Set();      // what is wrong with the page being looked at
const asked = new Map();    // requests that have no answer yet: id -> address
let quietSince = Date.now(); // when the last request ended
const ended = (id) => { asked.delete(id); quietSince = Date.now(); };
const shortened = (url) => url.replace(home, '');
on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => found.add('error: ' + (e.exception?.description || e.text).split('\n')[0]));
on('Runtime.consoleAPICalled', ({ type, args }) => { if (type === 'error') found.add('error in the console: ' + args.map((a) => a.description ?? a.value).join(' ').split('\n')[0]); });
on('Network.requestWillBeSent', ({ requestId, request }) => asked.set(requestId, request.url));
on('Network.responseReceived', ({ requestId, response: { status, url } }) => {
  ended(requestId); // an answer has begun, which is enough: one whose text the page never reads is not reported as finished
  if (status >= 500 || (status >= 400 && !shortened(url).startsWith('/api/'))) found.add(`${shortened(url)} answered ${status}`);
});
on('Network.loadingFailed', ({ requestId, errorText, canceled }) => {
  if (!canceled) found.add(`no answer from ${shortened(asked.get(requestId) ?? 'the server')} (${errorText})`);
  ended(requestId);
});
for (const part of ['Page', 'Runtime', 'Network']) await send(part + '.enable');

/** Waits until the page has asked for nothing for a moment: then it has drawn what it is going to draw. */
async function settled() {
  const deadline = Date.now() + 10_000;
  quietSince = Date.now();
  while (asked.size || Date.now() - quietSince < 150) {
    if (Date.now() > deadline) {
      found.add('no answer after 10 seconds from ' + [...asked.values()].map(shortened).join(', '));
      asked.clear(); // said once, for this page, and not again for every page after it
      return;
    }
    await sleep(20);
  }
}

/** Runs inside the page: opens what is collapsed. Returns how many it opened (one may hold another). */
function openSections() {
  const closed = [...document.querySelectorAll('details:not([open])')].filter((d) => d.offsetParent);
  for (const d of closed) d.open = true;
  return closed.length;
}

/** Runs inside the page: what is not filled in, and what is too wide. Returns a list of sentences. */
function lookAt() {
  const problems = [], width = document.documentElement.clientWidth;
  const typed = [...document.querySelectorAll('input, textarea')].map((e) => `${e.value} ${e.placeholder}`);
  const tips = [...document.querySelectorAll('[title], [data-tip], [aria-label]')].map((e) => `${e.title} ${e.dataset.tip ?? ''} ${e.ariaLabel ?? ''}`);
  for (const text of [document.body.innerText, ...typed, ...tips]) {
    const at = text.search(/\bundefined\b|\bNaN\b|\[object /);
    if (at >= 0) problems.push('text not filled in: “' + text.slice(Math.max(0, at - 25), at + 25).replace(/\s+/g, ' ').trim() + '”');
  }
  const name = (e) => e.tagName.toLowerCase() + [...e.classList].map((c) => '.' + c).join('');
  // A part that scrolls sideways by itself (a big tree, a wide table) may hold something wider than the window.
  const scrolls = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false; };
  const wide = [...document.body.querySelectorAll('*')].filter((e) => {
    const box = e.getBoundingClientRect();
    return box.width && box.height && (box.right > width + 1 || box.left < -1) && !scrolls(e);
  });
  if (wide.length) problems.push(`wider than the window (${width}): ${[...new Set(wide.map(name))].slice(0, 4).join(', ')}`);
  else if (document.documentElement.scrollWidth > width) problems.push(`the page can be scrolled sideways (${document.documentElement.scrollWidth} in a window of ${width})`);
  const panel = document.querySelector('#panel'); // the side panel scrolls up and down, so it is measured by itself
  if (panel && panel.scrollWidth > panel.clientWidth) problems.push(`the side panel holds something wider than itself (${panel.scrollWidth} in ${panel.clientWidth})`);

  // Everything you can press can be reached by a click: what the browser finds at its middle is the button itself.
  // (A style meant for something else once hid the words of a breakdown: they were on the page, and nobody could
  // see or click them.) Something lying over it on purpose, the side panel or a message, is not counted.
  const scrolled = [scrollX, scrollY];
  for (const e of document.querySelectorAll('button, a[href], [role=button]')) {
    if (!e.offsetParent || e.closest(':disabled')) continue;
    e.scrollIntoView({ block: 'center', inline: 'center' });
    const box = e.getClientRects()[0]; // its first line: a link that wraps onto two lines has no middle of its own
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (!e.contains(hit) && !hit?.closest('#panel, #toast')) problems.push(`cannot be seen or clicked: ${name(e)} “${e.textContent.trim().slice(0, 20)}”`);
  }
  scrollTo(...scrolled);

  // --- for someone who reads with difficulty, or with a screen reader ---
  // A shortcut hint is as easy to read as the words beside it, in every kind of button. Colours are read off a one-dot canvas, which turns
  // any way of writing a colour into four numbers: red, green, blue and how solid it is (0 to 255).
  const dot = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const numbers = (colour) => { dot.clearRect(0, 0, 1, 1); dot.fillStyle = colour; dot.fillRect(0, 0, 1, 1); return [...dot.getImageData(0, 0, 1, 1).data]; };
  const over = (top, under) => top.slice(0, 3).map((c, i) => (c * top[3] + under[i] * (255 - top[3])) / 255).concat(255); // a see-through colour on a solid one
  const behind = (e) => { // the backgrounds from the page down to this element, painted one over the other
    const layers = [];
    for (let p = e; p; p = p.parentElement) layers.unshift(numbers(getComputedStyle(p).backgroundColor));
    return layers.reduce((under, top) => over(top, under), [255, 255, 255, 255]);
  };
  const light = (c) => { const [r, g, b] = c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (e) => { // of an element's words against what is behind them: 1 (cannot be seen) to 21 (black on white)
    const back = behind(e), ink = over(numbers(getComputedStyle(e).color), back);
    const [a, b] = [light(ink), light(back)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  };
  for (const e of document.querySelectorAll('kbd')) {
    if (!e.offsetParent || e.closest(':disabled')) continue;
    const [hint, words] = [contrast(e), contrast(e.parentElement)];
    if (hint < words - 0.05) problems.push(`the shortcut hint “${e.textContent}” in ${name(e.parentElement)} is harder to read than the words beside it (${hint.toFixed(1)} to 1, they are ${words.toFixed(1)})`);
  }
  // Every box has a name a screen reader can say: a <label> tied to it, or an aria-label. (A placeholder is not one.)
  for (const e of document.querySelectorAll('input, select, textarea')) {
    if (e.offsetParent && !e.labels.length && !e.ariaLabel && !e.getAttribute('aria-labelledby')) problems.push(`a box without a label: ${name(e)} ${e.placeholder || e.type}`);
  }
  // Spanish is marked as Spanish (lang="es"), so that it is read out in Spanish. Spanish is recognised here by
  // its letters (ñ, accents, ¿ ¡): the app's own sentences, which are English, have none. Not looked at: the
  // sentences the server writes in English around a Spanish word ("Same family as canción."), which arrive as
  // one piece, with nothing to say where the Spanish in them begins, and the English under a Practice sentence,
  // which can name a Spanish letter ("few words begin with ñ").
  const spanish = /[ñáéíóúü¿¡]/i;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const e = node.parentElement;
    if (spanish.test(node.data) && e.offsetParent && !e.closest('[lang="es"], .why, .about-list, .gap > .muted')) problems.push(`Spanish not marked as Spanish: “${node.data.trim().slice(0, 30)}” in ${name(e)}`);
  }
  if (!/^.+ · /.test(document.title)) problems.push(`the tab title does not name the page: “${document.title}”`);
  return problems;
}

let looks = 0, failed = 0;
/** Brings a page (or a state of one) on screen with `go`, then looks at it. */
async function check(name, go) {
  found = new Set();
  try {
    await go();
    await settled();
    while (await run(`(${openSections})()`)) await settled();
    for (const problem of await run(`(${lookAt})()`)) found.add(problem);
  } catch (e) { found.add(e.message.split('\n')[0]); }
  looks++;
  if (!found.size) return;
  failed++;
  console.log(`✖ ${name}`);
  for (const problem of found) console.log(`    ${problem}`);
}

/** A real click, in the middle of the element (`element` is the JavaScript that finds it in the page). Unlike element.click(), it misses what cannot be seen. */
async function click(element) {
  const [x, y] = await run(`(() => { const b = ${element}; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
}

// ---------- every page, in every look ----------
for (const [scheme, width] of LOOKS) {
  const look = `(${scheme}, ${width} wide)`;
  const visit = (address) => check(`${address} ${look}`, async () => {
    // The app keeps the old page on screen until the new one is ready, and then puts a new <main> in its place.
    // So the old one is marked, and the page has arrived when there is a <main> without the mark.
    await run(`document.querySelector('main').dataset.old = '1'; location.hash = ${JSON.stringify(address)}`);
    await until("document.querySelector('main:not([data-old])')");
  });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });

  // Review comes first, opened afresh, so that the files of the app itself are asked for again each time.
  await check(`#/review ${look}`, async () => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: home + '/#/review' });
    await until("document.querySelector('.card .big')");
  });
  await check(`#/review, with the answer and the breakdown ${look}`, async () => {
    await press(' ');
    await until("document.querySelector('.grades')");
    await press('b');
    await until("document.querySelector('.tree')");
  });
  await check(`#/review, with the side panel ${look}`, async () => {
    await run("document.querySelector('.tree .node').click()");
    await until("document.querySelector('#panel .glyph')");
  });

  // The addresses are read from the menus themselves, so a page added later is looked at too.
  const links = (menu) => run(`[...document.querySelectorAll('${menu} a')].map((a) => a.getAttribute('href'))`);
  for (const address of await links('#nav')) {
    if (address !== '#/review') await visit(address);
    // A page with a menu at its side: each of its groups is looked at, and must be the one its link says.
    const groups = await links('.sided .side');
    if (['#/settings', '#/help'].includes(address) && groups.length < 2) await check(`${address}, its menu ${look}`, () => { throw new Error('no menu of groups at its side'); });
    for (const group of groups) {
      await check(`${group} ${look}`, async () => {
        await run(`document.querySelector('main').dataset.old = '1'; location.hash = ${JSON.stringify(group)}`);
        await until("document.querySelector('main:not([data-old])')");
        const [chosen, title, name] = await run("(() => { const on = document.querySelector('.sided .side a.on'); return [on?.getAttribute('href'), on?.textContent, document.querySelector('.sided .pane h2')?.textContent]; })()");
        if (chosen !== group || title !== name) throw new Error(`the menu leads to “${name}”, with ${chosen} marked as chosen`);
      });
    }
  }
  // and the pages no menu leads to
  for (const address of [`#/note/${note('el hambre')}`, `#/text/${text.id}`, `#/check/${list.id}`, `#/check/${list.id}?rest=1`]) await visit(address);
}

// Two things about keys are pressed for real, because no test without a browser can see them. (One card is
// answered on the way, in the throwaway deck.)
//   - a shortcut works with Caps Lock on: the browser then reports "T" for the t key
//   - Escape closes the side panel also from the box an answer is typed in, which keeps every other key to itself
//   - clicking "Review" in the top bar leaves the card you are on alone, with what you have typed
//   - "… isn't running" stays while the app gives no answer, and goes away with the first answer
await check('#/review, the keys', async () => {
  await run("document.querySelector('main').dataset.old = '1'; location.hash = '#/review'");
  await until("document.querySelector('main:not([data-old]) .card')");
  await press('T'); // typing mode on: from the next card on, there is a box to type the answer in
  // the card is as the looks above left it, with its answer showing; if it is not, show the answer
  await until("document.querySelector('.grades, .typed input')");
  if (await run("!document.querySelector('.grades')")) await press('Enter', '\r');
  await until("document.querySelector('.grades')");
  await run("[...document.querySelectorAll('main button')].find((b) => b.textContent === 'Edit').click()");
  await until("!document.querySelector('#panel').hidden");
  await run("document.querySelector('.grades button').click()"); // the next card comes with its box, and the panel is still open
  await until("document.activeElement?.closest('.typed')");
  await press('Escape');
  await until("document.querySelector('#panel').hidden");

  await send('Input.insertText', { text: 'abc' });
  await run("window.box = document.querySelector('.typed input'); document.querySelector('#nav a[href=\"#/review\"]').click()");
  await sleep(400); // time enough for a new card to have been fetched and drawn, if the click asked for one
  if (!(await run("document.querySelector('.typed input') === window.box && window.box.value === 'abc'"))) throw new Error('clicking Review replaced the card');

  // The app "stops": every request fails, as it does when nothing listens. U (undo) is a request.
  await run("window.realFetch = window.fetch; window.fetch = () => Promise.reject(new TypeError('Failed to fetch')); document.activeElement.blur()");
  await press('u');
  await until("document.querySelector('#toast.stays:not([hidden])')?.textContent.includes('running')");
  await sleep(3000); // longer than a passing message lasts
  if (await run("document.querySelector('#toast').hidden")) throw new Error('the message went away by itself');
  for (const one of found) if (one.includes('isn’t running')) found.delete(one); // the failure asked for above: not something wrong
  // It "starts" again: the next page opened gets its answer, and the message is no longer true.
  await run("window.fetch = window.realFetch; location.hash = '#/help'; location.hash = '#/stats'");
  await until("document.querySelector('#toast').hidden");
  // Any other message about a failure is still true after an answer, and stays.
  await run("import('/ui/common.js').then((m) => m.problem('Another message'))");
  await until("!document.querySelector('#toast').hidden");
  // and a screen reader is told of it at once (role="alert"), not after a pause (role="status")
  if (!(await run("document.querySelector('[role=alert]').textContent === 'Another message' && !document.querySelector('[role=status]').textContent"))) throw new Error('a failure is not announced as one');
  await run("document.querySelector('main').dataset.old = '1'; location.hash = '#/help'");
  await until("document.querySelector('main:not([data-old]) h1')");
  await settled();
  if (await run("document.querySelector('#toast').hidden")) throw new Error('an answer took another message away');
  await run("document.querySelector('#toast button').click()");
  if (await run("document.querySelector('[role=alert]').textContent")) throw new Error('a closed message is still there for a screen reader');
  await run("import('/ui/common.js').then((m) => m.toast('Done'))");
  await until("document.querySelector('[role=status]').textContent === 'Done' && !document.querySelector('[role=alert]').textContent");
  if ((await run('document.title')) !== 'Help · Spanishmaxxing') throw new Error('the tab is not named after the page: ' + await run('document.title'));
});

// Typing mode was switched on above, so Review now has its answer box: one more look, with the box on screen.
await check('#/review, with the answer box', async () => {
  await run("document.querySelector('main').dataset.old = '1'; location.hash = '#/review'");
  await until("document.querySelector('main:not([data-old]) .typed input')");
  // the cursor is in the box without a click, and the browser neither underlines mistakes nor adds capitals there
  if (!(await run("(() => { const box = document.querySelector('.typed input'); return document.activeElement === box && !box.spellcheck && box.autocapitalize === 'none'; })()"))) throw new Error('the answer box is not ready to type in');
  // What you type there is marked with its language: Spanish, unless the card asks for the English. Cards are
  // answered until both kinds of box have been seen.
  const seen = new Set();
  for (let i = 0; i < 20 && seen.size < 2; i++) {
    await until("document.querySelector('.typed input')");
    const [english, lang] = await run("(() => { const box = document.querySelector('.typed input'); return [box.placeholder.includes('English'), box.lang]; })()");
    if (lang !== (english ? '' : 'es')) throw new Error(`the box for ${english ? 'an English' : 'a Spanish'} answer is marked “${lang}”`);
    seen.add(english);
    await run("document.querySelector('.typed input').focus()");
    await press('Enter', '\r'); // checks the (empty) answer and shows the card's
    await until("document.querySelector('.grades')");
    await run("document.querySelector('.grades button').click()"); // the next card
    await until("!document.querySelector('.grades')");
  }
  if (seen.size < 2) throw new Error('the cards never asked for both an English and a Spanish answer');
});

// A word you don't have yet is drawn in the breakdown like any other (with a dashed edge, to say it is new), and a
// click on it opens the side panel. éxito is not in the deck made above. Nothing is saved.
await check('#/add, a word you don’t have yet', async () => {
  await run("document.querySelector('main').dataset.old = '1'; location.hash = '#/add'");
  await until("document.querySelector('main:not([data-old]) input.entry')");
  await run("document.querySelector('main input.entry').focus()");
  await send('Input.insertText', { text: 'el éxito' });
  await until("document.querySelector('.tree .node.unseen')");
  await click("document.querySelector('.tree .node.unseen')");
  await until("!document.querySelector('#panel').hidden && document.querySelector('#panel').textContent.trim()");
  await press('Escape');
});

// The side panel on Review, where keys also grade. Asked for with a key, the panel has the keyboard, keeps it when
// a key shows the next thing in it, and Escape gives it back. Asked for and used with the mouse, it never takes
// the keyboard: 3 must still grade the card.
await check('#/review, the side panel and the grading keys', async () => {
  const NODE = "document.querySelector('.tree .node')"; // the card's own word, at the top of the breakdown
  // a button of the panel that shows something else in the panel: the card of a word, or a word it is built from
  const OPEN = "([...document.querySelectorAll('#panel button')].find((b) => b.textContent === 'Open card') ?? document.querySelector('#panel .pill, #panel .linkword'))";
  const inPanel = "document.querySelector('#panel').contains(document.activeElement)";
  await run("document.querySelector('main').dataset.old = '1'; location.hash = '#/cards'; location.hash = '#/review'");
  await until("document.querySelector('main:not([data-old]) .typed input')");
  await run("document.activeElement.blur()");
  await press('t'); // typing mode off again
  await until("!document.querySelector('.typed input')");
  await press(' ');
  await until("document.querySelector('.grades')");
  await press('b');
  await until(NODE);

  await press('Tab'); // from here on, Enter is for the button that has the keyboard (app.js), as for anyone who tabs
  await run(`${NODE}.focus()`);
  await press('Enter', '\r');
  await until(`${OPEN} && ${inPanel}`);
  // The button is marked, so that "the next thing is shown" can be told: the button is gone with what the panel held.
  const shown = "!document.querySelector('#panel [data-old]') && document.querySelector('#panel button')";
  await run(`${OPEN}.dataset.old = '1'; ${OPEN}.focus()`);
  await press('Enter', '\r');
  await until(`${shown} && ${inPanel}`); // and the keyboard is still in the panel
  await press('Escape');
  await until(`document.querySelector('#panel').hidden && document.activeElement === ${NODE}`);

  // Asked for with a key, then clicked in: the click hands the keyboard back to the page.
  await press('Enter', '\r');
  await until(`${OPEN} && ${inPanel}`);
  await run(`${OPEN}.dataset.old = '1'`);
  await click(OPEN);
  await until(shown);
  if (await run(inPanel)) throw new Error('a click in the side panel left the keyboard in it');
  // Asked for with a click, and clicked in: the keyboard never goes there. (The panel is closed first: on a
  // narrow window it covers the page, and the click would land on it.)
  await press('Escape');
  await until("document.querySelector('#panel').hidden");
  await click(NODE);
  await until(OPEN);
  if (await run(inPanel)) throw new Error('a click on the page moved the keyboard into the side panel');
  await run(`${OPEN}.dataset.old = '1'`);
  await click(OPEN);
  await until(shown);
  if (await run(inPanel)) throw new Error('a click in the side panel moved the keyboard into it');
  await press('3');
  await until("!document.querySelector('.grades')"); // graded: the next card is showing
});

// The side panel without a mouse, on a text's page. Opened with Enter from a line you reached with Tab, the panel
// takes the keyboard, and Escape gives it back to that line. Opened with a click, the keyboard stays where it was.
await check('#/text, the side panel from the keyboard', async () => {
  const LINE = "document.activeElement.matches('.line button.body')";
  await run(`document.querySelector('main').dataset.old = '1'; location.hash = '#/text/${text.id}'`);
  await until("document.querySelector('main:not([data-old]) .line button.body')");
  for (let i = 0; i < 40 && !(await run(LINE)); i++) await press('Tab');
  await press('Enter', '\r');
  await until("!document.querySelector('#panel').hidden && document.querySelector('#panel').contains(document.activeElement)");
  await press('Escape');
  await until(`document.querySelector('#panel').hidden && ${LINE}`);
  await click("document.querySelector('.line button.body')");
  await until("document.querySelector('#panel h2')"); // the card has been drawn in the panel
  if (await run("document.querySelector('#panel').contains(document.activeElement)")) throw new Error('a click moved the keyboard into the side panel');
  await press('Escape');
  // and a card's own page names its tab after the card
  await run(`document.querySelector('main').dataset.old = '1'; location.hash = '#/note/${note('el hambre')}'`);
  await until("document.querySelector('main:not([data-old])')");
  if ((await run('document.title')) !== 'el hambre · Spanishmaxxing') throw new Error('the tab of a card’s page is not named after the card: ' + await run('document.title'));
});

console.log(failed ? `${failed} of ${looks} looks at a page found something wrong.` : `Every page is fine: ${looks} looks, in light and dark, on a wide and a narrow window.`);
process.exit(failed ? 1 : 0);
