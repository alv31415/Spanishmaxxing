# How Spanishmaxxing works

This guide is for reading alongside the code. It assumes you can program but are new to JavaScript, web servers and databases. Each section says what a piece does, where it lives, and why it was built that way.

## 1. The big picture

The app is three things:

```
 Browser (public/)            Server (server.js + lib/)            Files (data/)
┌────────────────────┐  HTTP  ┌──────────────────────────┐  SQL  ┌───────────────┐
│ index.html         │ ─────▶ │ routes: /api/...         │ ────▶ │ user.db       │
│ style.css          │  JSON  │ lib/scheduler, breakdown,│       │ reference.db  │
│ app.js, views/, ui/│ ◀───── │ stats, suggest, ai       │ ◀──── │               │
└────────────────────┘        └──────────────────────────┘       └───────────────┘
                                          │ HTTPS (optional)
                                          ▼
                             Claude, OpenAI or Gemini API
```

- The **browser** only draws things and reacts to clicks and keys. It holds no data of its own.
- The **server** is a Node.js program on your Mac. It answers requests such as "give me the next card" with JSON (a text format for structured data).
- The **database** is two files on disk. All knowledge and all memory of what you have studied is there.

When you press `3` (Good) on a card, this happens:

1. `public/views/review.js` sends `POST /api/review/answer` with `{ cardId, rating: 3 }`.
2. `server.js` finds the matching route and calls `answer()` in `lib/scheduler.js`.
3. `answer()` reads the card row from SQLite, asks `lib/fsrs.js` for the new schedule, writes the updated card and a row in the review log.
4. The browser asks `GET /api/review/next` and draws the next card.

Step 1 also sends how many times the card had been answered when you saw it. If the card was answered since (a double key press, a second tab), the server refuses with a 409 and nothing is recorded twice.

**Why this shape.** A browser UI needs no installation and is easy to restyle. A local server is needed because a web page cannot read files on your disk or keep an API key secret. Everything runs on `127.0.0.1`, which means only this Mac can reach it.

**Why so few dependencies.** Node.js (version 24 or newer) ships with an HTTP server, SQLite and a test runner. The only installed packages are the [AI SDK](https://ai-sdk.dev) and its parts for Claude, OpenAI and Gemini, and the app runs without them.

## 2. Files, in reading order

**The server** (runs in Node.js)

| File | Read it to understand |
|---|---|
| `lib/db.js` | The database tables, settings, and upgrades to an existing database |
| `lib/throwaway.js` | Stops a test that would use your real cards or keys |
| `lib/errors.js` | How a refusal such as "that card already exists" is reported |
| `lib/fsrs.js` | The memory model behind spaced repetition |
| `lib/scheduler.js` | Which card comes next; recording answers; undo |
| `lib/dictionary.js` | Looking words up: meanings, which word a form belongs to, articles |
| `lib/breakdown.js` | How words are built and where they come from; everything the side panel shows |
| `lib/similar.js` | Lookalikes in your deck, and the mix-ups you actually made |
| `lib/practice.js` | The Practice queue: patterns, questions, gap sentences |
| `lib/practice-sentences.js` | The sentences of *ser/estar* and *por/para*, written by hand |
| `lib/false-friends.js` | Spanish words that look like a different English word |
| `lib/latin-american.js` | Everyday words that differ between Spain and Latin America |
| `lib/grammar.js` | "How this sentence works": what each word does in a sentence, and its patterns |
| `lib/examples.js` | "In context": sentences that use a card's word, from your own cards, your texts and the AI |
| `lib/texts.js` | Texts learned by heart: a card per line, and the "what comes next" cards |
| `lib/lookup.js` | What the page asks about text that is not a card yet, and the story of a word |
| `lib/notes.js`, `lib/tags.js` | Cards and tags |
| `lib/starter.js` | The example cards offered to a new user |
| `lib/stats.js`, `lib/suggest.js` | Statistics; suggestions |
| `lib/backup.js` | Putting a backup back: checking the file, keeping the deck it replaces, replacing it |
| `lib/deck-copies.js` | The copies the app makes of your deck before it replaces or upgrades it |
| `lib/csv.js`, `lib/cardfile.js` | Many cards from a file of your own: reading the table (also used for a word list from a link); comparing it with your deck and adding |
| `lib/wordlists.js` | The word lists you have, ready-made (A1 to B2) and from a link of your own: adding and removing one, turning its words into cards a few a day, "check what I already know", and what the Discover page shows of each |
| `lib/list-sources.js` | Where a list comes from: the catalogue, downloading, reading a linked file, the address of a Google Sheet, the sites you allowed |
| `lib/list-updates.js` | Noticing when the source changes a list, showing what that would do, taking it in, and the record of what it did |
| `lib/link.js` | Downloading a file from an address you typed, safely: which addresses the app will go to, redirects, the size and time limits |
| `lib/spanishforge.js`, `lib/zip.js` | Reading the file those lists come in: what is taken from it and what is changed; unpacking a ZIP |
| `lib/ai.js` | The AI providers, their keys, and sending them a question |
| `lib/prompts.js` | What the AI is asked |
| `lib/opinions.js` | Your thumbs up and down on what the AI wrote, and how they are told to it |
| `lib/speech.js` | Reading Spanish aloud with the Mac's voice |
| `lib/wiktionary.js` | Turning a Wiktionary entry into the facts the app keeps (used only by setup) |
| `server.js` | The list of API routes; serving the pages |

**The page** (runs in the browser; section 10 explains how these fit together)

| File | Read it to understand |
|---|---|
| `public/theme.js`, `public/ui/look.js` | Light or dark and the colours: remembered and applied before the page is drawn; the controls in Settings |
| `public/ui/side-menu.js` | The menu at the side of Settings and Help, with the chosen group shown beside it |
| `public/index.html`, `public/app.js` | The fixed frame, and the router: which page to show for which address |
| `public/views/*.js` | One file per page |
| `public/ui/dom.js`, `api.js` | `h()`, which builds every element; `api()`, which makes every request |
| `public/ui/common.js` | Shared small pieces, including `es()`, which draws Spanish text with its stress |
| `public/ui/tree.js`, `panel.js` | The breakdown tree, and the side panel that opens from it |
| `public/ui/compare.js` | The "easy to mix up" box |
| `public/ui/equivalents.js` | The "In Latin America" box, and the Spain / Latin America buttons above a verb table |
| `public/ui/letters.js` | The "How it is said" box, in the side panel and with a card's breakdown |
| `public/ui/grammar.js` | The "How this sentence works" box under a breakdown |
| `public/ui/examples.js` | The "In context" list of example sentences |
| `public/ui/opinion.js` | The two thumbs under something the AI wrote, and "Write it again" |
| `public/ui/card-file.js` | "Import cards from a file", on the Add page |
| `public/ui/wordlists.js` | The "Word lists" part of the Discover page (the check has its own page, `public/views/check.js`) |
| `public/ui/list-link.js` | "Add a list from a link" inside it: the address box, the preview, the question asked once per site |
| `public/ui/speak.js` | Playing sound (the Mac's voice from `lib/speech.js`, else the browser's) |
| `public/ui/card-form.js`, `card-editor.js` | Adding and editing a card, on a page or in the side panel |

**Logic with no drawing in it** (used by the page, the server and the tests)

| File | Read it to understand |
|---|---|
| `public/shared/text-split.js` | Cutting a pasted text into lines |
| `public/shared/tidy.js` | Cleaning text before it is stored: characters nobody can see are dropped |
| `public/shared/messages.js` | Messages used in more than one place, each written once |
| `public/shared/text-of.js`, `limits.js` | Turning a file's bytes into text; how large a file of cards may be |
| `public/shared/spanish.js` | Syllables, stress, rhyme, checking a typed answer, and the "same card" key |
| `public/shared/typed-marks.js`, `align.js` | Where a typed answer went wrong, letter by letter; lining two lists up, to find what is missing and what is extra |
| `public/shared/similar.js` | When two words are easy to confuse, and which letters tell them apart |
| `public/shared/letters.js` | Letters that are not said the way they look (the h of *hola*) |
| `public/shared/verbs.js` | Regular endings, and sorting verbs into patterns |
| `public/shared/review-logic.js`, `latest-only.js`, `one-at-a-time.js`, `keys.js`, `tree-depth.js`, `tree-roles.js` | Small decisions of the pages |
| `public/shared/when.js` | Waiting for a time of day by the clock (the "done" screens look again when something is due) |
| `public/shared/feedback.js` | Where the feedback buttons on the Help page lead: the repository's address, and the text a new issue starts with |

These live under `public/` because a browser can only load files from that folder; the server and the tests import them from there.

**Scripts and tests**: `install.sh` downloads the app and Node.js if needed; `start.command` is the file to double-click; both leave the rest (libraries, dictionary, opening the browser) to `scripts/launch.js`. `scripts/libraries.js` decides whether the installed libraries are the ones this version asks for, by a fingerprint of `package.json` and `package-lock.json` kept in `node_modules/.installed-for`. `scripts/setup.js` builds the reference database, with `scripts/download.js` fetching its files, `scripts/sandbox.js` runs a safe test copy, `scripts/record-demo.js` films the tour shown in the README (`docs/demo.mp4` and `docs/demo.gif`) on a throwaway example deck, going through the pages in the order of the menu (it needs ffmpeg, Chrome and the internet; when to run it is under "Recording the tour again" in section 11), `scripts/check-pages.js` opens every page and reports what is wrong with it, `scripts/browser.js` is how those two find and drive Chrome, `scripts/compare-sibling.js` shows what differs from Mandarinmaxxing in the files the two apps share, which `scripts/shared-files.js` lists (section 13), and `test/*.test.js` has one file per area. `test/helpers.js` is what they share: a throwaway deck, a server to send requests to and a pretend AI. `test/list-helpers.js` is what the word-list tests share on top of that: sample list files, a pretend source that changes its list and a pretend internet. Those tests are in `lists.test.js`, `list-sources.test.js` and `list-updates.test.js`, one per file of `lib/`; `link.test.js` is the careful download alone.

A note on JavaScript modules: `import { x } from './file.js'` pulls a function out of another file, and `export function x` makes it available. That is the only mechanism connecting the files.

## 3. The database

SQLite is a database stored in a single file. You talk to it in SQL, a language for describing which rows you want. There is no database server to run.

You can look inside at any time:

```bash
sqlite3 data/user.db
sqlite> .tables
sqlite> SELECT spanish, english FROM notes LIMIT 5;
sqlite> .quit
```

### Two files

- `data/user.db` holds what you created. It is small and irreplaceable.
- `data/reference.db` holds dictionary data. It is large and can be rebuilt.

**Why split them.** Rebuilding or upgrading the dictionary can never damage your cards, and a backup is one small file (the "Download a backup" button in Settings, `backupFile()` in `lib/db.js`). The button exists because copying `user.db` by hand is not safe: SQLite writes changes to a side file first (`user.db-wal`, the "write-ahead log") and moves them into `user.db` only now and then, so the main file alone can be missing your latest work. `VACUUM INTO` asks SQLite to write a complete fresh copy, which is correct at any moment. `db.js` opens `user.db` and *attaches* the other file under the name `ref`, so one query can use both (`ref.words`, `ref.roots`, …).

**Putting a backup back (`lib/backup.js`).** The running app has `user.db` open, and swapping a database file under a running program is how databases get damaged. So the uploaded file is stored apart, checked, and attached (as `reference.db` is); then every table is emptied and filled from it in one transaction. Until that transaction ends, nothing has changed: a crash, a full disk or a bad row leaves your deck as it was. The check also refuses values that are of the right type but cannot be (`IMPOSSIBLE`): SQLite would take a card in state 7, and the app would then never show it again.

- **The file is not trusted.** It must be a whole SQLite file with our tables, from this version of the app or an older one (`user_version`), with the right kind of value in every column. Triggers, which are commands stored in a database that run by themselves, are refused. Only the rows of our own tables are copied.
- **An older backup** goes through the same `MIGRATIONS` as an older deck.
- **The pages are tried before it is final.** Inside the transaction the queue, the statistics and the lists are worked out once. If one of them fails, everything is taken back.
- **The sites you allowed stay yours.** The setting `linkHosts` (section "Word lists") is not taken from the file, since a backup made by somebody else could name any site.
- **The deck it replaces is kept**, as `data/earlier/deck-<time>.db` (the last five). Going back to it is an upload like any other, so that can be undone too.

**The app's own copies (`lib/deck-copies.js`).** There are two moments when the app changes the whole deck: a backup replaces it, or a new version upgrades its tables. Before each it makes a copy, in `data/earlier/` or `data/before-upgrade/`, and each folder keeps its last five. The time in the file's name says which are the oldest. If the computer's clock was once wrong, some names can lie in the future; counted with the rest, five of those would push out the copy just made. So they are neither counted nor deleted until their date has come.

**When the deck cannot be opened.** Before `openDb()` writes anything, `checkDeck()` opens the file for reading only. A deck last used with a newer version of the app is refused, because this version cannot know what it would damage. A deck that another program is using at that moment is said to be in use, not unreadable: nothing is wrong with the file, and the advice for an unreadable one is to move it away. The lines of `openDb()` after that check read more of the file and write to it, so they can still find it damaged or in use, and say so in the same way. A new deck's tables and its version number are written in one transaction, so a start that is cut off cannot leave a file with the one and not the other. Such errors are marked `forUser`, and `server.js` prints them as a sentence, after whatever SQLite said, for whoever reports it. README.md says what to do in each case.

### Tables in user.db

| Table | One row is | Key columns |
|---|---|---|
| `notes` | A phrase you are learning | `spanish`, `card_key`, `english`, `notes`, `needs_check` |
| `cards` | One way of being asked about a note | `note_id`, `direction`, `state`, `due`, `stability`, `difficulty` |
| `reviews` | One time you answered a card | `card_id`, `ts`, `rating`, `mode`, `duration_ms`, `prev` |
| `tags` | A label you invented, such as "colours" | `name` |
| `note_tags` | One tag on one note | `note_id`, `tag_id` |
| `suggestions` | A suggestion from an AI, or a dismissed word | `spanish`, `reason`, `status`, `tag` |
| `mixups` | A word you gave in place of another | `note_id`, `word`, `count` |
| `drills` | One grammar pattern you have practised | `key`, `state`, `due`, `stability` |
| `ai_cache` | A stored answer from an AI | `key`, `response`, `model` |
| `opinions` | What you thought of something the AI wrote | `kind`, `verdict`, `reason`, `text`, `context` |
| `ai_examples` | An example sentence the AI wrote for a note (the dictionary's own are in `ref.examples`) | `note_id`, `spanish`, `english`, `sense` |
| `word_lists` | A list you added, ready-made or from a link (then with its `url`) | `id`, `tag`, `placement`, `paused`, `extra_day`, `extra_cards`, `etag`, `checked_at`, `pending`, `ignored` |
| `list_words` | One word of a fetched list | `list_id`, `position`, `key`, `also`, `spanish`, `english`, `american`, `met` |
| `list_changes` | One word a list's source changed after you fetched it | `list_id`, `ts`, `applied`, `kind`, `before`, `after`, `card` |
| `texts` | A passage you are learning by heart | `title`, `tag` |
| `text_lines` | One line of a text: which note it is, and where it sits | `text_id`, `position`, `note_id` |
| `settings` | One setting | `key`, `value` |

There is also a *view*, `offered_words`. A view is a saved query that can be read like a table but stores nothing. This one is `list_words` without the American words, unless "Show Latin American words" is on. Every query that counts or hands out words reads it, so that rule is written in one place instead of ten.

**Why notes and cards are separate.** A phrase has one set of facts but two things to remember: understanding it (ES → EN) and producing it (EN → ES). You forget these at different rates, so each gets its own schedule. Editing the note fixes both cards at once. This is the same model Anki uses.

**Texts.** A text adds no new kind of thing to review. Each line is an ordinary note, so search, tags, breakdowns and the schedule work on it unchanged. `texts` holds the title and `text_lines` says "note 40 is line 3 of text 2". Every line also carries the title as a tag, which is how Review narrows to one text; the text remembers the name of that tag in its own column (`texts.tag`), so renaming the tag does not lose it. What is new is a third card per line, with `direction` set to `next`: its question is the lines before it (`cueFor()` in `lib/texts.js`), its answer the line itself. A refrain ends the same way every time while a different verse follows, so when the same lines come up in several places the question also shows the last line before them that occurs only once, with a ⋯ after it if lines are left out in between. A note has one `next` card at most, so a line that is repeated is asked about at its first place only.

**Editing a text you have translated.** A preview belongs to the text it was made from, so it goes when you edit the text. Its translations do not: `keptTranslations()` in `shared/kept-translations.js` remembers them by line, yours and the AI's, and the next preview gives each line its own back. Lines are compared as cards are, so changing a comma or a capital keeps the translation.

**Listening cards.** A card with `direction` set to `listen` plays the Spanish and asks you to type it. They exist only while "Listening cards" is on in Settings, which it is not to start with. `setListening()` in `lib/db.js` makes one for every note when you switch it on, and `createNote()` for each note added after that. Switching it off deletes those never studied, which hold nothing, and leaves the rest: a studied card carries what you remember, so it waits, unseen, until you switch the setting on again. Doing it this way, and not giving everybody the cards and hiding them, means a deck that does not use them is exactly what it was before they existed.

**Why tags need two tables.** A note can have several tags, and a tag can be on many notes. A single `tag` column on `notes` could hold only one, and a comma-separated list in that column would be awkward to search and rename. The standard answer is a third table with one row per pairing: `note_tags` says "note 12 has tag 3". Finding a tag's cards, or a card's tags, is then one lookup in that table. Renaming a tag changes one row in `tags` and every card follows. (A word list remembers the name of its tag in `word_lists.tag`, so `renameTag()` updates that too, and the tag cannot be deleted while the list is there.) The code is in `lib/tags.js`.

**Tags and review.** Choosing a tag on the Review page only filters which cards the queue offers (the `SCOPE` condition in `lib/scheduler.js`). Progress lives on the card, never on the tag, so a card with two tags has one schedule and is done for both once reviewed. The daily limits of new cards are likewise counted across the whole deck. The page remembers the tag from one day to the next, so when the tag has nothing left, the "done" screen says how many cards are waiting outside it (`elsewhere`, worked out in `reviewNumbers()` in `server.js`) and offers a button back to all cards.

**Tags elsewhere.** Stats has a "By tag" table (`stats()` in `lib/stats.js` joins `note_tags` to `cards` and `reviews`). On Discover, an AI can be asked for ideas to grow one tag: the tag's name and cards are sent along with the deck, each idea is stored with that tag name in `suggestions.tag`, and adding the idea gives the new card the tag. The offline suggestions do not use tags, because the dictionary knows which words are relatives of yours but not what topic they belong to.

**Upgrading an existing database.** `USER_SCHEMA` in `lib/db.js` describes the newest shape of every table, and `CREATE TABLE IF NOT EXISTS` builds it for a brand-new file. It does nothing to a table that already exists, so a change to an existing table is also written as a numbered step in the `MIGRATIONS` list. Every SQLite file has one spare integer called `user_version`; the app stores in it how many steps that file has had. A brand-new file is marked as fully up to date straight away; an existing file runs only the steps it is missing, when the app starts. To change the schema: edit `USER_SCHEMA`, then append one function to `MIGRATIONS`. Never edit or reorder old steps, because existing files have already run them. A whole new table needs no step: `CREATE TABLE IF NOT EXISTS` makes it in an old file too, which is how the word-list tables arrived. At start-up all the steps a file needs are one transaction (`upgrade()`): if one fails, the deck is as it was before the first, and the version of the app you had can still open it.

**What counts as the same card.** Two cards are the same when their words and numbers match, ignoring capitals and punctuation (`cardKey()` in `shared/spanish.js`), so "hola" and "¡Hola!" cannot both exist. Accents and articles count: *si* and *sí*, *el cura* and *la cura* are different cards. So do digits: *tengo 3 gatos* and *tengo 5 gatos* are two cards. And so do a plus or a hash straight after a letter of our alphabet or a digit: *C*, *C++* and *C#* are three cards, while in *#hola* and *dos + dos* they are punctuation as before. (Until step 6 of `MIGRATIONS` only the letters counted, and until step 7 no plus or hash did, so those clashed; each step works every stored key out again, for cards, list words and recorded mix-ups. A typed answer is marked the same way: the number is part of the answer, and so are the plus signs.) Characters nobody can see, which copying from a web page can leave inside a word, are taken out first (`public/shared/tidy.js`): otherwise *gato* would become a card reading "ga to" to the app and "gato" to you. The same cleaning is done wherever text arrives: the Add form, the side panel, tags, texts, files and downloaded lists. One such character is kept in meanings and notes, the joiner that holds an emoji such as 👩‍🚀 together. Each note stores those words in a second column, `card_key`, which has a `UNIQUE` index. An index is a sorted lookup table the database keeps beside the real one: it makes "is there a note with this key?" instant however big the deck is, and `UNIQUE` makes the database itself refuse a second note with the same key. So the rule holds even if some future code forgets to check. `createNote` and `updateNote` in `lib/notes.js` look the key up first so they can give a friendly message, and the Add page, suggestions and statistics compare the same way (`cardKey()`).

**Why a review log.** `reviews` is never needed to schedule the next review; `cards` already has the current state. It exists so statistics can be computed, so undo is possible (`prev` stores the card as it was before the answer), and so the scheduler's parameters could one day be tuned to your own memory.

**What is not stored.** There is no table of words you know or of where they come from. Those are computed from `notes` each time (see section 6). With a few hundred cards this takes milliseconds, and stored copies could drift out of sync with the notes.

### Tables in reference.db

| Table | One row is |
|---|---|
| `words` | A dictionary entry: part of speech, gender, meanings, etymology, how common it is |
| `forms` | An inflected form and its dictionary word: *casando* → *casar*, "gerund" |
| `roots` | An older word a Spanish word comes from: *mano* ← Latin *manus* |
| `links` | Two related Spanish words: *cansar*, *descansar* |
| `conj` | A verb's full conjugation |
| `examples` | A sentence with its translation |

### Reading the SQL

Queries look like this one, simplified from `nextCard()` in `scheduler.js`:

```sql
SELECT c.*, n.spanish, n.english
FROM cards c JOIN notes n ON n.id = c.note_id
WHERE c.state = 2 AND c.due < :dayEnd
ORDER BY c.due LIMIT 1
```

Read it as: take cards (`c`) together with the note each belongs to (`n`); keep those in review state that are due before the end of today's study day; return the earliest one. `:dayEnd` is a *named parameter*: the code supplies its value separately (`.get({ dayEnd })`), and SQLite treats it strictly as data. Values are never pasted into the SQL text, which is what makes it impossible for odd input to change the query.

`tx(db, fn)` in `db.js` runs several writes as one *transaction*: either all of them happen or none do. `answer()` uses it so a card can never be updated without its log row. A `tx()` called inside another one joins it: SQLite has no transactions within transactions, so the outer one decides for both.

**Keeping work that would only be repeated.** To say "3 of your cards use this word", `deckIndex()` in `lib/breakdown.js` reads every card and notes which dictionary words each contains. That is wanted at every pause in your typing on the Add page, though the cards rarely change in between. So the last index is kept and used again until the database has changed. SQLite itself says whether it has: `total_changes()` counts the rows this program has written, and `PRAGMA data_version` moves when another program writes. Asking SQLite is safer than having every function that edits a card remember to throw the index away, because one that forgot would show old numbers. Inside a transaction nothing is kept, since the transaction could still be undone.

## 4. Spaced repetition (`lib/fsrs.js`)

The idea: review something just before you would forget it, and each successful review lets you wait longer.

The app uses **FSRS**, the algorithm in current versions of Anki. It keeps two numbers per card:

- **Stability**: how many days until your chance of recalling the card falls to 90%. This number grows with each success.
- **Difficulty**: from 1 to 10, how hard this card is for you. Harder cards gain stability more slowly.

From stability, the chance of recall after `t` days follows a forgetting curve (`retrievability()`), and the next interval is the point where that curve crosses your target (90% by default, changeable in Settings).

What each button does to a card in long-term review:

| Button | Stability | Difficulty | Next step |
|---|---|---|---|
| Again | drops sharply | rises | back in 5 minutes, counted as a lapse |
| Hard | grows a little | rises slightly | shorter interval |
| Good | grows | unchanged | normal interval |
| Easy | grows a lot | falls | longer interval |

New cards first pass through short **learning steps** (1, 5, 10 minutes) so you see them a few times in the first session before they move to day-scale intervals.

`schedule(card, rating, now)` is a *pure function*: it takes a card and returns the new values without touching the database. That makes it easy to test (see the tests) and lets `preview()` call it four times to show the interval on each button.

**Why FSRS instead of the older SM-2.** SM-2 multiplies the interval by a fixed "ease" factor. FSRS models forgetting directly, handles late and early reviews properly, and has been measured to need fewer reviews for the same recall. The constants in `W` are published defaults fitted to a large number of learners.

### The queue (`lib/scheduler.js`)

`nextCard()` picks in this order:

1. Cards in a learning step that are due.
2. Review cards that are due today, most overdue first (counted to the end of today, and weighed against how long each was remembered).
3. A new card, if today's limit is not used up. There are three limits: one for your own cards, one for cards made by a word list and one for the lines of a text (section 7).
4. A learning card due within 20 minutes, so a session can finish.

Some details worth knowing:

- The study day starts at 04:00, so a late-night session counts for the day you started it.
- A review is due for the whole of its study day, from 04:00. A card answered at 21:00 and due tomorrow is there tomorrow morning, not only from 21:00 on. The date saved with the card is as exact as before: only the question "is it due yet?" looks at the day (`opensAt()`, `isDue()` and `dayEnd()` in `lib/scheduler.js`, which every place that asks the question uses). A card you are still learning, or learning again after forgetting it, comes back after minutes and keeps them. And a review answered today is never due again before tomorrow (`reschedule()`): that only matters on the day the clocks go back, which has 25 hours, so that "a day later" can still be today.
- A new card is held back if another card of the same note was studied today. Otherwise seeing ES → EN would give away EN → ES a minute later. A word therefore takes two days to introduce fully, a line of a text three, and one day more with listening cards on.
- The "new" number above the card is how many new cards you will really be shown today, not how many are unstudied. Showing one card makes others wait (the rule above), so three things are allowed for: a phrase gives one new card a day; a phrase whose other card is due right now will have that one answered first (due cards always come before new ones), and its new card is held from then on; and a word that looks like one taken before it in the queue is held once that one has been met. `showableNew()` goes through the queue in order and leaves all of these out. A card being learnt whose step ends only later today changes nothing, because the new one can be shown before it (a review due later today is due already), and neither does a due card of a direction you switched off.
- A daily limit counts answers whose card was new just before (`prev.state = 0`; every answer stores in `prev` what the card was like). Undoing the answer deletes that row, so it gives the place back.
- A word you have not met yet is also held back for the day if it looks like a word met for the first time today (`offerable()` in `newCards()`). Learning *hambre* and *hombre* together is what makes people confuse them. Only two first meetings are kept apart: a word you already study in one direction is never held by this. SQL cannot judge likeness, so this is done in JavaScript: the few words met today are looked up first (`firstMetToday()`), and a waiting word is compared with those when its turn comes. The "Easy to mix up" setting switches the rule off.
- New cards come in the order their notes were created, and within a note in the order `es2en`, `en2es`, `listen`, `next`. This holds across the three limits: a phrase whose limit is full is passed over, and the next one with room is taken.
- The "done" screen says why new cards wait (`waitingNote()` in `public/shared/review-logic.js`). It uses the same numbers: `newHeld`, and `newHeldAlike` for those held by the lookalike rule.

**Why a large pile of new cards does not slow the queue down.** Cards that are due are found through an index (`cards_due`): a sorted list the database keeps beside the table, so it goes straight to them however large the deck is. New cards are harder, because whether one can be shown depends on rules no index answers: was another card of its phrase studied today, does its word look like one met today. Checking every new card takes longer the more of them wait.

So `counts()` and `nextCard()` never look at all of them. `newCardsInOrder()` reads the new cards one at a time in the order they will be offered, each is checked only when it is reached, and the reading stops as soon as the question is answered: today's limits are full, or a card is found. Three things make that possible:

- **An index in the right order.** `cards_new` holds only the new cards, phrase by phrase, so the next one is looked up, not sorted for. (An index declared with `WHERE state = 0` is a *partial* index: a card leaves it once it is studied.) The order is by the note's number, which is the order the notes were created in, because a new note always gets a higher number than every note there is.
- **One stream per limit.** Once your own limit is full, a single stream would read on in search of a list card, and in a deck without any it would go through the whole pile to find that out. So the cards of each limit are read through an index that leads straight to them (`notes_source` for lists and texts, `cards_new_next` for "what comes next" cards, `note_tags_order` when you review one tag), and the streams are merged back into one order.
- **The explanation only where it is shown.** `newTotal`, `newHeld` and `newHeldAlike` need the whole pile counted and every waiting word compared with today's. Only the "done" screen shows them, so the server asks with `why: 'whenDone'`, and they are worked out only when there is nothing to show.

`nextCard()` goes on with the cards `counts()` has just checked, so the number and the card cannot disagree. To see how SQLite would answer a query, put `EXPLAIN QUERY PLAN` in front of it: "USE TEMP B-TREE FOR ORDER BY" means it would sort everything first. A test checks that none of these queries does.

## 5. Words: stress, origins and lookalikes

### Syllables and stress (`public/shared/spanish.js`)

Spanish spelling says exactly where a word is stressed, so no dictionary is needed. `syllables()` groups the vowels (two strong vowels split, *le-er*; a weak one joins its neighbour, *bue-no*, unless it carries an accent, *pa-ís*), then shares out the consonants between them. `stress()` applies the school rule: a written accent marks the syllable; otherwise words ending in a vowel, n or s stress the second-to-last, and the rest the last. An s after another consonant does not count (*ro-bots*), and sub- keeps its b before an r (*sub-ra-yar*). Adverbs in -mente keep the stress of their adjective as a second one; words that only look like them (*alimente*, *vehemente*) are listed in `NOT_ADVERBS`.

Compared with the hyphenations and pronunciations in Wiktionary, the syllables agree for over 99% of about 155,000 words, and the stress for 99.8%. The rest are almost all English loanwords such as *software*.

Stress is shown on the question side of a card too. It gives nothing away, because the spelling already contains it.

### Marking a typed answer (`public/shared/typed-marks.js`)

`checkTyped()` in `spanish.js` gives the verdict: right, accents, article or wrong. `compareTyped()` says where the mistake is. It lines up what you typed with the answer in the cheapest way (`align()` in `public/shared/align.js`), where a wrong, extra or missing letter costs 2 and a wrong accent 1. This is the classic "edit distance", and the walk back through its table gives the marks. *pero* for *perro* comes out as per_o, and in *cancion* only the o is marked.

It does this twice. Words are lined up first, so that a forgotten word leaves one gap instead of shifting everything after it; then the letters inside each pair of words. Before that, `cutJoined()` looks for forgotten spaces: *tengohambre* is nearly the same as *tengo* and *hambre* written together, so it is cut there and shown as tengo_hambre. When more than half of a word is different it is another word, not a slip, and all of it is crossed out. For an English answer, what you typed is compared with whichever of the card's meanings it is most like.

### Origins (`lib/wiktionary.js`, `lib/breakdown.js`)

Everything the app says about where a word comes from is Wiktionary's text, cleaned up and linked. Setup also reads the links inside that text to fill the `roots` table, and words that share a root are shown together. That is all it takes for *miércoles* to lead to *lunes* and *viernes*: each comes from a phrase with Latin *dies*.

Two traps are handled on purpose, because the app should not teach anything false:

- **Languages named for comparison.** "Compare Portuguese *mão*" does not mean the word is Portuguese. A word after "compare" or "cognate with" is not counted as an ancestor, until that sentence or bracket ends.
- **Topics posing as families.** Wiktionary's "related" lists mix *cansar, cansancio* with *noche, tarde*. Only words that visibly share a stem are kept (`kin()`).

With an AI set up, `tellStory()` retells the entry in a few sentences. It is given the recorded etymologies and told to add no history of its own. The panel keeps the source under the story, so it can be checked. A word with no recorded origin gets no story. The panel asks for one when you press its button, or by itself if you chose that in Settings (see [The AI](#8-the-ai-libaijs-and-libpromptsjs)).

### Lookalikes (`public/shared/similar.js`, `lib/similar.js`)

`likeness()` compares two words: only an accent apart, the same letters in another order, one letter apart, or the same rhythm and rhyme. Rhymes on common endings (-ar, -ado, -ción) are ignored. Forms of one word (*hermano*, *hermana*) are not lookalikes.

Only words in your deck are compared, and Review shows only those you have already studied: a lookalike you have never met cannot confuse you, and showing it would plant the confusion.

The setting `mixUps` ("Easy to mix up" in Settings, on by default) switches this off: `lookalikes()` then returns nothing, so the box disappears from Review, a card's page, the side panel and the Add form, and the queue no longer keeps lookalikes a day apart. What you type by mistake is still recorded, still shown in Review right after you typed it, and still listed on Stats.

When a typed answer is wrong, `recordMixup()` checks whether it was another word. If so the pair is stored, and from then on each card shows the other, even if they look nothing alike.

### Letters (`public/shared/letters.js`)

`letterNotes()` lists the letters of a word that an English speaker would misread, by rules on the spelling alone. Compared with Wiktionary's pronunciations for 22,600 common words, about 15 disagree, nearly all loanwords. Words with letters Spanish does not use (*hobby*, *whisky*) and a short list of other loanwords get no notes, because the rules would mislead.

`sameSound()` respells two texts with one letter per sound and compares them. A listening card needs it: *vaca* and *baca* cannot be told apart by ear, so typing one for the other gets "It sounds the same, but it is written differently" and a suggested Hard, not Again.

### The breakdown tree

`breakdown(text)` returns a tree of plain objects: phrase → words → the dictionary word a form belongs to → prefix, base, ending. `seen` says how many of your cards contain a word in any form, which drives the solid or dashed outline. The server always sends the whole tree; how much is open is decided in the browser by `public/shared/tree-depth.js`.

## 6. Practice and statistics

### Practice (`lib/practice.js`, `public/shared/verbs.js`)

The menu calls this page **Practise grammar**, and Review **Review words**. The code and this document use the short names.

What is scheduled is a **pattern**, such as "present: e → ie", not a verb form. It has the same memory numbers as a card and comes due as a card does (a pattern in review from 04:00 on its day), and each time it is asked with a different verb and person. Spanish has hundreds of thousands of verb forms but only a few dozen patterns, so this keeps the workload small and tests the rule, not one memorised answer.

A new pattern is taught before it is asked. `verbLesson()` sends when the tense is used and one verb in full, normally another verb than the one asked, so that the rule has to be applied; where a rule cannot give the forms (*tuve*, *hice*), it shows the verb itself the first time. "Show the rule" opens the same lesson during any question, but never with the asked verb's own table.

The forms always come from the dictionary. `patternOf()` only sorts them, by comparing the real forms with what a regular verb would have. Spelling changes that keep the sound (*busqué*, *cojo*) are their own pattern and are not called irregular. Nor are three small groups in the preterite. *Ver*, *criar* and *guiar* have regular endings, written without an accent where the form has one syllable (*vi*, *crie*, *guio*). *Bullir* and *gruñir* only lose the i of the ending after ll or ñ (*bulló*, *gruñeron*), and *reñir* does that and changes its stem as well (*riñó*). *Reír* is sorted with *pedir*: its third persons change (*rio*, *rieron*), and a written accent more or less does not count as a change.

Verbs come from your deck first, then from the most common ones. When a suitable example sentence uses the form, the question is that sentence with a gap; otherwise it is asked without one. Wiktionary's examples were not written as exercises, so two things are checked. Vulgar ones are left out (`VULGAR`, and the examples of words that are only vulgar). And `fits()` asks whether the sentence shows the person and the tense: *trabajamos* is present and past, *comía* is *yo* and *él*, and *siga las instrucciones* is a command, so those are dropped unless the sentence itself settles it.

Verbs such as *suceder* and *llover* are asked only in the third person (`personsOf()`).

The sentences of *ser/estar* and *por/para* are written by hand in `lib/practice-sentences.js`. They used to be Wiktionary's too, but in many of those both words are right (*¿por qué eres / estás tan triste?*), and no rule can see that.

The rule shown for a pattern has to be true of every verb in it. `patternText()` gives the label and the rule, with another text where a pattern works differently in one tense, and a test in `test/text.test.js` compares the rules that are easiest to get wrong with the real forms.

### Spain and Latin America (`lib/latin-american.js`)

The app teaches the Spanish of Spain. `equivalents()` finds words of a text that are different in Latin America, in any form (*aparqué* → *estacionar*), and the other way round (*carro* → *coche*). The list is written by hand, because the region labels in Wiktionary are too uneven to pair words up automatically. Some of its nouns are spelled like a verb form or have another meaning: `asNoun()` keeps *yo paro* from being unemployment, and `SAME_EVERYWHERE` lists the rest (*el papa* is the Pope, *la papa* a potato). The server always sends what it finds; the page shows it only when the setting `latinAmerica` is on. A verb table can be switched to Latin America on the spot: `latinAmericanRows()` puts *ustedes*, with the form of *ellos*, in the place of *vosotros*.

### How a sentence works (`lib/grammar.js`)

The breakdown explains one word at a time, which cannot say why it is *me gusta* and not *yo gusto*. `sentenceNotes()` looks at the whole sentence:

- **Offline**, `PATTERNS` holds about 35 common patterns, each with a test that looks at the words and their forms (*cuando* followed closely by a present subjunctive). When unsure a test says no, and at most three patterns are shown.
- **With an AI**, it returns one line per word on its job in this sentence, usually one pattern (two at most), and two new sentences built on the same pattern to try ("Say it yourself"). Each of those can be added as a card with one click, and each of its words opens the side panel, where that word alone can be added. Its instructions (`explainSentence()` in `lib/prompts.js`) ask for everyday words, for a fixed expression to be called one, with a picture that leads from its words to its meaning, and for "usually" rather than "never" where speakers differ. The patterns come before the words in the answer on purpose: labels written before the explanation were sometimes wrong.

The page (`ui/grammar.js`) first asks with `?ai=saved`. The server answers with the AI's explanation if this sentence was explained before, which costs nothing because it is in `ai_cache`, and with the offline notes otherwise. The AI itself is asked with `?ai=1`, when you press the button or at once if you chose that in Settings. When the roles arrive, `applyRoles()` puts them into the tree in place of the dictionary meanings, but only if they match its words one for one.

### Words in context (`lib/examples.js`)

"In context" lists sentences that use a card's word. They come from three places, and `examplesFor()` puts them together: sentences the AI wrote for the card, which are saved in `ai_examples`, longer cards of your own, and lines of your texts (cards too, shown with the title of the text). The last two are looked for each time, so nothing is stored for them and they can never be out of date.

A card of more than four words, not counting a leading article, is a sentence itself (`isSentence()` in `public/shared/spanish.js`). It is treated differently, because a new sentence built around your whole sentence would teach little:

| Card | Something found | Nothing found |
| --- | --- | --- |
| Word or short phrase | The examples, and the AI button | "No examples yet", and the AI button |
| Sentence | The examples, no button | No box |

For a sentence, "found" means that a longer card or a line of a text holds it word for word (`holdingSentence()`), ignoring capitals and punctuation. The page leaves the button out, and `generateExamples()` refuses the request as well, since hiding a button does not stop a request made another way. If a word card with saved AI sentences is edited into a sentence, they stay in `ai_examples` but are not shown.

The interesting part is deciding whether a sentence contains a word, `uses()`:

- **Any form counts.** Each word of the sentence is taken back to its dictionary form (`lemmasOf()`), so *dormí* is an example of *dormir*. Pronouns stuck to a verb are taken off first: *dímelo* → *di* → *decir*. A verb with *-se* also needs a *me*, *te*, *se*… nearby, so "Ayer dormí mal" is no example of *dormirse*.
- **One spelling can be two words.** *Casa* is a house, or "marries". `readingsAt()` lets the neighbouring words decide:
  - A verb comes after *me*, *te*, *se*, *no* or *yo* (*se casa*, *no para*), and after *he*, *ha* comes a participle (*he hecho*).
  - A noun has something before it (*mucho trabajo*, *de vino*). So a would-be noun that opens the sentence ("Trabajo en Madrid") or follows another noun ("Mi primo vino ayer") is a verb.
  - *Fue* is *ir* before *al* and after *se*, and *ser* before *un* or *muy*.
  - An article of the other gender rules a noun out, which keeps *el cura* and *la cura* apart.
  - When none of this settles it ("Como pan": I eat bread, or like bread), the sentence counts for neither word. No example is better than a wrong one.

  The rules were tuned on some 240 tricky sentences, then tried on 81 new ones: 77 were right, 4 were left unused and none was wrong. Taking the usual reading each time, as a first version did, got 53 right and 14 wrong. Some mistakes will remain: in "La mata cada día" (he kills her every day), *mata* is taken for *la mata*, a bush.
- **The AI's sentences are checked more loosely.** It was asked for this very word, so any possible reading will do. A sentence without the word is dropped before saving.

The dictionary's own sentences are left out on purpose. They were tried here: they do not say when they are slang or Mexican ("El museo se mira chingón"), which on a card would be taken as normal Spanish of Spain. They stay in the side panel, among everything else about the word.

Asking again replaces the saved sentences. If you change the card to another word, its old sentences no longer contain it, so they are not shown, but they are not deleted either: correcting a typo should not throw away something you paid for.

### Statistics (`lib/stats.js`)

Every number on the Stats page is computed on request from the notes and the `reviews` log. Nothing is stored, so it cannot drift out of date.

Cards are counted only in the directions chosen in Settings, and listening cards only while they are switched on (`studiedDirections()` in `lib/scheduler.js`), so "coming due" never lists cards Review will not offer. Past answers are all counted, whichever direction they were in. The Cards page goes by the same cards when it says where a card is in its life (`listNotes()` in `lib/notes.js`): studying one direction only, a card would otherwise say "started" for ever, because its card of the other direction stays new.

"Minutes today" adds up how long each card was on screen before you graded it (`reviews.duration_ms`). At most two minutes count for one card, because a longer time usually means you walked away.

## 7. Suggestions (`lib/suggest.js`)

**Offline.** First relatives of words you have (from `links` and `roots`), at most two per word, the most common first; then the most frequent words of Spanish you do not have. Words of a list you fetched are left out, because they arrive by themselves. Anything that looks like a word you are still learning is left out until you know it.

**An AI.** The server sends cards from your deck (Spanish and English only) and asks for opposites, missing members of sets, words for the same conversation, and short sentences that show a useful structure. The reply is checked by code: words you have or were already offered are dropped.

**Which cards are sent (`deckSelection()`).** Not the whole deck: at a few thousand cards that would be tens of thousands of tokens on every click, and more than many chatbots accept. The AI needs the deck for two things, to see what you collect and at what level and to have cards to hang ideas on, and 150 cards are enough for both. They are chosen in this order until there are 150:

1. when the ideas are for one card: that card and up to 40 cards related to it;
2. your own cards added in the last month, newest first (at most 50);
3. your own cards you have studied, then your other own cards, then word-list cards and lines of texts you have studied.

"Your own" means every card that did not come from a word list. A list card says nothing about your taste, and one you have not studied is not something you know, so those are never sent: the AI is told the name of the list instead ("has A1, do not suggest its words").

Two cards are *related* when they contain the same word in any form, or words Wiktionary lists as relatives (*comer*, *la comida*). When a group in step 3 does not fit, its cards are taken two ways in turn. One is the least explored card: related to few others, and with few earlier suggestions hung on it, which pulls ideas towards corners of the deck nothing has grown from yet. The other is drawn at random, so the selection also resembles the whole deck and two requests in a row differ. For a tag, its cards are sent (the newest 150 at most) plus at least 30 others to show your level, so up to 180 in all.

Not suggesting what you already have does not depend on what the AI was shown: `store()` drops any idea that is a card, is waiting on Discover, was dismissed, or is on a word list you fetched. The AI is also given the newest 200 waiting and dismissed ideas, so that it does not spend its answer on them.

Two settings change what is asked: `interests` is added to the request, and `suggestPrompt` replaces the standard instructions (`SUGGEST_INSTRUCTIONS` in `lib/prompts.js`). The rules the app depends on are always added after them.

Without an API key, `suggestionPrompt()` gives the same request as a text for any chatbot, and `pasteSuggestions()` reads the answer. Chatbots add remarks and leave out fields, so `parseSuggestions()` looks for the JSON inside the text and only insists on the Spanish and the English.

### Word lists (`lib/wordlists.js` and two files beside it)

A word list is somebody else's selection of useful words, here four levels made by SpanishForge. These decisions shape the code.

The code is three files, and each builds only on the ones before it in this table. `list-updates.js` may import from both of the others and `list-sources.js` from neither, so no two depend on each other and each can be read by itself. A test in `test/list-sources.test.js` reads their import lines and fails if one points the wrong way.

| File | What is in it | Functions named below |
|---|---|---|
| `lib/list-sources.js` | The internet and the file: nothing about cards | `CATALOGUE`, `readLinkList()`, `fileAddress()`, `askFirst()`, `siteAllowed()`, `forgetSite()` |
| `lib/wordlists.js` | The lists you have, and words becoming cards | `fetchList()`, `addLink()`, `previewLink()`, `storeList()`, `replaceGuesses()`, `classify()`, `feedLists()`, `moreNow()`, `makeCard()`, `judgeWord()` |
| `lib/list-updates.js` | A list changed at its source | `checkLists()`, `listUpdate()`, `changeItems()`, `cardEffect()`, `applyListUpdate()`, `ignoreListUpdate()` |

**Why SpanishForge.** The obvious source, a list by an institution, does not exist in a form that may be reused: the Instituto Cervantes publishes its syllabus but not under an open licence. Of the open lists that were compared, this one has levels, meanings and grammar in one file, and the fewest mistakes. It was written by AI, which the page says plainly. All 4,700 entries were read through, and it was measured against lists made by people:

| Compared with | Shared words | Result |
|---|---|---|
| The British school vocabulary (NCELP) | 1,412 | 99% share a meaning; for 96% it is the main one |
| The levels of the iRead4Skills project | 2,590 | 66% have the same level, 99% are within one |
| The syllabus of the Instituto Cervantes | the words found in both | 42% have the same level, 90% are within one |

Of the words in the Cervantes syllabus, the lists contain 75% at A1, 67% at A2, 58% at B1 and 44% at B2: the gaps are real.

**The words are not in the app.** `CATALOGUE` only describes each list. `fetchList()` downloads the file, and `readLevel()` in `lib/spanishforge.js` takes one level out of it. The file is a ZIP, and Node.js can undo the compression but has no function that opens a ZIP, so `lib/zip.js` does the little that is needed. A downloaded file is somebody else's data: `fileFromZip()` checks every position, the size and the checksum before trusting them, and `readLevel()` skips any entry not shaped like a word.

**What is changed in the words (`lib/spanishforge.js`).**

- Nouns get their article, by the same rule as everywhere else (`putArticle()`): *el agua*, *las gafas*.
- A verb and its *-se* form are one card, under the form that is taught first. Where the other form means something else, the card says so: *dormir*, "to sleep; (with -se) to fall asleep". It does not write *dormirse* there, because on an English → Spanish card that would give the answer away.
- Twelve spellings are really two words: *el cura* is a priest and *la cura* a cure. The source gives each spelling one entry, so `TWO_WORDS` spells them out by hand.
- Set phrases have no frequency, so they are spread evenly through the list instead of all coming last.

**A list's tag is its own.** A list puts its tag on every card it makes, and the tag is how you review the list alone. So no other tag may have that name: `fetchList()` refuses a ready-made list while a tag of yours called A1 is on other cards, or while another list uses that tag (after you renamed A1's tag to A2, say), and asks you to rename the tag first; `renameTag()` refuses to rename a tag into a list's, also when the list has made no card yet and the tag does not exist so far. A list from a link is refused under such a name when it is added (`nameProblem()`, `tagProblem()`).

**A list word is not a card.** Nothing is added to your deck by fetching. A word becomes a note, with its cards, only when one of three functions makes it: `feedLists()` (the daily pace), `moreNow()` (ten at once) or `judgeWord()` (the check). No column records which words have become cards. A word is "waiting" exactly while no note has its key: `list_words.key` is compared with `notes.card_key`, the same key that forbids duplicate cards. `list_words.also` is a second key that counts, the noun without its article, so a card *gato* counts for *el gato*. Two things follow for free: a card you made yourself counts for the list, and deleting a card makes its word wait again, which is how the check page's undo works.

**Three limits on new cards (`allowances()` in `lib/scheduler.js`).** A note made by a list has `source = 'list'`, and a line of a text has `source = 'text'`. New cards are counted in three pools: your own, the lists', and the texts' (a text's lines and every "what comes next" card). Each has its own setting (`newPerDay`, `listNewPerDay`, `textNewPerDay`), so none can use up another's day. With `oneNewLimit` on there is one pool, limited by `newPerDay`. `feedLists()` runs before the queue is read and makes just enough notes for today's list limit to be usable: it compares what the limit still allows with the list phrases already in line (`readyNewNotes()`). Running it twice therefore changes nothing. If it fails, `topUp()` in `server.js` lets the page carry on with the cards there are, and Discover and Review say what went wrong.

**The check asks only about words you have probably met (`classify()`).** Asking about 700 words would be tedious, and your deck already says a lot. Each word gets a number in `list_words.met`: 2 if it is in one of your cards in any form (*comer*, when a card says *comemos*), 1 if it is a relative of a word you have (*la comida*), 0 otherwise. "Your cards" means the ones you made, plus list cards you have started. The numbers are worked out when the list is fetched and when you switch the check on, so the questions do not shift while you answer them. Words with a 0 arrive at the daily pace; a second, optional pass goes through them too.

**When the list changes under the check (`views/check.js`).** The Check page can be open while something else changes the list: another tab, or an update applied on Discover. Two answers of the server say so, and the page treats them differently. If the word just judged is no longer on the list (or became a card meanwhile), there is nothing left to decide about it, and the page moves on to the next word. If the list itself is gone, there is nothing left to check: the page says so and goes back to Discover. Before, each press showed the same error and the same word stayed.

**A word you say you know still gets cards (`judgeWord()`).** They skip the learning steps: `knownCard()` in `lib/fsrs.js` puts them in the review state, due in 21 and 24 days (and 27 for a listening card) so the cards of a word do not answer each other. From then on they are ordinary cards, so a wrong claim corrects itself: "again" at that first review sends the card to relearning.

**When the source changes a list (`checkLists()`).** Asking "has this file changed?" does not need the file. A web server sends a short fingerprint of a file along with it, called an ETag, and the app stores it in `word_lists.etag`. A later request carries it in a header (`If-None-Match`), and the server answers either "304 Not Modified" with no content, or the new file with its new fingerprint. All four levels are in one file, so lists fetched in the same version share one question. A source that answers, only not with the file, is not the same as no internet: "not found" means the list has moved, and the app says so and that an update of the app is what to look for (`download()` in `lib/list-sources.js`). `server.js` starts this whenever a page asks for the app's state, without making the page wait, and at most once every ten minutes.

A new file is compared with your copy word by word. If your level is the same, nothing happens. Otherwise the new version is stored whole in `word_lists.pending`, and that is all the check ever does. Discover then shows, for every word, what the list said before and after and what taking it in would do to your card (`listUpdate()`). `applyListUpdate()` takes it in, in one transaction (all of it or none of it). Only a card that was made by the list and still says exactly what the list gave it is rewritten. No card is deleted and no schedule changes. `ignoreListUpdate()` changes nothing and remembers the version, so it is not offered twice: by the source's fingerprint, and by a fingerprint of the words themselves (`word_lists.ignored`), because not every source gives one. Both write every word to `list_changes`.

**A list from a link (`previewLink()`, `addLink()`, `lib/link.js`).** The ready-made lists come from one address written in the code. A link is typed by you, and that changes what can go wrong. The app runs on your computer, so its requests come from inside your home network: `https://192.168.1.1/` would reach your router, and `https://localhost:4757/` the app itself. Somebody who talks you into pasting a link could use the app to look at things only your computer can see (this is called server-side request forgery). So `download()` in `lib/link.js` follows six rules, listed at the top of that file:

- Only `https`, with no name or password in the address.
- The name is looked up first (DNS turns `example.com` into numbers), and refused if any of the numbers belongs to this computer or a private network (`isPublicAddress()`).
- The connection goes to the numbers that were checked. A second lookup could give other numbers than the first (DNS rebinding), so there is none.
- Each redirect goes through the same checks, five at most. One to another site needs your yes to that site as well.
- The bytes are counted as they arrive, and the whole download has thirty seconds.
- No cookies and nothing about you are sent.

The lookup and the connection are parameters of `download()`, so the tests can play an internet that misbehaves.

The file is then read by `readTable()`, as for a file of your own, and stored like any list (`storeList()`), with its address in `word_lists.url`. The list's id is `link-` and a fingerprint of the address, so one address cannot be added twice. This is what differs from a ready-made list:

- *Permission for each site.* `askFirst()` refuses a site you have not allowed (status 409, with its name in `askTrust`) before any request is made. The page asks you and sends the request again with your yes. A yes is kept in the setting `linkHosts` only once the site has answered with a list, so a mistyped name is not. `forgetSite()` takes it back, and `checkLists()` then leaves that site's lists alone.
- *Google Sheets.* The link you copy from the browser opens a web page. `fileAddress()` turns it into the address of the same sheet as a CSV file. Google sends that file from a second address, different for each sheet, so allowing `docs.google.com` covers those too (`siteAllowed()`).
- *What is not a list.* `readLinkList()` refuses web pages, other kinds of file, more than `MAX_ROWS` lines, and a file without column names whose lines are mostly not Spanish words.
- *Reading without freezing.* JavaScript does one thing at a time, and looking up thousands of missing translations takes a while. `readLinkSteps()` is a generator, a function that can pause at `yield`, and `readLinkListGently()` lets waiting requests go in between.
- *Guesses are marked.* A word without English gets the dictionary's (`list_words.guessed`), and its card is marked to be checked. The guess (`autoEnglish()` in `lib/dictionary.js`) reads a noun by its article, so *el cura* is "priest" and *la cura* "cure", and keeps numbers as they are written (*el 3D* is "the · 3D"). Three details of that: a feminine noun that starts with a stressed *a* takes *el* (`takesEl()`), so there the article says nothing and the first noun the dictionary lists is taken: *el ala* is "wing", not the masculine "winger", and *el haz* is "bundle", not the feminine "face"; *papa* is "pope" with a masculine article and "potato" with a feminine one, in the plural too (`BY_GENDER`), while without an article it stays "dad"; and at least one word must be in the dictionary, so *covid-19* gets no guess where it would otherwise get "19". The mark goes when the list supplies a real translation. If an A1 to B2 list you have has the word, its translation is used instead of a guess, for a new card (`makeCard()`) and when the linked list drops its own (`changeItems()`).
- *It never rewords another list's card.* If two lists have a word, its card says what the first one gave it, and an update of the second does not change that (`cardEffect()`). The one exception is a card that still has the dictionary's guess and its "check" mark: a ready-made list with the word replaces it (`replaceGuesses()`), since nobody chose that wording, and Discover shows which cards those were (`word_lists.notice`) until you press "Got it". A card you saved yourself has lost the mark, so it is left alone.
- *Its own order.* If the author only reorders the file, your copy follows without asking, since no word and no card changes.
- *Asking for updates.* Without a fingerprint, the file's date is used (`word_lists.modified`). A server that gives neither, such as Google's, can only be asked by downloading the whole file, so that is done once a day, and when you press "Check for updates now".
- *Not sent to the AI.* The AI is told the names of your ready-made lists, whose words it can guess. The name of your own list would tell it nothing, so it is left out, and `store()` drops any idea that is on the list.

### Many cards from a file (`lib/csv.js`, `lib/cardfile.js`)

A CSV file is a table written as text: one row per line, with commas between the fields. The work is split in three, so that each part can be used without the others:

1. **Bytes to text** (`textOf()` in `public/shared/text-of.js`). A page cannot hand the server a path on your disk, so the browser reads the file. Not every program stores *ñ* as the same number, so `textOf()` works out which scheme was used.
2. **Text to rows** (`readTable()` in `lib/csv.js`). It finds the separator (`separatorOf()`: the one every line has, since meanings hold commas too) and the columns, checks every field, and marks each row `ok`, `twice` or `bad`. It also counts the rows with more fields than the file has columns (`extra`), which the preview points out: that is nearly always a meaning with a comma in it and no double quotes around it, so part of the row is not where it belongs. It knows nothing about your deck, so any other source of such a table can use it.
3. **Rows to cards** (`lib/cardfile.js`). `readCards()` compares the rows with your deck. `previewFile()` returns the result for the page to show, and `importFile()` creates the notes. Both call `readCards()`, so the preview cannot say one thing and adding do another. The server keeps nothing in between: the page sends the text again.

**All or nothing.** `importFile()` runs inside `tx()`, a transaction: if one card fails, the database goes back to how it was. Each card is made by `createNote()`, like one added by hand, with `source = 'import'`. That counts as a card of your own in the daily limits.

**Nothing in the file is trusted.** Every field has a longest length, and its text only ever reaches the database as a value and the page as text, never as a command or as HTML. A forgotten closing quote would swallow the rest of the file into one field, so it is reported with its line number instead.

**Limits.** Above `ASK_ABOVE` new cards the page asks once more, and the server refuses unless the request says so (`sure`). Requests are normally limited to 1 MB (`MAX_BODY` in `server.js`); the two file routes name a larger limit of their own, the fourth element of a route.

## 8. The AI (`lib/ai.js` and `lib/prompts.js`)

`lib/prompts.js` holds what is asked, behind six functions: `draftCard`, `exampleSentences`, `explainSentence`, `suggestWords`, `tellStory` and `translateLines` (a whole text in one request). `lib/ai.js` sends it to the provider chosen in Settings, through the Vercel AI SDK, which translates one kind of request into what Claude, OpenAI or Gemini expects. Requests go straight to the provider, not through Vercel.

Design rules:

- **Optional.** Every function returns `{ ok: true, data }` or `{ ok: false, reason }` and never throws for expected problems (no key, no credits, offline). Callers fall back to the dictionary.
- **Structured output.** Each request includes a JSON schema, so the reply is data with the expected fields, not free text. `checkShape()` checks it again, because providers differ in how strictly they follow a schema.
- **Cards are material, not instructions.** A file or a word list may be somebody else's writing, and it travels to the AI inside the request. One sentence, `CARDS_ARE_MATERIAL`, is added after the instructions of every request to say so. It is a precaution; the real protection is that the app only ever stores and shows an answer.
- **Cached.** Answers are stored in `ai_cache`, so asking about the same phrase twice costs nothing. An answer is filed under a hash (a fixed-length fingerprint) of two things only: the kind of question and its subject, such as the sentence or the word. The model, the wording of the instructions and the meaning on your card are deliberately left out, so an answer you paid for is still found after you change model or edit the card; "Write it again" is how you replace one. Which model wrote an answer is still recorded, in the column `model` beside it; it is just not part of the label. Three rules keep the cache honest (`askJson()` in `lib/ai.js`):
  - Only a usable answer is saved. Each prompt says what usable means (`usable` in `lib/prompts.js`: a translation that is not empty, an explanation with a pattern or with a role for every word). Saving first and judging afterwards would hand the same bad answer back on every retry.
  - A saved answer is checked again when read. If the fields asked for have changed since, it counts as not saved.
  - Suggestions and example sentences are neither read from the cache nor written to it, because asking again should produce new ones (example sentences are kept in their own table instead).

  If the same answer is asked for twice at the same moment, the second request waits for the first instead of being sent as well.
- **Asked when you say so.** A word's story and a sentence's explanation are not requested just because you opened something. The page first looks for a saved one (`?ai=saved`, which never sends a request) and otherwise shows a button. The setting `autoExplain` ("Explain words and sentences automatically", off by default) makes it ask at once instead.
- **The keys stay on the server.** Settings sends a pasted key to the server once (`PUT /api/key`); the server writes it to `.env`, which git ignores and only your user account can read, and uses it at once. The new contents go into a second file, which then takes the place of `.env` in one step: a crash half-way through cannot lose the keys already there. Each provider has its own line there, so several keys can be kept. A key is never sent back: the page only learns its last four characters. The sandbox refuses to change keys, because it shares the real `.env`.
- **A failed draft leaves your typing alone.** When "Draft with AI" cannot reach the AI, the server answers with the dictionary's guess instead. You asked for the AI's version, not for that one, so it only fills a box that is empty and never replaces the English you typed (`draftedBoxes()` in `shared/draft.js`).
- **It can be switched off for one run.** Starting the app with `SPANISH_NO_AI=1` makes it behave as if there were no key, whatever `.env` holds. The tests always run this way, and the sandbox can (`--no-ai`), so trying things out cannot spend credits. Answers already stored in `ai_cache` are still shown.

The provider (`provider`) and the model for each one (`models`) are settings in `lib/db.js`; the default is Claude with `claude-opus-5-5`.

**Your opinions (`lib/opinions.js`).** Four things the AI writes are a matter of taste: suggestions, example sentences, the story of where a word comes from, and the sentence explanation. Under each, the page shows two thumbs (`public/ui/opinion.js`). A thumb and its reason are stored in the `opinions` table. A drafted translation is left out on purpose: it is right or wrong, and a wrong one is fixed by editing the card.

- **How the AI hears of them.** `opinionSection(kind)` writes the 8 most recent liked and the 8 most recent disliked of that kind as a short paragraph, each with your reason. It is added to the next request of that kind. The list is short because every line is sent, and paid for, on every request.
- **Saved answers are not disturbed.** An answer in `ai_cache` is filed under a hash of the kind of question and its subject. If the opinions were part of that, every new opinion would change the hash, and the app would ask again about every word and sentence it already had an answer for. So `askJson()` takes them separately, as `extra`: they are sent with the request but are not part of the hash.
- **"Write it again."** After a thumb down on a story or an explanation, the page can ask for another one (`POST /api/story/rewrite`, `POST /api/grammar/rewrite`). The request then also carries the answer you have now and what you said of it (`opinionsFor()`), and `askJson()` is called with `fresh: true`: it skips the saved answer and stores the new one in its place. This is the only way an opinion changes something already saved. A rewritten story is still a retelling of the Wiktionary entry, which stays linked beside it.
- **Going back.** A rewrite can be worse than what it replaced. So `askJson()` keeps the answer it replaced aside, in memory, and returns `undo`, the key it is saved under. The page shows the new version with "Keep this", "Another" and "Go back to the previous one" (`opinionBar`'s `undo`). Going back calls `POST /api/answers/undo` (`undoRewrite()` in `lib/ai.js`), which saves the old answer again, and the page then reads that saved answer. "Another" sends `again: true` (`fresh: 'again'`), so that what is kept aside stays the answer from before the first try. Nothing is kept aside after the app stops: it is a way to undo, not a history.
- **What is sent can be read.** `GET /api/opinions` also returns `told` (`opinionsTold()`): the paragraph of each kind exactly as it is sent. Settings shows it under the list of opinions.
- **Suggestions.** A thumb down also dismisses the suggestion. The opinions are part of the text made by "Copy prompt" too, so a chatbot without an API key gets them as well.

**Adding a provider:** install its `@ai-sdk/…` package, describe it in `PROVIDERS` at the top of `lib/ai.js`, and give it a default model in `lib/db.js`. Settings then offers it.

## 9. The server (`server.js`)

The `routes` array is the table of contents of the backend: each entry is a method, a path and a function. Reading that array top to bottom tells you everything the app can do.

Most routes are one line that calls a function in `lib/`. That is deliberate: a route says *what* is offered, and the decisions (for example, what to show when the AI does not answer, in `lib/lookup.js`) live where the tests can call them without starting a server.

Below the list, `handle()` is the plumbing every request goes through: work out the path, check the request comes from the app's own page, find the matching route, read the body as JSON, call the route's function, and send back what it returns as JSON. The one exception is `/api/speech`, which returns a sound: `lib/speech.js` has the Mac's `say` command read the text, because browsers do not all offer the same voices. That takes one to two seconds (one more the first time, when the voice is looked up), so Review and Practice ask for it (`prepare()` in `public/ui/speak.js`) as soon as a card appears. `speak()` says whether there was sound. On a computer without a Spanish voice you are told so at every play button you press, but only once when the app reads something aloud by itself (`auto`).

**Who may ask.** `checkOrigin()` refuses any request that another website made, or that was addressed to this computer under a foreign name. That leaves one gap: a plain link. A link to `http://localhost:4757/api/story?text=…` clicked in a mail arrives looking like an address you typed yourself, and that address can ask the AI, which costs credits. So every address that can spend credits also wants the header `x-spanishmaxxing: page` (`onlyFromThePage()`). The app's pages add it to every request (`public/ui/api.js`); a link cannot add a header, and a page of another website may not.

**How errors travel.** Code anywhere in `lib/` refuses a request by throwing `httpError(status, message)` from `lib/errors.js`, for example `httpError(409, 'That card already exists.')`. `handle()` catches it and sends that status and message to the page. The status says whose fault it is:

| Status | Meaning | Example |
|---|---|---|
| 400 | The request itself is wrong | a setting outside its allowed range, invalid JSON |
| 403 | Not allowed | a request from another website; a link to an address that asks the AI |
| 404 | No such thing | a card that was deleted |
| 409 | It clashes with what is stored | a duplicate card; a card that was already answered |
| 500 | A bug in the app | anything thrown without a status |

Of these, only a 500 is printed in the terminal. The terminal also says when something done in the background failed, where there is no page to tell: a word list that could not add today's words or could not be checked for updates, an AI answer that could not be used, and a backup that could not be read. So what the terminal shows is always worth reading.

**Starting.** `start(port)` creates the server. Running `node server.js` calls it for you; the tests and the sandbox script import the file and call `start()` themselves, the tests with port 0, which means "any free port". A port can have only one program listening on it, so a second copy cannot start. `startInTerminal()` turns that error into one sentence with the address to open; the launcher opens the copy that is already running, after checking by the name in `/api/state` that it is this app (`isOurs()`).

## 10. The interface (`public/`)

There is no framework. The page is plain JavaScript split into small files, loaded by the browser directly: `index.html` loads `app.js`, and each file `import`s what it needs. There is no build step, so a change to any file shows up on the next page reload.

### Four ideas carry all of it

1. **`h(tag, attributes, ...children)` creates one HTML element** (`ui/dom.js`). Nested calls build a page:

   ```js
   h('button', { class: 'btn', onclick: save }, 'Save')
   ```

   Text always goes in as text and never as HTML, so content from your cards cannot break or hijack the page.

2. **A view is a function that draws one page** (`views/*.js`). It fetches what it needs with `api()` and builds the page with `h()`. Pages that change while you use them (Review most of all) keep their state in a few local variables and call a `render()` function that redraws everything from those variables. Redrawing from scratch is wasteful in theory and unnoticeable at this size, and it means the screen can never disagree with the state.

3. **The router picks the view** (`app.js`). It reads the part of the address after `#` (`#/stats`, `#/note/12`) and calls the matching view. Because the address changes on every navigation, the browser's back and forward buttons work for free.

4. **Decisions are kept apart from drawing** (`shared/*.js`). "What does this key press do?" and "is this typed answer right?" are plain functions that take values and return values. They never touch the page, so `npm test` can run them without a browser.

### What happens when you navigate

`route()` in `app.js` runs at start-up and whenever the address changes:

1. It asks the server for `/api/state` (settings, whether an AI is set up, how many cards you have, how many word lists have a change waiting) and stores the answer in `session` (`ui/common.js`), where any view can read it.
2. It creates a new, empty `<main>` element that is not on screen yet, and hands it to the view inside a small object called `ctx`.
3. The view loads its data and draws into that element.
4. When the view is done, the new element replaces the old page.

Two useful properties fall out of step 2. The old page stays visible until the new one is ready, so there is no blank flash. And if you click somewhere else while a slow page is still loading, the slow page is never put on screen, so it cannot overwrite the newer one. `latestOnly()` in `shared/latest-only.js` is the few lines that implement this "latest wins" rule. The same helper guards every other place where an answer from the server could arrive out of order: the Add page's as-you-type lookups, the Cards search, the side panel, the list of ideas on Discover, and the next card and the breakdown on the Review page.

Its counterpart is `oneAtATime()` in `shared/one-at-a-time.js`, the double-press guard. `latestOnly()` lets every job start and drops the answers of the outdated ones; `oneAtATime()` does not let a second job start while the first is going. Saving a card, answering, undoing and adding an idea all go through it, so pressing twice can never count twice.

An address the router does not know (`#/nonsense`) shows Review.

### What a view receives: `ctx`

| | |
|---|---|
| `ctx.page` | The element to draw into |
| `ctx.arg` | The part after the page name: `'12'` for `#/note/12` |
| `ctx.params` | Anything after `?` in the address, e.g. `ctx.params.get('tag')` |
| `ctx.isCurrent()` | `false` once you have navigated away; a view checks it after waiting for the server |
| `ctx.onKey(fn)` | Sets this page's keyboard shortcuts |
| `ctx.onDeckChanged(fn)` | Runs `fn` when a card is added, edited or deleted in the side panel, so the page can update itself |
| `ctx.onSamePage(fn)` | Runs `fn` when the page's own link in the top bar is clicked. The address does not change then, so nothing else would happen: Review uses it on its "done" screen, to look for a card that has come due |
| `ctx.keep(fn)` | `fn` is called when the page is left; what it returns is kept for the next visit |
| `ctx.kept` | What `ctx.keep` saved the last time this page was left, or `null` |
| `ctx.hint(name)` | Shows or hides the first-visit hint strip |
| `ctx.title(text)` | Names the browser tab, for a page without a heading: a card's page gives its word |
| `ctx.reload()` | Draws the page again from fresh data, leaving the side panel open and the page where you had scrolled. Does nothing if you have gone to another page meanwhile |

Everything a view does outside its own page goes through `ctx`. That is what stops a page you have already left from changing the shortcuts or hints of the page you are on.

**Coming back to a page as you left it.** The router does this for every page, so no page has scrolling code of its own. Going Back or Forward in the browser reopens a page at the place you had scrolled to: each step of the browser's history gets a number (stored in `history.state`), and the router notes the scroll position of the step being left. A page that also wants its own state back (the search box and chosen tag on Cards) says so in one line with `ctx.keep()` and reads it from `ctx.kept`; such a page reopens at its scroll position however you return to it. All of this lasts while the app is open in the tab.

**The remembered tag.** Which tag Review is narrowed to is remembered between visits (`reviewScope` in `ui/common.js`), by its id and its name together. The id alone is not enough, because the database may give the id of a deleted tag to the next tag you make. Review sends both, and if the tag with that id now has another name, the server answers with all cards and the choice is forgotten. Renaming the tag on Cards updates the remembered name.

### Reading one view: Review

`views/review.js` is the busiest file and shows the pattern the others follow:

- **State at the top:** `card`, `flipped`, `verdict`, `typedParts`, `mode` and a few more variables describe everything on screen.
- **Actions in the middle:** `flip()`, `grade()`, `undo()`, `toggleMode()`. Each changes the state, usually talks to the server, then calls `render()`.
- **Drawing at the bottom:** `render()` chooses between the welcome screen, the "done" screen and a card, and builds it from the state.
- **Your place is kept when you leave.** A view function runs afresh each time its page is opened, so its variables start empty. To let you visit another page mid-card, `render()` also copies the state into `left`, a variable outside the function, which therefore survives. When the page opens again and the server offers the same card, unanswered and unedited (`sameCardAsLeft()`), the state is put back: flipped or not, what you typed, the breakdown open. Reloading the browser tab forgets it.
- **A listening card** is the one card that makes a sound by itself, at the end of `load()`. A browser refuses sound on a page you have not touched yet, so the first card after opening the app can stay silent until you press its button. It is always typed, whatever `mode` says.
- **Keys:** the handler asks `reviewKeyAction()` what the key means, then calls the matching action. The rule that a held-down key does nothing lives there, with a test. The key is read with `keyOf()` (`shared/keys.js`), which gives a letter in small letters: with Caps Lock on the browser reports "U" for the u key, and the shortcut is the key, not the letter it would type. The answer box keeps the keys typed in it to itself, so that "3" in an answer does not grade the card, with one exception: Escape goes on to the page and closes the side panel, as it does everywhere else. Practice reads its keys the same way.
- **The "done" screen looks again by itself.** It says "Next card in 3 h", and used to say so still the next morning. Now it waits for the earlier of two moments: when that card is due (`nextDue`), and when the day ends at 04:00 (`dayEnds`, sent by the server with the counts), because new cards and the day's list words come then. `whenClockReaches()` in `shared/when.js` does the waiting. It looks at the clock every 20 seconds instead of setting one long timer, because a timer counts only the time the computer is awake: after a night with the lid closed it would still have hours to go. A time that has already passed is not waited for (`soonest()`), or the page would ask the server again every 20 seconds. The wait ends when the page is left or drawn again. Clicking "Review" in the top bar looks again too (`ctx.onSamePage()`), and the screen has an Undo button beside the `u` key, for an "Again" pressed by mistake on the last card. The Practice page does the same on "No patterns are due".

### The side panel, and not leaving the page you are on

Clicking anything in a breakdown tree opens the side panel (`ui/panel.js`) over the right edge of the page. It can show three things: details of a word, the form to add a card, and one of your cards with its edit form. Adding and editing happen there so that the page behind is left exactly as it was. In a review that means the card stays flipped with its breakdown open; you only leave Review by clicking a link in the navigation yourself.

Two pieces make this work without duplicating code:

- **One form, two places.** `cardForm()` in `ui/card-form.js` is the add form; the Add page shows it, and so does the panel. `cardEditor()` in `ui/card-editor.js` is the edit form; the card's own page shows it, and so does the panel. A change to either appears in both places.
- **Telling the page behind.** After a card is added, edited or deleted, the form calls `deckChanged()`. The page on screen hears that through `ctx.onDeckChanged()` and brings itself up to date: Review refreshes its counts and the text of the card on screen, the card's page redraws if its own card changed, Stats redraws its numbers, the Add page refreshes its breakdown. What Review does in each case (keep the card, load the next one, or ignore an answer that arrived too late) is decided by `deckChangeAction()` in `shared/review-logic.js`, which has a test. The dot on "Discover" works the same way: when that page has drawn your lists it sends a `listnews` event with the number of updates waiting, and `app.js` shows or hides the dot.

Keys pressed inside the panel never reach the page behind it, so typing "3" in a form cannot grade the card. Enter saves a form, except one that belongs to the keyboard, such as confirming a composed character (`isSubmitEnter()` in `shared/keys.js`). If you reached a button with the Tab key, Enter and space press that button instead of acting on the card. `app.js` listens for Tab in the *capture* phase, on the way down to the element, because a text box stops its key presses on the way back up.

### When something fails

`api()` throws if the server refuses. A view catches the errors it can explain in context (the Add page shows "That card already exists"). Anything not caught reaches a single listener in `app.js` that shows the message on screen, so a failed click is never silent.

**Two kinds of message (`ui/common.js`).** Both appear at the bottom of the screen. `toast()` is for something that was done ("Saved") and goes away after a moment. `problem()` is for something that went wrong: it stays until you close it with its ×, or until the next message takes its place, because an explanation ("This tag belongs to the word list …") takes longer to read than a moment. Every message that comes from a failure uses `problem()`, and `test/page.test.js` reads the page files to check that none of them is handed to `toast()`.

**When the app is not running.** If the Terminal window was closed, the page is still open in the browser but nobody answers it. The browser's own words for that are "Failed to fetch" or "Load failed", which say nothing you can act on. So `api()` catches the missing answer and throws an error that says "Spanishmaxxing isn’t running", how to open it again, and to reload the page (`APP_STOPPED` in `shared/messages.js`). Its `.stopped` is true, which is how the router knows to show that sentence on a page that could not be loaded. The message stays on screen like every failure, but only while it is true: `api()` tells `app.js` about every answer it gets (`whenTheAppAnswers`), and the first one after the app is opened again takes the message away (`unsay()` in `ui/common.js`).

**Reading the app with a screen reader, or with tired eyes.** Six things are kept true, and `npm run check-pages` looks for each of them:

- **Every box has a name.** A screen reader says a box's name when you reach it, and a placeholder is not one. Where words stand beside the box, they are a `<label>` tied to it: `labelled('English', box)` in `ui/common.js` gives the box an id and repeats it in the label's `for`, which also makes a click on the word put you in the box. Settings writes the `for` and `id` out by hand. A box with no words beside it (the search box, the answer box on Review) has an `aria-label`, a name that is said and not shown.
- **Messages are said aloud.** A screen reader reads out what is newly put into a part of the page marked `role="status"` or `role="alert"`, and only if that part was there already. So `index.html` has two such parts that are never seen (`.spoken-only` in `style.css`), and `say()` in `ui/common.js` puts each message into one of them as well as into the visible one: a failure into the alert, which is said at once, anything else into the status, which waits for a pause.
- **The browser tab is named after the page** ("Cards · Spanishmaxxing"): by what the page asked for with `ctx.title()` (a card's page: its word), by the page's heading, or by its tab in the top bar when it has neither. The router sets it when the page comes on screen (`route()` in `app.js`).
- **The side panel takes the keyboard, and gives it back.** Opened with Enter from a button you reached with Tab, the panel puts you on its Close button, so the next Tab is inside it; before, you had to tab through the rest of the page first. Escape puts you back on the button you came from. Opened with the mouse, nothing moves, because on Review space and 1 to 4 must go on grading (`showPanel()` in `ui/panel.js`, the one way anything gets into the panel; the file notes whether a key or the mouse was used last). The panel keeps the keyboard for as long as keys are what you use in it: Enter on one of its buttons shows the next thing and leaves you in the panel, while a click anywhere in it hands the keyboard back to the page.
- **A shortcut hint is as easy to read as the words beside it.** It takes their colour (`kbd` in `style.css`), where it used to have a paler one of its own that nearly vanished on a coloured button. And those words are easy to read themselves: in every set of colours, light and dark, the words on a coloured button and the words in that colour stand out from what is behind them by at least 4.5 to 1, the usual measure for small text (`test/theme.test.js` works it out from the stylesheet).
- **Spanish is marked as Spanish** (`lang="es"`), so that a screen reader says it in Spanish: words, sentences, the persons of a verb table, the names of the stress kinds. Spanish cannot be told from English by its letters alone, so each place that shows it carries the mark. Two kinds of text are left unmarked: sentences the server writes in English around a Spanish word ("Same family as canción."), and a ready-made list's description. (`h()` in `ui/dom.js` also marks any Chinese in a text as Chinese. The file is shared with Mandarinmaxxing, and here it has nothing to find.)

### Styling

All styling is in `public/style.css`: the page code only names classes. There are two exceptions: the bars on the Stats page, whose length is set from the data, and colours of your own (below).

Colours are variables at the top of the file. Each holds a pair, `light-dark(#fbfaf8, #171614)`, and the browser takes the first in the light look and the second in the dark one. A set of colours (Ocean, Forest, …) is one block that gives the same nine variables other values, so adding a set takes one block there and one name in `SETS` in `public/theme.js`.

`theme.js` remembers what you chose in Settings, in the browser (`localStorage`), and marks `<html>` with it: `data-theme="dark"`, `data-set="ocean"`. A colour of your own is written onto `<html>` itself, which goes before anything in the stylesheet, exactly as you chose it. Only the colours you cannot choose are worked out from it, such as black or white text on a button. The stress colours are not part of any set, because they mean something, but you can choose them one by one. Those for right and wrong answers are fixed.

## 11. How to change things

| I want to… | Start here |
|---|---|
| Change colours, sizes, spacing | `public/style.css`, variables at the top (to change colours only for yourself: Settings → Look) |
| Change what a card shows | `renderCard()` in `public/views/review.js` |
| Change a keyboard shortcut | `reviewKeyAction()` in `public/shared/review-logic.js`, and the Help page |
| Add a topic to Help | A paragraph in the group it belongs to in `public/views/help.js` (`PANES`), or a new group: a line in `GROUPS` and an entry in `PANES`. The menu and the address (`#/help/keys`) follow by themselves, as in Settings |
| Change learning steps or intervals | `STEPS` and `schedule()` in `lib/fsrs.js` |
| Change the order cards appear | `nextCard()` in `lib/scheduler.js` |
| Add a false friend | `lib/false-friends.js` |
| Add a *ser/estar* or *por/para* sentence | `lib/practice-sentences.js`, which says what to check |
| Add a word that differs in Latin America | `WORDS` in `lib/latin-american.js` |
| Change what counts as an example of a word | `uses()` and `readingsAt()` in `lib/examples.js`, with a case in `test/examples.test.js`. Where a word ends and a sentence begins: `WORDS_MAX` in `public/shared/spanish.js` |
| Add a sentence pattern | `PATTERNS` in `lib/grammar.js`, with an example in `test/grammar.test.js` |
| Change when two words count as lookalikes | `likeness()` in `public/shared/similar.js` |
| Change which verb patterns exist | `PATTERNS` and `patternOf()` in `public/shared/verbs.js` |
| Change what the AI is asked | The texts in `lib/prompts.js` |
| Let another kind of AI answer be judged | Add the kind to `KINDS` and `WHAT` in `lib/opinions.js`, pass `opinionSection(kind)` as `extra` where it is requested, and put an `opinionBar` under it on the page |
| Change how offline suggestions are ranked | `offlineSuggestions()` in `lib/suggest.js` |
| Change the example cards for new users | `STARTER` in `lib/starter.js` |
| Change how the words of a list are read or corrected | `lib/spanishforge.js`: `TWO_WORDS`, `ENGLISH_FIXES` and `AMERICAN` are the parts written by hand |
| Offer another word list | An entry in `CATALOGUE` in `lib/list-sources.js`, and a function that turns its file into words, as `readLevel()` does |
| Correct what an automatic translation says | `SMALL_WORDS` in `lib/dictionary.js`, or `FORMS_FIRST` if a form is taken for another word (*son* as a kind of music) |
| Accept another column name in a card file or a linked list | `COLUMNS` in `lib/csv.js` |
| Change where a linked list may be downloaded from | `INSIDE` and `checkLink()` in `lib/link.js`; `fileAddress()` in `lib/list-sources.js` for sites whose links need converting |
| Add a statistic | Compute it in `lib/stats.js`, draw it in `public/views/stats.js` |
| Add a setting | A default and a validity rule in `lib/db.js`, a control in `public/views/settings.js`, inside the group it belongs to (`PANES`: the page shows one group at a time, chosen from the menu at its side, and each group has an address such as `#/settings/ai`; `ui/side-menu.js` draws the menu). No database upgrade step is needed: settings are stored as key/value rows |
| Add a field to cards | The column in `lib/db.js` (see below), then `lib/notes.js`, then the forms in `ui/card-form.js` (adding: shown by the Add page and by the side panel) and `ui/card-editor.js` (editing: shown by the card's page and by the side panel) |
| Add a new page | A file in `public/views/`, an entry in `VIEWS` in `public/app.js`, a link in `index.html` |

Adding a column to a table that already exists takes two edits in `lib/db.js`: add it to `USER_SCHEMA` (for new databases) and append a step to `MIGRATIONS` (for existing ones). Section 3 explains why. The app then upgrades your `user.db` by itself the next time it starts, after making a copy of it.

When you fix a bug, add a test that fails without the fix. Put it in the file for that area (`test/scheduler.test.js`, `test/notes.test.js`, …), name it after the behaviour it protects, and copy the shape of a neighbouring test. Any new file named `test/<something>.test.js` is picked up by `npm test` automatically; start it with `import './helpers.js'`.

Two test files work differently from the rest. `test/fsrs.test.js` compares the memory maths with numbers that were worked out apart from the code, from the formulas FSRS-5 publishes: change them only if the formulas themselves change, never to make a test pass. `test/stats.test.js` builds a small deck whose every answer is written down in the test, and checks the main numbers of the Stats page against it. To find out whether a test protects anything, break the code it is about on purpose (another weight, `<` for `>`) and run it: a test that still passes is not testing that line.

A test that depends on the clock must say what time it is. "Today" starts at 04:00 and the clocks change twice a year, so a test that takes the present moment can fail for a few minutes a night, or pass everywhere except where the clocks change. Use `quietDay()` from `test/helpers.js` for the moment, and for the clock changes see the test that starts the code in a time zone of its choosing (`TZ`) in `test/scheduler.test.js`.

Three things to know about the tests. They use the real dictionary, so it must have been built once (by starting the app, or with `npm run setup`). The deck is emptied after every test, so each one starts from nothing and cannot depend on the one before it. That deck is a throwaway one: `helpers.js` names a temporary folder before the app is loaded, and `lib/throwaway.js` stops any test that would still use a deck, an `.env` or a sandbox somewhere else. And `helpers.js` has what most tests need: `withNotes()` makes cards, `withServer()` starts a server on a free port, and `withFakeAi()` answers in place of the AI, so a test can check what was sent and what happens with any answer, good or broken, without spending anything.

### Trying changes safely: the sandbox

`npm run sandbox` starts a second copy of the app at <http://localhost:4758> that keeps its cards in `data/sandbox/` instead of `data/user.db`. Use it to try a new feature, or to see the app as a new user would, without risking your real deck. It can run at the same time as the real app.

| Command | What you get |
|---|---|
| `npm run sandbox` | The sandbox as you last left it (empty the first time). |
| `npm run sandbox -- --reset` | An empty deck: the welcome screen and first-time hints. |
| `npm run sandbox -- --copy` | A fresh copy of your real deck to experiment on. What the sandbox held goes only once the copy is complete. |
| `npm run sandbox -- --no-ai` | The AI switched off for this run. Without it the sandbox uses your real keys, and so your real credits. Can be combined with the others. |

Stop a sandbox that is still open before using `--reset` or `--copy`. If you forget, the command says so and changes nothing.

How it works: `lib/db.js` decides where the data lives from an environment variable, `SPANISH_DATA_DIR`. [scripts/sandbox.js](../scripts/sandbox.js) sets that variable to `data/sandbox`, picks another port, and then starts the ordinary server. The same code runs; only the data folder differs. The page shows a "sandbox" label next to the title so you can tell the two apart. The API keys are the real app's (there is one `.env`), so Settings in the sandbox shows which are saved but has no form to change them. Page hints are remembered separately as well, because the browser stores them per address and the port is part of the address.

### Environment variables

An environment variable is a named value handed to a program when it starts: `PORT=4800 npm start` starts the app with `PORT` set to 4800, for that one run. The app needs none of them. They exist so that a test, the sandbox or a script can point the same code at another folder, and so that you can switch a part off for a run. These are the ones the app's own code reads:

| Variable | What it does | Without it |
|---|---|---|
| `PORT` | The port the app listens on: `PORT=4800 npm start` | 4757 (the sandbox: 4758) |
| `SPANISH_DATA_DIR` | The folder that holds your deck (`user.db`) and the copies made of it. The sandbox and every test set it, which is how they stay away from your deck | `data/` in the app's folder |
| `SPANISH_REF_DB` | The dictionary file. Set together with `SPANISH_DATA_DIR`, so that a throwaway folder can use the real dictionary without copying it | `reference.db` in the data folder |
| `SPANISH_ENV_FILE` | The file the API keys are read from and saved to. The tests set it, so that they never touch your keys | `.env` in the app's folder |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` | The API key of each AI provider. They are normally in `.env`, put there by Settings. One set in the shell works too, but the one in `.env` wins | That provider is not set up |
| `SPANISH_NO_AI=1` | Switches the AI off for this run, whatever `.env` holds: the app behaves as if there were no key. `npm run sandbox -- --no-ai` sets it | The AI is used if a key is set |
| `SPANISH_NO_BROWSER=1` | `npm start` does not open the browser | The browser opens at the app |
| `SPANISH_NO_LIST_CHECK=1` | The app does not look on the internet for changes to your word lists when it is opened | It looks, quietly |
| `SPANISH_SANDBOX` | Set by `npm run sandbox`, not by hand: the page shows its "sandbox" label, and API keys cannot be changed | The real app |
| `SPANISH_SANDBOX_DIR` | Where the sandbox keeps its deck | `data/sandbox/` |
| `SPANISH_DIR` | For `install.sh`: the folder to install into | `Spanishmaxxing` in your home folder |
| `SPANISH_REPO`, `SPANISH_TARBALL` | For `install.sh`: where to download the app from. The tests use them to install from a file on this computer | This app's page on GitHub |
| `CHROME` | For `npm run check-pages` and the tour recording: where Chrome is, if it is not found by itself | Google Chrome in its usual place |
| `NODE_TEST_CONTEXT` | Set by Node itself while tests run, never by hand. `lib/throwaway.js` reads it to refuse your real deck, keys and sandbox during a test | Not a test |

`test/launch.test.js` reads the code for the variables it uses and fails if one is missing from this table.

Two more are read by the AI libraries and not by the app's code: `ANTHROPIC_BASE_URL` and `OPENAI_BASE_URL`. Each names another address to send that provider's requests to, and the API key goes with them. The app never sets them. If one is set in your shell for another tool, the app's requests go to that address too, so start the app from a shell without it.

### Recording the tour again

The tour in the README (`docs/demo.mp4` and `docs/demo.gif`) is filmed by `scripts/record-demo.js`. Git keeps every version of every file for good, and it cannot store a video as "what changed": each new recording adds its whole size, about 13 MB for the two files, to what anyone who copies the project with git has to download. So there is a rule:

- **Record at most once per release, and only when a new user would see a difference**: a page looks different, or something the tour shows has changed. A fix inside the code, or a new setting the tour never opens, is no reason.
- **To check that the script still works, film into another file**: `node scripts/record-demo.js /tmp/demo.mp4` leaves the recording in `docs/` alone.
- **A smaller GIF waits for the next release recording.** The GIF is the larger file. A copy made only to save space would add to the history too, so it is tried when a recording is due anyway: 720 pixels wide first, then fewer pictures per second. Sharpness comes before size, because the accents and the stress colours are what the tour is there to show; 4 MB is a goal, not a limit.
- **The old recordings are not cut out of the history.** That would give every commit a new name and break the copies people already have.

## 12. Debugging

- **Server errors** print in the terminal where `npm start` is running.
- **Browser errors** show in Safari under Develop → Show JavaScript Console (enable the Develop menu in Safari's Advanced settings).
- **See what the server returns** by opening an API address directly, for example <http://localhost:4757/api/stats>.
- **Inspect the data** with `sqlite3 data/user.db`.
- **Check you broke nothing** with `npm test`. The tests run against a temporary copy and never touch your cards, and the AI is switched off for them, so they cost nothing.
- **Check the pages** with `npm run check-pages` after changing how one looks or works. The tests above never draw a page; this opens each one in a real Chrome, in light and dark, on a wide and a narrow window, and names those with an error, a failed request, text that was never filled in ("undefined"), something wider than the window, a button or link that a click cannot reach, a box without a name, a shortcut hint paler than the words beside it, a tab without the page's name or Spanish text without its mark. It finds the pages through the menus, so a new page is included by itself. One that no menu leads to has to be added at the end of `scripts/check-pages.js`. It also types a word you don't have into Add ("el éxito"), to see it drawn in the breakdown and open the side panel when clicked: no test without a browser can see that. Nothing is saved.
- **A message popped up at the bottom of the page**: that is a request the server refused or could not complete. The same message, with more detail, is in the browser console; if the terminal also printed an error, it is a bug on the server side.
- **Find which file draws something** by its text: search the `public/` folder for the words you see on screen.
- **After editing server code**, stop and restart `npm start`. Changes to files in `public/` only need a page reload.

## 13. Bringing over changes from Mandarinmaxxing

This repository started as a clone of Mandarinmaxxing and shares its history. That project is set up as a git remote called `mandarin`, for reading only:

```bash
git fetch mandarin
git log --oneline main..mandarin/main      # what is new there
git cherry-pick -n <commit>                # try one change here
```

### Files the two apps share

There is no shared library: each app has its own copy of these files, so that either can be downloaded and run alone. The price is one rule: **a fix made to one of them in one app goes into the other as well.**

The list of those files is [scripts/shared-files.js](../scripts/shared-files.js), in two groups. It is kept there and not in a table here because a command reads it, so it cannot fall behind unnoticed.

| Group | What it means | After a fix |
|---|---|---|
| `NEARLY_IDENTICAL` | The same text in both apps, apart from names and the language: `lib/fsrs.js`, `lib/link.js`, `public/theme.js`, most of `public/ui/` and `public/shared/` | Make the same edit in the other app. `cherry-pick` usually does it |
| `SAME_DESIGN` | The same idea, written for each language: `lib/scheduler.js`, `lib/wordlists.js`, `lib/backup.js`, `public/views/settings.js`, `scripts/record-demo.js` and the like | Look whether the same mistake is there and mend it by hand; the other app's tests say whether it took |
| In neither group | This app only. Stress, origins, verbs and grammar: `public/shared/spanish.js`, `public/shared/verbs.js`, `lib/practice.js`, `lib/wiktionary.js` | Nothing |

`npm run compare` ([scripts/compare-sibling.js](../scripts/compare-sibling.js)) does the looking. It expects the other app in the folder beside this one (or give its path: `npm run compare -- /path/to/Mandarinmaxxing`), only reads it, and prints:

- **For the nearly identical files, the lines that differ.** Before comparing, `neutral()` replaces what is bound to differ (the app's name, the language's name, the port) with the same word in both, so what is left is a real difference. Some are meant (the stress colours here are the tone colours there); a new one is a fix that has not crossed over yet.
- **For the same-design files, which ones changed since the last comparison, and in which app**, with the commit messages. The text of these files differs everywhere, so comparing lines would say nothing; what matters is that one was touched and the other was not.
- **Files that are listed but missing in one app, and files both apps have that neither group names.** The second means the list needs a new line.

**Differences that are meant.** Most of the lines it prints are the language showing through, and they stay: the examples in comments, the colours (stress here, tones there), what a typed answer is compared by, the wording of a few messages. The longest is `scripts/check-pages.js`. Each app fills the throwaway deck with its own cards and looks for its own language's mark, and Mandarinmaxxing also types into Add to see the English follow the pinyin, which this app has no use for. The rest of that file is the same in both, and a new check goes into both.

When you have read the changes and carried over what needed it, `npm run compare -- --done` writes the current commit of each app into `scripts/last-comparison.json`, and the next comparison starts from there. The command shows where to look; it does not judge whether two files still agree, so it does not replace reading them. `test/compare.test.js` checks that every listed file exists and that none is in both groups.
