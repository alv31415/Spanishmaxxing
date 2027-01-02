// The whole backend: a small HTTP server that serves the pages in public/ and a JSON API under /api.
// Run with `npm start`, then open http://localhost:4757
// Reading order: the route table (what the API offers), then handle() (how a request finds its route).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { openDb, getSettings, setSettings, backupFile, ROOT } from './lib/db.js';
import { createNote, updateNote, deleteNote, getNote, listNotes } from './lib/notes.js';
import { nextCard, answer, undo, counts, nextDue, dayEnd } from './lib/scheduler.js';
import { breakdown, wordDetail } from './lib/breakdown.js';
import { describe, draft, story } from './lib/lookup.js';
import { lookalikes, recordMixup } from './lib/similar.js';
import { sentenceNotes } from './lib/grammar.js';
import { addOpinion, listOpinions, removeOpinion, opinionOn, opinionsTold } from './lib/opinions.js';
import { equivalents } from './lib/latin-american.js';
import { nextDrill, answerDrill } from './lib/practice.js';
import { stats } from './lib/stats.js';
import { offlineSuggestions, storedSuggestions, aiSuggestions, suggestionPrompt, pasteSuggestions, dismissSuggestion } from './lib/suggest.js';
import { aiState, setApiKey, undoRewrite } from './lib/ai.js';
import { examplesFor, generateExamples } from './lib/examples.js';
import { SUGGEST_INSTRUCTIONS } from './lib/prompts.js';
import { speech } from './lib/speech.js';
import { addStarterDeck, STARTER } from './lib/starter.js';
import { previewFile, importFile } from './lib/cardfile.js';
import { previewBackup, uploadBackup, earlierDecks, bringBack } from './lib/backup.js';
import { MAX_FILE, MAX_BACKUP } from './public/shared/limits.js';
import { listTags, renameTag, deleteTag } from './lib/tags.js';
import { listLists, fetchList, updateList, removeList, moreNow, feedLists, checkWords, judgeWord, previewLink, addLink } from './lib/wordlists.js';
import { checkLists, listUpdate, applyListUpdate, ignoreListUpdate, listChanges } from './lib/list-updates.js';
import { forgetSite, allowSite } from './lib/list-sources.js';
import { previewText, createText, listTexts, getText, deleteText } from './lib/texts.js';
import { httpError } from './lib/errors.js';
import { fileURLToPath } from 'node:url';
import { readFileSync, realpathSync } from 'node:fs';
import { SOMETHING_WRONG, gone } from './public/shared/messages.js';

const PUBLIC = path.join(ROOT, 'public');
const db = openDeck();

/** Opens the deck. If it cannot be used and the reason is meant to be read, it is said in a sentence, and the app stops. */
function openDeck() {
  try { return openDb(); } catch (e) {
    if (!e.forUser) throw e;
    if (e.cause) console.error(e.cause); // what went wrong underneath, for whoever reports it
    console.error(`\n${e.message}\n`);
    process.exit(1);
  }
}

/** A number from the URL or the request body that must be a whole number, such as a card id. */
const id = (value) => {
  const ok = typeof value === 'number' ? Number.isSafeInteger(value) && value >= 0 : typeof value === 'string' && /^\d{1,15}$/.test(value);
  if (!ok) throw httpError(400, 'bad id');
  return Number(value);
};

/**
 * Which tag a review request is for (null = all cards), plus the list of tags for the page's menu.
 * The page sends the tag's name along with its id. If tag 3 now has another name, it is not the tag
 * that was chosen: that one is gone and a new tag was given its id. The answer is then all cards.
 */
function reviewScope(query) {
  const tags = listTags(), name = query.get('name');
  const found = tags.find((t) => t.id === Number(query.get('tag')));
  const same = found && (name == null || found.name.toLowerCase() === name.toLowerCase());
  return { tag: same ? found.id : null, tags };
}
// Two shapes that recur in the table of routes below.
/** An id that may be absent (?tag=3, or no tag at all): the id, or null. */
const optionalId = (value) => (value ? id(value) : null);
/** For a route whose work returns nothing worth sending: does the work, then answers { ok: true }. */
const done = (work) => (request) => { work(request); return { ok: true }; };

/**
 * Today's words from your word lists become cards (feedLists) before the queue is read. It runs
 * inside ordinary page requests, so a failure here must not take every page down with it: the
 * request carries on with the cards there are. The failure is not hidden, though: the pages say so
 * (`listProblem`, on Discover and on Review's "nothing is due" screen), and the full error is
 * printed in the terminal for debugging.
 */
let listProblem = null; // a sentence for the pages while the last top-up failed, otherwise null
function topUp() {
  try {
    feedLists();
    listProblem = null;
  } catch (e) {
    console.error('The word lists could not add today\'s words:', e);
    listProblem = `Today's new words from your word lists could not be added, so no new list cards will appear. The cards you have are not affected. Please report this (Help → Feedback) with this detail: ${e.message}`;
  }
}

/**
 * Asks the source of your word lists whether it has changed (lib/list-updates.js, checkLists).
 * Started whenever a page is opened, and not waited for by that page. The source is asked at most
 * once every ten minutes, and the question costs no download while its file is unchanged. A changed
 * list is only put aside for you to look at on Discover; nothing is taken in by itself.
 * SPANISH_NO_LIST_CHECK=1 switches it off (the tests do: they must not depend on the internet).
 */
let listCheck = null; // the check that is running now, if one is: a promise, which is a value that arrives later
function checkListsQuietly() {
  if (process.env.SPANISH_NO_LIST_CHECK || listCheck) return;
  listCheck = checkLists()
    .catch((e) => console.error('Word lists could not be checked for changes:', e))
    .finally(() => { listCheck = null; });
}
/** Waits for the check that is running, but at most four seconds: a slow source must not hold a page up. */
const listCheckDone = () => (listCheck ? Promise.race([listCheck, new Promise((r) => setTimeout(r, 4000).unref())]) : null);
const listUpdates = () => db.prepare("SELECT COUNT(*) n FROM word_lists WHERE pending != ''").get().n;

const reviewNumbers = (now, tag) => {
  // 'whenDone': three of the numbers explain why new cards are waiting. Only the "done" screen shows them, and
  // they take longer the larger the deck is, so they are worked out only when there is nothing to show.
  const inScope = counts(now, db, tag, { why: 'whenDone' });
  // When reviewing one tag: how many cards could be studied right now outside it. The page says so
  // when the tag has nothing left, because the tag choice is remembered from one day to the next.
  const showable = (c) => c.learning + c.review + c.new;
  const elsewhere = tag ? Math.max(0, showable(counts(now, db, null, { why: 'never' })) - showable(inScope)) : 0;
  // dayEnds: 04:00 tomorrow, when new cards and the day's list words can come. The "done" screen looks again then.
  return { counts: inScope, nextDue: nextDue(db, tag), dayEnds: dayEnd(now), listProblem, elsewhere };
};

/**
 * For the addresses that can spend AI credits. checkOrigin() below already refuses other websites,
 * but not a plain link: one to /api/story?text=…, clicked in a mail, reaches the server looking just
 * like an address typed by hand, and would make a paid request nobody asked for. The app's own pages
 * mark their requests with a header (public/ui/api.js); a link or a typed address cannot.
 */
function onlyFromThePage(fromPage) {
  if (!fromPage) throw httpError(403, SOMETHING_WRONG);
}
/** Wraps a route that always asks the AI, so that it answers only the app's own pages. */
const fromPageOnly = (handler) => (request) => { onlyFromThePage(request.fromPage); return handler(request); };

// What a bug report needs to say about where the problem was seen. Read once, at start-up.
const ABOUT = {
  version: JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version,
  node: process.versions.node,
  platform: { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform] ?? process.platform,
};

// Each route: [METHOD, /path/with/:params, handler({ params, query, body, fromPage }) -> JSON-able value, or a Buffer holding a sound, { maxBody }?]
// maxBody: how large a request this route accepts, in bytes, when that is more than the usual (MAX_BODY below)
// fromPage: the request was made by one of the app's own pages (see onlyFromThePage above)
const routes = [
  ['GET', '/api/state', () => (checkListsQuietly(), topUp(), {
    app: 'spanishmaxxing', // who is answering: the launcher asks before it opens a busy port in the browser (scripts/launch.js)
    counts: counts(Date.now(), db, null, { why: 'never' }),
    nextDue: nextDue(),
    settings: getSettings(),
    ...aiState(),
    notes: db.prepare('SELECT COUNT(*) n FROM notes').get().n,
    starterCount: STARTER.length,
    sandbox: Boolean(process.env.SPANISH_SANDBOX),
    about: ABOUT, // which versions are running, for the feedback links on the Help page
    listUpdates: listUpdates(),  // lists whose source has changed: Discover says which
  })],
  ['PUT', '/api/settings', ({ body }) => setSettings(body)],
  ['GET', '/api/ai', () => aiState()],
  // An API key is written to .env and never sent back: the page only learns whether there is one and how it ends.
  ['PUT', '/api/key', ({ body }) => { setApiKey(body.provider, body.key); return aiState(); }],

  // ?tag=<id> narrows the review to one tag; an unknown tag falls back to all cards
  ['GET', '/api/review/next', ({ query }) => {
    topUp();
    const now = Date.now();
    const { tag, tags } = reviewScope(query);
    // the numbers first: choosing the card needs the count of new cards, which is then not worked out twice
    const numbers = reviewNumbers(now, tag);
    const card = nextCard(now, db, tag, numbers.counts);
    // words you already know that this one is easily taken for; the page shows them with the answer
    if (card) {
      card.lookalikes = lookalikes(card.spanish, { noteId: card.note_id, studiedOnly: true });
      card.equivalents = equivalents(card.spanish); // what it is called in Latin America
      card.examples = examplesFor(card.note_id); // sentences that use it, shown with the answer
    }
    return { card, ...numbers, tag, tags };
  }],
  // The numbers around the card without the card: for refreshing the page while a card is on screen.
  ['GET', '/api/review/counts', ({ query }) => {
    topUp();
    const { tag, tags } = reviewScope(query);
    return { ...reviewNumbers(Date.now(), tag), tag, tags };
  }],
  ['POST', '/api/review/answer', done(({ body }) => answer(id(body.cardId), body.rating, {
    mode: body.mode === 'type' ? 'type' : 'flip',
    durationMs: Number(body.durationMs) || null,
    expectReps: Number.isInteger(body.reps) ? body.reps : null,
  }))],
  // a wrong typed answer: was it another word you know? Then the pair is remembered (lib/similar.js)
  ['POST', '/api/review/mixup', ({ body }) => ({
    mixup: recordMixup(id(body.noteId), body.typed, body.direction === 'es2en' ? 'es2en' : 'en2es'),
  })],
  ['POST', '/api/review/undo', () => ({ cardId: undo() })],

  ['GET', '/api/notes', ({ query }) => listNotes(query.get('q') || '', optionalId(query.get('tag')))],
  ['POST', '/api/notes', ({ body }) => getNote(createNote(body))],
  // Many cards from a file of your own (lib/cardfile.js). The page reads the file and sends its text: first to see
  // what would happen, then to do it. Twice MAX_FILE, because some characters take more room inside JSON.
  ['POST', '/api/notes/file/preview', ({ body }) => previewFile(body.text), { maxBody: 2 * MAX_FILE }],
  ['POST', '/api/notes/file', ({ body }) => importFile(body.text, { tags: body.tags ?? [], sure: body.sure === true }), { maxBody: 2 * MAX_FILE }],
  ['GET', '/api/notes/:id', ({ params }) => {
    const note = getNote(id(params.id));
    if (!note) throw httpError(404, gone('card'));
    return { note, tree: breakdown(note.spanish), lookalikes: lookalikes(note.spanish, { noteId: note.id }), equivalents: equivalents(note.spanish), examples: examplesFor(note.id) };
  }],
  ['POST', '/api/notes/:id/examples', fromPageOnly(({ params }) => generateExamples(id(params.id)))], // asks the AI for new ones
  ['PUT', '/api/notes/:id', ({ params, body }) => updateNote(id(params.id), body)],
  ['DELETE', '/api/notes/:id', ({ params }) => {
    deleteNote(id(params.id));
    return { ok: true };
  }],
  ['POST', '/api/starter', () => addStarterDeck()],

  ['GET', '/api/tags', () => listTags()],
  ['PUT', '/api/tags/:id', ({ params, body }) => renameTag(id(params.id), body.name)],
  ['DELETE', '/api/tags/:id', done(({ params }) => deleteTag(id(params.id)))],

  ['GET', '/api/texts', () => listTexts()],
  ['POST', '/api/texts/preview', ({ body, fromPage }) => {
    const ai = body.ai === true; // "Translate with AI"; without it the dictionary answers
    if (ai) onlyFromThePage(fromPage);
    return previewText({ title: body.title, text: body.text, ai, typed: body.typed });
  }],
  ['POST', '/api/texts', ({ body }) => createText(body)],
  ['GET', '/api/texts/:id', ({ params }) => {
    const text = getText(id(params.id));
    if (!text) throw httpError(404, gone('text'));
    return text;
  }],
  // ?cards=1 also deletes the line cards this text created
  ['DELETE', '/api/texts/:id', done(({ params, query }) => deleteText(id(params.id), { cards: query.get('cards') === '1' }))],

  ['GET', '/api/backup', () => ({ download: `spanishmaxxing-backup-${new Date().toLocaleDateString('sv')}.db`, data: backupFile() })], // sv: Sweden writes dates as 2026-01-31
  // Putting one back (lib/backup.js): the file is sent as it is (`raw`), first to see what it holds, then to use it.
  ['POST', '/api/backup/preview', ({ body }) => previewBackup(body), { maxBody: MAX_BACKUP, raw: true }],
  ['POST', '/api/backup', ({ body }) => uploadBackup(body), { maxBody: MAX_BACKUP, raw: true }],
  ['GET', '/api/backup/earlier', () => ({ decks: earlierDecks() })],
  ['POST', '/api/backup/earlier/:at', ({ params }) => bringBack(id(params.at))],

  ['GET', '/api/breakdown', ({ query }) => describe(query.get('text'))],
  ['GET', '/api/word/:word', ({ params }) => wordDetail(params.word)],
  // ?ai=saved gives the AI's explanation only if one is saved, else the offline notes: it never sends a
  // request, and is what the page asks first. ?ai=0 gives the offline notes only. Otherwise the AI is asked.
  ['GET', '/api/grammar', ({ query, fromPage }) => {
    const ai = query.get('ai') === '0' ? false : query.get('ai') === 'saved' ? 'saved' : true;
    if (ai === true) onlyFromThePage(fromPage);
    return sentenceNotes(query.get('text'), { ai });
  }],
  // ?ai=saved: the same, for the story of a word
  ['GET', '/api/story', ({ query, fromPage }) => {
    const saved = query.get('ai') === 'saved';
    if (!saved) onlyFromThePage(fromPage);
    return story(query.get('text'), { saved });
  }],
  ['POST', '/api/draft', ({ body, fromPage }) => {
    const ai = body.ai !== false;
    if (ai) onlyFromThePage(fromPage);
    return draft(body.spanish, { ai });
  }],

  // What you think of what the AI wrote (lib/opinions.js). With ?text= it answers for that one text.
  ['GET', '/api/opinions', ({ query }) => (query.get('text')
    ? { mine: opinionOn(query.get('kind'), query.get('text')) }
    : { opinions: listOpinions(), told: opinionsTold() })],
  ['POST', '/api/opinions', ({ body }) => addOpinion(body)],
  ['DELETE', '/api/opinions/:id', ({ params }) => removeOpinion(id(params.id))],
  // "Write it again": `current` is the answer on screen; the new one replaces the saved one, and
  // comes with `undo`, the key that puts the replaced one back. `again`: another try at the same rewrite.
  ['POST', '/api/answers/undo', ({ body }) => ({ ok: undoRewrite(String(body.key ?? '')) })],
  ['POST', '/api/story/rewrite', fromPageOnly(({ body }) => story(body.text, { rewrite: String(body.current ?? ''), again: body.again === true }))],
  ['POST', '/api/grammar/rewrite', fromPageOnly(({ body }) => sentenceNotes(body.text, { rewrite: String(body.current ?? ''), again: body.again === true }))],

  // ?free=1 keeps practising when nothing is due
  ['GET', '/api/practice/next', ({ query }) => nextDrill({ free: query.get('free') === '1' })],
  ['POST', '/api/practice/answer', done(({ body }) => answerDrill(body.key, body.rating, { expectReps: Number.isInteger(body.reps) ? body.reps : null }))],

  ['GET', '/api/stats', () => stats()],

  // Ready-made word lists (lib/wordlists.js). Fetching one downloads its words; they become cards a few a day.
  // The top-up comes first, so that a list just fetched or un-paused shows today's words.
  ['GET', '/api/lists', async () => { await listCheckDone(); topUp(); return { ...listLists(), problem: listProblem }; }],
  // How many lists have a change waiting, once the check under way has answered: asked once when the app is opened, for the dot on "Discover"
  ['GET', '/api/lists/waiting', async () => { await listCheckDone(); return { listUpdates: listUpdates() }; }],
  // A word list from a link of your own: look first (nothing is stored), then add. And the sites you allow.
  ['POST', '/api/lists/link/preview', ({ body }) => previewLink(body.url, { trust: body.trust })],
  ['POST', '/api/lists/link', ({ body }) => addLink(body.url, { name: body.name, placement: body.placement === true, trust: body.trust, sure: body.sure === true })],
  ['POST', '/api/lists/sites/forget', ({ body }) => forgetSite(body.site)],
  ['POST', '/api/lists/sites/allow', ({ body }) => allowSite(body.site)],
  ['POST', '/api/lists/:id/fetch', ({ params, body }) => fetchList(params.id, { placement: body.placement === true })],
  ['PUT', '/api/lists/:id', ({ params, body }) => updateList(params.id, body)],
  ['DELETE', '/api/lists/:id', done(({ params }) => removeList(params.id))],
  ['POST', '/api/lists/:id/more', ({ params }) => moreNow(params.id)],
  // (Asking now waits for a check that is already running, because only one runs at a time: it would otherwise find nothing.)
  // When the source has changed: ask it now, see what the change would do, take it in or set it aside, and the record of all of it
  ['POST', '/api/lists/check', async () => { await listCheck; await checkLists({ force: true }); return { ...listLists(), problem: listProblem }; }],
  ['GET', '/api/lists/:id/update', ({ params }) => ({ update: listUpdate(params.id) })],
  ['POST', '/api/lists/:id/update', ({ params, body }) => (body.ignore === true ? ignoreListUpdate(params.id) : applyListUpdate(params.id))],
  ['GET', '/api/lists/:id/changes', ({ params }) => ({ changes: listChanges(params.id) })],
  // "Check what I already know": the next words to judge, and your verdict on one of them.
  // ?rest=1 is the optional second pass, over the words the check takes to be new.
  ['GET', '/api/lists/:id/check', ({ params, query }) => checkWords(params.id, { rest: query.get('rest') === '1' })],
  ['POST', '/api/lists/:id/check', ({ params, body }) => judgeWord(params.id, body.spanish, body.knew, Date.now(), db, { rest: body.rest === true })],

  // The page falls back to the browser's voice when this answers with an error (see public/ui/speak.js)
  ['GET', '/api/speech', ({ query }) => speech(query.get('text'), { slow: Boolean(query.get('slow')) })],

  ['GET', '/api/suggestions', () => ({ connected: storedSuggestions(), offline: offlineSuggestions() })],
  ['POST', '/api/suggestions/generate', fromPageOnly(({ body }) => aiSuggestions({
    focusNoteId: optionalId(body.noteId),
    tagId: optionalId(body.tagId),
  }))],
  // without an API key: a prompt to copy into any chatbot, and its answer pasted back
  ['GET', '/api/suggestions/prompt', ({ query }) => ({ prompt: suggestionPrompt({ tagId: optionalId(query.get('tag')) }) })],
  ['GET', '/api/suggestions/instructions', () => ({ standard: SUGGEST_INSTRUCTIONS })],
  ['POST', '/api/suggestions/paste', ({ body }) => pasteSuggestions(body.text, { tagId: optionalId(body.tagId) })],
  ['POST', '/api/suggestions/dismiss', done(({ body }) => dismissSuggestion(body.spanish))],
];

// '/api/notes/:id' becomes a pattern that captures the id: /^\/api\/notes\/(?<id>[^/]+)$/
const compiled = routes.map(([method, pattern, handler, { maxBody, raw } = {}]) => ({
  method, handler, maxBody, raw,
  regex: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'),
}));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

// The helpers below turn malformed or unwelcome requests into a 400 or 403 ("your request is wrong
// or not allowed") so that they are not logged as a 500 ("the app has a bug"). That keeps the
// terminal log meaningful when debugging.

const MAX_BODY = 1e6; // bytes: how large a request may be, unless its route says otherwise
/** What a request carries, as bytes. */
async function readBytes(req, max = MAX_BODY) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) throw httpError(413, 'too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
/** The JSON body of a request. Always an object, so handlers can read body.x without checking. */
async function readBody(req, max) {
  const bytes = await readBytes(req, max);
  if (!bytes.length) return {};
  let data;
  try { data = JSON.parse(bytes.toString('utf8')); } catch { throw httpError(400, 'invalid JSON'); }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw httpError(400, 'the request body must be a JSON object');
  return data;
}

/** decodeURIComponent throws on a stray % (as in "/api/word/%"); report that as a bad request. */
function decodePath(pathname) {
  try { return decodeURIComponent(pathname); } catch { throw httpError(400, 'malformed URL'); }
}

/**
 * Only pages this server serves may call the API. Without this, any website open in your browser
 * could read your deck or spend your AI credits by sending requests to localhost. Three checks:
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
function checkOrigin(req) {
  // 1. The request must be addressed to this computer by a local name. A hostile site can point
  //    its own domain at 127.0.0.1 ("DNS rebinding"); its requests then arrive with that domain here.
  let host = null;
  try { host = new URL('http://' + req.headers.host).hostname; } catch { /* missing or junk */ }
  if (!LOCAL_HOSTS.has(host)) throw httpError(403, 'forbidden');
  // 2. Browsers label each request with where it came from. Only our own pages ("same-origin") and
  //    an address typed by hand ("none") are accepted. Tools such as curl send no label at all.
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') throw httpError(403, 'forbidden');
  // 3. When the page's address is sent (Origin), it must be this server's own address.
  const origin = req.headers.origin;
  if (!origin) return;
  let originHost = null;
  try { originHost = new URL(origin).host; } catch { /* "null" or junk: not one of our pages */ }
  if (originHost !== req.headers.host) throw httpError(403, 'forbidden');
}

async function handle(req, res) {
  const send = (status, body, type = 'application/json; charset=utf-8') => {
    // nosniff: the browser must treat each answer as the type stated here, never guess another from its contents
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
  };
  try {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { throw httpError(400, 'malformed URL'); }
    const pathname = decodePath(url.pathname);

    if (pathname.startsWith('/api/')) {
      checkOrigin(req);
      for (const r of compiled) {
        const m = r.method === req.method && r.regex.exec(pathname);
        if (!m) continue;
        const body = req.method === 'GET' ? {} : await (r.raw ? readBytes : readBody)(req, r.maxBody);
        const fromPage = req.headers['x-spanishmaxxing'] === 'page';
        const result = await r.handler({ params: m.groups || {}, query: url.searchParams, body, fromPage });
        if (result?.download) { // a file for the browser to save, not JSON for the page (the backup)
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
            'content-length': result.data.length, 'content-disposition': `attachment; filename="${result.download}"` });
          return res.end(result.data);
        }
        return Buffer.isBuffer(result) ? send(200, result, 'audio/wav') : send(200, result);
      }
      throw httpError(404, 'not found');
    }

    // Everything else is a file from public/. The startsWith check stops "../" from escaping that folder.
    const file = path.normalize(path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname));
    if (!file.startsWith(PUBLIC + path.sep)) throw httpError(403, 'forbidden');
    const data = await readFile(file).catch(() => null);
    if (!data) throw httpError(404, 'not found');
    return send(200, data, MIME[path.extname(file)] || 'application/octet-stream');
  } catch (e) {
    // An error with a status is an expected refusal; one without is a bug, so print it for debugging.
    // (A browser that gives up half-way through sending is not a bug either: nobody is left to answer.)
    if (e.code === 'ECONNRESET' || e.message === 'aborted') { res.destroy(); return; }
    if (!e.status) console.error(e);
    try {
      send(e.status || 500, { error: e.status ? e.message : SOMETHING_WRONG, noteId: e.noteId, askTrust: e.askTrust, askSure: e.askSure });
    } catch (failure) { console.error(failure); res.destroy(); } // e.g. the answer was already half sent: never let that stop the server
  }
}

/** Starts the server. Port 0 asks the system for any free port (used by the tests). */
export function start(port = Number(process.env.PORT) || 4757) {
  const server = http.createServer(handle);
  // 127.0.0.1 = reachable from this computer only.
  return new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', () => {
    console.log(`Spanishmaxxing → http://localhost:${server.address().port}`);
    // Without the dictionary the app still runs, but cannot fill in translations, origins or suggestions.
    if (!db.prepare('SELECT 1 FROM ref.words LIMIT 1').get()) {
      console.warn('\n⚠  The dictionary is empty. Stop the app (Ctrl+C), run `npm run setup`, then `npm start` again.\n');
    }
    resolve(server);
  }));
}

/**
 * start(), for the two commands typed in a terminal (`npm start` and `npm run sandbox`). The usual
 * reason for a failed start is that the app is already open, so that is said in a sentence instead
 * of a page of error text. (Opening by double-click has its own answer to this: scripts/launch.js.)
 */
export async function startInTerminal() {
  try { await start(); } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e; // EADDRINUSE: another program is already listening on this port
    console.error(`Port ${e.port} is already in use, so the app is probably open already: try http://localhost:${e.port}. To start it afresh, stop the other copy first.`);
    process.exit(1);
  }
}

// Start straight away when run as `node server.js`, but not when another file imports this one
// (the tests, scripts/launch.js and scripts/sandbox.js do the starting themselves).
// realpathSync: compare real locations, so starting through a shortcut (symlink) still counts.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await startInTerminal();
