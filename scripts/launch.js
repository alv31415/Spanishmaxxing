// What "start.command" runs: installs whatever is missing, starts the app and opens
// it in the browser. The same as `npm install`, `npm run setup` and `npm start`, for someone who
// never uses a terminal.
//
//   node scripts/launch.js              all of that
//   node scripts/launch.js --prepare    only the installing (this is how install.sh uses it)
import { existsSync, readFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npm = (args) => spawnSync('npm ' + args, { cwd: ROOT, stdio: 'inherit', shell: true }).status === 0;

/** The command that opens an address in the default browser on each system: [program, arguments]. */
export function openCommand(url, platform = process.platform) {
  if (platform === 'darwin') return ['open', [url]];
  if (platform === 'win32') return ['cmd', ['/c', 'start', '""', url]]; // "" is the window title `start` expects first
  return ['xdg-open', [url]];
}

/** Has `npm run setup` been completed? It fills the dictionary in one go, so one word means all of them. */
export function dictionaryReady(file) {
  if (!existsSync(file)) return false;
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return Boolean(db.prepare('SELECT 1 FROM words LIMIT 1').get());
  } catch { return false; /* no such table yet */ } finally { db?.close(); }
}

/** Installs what is missing. Returns whether the dictionary is there; the app opens without it, but knows no words. */
function prepare({ update }) {
  const { dependencies } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  if (update || Object.keys(dependencies).some((name) => !existsSync(path.join(ROOT, 'node_modules', name)))) {
    console.log('\n▸ Installing the app\'s packages');
    // Only the optional AI features need them, so carry on if this fails.
    if (!npm('install --no-audit --no-fund')) console.warn('  That did not work. The app still opens; only the AI features will be missing.');
  }
  const dictionary = path.join(ROOT, 'data', 'reference.db');
  if (dictionaryReady(dictionary)) return true;
  console.log('\n▸ Building the dictionary (a 100 MB download, then under a minute; only this once)');
  return npm('run setup') && dictionaryReady(dictionary);
}

/** Is it this app that answers at `url`, rather than some other program? */
const isOurs = (url) => fetch(url + '/api/state').then((r) => r.json()).then((s) => 'starterCount' in s, () => false);

async function main() {
  const only = process.argv.includes('--prepare');
  const ready = prepare({ update: only });
  if (only) process.exit(ready ? 0 : 1);
  if (!ready) console.warn('\nThe dictionary could not be built (is there an internet connection?). Your cards still work; open the app again later to retry.');

  const { start } = await import('../server.js');
  const port = Number(process.env.PORT) || 4757;
  const url = `http://localhost:${port}`;
  let running = false;
  try { await start(port); } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e;
    if (!(await isOurs(url))) {
      console.error(`Another program is using port ${port}. Close it and open the app again.`);
      process.exit(1);
    }
    running = true;
    console.log('The app was already open: showing it in the browser.');
  }
  if (!process.env.SPANISH_NO_BROWSER) {
    const [program, args] = openCommand(url);
    spawn(program, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' })
      .on('error', () => console.log(`Open this address in your browser: ${url}`)).unref();
  }
  if (!running) console.log('\nKeep this window open while you use the app. Close it to stop the app.');
}

// Run only when started directly, not when a test imports the helpers above.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
