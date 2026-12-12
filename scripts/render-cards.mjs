#!/usr/bin/env node --experimental-websocket
// Draws the sharing cards (og:image, 1200x630 PNG) listed by scripts/build-characters.mjs in
// scripts/.sources/cards.json, with headless Chrome and scripts/cards/card.html. Only cards whose
// spec or template changed are drawn again (scripts/cards/rendered.json keeps a hash per card), and
// cards no page uses any more are deleted. Each screenshot is reduced to a 32-colour palette PNG
// with ImageMagick (`magick`), about 23 KB a card (the home card, with the app icon's gradient, stays
// full colour).
//
//   node --experimental-websocket scripts/render-cards.mjs [--all] [--only u5b66,hsk-1]
//
// Needs Node 20+ (Node 22+ without the flag), Google Chrome (or CHROME_PATH) and ImageMagick.
import { execFile, spawn } from 'node:child_process';
import { cpus, tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TEMPLATE = join(HERE, 'cards', 'card.html');
const STATE = join(HERE, 'cards', 'rendered.json');
const OUT_DIR = join(ROOT, 'assets', 'og');
const run = promisify(execFile);
const all = process.argv.includes('--all');
// --only a,b: draw just the cards whose path contains one of these (to look at a change first).
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;

const cards = JSON.parse(readFileSync(join(HERE, '.sources', 'cards.json'), 'utf8'));
const templateHash = createHash('sha1').update(readFileSync(TEMPLATE)).update(readFileSync(join(ROOT, 'assets/icons/icon-512.png'))).digest('hex');
const state = existsSync(STATE) && !all ? JSON.parse(readFileSync(STATE, 'utf8')) : {};
const hashOf = (card) => createHash('sha1').update(templateHash).update(JSON.stringify(card.spec)).digest('hex').slice(0, 16);

const saveState = () => {
  const sorted = Object.fromEntries(Object.keys(state).sort().map((k) => [k, state[k]]));
  writeFileSync(STATE, `${JSON.stringify(sorted, null, 0).replace(/,"/g, ',\n"')}\n`);
};

const todo = only
  ? cards.filter((c) => only.some((o) => c.file.includes(o)))
  : cards.filter((c) => state[c.file] !== hashOf(c) || !existsSync(join(ROOT, c.file)));

// Cards no page points at any more.
const wanted = new Set(cards.map((c) => c.file));
const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : []);
let removed = 0;
for (const f of only ? [] : walk(OUT_DIR)) {
  const rel = relative(ROOT, f);
  if (!wanted.has(rel)) {
    rmSync(f);
    delete state[rel];
    removed++;
  }
}

console.log(`${cards.length} cards, ${todo.length} to draw, ${removed} removed`);
if (todo.length) {
  const profile = mkdtempSync(join(tmpdir(), 'cards-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--allow-file-access-from-files',
    '--hide-scrollbars', '--force-color-profile=srgb', '--font-render-hinting=none', 'about:blank'], { stdio: 'ignore' });
  const cleanup = () => { chrome.kill('SIGKILL'); try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch {} };
  process.on('exit', cleanup);

  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 100));
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let nextId = 1;
  const waiting = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      m.error ? w.no(new Error(m.error.message)) : w.ok(m.result);
    }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((ok, no) => {
      const id = nextId++;
      waiting.set(id, { ok, no });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (m, p) => send(m, p, sessionId);
  const evaluate = async (expression) => {
    const r = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  await page('Emulation.setDeviceMetricsOverride', { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false });
  await page('Page.enable');
  await page('Page.navigate', { url: pathToFileURL(TEMPLATE).href });
  for (let i = 0; i < 100 && !(await evaluate('typeof CARD === "object" && document.readyState === "complete"').catch(() => false)); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  const icon = pathToFileURL(join(ROOT, 'assets/icons/icon-512.png')).href;

  const raw = mkdtempSync(join(tmpdir(), 'cards-raw-'));
  const batch = [];
  // The screenshots become palette PNGs a batch at a time, several magick processes at once. Cards
  // with the app icon keep full colour: its gradient bands in a small palette.
  const common = ['-define', 'png:compression-level=9', '-define', 'png:exclude-chunks=date,time', '-strip'];
  const squeeze = ({ from, to, full }) => {
    mkdirSync(dirname(to), { recursive: true });
    return run('magick', full ? [from, ...common, `PNG24:${to}`] : [from, '-dither', 'None', '-colors', '32', ...common, `PNG8:${to}`]).then(() => rmSync(from));
  };
  const flush = async () => {
    const jobs = batch.splice(0);
    const workers = Array.from({ length: Math.max(1, cpus().length - 2) }, async () => {
      while (jobs.length) await squeeze(jobs.shift());
    });
    await Promise.all(workers);
    saveState();
  };
  for (const [i, card] of todo.entries()) {
    await evaluate(`CARD.show(${JSON.stringify(card.spec)}, ${JSON.stringify(icon)})`);
    const { data } = await page('Page.captureScreenshot', { format: 'png' });
    const from = join(raw, `${i}.png`);
    writeFileSync(from, Buffer.from(data, 'base64'));
    batch.push({ from, to: join(ROOT, card.file), full: !!card.spec.panel.icon });
    state[card.file] = hashOf(card);
    if (batch.length >= 200) {
      await flush();
      process.stdout.write(`\r${i + 1}/${todo.length}`);
    }
  }
  await flush();
  rmSync(raw, { recursive: true, force: true });
  console.log(`\rdrew ${todo.length} cards`);
  ws.close();
}
for (const k of Object.keys(state)) if (!wanted.has(k)) delete state[k];
saveState();
process.exit(0);
