#!/usr/bin/env node
// Windows auto-update, end to end, on a real Windows machine. Run by .github/workflows/windows-update-test.yml on
// windows-latest. It installs, updates and uninstalls NoteMind for the current user: never run it on a PC someone uses.
//
//   node scripts/windows-update-test.cjs --from <published setup.exe> --latest <version> --feed <dir> --expect <version>
//
// --from    the installer of a published release; every check starts from a fresh silent install of it.
// --latest  the version of the latest published release on GitHub.
// --feed    what a release holds for a newer version, built on the runner and never published: its installer, .blockmap and
//           latest.yml, plus the --from release's .blockmap (a differential download asks for it).
// --expect  the version in --feed.
//
//   github   the installed app, unchanged, asks the real GitHub feed (Help > Check for Updates…): it is up to date when
//            --from is at least the latest release, and otherwise it updates itself to --latest from GitHub;
//   restart  pointed at a loopback server holding --feed, it downloads --expect in the background and, on "Restart and
//            Install", installs it and starts again as --expect;
//   later    the same, but "Later": the update installs when NoteMind quits, and the next start reports --expect.
//
// The loopback address goes into the installed resources\app-update.yml, the file electron-updater reads its feed from.
// Nothing in the app is changed or stubbed except dialog.showMessageBox, which answers the way a person would.
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { compareVersions } = require('../src/main/updater.cjs');

const NAME = 'NoteMind';
const MARK = 'NOTEMIND-UPDATE-TEST ';

function options(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    if (!['from', 'latest', 'feed', 'expect'].includes(key) || argv[i + 1] === undefined) throw Error(`unknown or empty option ${argv[i]}`);
    out[key] = argv[i + 1];
  }
  for (const key of ['from', 'latest', 'feed', 'expect']) if (!out[key]) throw Error(`--${key} is required`);
  return out;
}

const target = path.join(process.env.LOCALAPPDATA || '', 'Programs', NAME);
const exe = path.join(target, `${NAME}.exe`);
const feedConfig = path.join(target, 'resources', 'app-update.yml');
const lines = [];
const say = line => { console.log(line); lines.push(line); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(what, test, ms, every = 1000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) throw Error(`timed out after ${Math.round(ms / 1000)} s waiting for ${what}`);
    await sleep(every);
  }
}

function run(file, args) {
  const result = spawnSync(file, args, { stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`${path.basename(file)} ${args.join(' ')} exited with ${result.status}`);
}

function processes() {
  const result = spawnSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
  return (result.stdout || '').split(/\r?\n/).map(line => /^"([^"]+)"/.exec(line)?.[1]).filter(Boolean);
}
const appRunning = () => processes().some(name => name.toLowerCase() === `${NAME.toLowerCase()}.exe`);
// The NoteMind installers (a published one, or the update electron-updater starts) and NSIS's uninstaller copies.
const installerRunning = () => processes().some(name => /^notemind-.*setup\.exe$|^installer\.exe$|^un_a\.exe$|^au_\.exe$/i.test(name));

async function stopApp() {
  spawnSync('taskkill', ['/IM', `${NAME}.exe`, '/F', '/T'], { stdio: 'ignore', windowsHide: true });
  await until(`${NAME} to stop`, () => !appRunning(), 30_000);
}

function installedVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(target, 'resources', 'app', 'package.json'), 'utf8')).version; } catch { return null; }
}

let cacheDir = null;
async function freshInstall(installer) {
  await stopApp();
  const uninstaller = path.join(target, `Uninstall ${NAME}.exe`);
  if (fs.existsSync(uninstaller)) {
    run(uninstaller, ['/S']);
    await until('the uninstall', () => !fs.existsSync(exe), 120_000);
  }
  // The updater's cache (a pending download, and the installer copy a differential download starts from) goes too.
  if (cacheDir) fs.rmSync(cacheDir, { recursive: true, force: true });
  run(installer, ['/S']);
  await until('the install', () => fs.existsSync(exe) && fs.existsSync(feedConfig) && installedVersion(), 120_000);
  await until('the installer to finish', () => !installerRunning(), 60_000);
  await stopApp();
  const dirName = /^updaterCacheDirName:\s*(\S+)\s*$/m.exec(fs.readFileSync(feedConfig, 'utf8'))?.[1];
  if (dirName) cacheDir = path.join(process.env.LOCALAPPDATA, dirName);
  return installedVersion();
}

function pointAt(url) {
  const keep = fs.readFileSync(feedConfig, 'utf8').split(/\r?\n/).filter(line => /^updaterCacheDirName:/.test(line));
  fs.writeFileSync(feedConfig, ['provider: generic', `url: ${url}`, ...keep, ''].join('\n'));
}

/** A static server for the feed folder, with the byte ranges a differential download asks for. */
function serve(dir) {
  const requests = [];
  const server = http.createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url, 'http://loopback').pathname.slice(1));
    const file = path.join(dir, name);
    if (!name || name !== path.basename(name) || !fs.existsSync(file)) {
      requests.push(`${request.method} /${name} 404`);
      response.writeHead(404).end();
      return;
    }
    const size = fs.statSync(file).size;
    const ranges = /^bytes=(.+)$/.exec(request.headers.range || '')?.[1].split(',').map(part => {
      const [, a, b] = /^\s*(\d*)-(\d*)\s*$/.exec(part) || [];
      const start = a === '' ? size - Number(b) : Number(a);
      const end = a === '' || b === '' ? size - 1 : Math.min(Number(b), size - 1);
      return { start, end };
    });
    if (!ranges || ranges.some(r => !(r.start >= 0 && r.start <= r.end))) {
      requests.push(`${request.method} /${name} 200`);
      response.writeHead(200, { 'Content-Length': size, 'Accept-Ranges': 'bytes' });
      if (request.method === 'HEAD') response.end(); else fs.createReadStream(file).pipe(response);
      return;
    }
    requests.push(`${request.method} /${name} 206 (${ranges.length} range${ranges.length === 1 ? '' : 's'})`);
    if (ranges.length === 1) {
      const [{ start, end }] = ranges;
      response.writeHead(206, { 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' });
      fs.createReadStream(file, { start, end }).pipe(response);
      return;
    }
    const boundary = `update-test-${Date.now().toString(16)}`;
    const fd = fs.openSync(file, 'r');
    const parts = [];
    for (const { start, end } of ranges) {
      const body = Buffer.alloc(end - start + 1);
      fs.readSync(fd, body, 0, body.length, start);
      parts.push(Buffer.from(`--${boundary}\r\nContent-Type: application/octet-stream\r\nContent-Range: bytes ${start}-${end}/${size}\r\n\r\n`), body, Buffer.from('\r\n'));
    }
    fs.closeSync(fd);
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    const all = Buffer.concat(parts);
    response.writeHead(206, { 'Content-Type': `multipart/byteranges; boundary=${boundary}`, 'Content-Length': all.length, 'Accept-Ranges': 'bytes' });
    response.end(all);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/`, requests, close: () => server.close() })));
}

/** Starts the installed app with every message box answered: the first button, or "Later" for the restart prompt when asked. */
async function launch(label, { later = false, closeAnyway = false } = {}) {
  const { _electron: electron } = require('playwright-core');
  const app = await electron.launch({ executablePath: exe, args: [], timeout: 120_000 });
  const child = app.process();
  let exited = false;
  child.once('exit', () => { exited = true; });
  const prompts = new Map();
  const record = entry => {
    if (prompts.has(entry.n)) return;
    prompts.set(entry.n, entry);
    say(`    [${label}] "${entry.message}"${entry.detail ? ` (${entry.detail.replace(/\s+/g, ' ')})` : ''} -> ${entry.buttons[entry.response]}`);
  };
  let pending = '', stackLines = 0;
  child.stderr?.on('data', data => {
    pending += data.toString();
    const parts = pending.split(/\r?\n/);
    pending = parts.pop();
    for (const line of parts) {
      if (line.startsWith(MARK)) try { record(JSON.parse(line.slice(MARK.length))); } catch {}
      // Electron prints a failed ipcMain.handle with its main-process stack; keep it, since the renderer sees only the message.
      else if (/Error occurred in handler|Error:|^\s+at /.test(line) && stackLines++ < 200) say(`    [${label} stderr] ${line.trim()}`);
    }
  });
  await app.evaluate(({ dialog }, { later, closeAnyway, mark }) => {
    const seen = globalThis.__updateTestPrompts = [];
    const answer = args => {
      const options = args.find(arg => arg && typeof arg === 'object' && 'message' in arg) || {};
      const buttons = Array.isArray(options.buttons) && options.buttons.length ? options.buttons.map(String) : ['OK'];
      let response = 0;
      if (later && buttons.some(button => /restart/i.test(button))) response = Math.max(0, buttons.findIndex(button => /later/i.test(button)));
      if (closeAnyway && buttons.some(button => /close without saving/i.test(button))) response = buttons.findIndex(button => /close without saving/i.test(button));
      const entry = { n: seen.length, message: String(options.message ?? ''), detail: String(options.detail ?? ''), buttons, response };
      seen.push(entry);
      try { process.stderr.write(mark + JSON.stringify(entry) + '\n'); } catch {}
      return response;
    };
    dialog.showMessageBox = async (...args) => ({ response: answer(args), checkboxChecked: false });
    dialog.showMessageBoxSync = (...args) => answer(args);
  }, { later, closeAnyway, mark: MARK });
  const poll = async () => {
    if (!exited) try { for (const entry of await app.evaluate(() => globalThis.__updateTestPrompts)) record(entry); } catch {}
    return [...prompts.values()];
  };
  return { app, poll, exited: () => exited, closeAnyway };
}

/** What the archive tools hold when a close fails: the error a save reports is only their latched summary. */
async function diagnose(session) {
  if (session.exited()) return;
  const state = await session.app.evaluate(() => {
    const fs = process.mainModule.require('node:fs');
    const codec = process.mainModule.require('../archive/archive-codec.cjs');
    const error = e => e && { message: e.message, code: e.code, errors: e.errors?.map(x => `${x.code || ''} ${x.message}`), stack: String(e.stack || '').split('\n').slice(0, 8).join(' | ') };
    const dirs = [...codec.spoolOwners.values(), ...codec.unstartedSpools].map(owner => owner?.directory).filter(Boolean);
    return { stopFailure: error(codec.stopFailure), lastCleanupFailure: codec.lastCleanupFailure, cleanupFailures: codec.cleanupFailures,
      stopping: !!codec.stopping, stoppingWorker: !!codec.stoppingWorker, worker: !!codec.worker,
      dirs: dirs.map(dir => { try { return { dir, entries: fs.readdirSync(dir, { recursive: true }).slice(0, 20) }; } catch (e) { return { dir, error: e.code }; } }) };
  }).catch(e => ({ unavailable: e.message }));
  say(`    archive state: ${JSON.stringify(state)}`);
}

/** Has the app exited? A failed save on close is a failure at once, not a wait for a timeout. */
async function closed(session) {
  const failed = (await session.poll()).find(p => /could not be saved/i.test(p.message));
  if (failed && !session.closeAnyway) throw Error(`closing failed: "${failed.message}" ${failed.detail}`);
  return session.exited();
}

async function quit(session) {
  await session.app.evaluate(({ app }) => { setTimeout(() => app.quit(), 0); }).catch(() => {});
  try {
    await until(`${NAME} to quit`, () => closed(session), 120_000);
  } catch (error) {
    await diagnose(session);
    throw error;
  }
}

async function versionOnStart(label) {
  await stopApp();
  const session = await launch(label);
  const version = await session.app.evaluate(({ app }) => app.getVersion());
  // Let the window load as a person would before closing it: a close during start-up waits on a renderer that is not there yet.
  const window = await session.app.firstWindow({ timeout: 60_000 });
  await window.waitForLoadState('load', { timeout: 60_000 });
  await sleep(5000);
  await quit(session);
  return version;
}

/** Waits for an update the session is downloading, answers its prompt, and checks the app that comes back. */
async function expectUpdate(session, version, { later = false } = {}) {
  if (later) {
    await until('the restart prompt', async () => (await session.poll()).find(p => p.buttons.some(b => /restart/i.test(b))), 300_000);
    await sleep(3000);
    await quit(session);
  } else {
    try {
      await until(`${NAME} to quit and install`, () => closed(session), 300_000);
    } catch (error) {
      await diagnose(session);
      throw error;
    }
  }
  await until(`the installed app to become ${version} (it is ${installedVersion()})`, () => installedVersion() === version, 180_000);
  await until('the update installer to finish', () => !installerRunning(), 120_000);
  if (!later) await until(`${NAME} to start again after the update`, () => appRunning(), 120_000);
  else if (appRunning()) say('    note: NoteMind is running after an install on quit (it was not asked to start)');
  const reported = await versionOnStart('after');
  if (reported !== version) throw Error(`the app reports ${reported} after the update, not ${version}`);
  say(`    the app now reports ${reported}`);
}

function publishedUpdateAvailable(installed, latest) {
  const order = compareVersions(latest, installed);
  if (order === null) throw Error(`Cannot compare installed version ${installed} with published version ${latest}`);
  return order > 0;
}

async function githubCheck(from, latest) {
  const installed = await freshInstall(from);
  say(`github: installed ${installed}; the latest release is ${latest}; asking GitHub through Help > Check for Updates…`);
  // An older starting version may itself be unable to save on close (1.2.0 on Windows could not): a person then has to choose
  // "Close without saving sheets" for the update to install, and the summary says so.
  const updateAvailable = publishedUpdateAvailable(installed, latest);
  const session = await launch('github', { closeAnyway: updateAvailable });
  await session.app.evaluate(({ Menu }) => {
    const find = items => {
      for (const item of items) {
        if (item.label === 'Check for Updates…') return item;
        const inner = item.submenu && find(item.submenu.items);
        if (inner) return inner;
      }
      return null;
    };
    const menu = Menu.getApplicationMenu();
    const item = menu && find(menu.items);
    if (!item) throw Error('Help > Check for Updates… is not in the menu');
    item.click();
  });
  const answer = await until('the update check to answer', async () => (await session.poll()).find(p => /up to date|could not|available|limiting/i.test(p.message)), 180_000);
  if (!updateAvailable) {
    if (!/is up to date/i.test(answer.message)) throw Error(`GitHub check said "${answer.message}" ${answer.detail}`);
    await quit(session);
  } else {
    if (!/is available/i.test(answer.message)) throw Error(`GitHub check said "${answer.message}" ${answer.detail}`);
    await expectUpdate(session, latest);
    if ((await session.poll()).some(p => /could not be saved/i.test(p.message))) say(`github: ${installed} could not save on close; the update installed after "Close without saving sheets"`);
  }
  say('github: passed');
}

async function loopbackUpdate(name, from, feed, version, later) {
  const installed = await freshInstall(from);
  pointAt(feed.url);
  say(`${name}: installed ${installed}, feed ${feed.url} offers ${version}; waiting for the background check`);
  const session = await launch(name, { later });
  await expectUpdate(session, version, { later });
  say(`${name}: passed`);
}

async function main() {
  if (process.platform !== 'win32') throw Error('This test installs NoteMind on Windows; run it on windows-latest.');
  const { from, latest, feed: feedDir, expect } = options(process.argv.slice(2));
  const feed = await serve(path.resolve(feedDir));
  const results = [];
  for (const [name, check] of [
    ['github', () => githubCheck(path.resolve(from), latest)],
    ['restart', () => loopbackUpdate('restart', path.resolve(from), feed, expect, false)],
    ['later', () => loopbackUpdate('later', path.resolve(from), feed, expect, true)],
  ]) {
    try { await check(); results.push([name, 'passed']); } catch (error) { say(`${name}: FAILED: ${error.message}`); results.push([name, `failed: ${error.message}`]); }
  }
  feed.close();
  await stopApp().catch(() => {});
  say('feed requests:');
  for (const line of feed.requests) say(`    ${line}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, ['## NoteMind Windows update test', '', '| Check | Result |', '| --- | --- |',
      ...results.map(([name, result]) => `| ${name} | ${result.replace(/\|/g, '/')} |`), '', '```', ...lines, '```', ''].join('\n'));
  }
  if (results.some(([, result]) => result !== 'passed')) process.exit(1);
}

if (require.main === module) main().catch(error => { console.error(`windows-update-test: ${error.stack || error.message}`); process.exit(1); });

module.exports = { options, serve, publishedUpdateAvailable };
