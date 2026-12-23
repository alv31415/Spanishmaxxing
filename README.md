# Spanishmaxxing

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

A personal Spanish flashcard app for English speakers: spaced repetition, stress colours, word origins, help with words that look alike, and conjugation practice. It runs entirely on your own computer.

It is the Spanish sibling of [Mandarinmaxxing](https://github.com/alv31415/Mandarinmaxxing).

## Install

You need no programming knowledge and nothing installed beforehand. Pick one of three routes; the first two prepare everything by themselves. The first run needs an internet connection.

### Route A: one command (Mac or Linux)

Open the Terminal (on a Mac: `Cmd+Space`, type "Terminal", Enter), paste this and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/alv31415/Spanishmaxxing/main/install.sh | bash
```

It downloads the app into the `Spanishmaxxing` folder of your user and prepares everything it needs, which takes a few minutes. When it finishes it tells you how to open the app: double-click `start.command` inside that folder.

**To choose another folder**, name it with `SPANISH_DIR` (it must be empty or not exist yet):

```bash
curl -fsSL https://raw.githubusercontent.com/alv31415/Spanishmaxxing/main/install.sh | SPANISH_DIR="$HOME/Documents/Spanishmaxxing" bash
```

**If you prefer to download it yourself with git** and let one command install the rest:

```bash
git clone https://github.com/alv31415/Spanishmaxxing.git
cd Spanishmaxxing
bash install.sh
```

### Route B: no terminal (Mac)

1. On the project's GitHub page press the green **Code → Download ZIP** button and unzip the file (double-click). Put the folder wherever you like, for example in Documents.
2. Inside the folder, double-click **`start.command`**. The first time, macOS blocks it because it comes from the internet. Close the warning, open **System Settings → Privacy & Security**, scroll down and press **Open Anyway**. (On macOS 14 or older: right-click the file → **Open** → **Open**.)
3. A Terminal window opens (leave it open while you use the app). The first time it downloads what is missing, which takes a few minutes, and then opens the app in your browser: <http://localhost:4757>. To switch the app off, close that window.

### Route C: by hand (Mac, Windows or Linux)

Install **Node.js 24 or newer** from <https://nodejs.org> (download button, open the installer, "Continue" throughout). To download the app with a command you also need **git** (<https://git-scm.com/downloads>); without it, use "Download ZIP" as in route B. Then, in a terminal:

```bash
git clone https://github.com/alv31415/Spanishmaxxing.git
cd Spanishmaxxing
npm install
npm run setup     # builds the dictionary: about 100 MB to download, then under a minute, once
npm start
```

and open <http://localhost:4757>. Stop the app with `Ctrl+C`. From then on, `npm start` is the only command you need. To check what is installed: `node --version` must print `v24` or higher. Windows is untested.

### What the command and the launcher do

**The command of route A** has two parts: `curl` downloads the file [`install.sh`](install.sh) from this repository, and `bash` runs it. That file, which you can read first (about 90 commented lines), does four things and skips any that are already done:

1. **Downloads the app** into the `Spanishmaxxing` folder of your user (or the one named with `SPANISH_DIR`). With git it is a `git clone`, so later `git pull` brings new versions; without git it fetches a copy of the files. Run from inside the app's folder, it skips this step.
2. **Node.js 24**, the program that runs the app. If you have no suitable one, it downloads the official one (about 50 MB) from <https://nodejs.org>, checks that the download matches the published checksum, and puts it in `.node/` inside the app's folder.
3. **The app's library** (`npm install`): the Claude library, in `node_modules/`.
4. **The dictionary** (`npm run setup`): two open datasets, about 100 MB, built into `data/reference.db`.

It does not open the app, asks for no administrator password and installs nothing outside that folder: to uninstall, delete the folder (your cards are in it too). If it stops halfway, run `bash install.sh` inside the folder to carry on.

**The launcher** (`start.command`) installs whatever is missing, then starts the app and opens it in your browser. On later runs it only starts the app.

### First steps

You start with an empty deck. The welcome screen offers 18 example cards to try the app with, or you can add your own on the **Add** page. The **?** link in the header lists the keyboard shortcuts.

### Update to a new version

Updating does not touch your cards or your API key.

- **Routes A and C, with git:** close the app, open a terminal in its folder, and run `git pull` and then `bash install.sh` (on Windows, `npm install`).
- **Downloaded as a ZIP, or without git:** download the new ZIP, then copy the `data` folder and the `.env` file (if there is one; Finder shows it with `Cmd+Shift+.`) from the old folder to the new one.

If a new version says its dictionary changed, delete `data/reference.db` before opening the app with `start.command`, which builds it again.

### Optional: Claude features

Claude can draft translations, suggest related words, and retell a word's recorded origin as a short story. Without it the app still works fully from the dictionary.

To turn it on, get an API key from <https://platform.claude.com>, paste it in **Settings → Claude** and press **Save key**. It works straight away. The key is kept only on your computer, in the `.env` file of the app folder, which git ignores; keep that file private. (You can also create the file by hand: copy `.env.example` to `.env`, put your key in it, and restart the app.)

## What it does

- **Stress colours.** The stressed syllable of each word is coloured, and the colour says how far it is from the end: aguda (can**ción**), llana (se**ma**na), esdrújula (**miér**coles) or sobresdrújula (**dí**gamelo). Press `s` to split words into syllables.
- **Word origins.** Click any word in a breakdown to see where it comes from and which words share its origin: *miércoles* is the day of Mercury, and leads to the other days. Origins come from Wiktionary, with a link to the entry.
- **Lookalikes.** *hambre* and *hombre*, *cansado* and *casando*, *semana* and *mañana*: when a card resembles one you have already studied, the two are shown together with the answer. In typing mode, a wrong answer that is really another word is remembered as a mix-up. Two new lookalikes are never introduced on the same day.
- **Conjugation by pattern.** The Practice page schedules patterns (e → ie in the present, new stems in the preterite), so each time one comes due it can use a different verb. Questions are sentences with a gap when the dictionary has one. It also drills *ser* or *estar* and *por* or *para*.

| Page | What it is for |
|---|---|
| **Review** | Study the cards that are due. `Space` flips, `1`–`4` grade, `u` undoes, `t` switches typing mode, `s` syllables, `b` breakdown, `p` plays the sound. |
| **Cards** | Search (accents not needed), open, edit, delete and tag your cards. |
| **Add** | Type a word or phrase; see its breakdown, its article, false friends and lookalikes; save it. |
| **Practice** | Verbs by pattern, *ser/estar*, *por/para*. |
| **Discover** | What to learn next: relatives of words you have, common words, and ideas from Claude. |
| **Stats** | Activity, words you mix up, weakest patterns, where your words come from. |
| **Settings** | New cards per day, directions, colours, sound, Spain or Latin America (with or without *vosotros*), which tenses to practise. |

## Try changes safely

`npm run sandbox` starts a second copy at <http://localhost:4758> with its own cards. It can run next to the real app.

| Command | What you get |
|---|---|
| `npm run sandbox` | The sandbox as you last left it (empty the first time) |
| `npm run sandbox -- --reset` | An empty deck, as a new user sees the app |
| `npm run sandbox -- --copy` | A fresh copy of your real deck |
| `npm run sandbox -- --no-ai` | Claude switched off for this run; combine it with the others |

The sandbox uses your real Claude key, and so your real credits, unless you add `--no-ai`. `npm test` runs the automated tests; they use a temporary deck and never contact Claude.

## Troubleshooting

- **No translations, origins or suggestions appear.** The dictionary is missing. Stop the app, run `bash install.sh` in its folder, start it again.
- **macOS will not open `start.command`.** See step 2 of [route B](#route-b-no-terminal-mac). This is needed once.
- **`node: command not found` after using the installer.** The installer put Node.js inside the app's folder, not on your system. Open the app with `start.command`.
- **An error mentions `node:sqlite`.** Your Node.js is too old. Run `bash install.sh`, then open the app with `start.command`, or install version 24 or newer yourself.
- **"Address already in use", or "another program is using port 4757".** Close the other copy or program, or use another port: `PORT=4800 npm start`.
- **No sound, or a voice you do not like.** On a Mac the app uses Mónica (Spain) or Paulina (Latin America). If one is missing, or you want a more natural version, download it (look for "Enhanced") under System Settings → Accessibility → Spoken Content; the app then picks the best one. On other computers the browser's Spanish voice is used, if it has one.

## Your data

Everything you create lives in `data/user.db`. To back up, copy that file while the app is stopped. `data/reference.db` and `data/raw/` can always be rebuilt with `npm run setup`.

See [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) for a guided tour of the code.

## Licence

This project is released under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE): MIT-style permissions for everyone except Anthropic, PBC and its affiliates. It is source-available, not an OSI-approved open source licence.

The reference data is downloaded by `npm run setup`, is not part of this repository, and keeps its own licences:

- [Wiktionary](https://en.wiktionary.org) (CC BY-SA 4.0), as extracted by [kaikki.org](https://kaikki.org/dictionary/Spanish/): meanings, origins, conjugations, examples
- [FrequencyWords](https://github.com/hermitdave/FrequencyWords) (CC BY-SA 4.0): how common each word is, from film subtitles
