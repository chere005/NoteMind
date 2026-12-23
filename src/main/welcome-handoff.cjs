'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {windowProcessHidden, selfExecutable} = require('./window-process.cjs');

// A project window is its own process. NOTEMIND_ORIGIN keeps the environment the first (main) process had,
// so the process that closes the last window can start the main NoteMind again with that environment.
const ORIGIN_KEYS = {data: 'NOTEMIND_DATA', home: 'NOTEMIND_HOME', workspaces: 'NOTEMIND_WORKSPACES'};
const readOrigin = env => { try { const value = JSON.parse(env.NOTEMIND_ORIGIN); return value && typeof value === 'object' ? value : null; } catch { return null; } };

function originFor(env = process.env) {
  const known = readOrigin(env);
  if (known) return JSON.stringify(known);
  const origin = {};
  for (const [name, key] of Object.entries(ORIGIN_KEYS)) if (env[key]) origin[name] = env[key];
  return JSON.stringify(origin);
}

function launchArgs(app, env = process.env) {
  try { const given = JSON.parse(env.NOTEMIND_LAUNCH_ARGS); if (Array.isArray(given) && given.every(item => typeof item === 'string')) return given; } catch { /* the usual launch */ }
  if (app.isPackaged) return [];
  // Electron launched with a single script returns its parent directory here.
  // Relaunching that directory as an app opens a native error dialog before our code runs.
  const root = app.getAppPath();
  return fs.existsSync(path.join(root, 'package.json')) ? [root] : null;
}

// This process's environment as the main NoteMind would have it: a project window runs with that project's folders in it.
function mainEnvironment(env = process.env) {
  const next = {...env};
  for (const key of ['NOTEMIND_WORKSPACE_STARTED', 'NOTEMIND_NO_WELCOME_HANDOFF', 'NOTEMIND_ORIGIN', ...Object.values(ORIGIN_KEYS)]) delete next[key];
  const origin = readOrigin(env) || {};
  for (const [name, key] of Object.entries(ORIGIN_KEYS)) if (typeof origin[name] === 'string') next[key] = origin[name];
  return next;
}

// Starts the main NoteMind with its Welcome screen. The single-instance lock makes a running main NoteMind show it
// (and a second request exit), so racing callers still produce exactly one Welcome window.
function startWelcome({app, env = process.env, execPath = selfExecutable({env}), spawnProcess = spawn}) {
  if (env.NOTEMIND_NO_WELCOME_HANDOFF) return null;
  const args = launchArgs(app, env);
  if (!args) return null;
  const child = spawnProcess(execPath, [...args, '--welcome'], {detached: true, stdio: 'ignore', windowsHide: windowProcessHidden(env), env: mainEnvironment(env)}); // windows-hide: not needed (NoteMind's own GUI window process; a STARTUPINFO hide swallows its first show, tests hide it via NOTEMIND_TEST_HIDE_WINDOWS)
  child.on?.('error', () => console.error('Could not start the Welcome screen.'));
  child.unref?.();
  return child;
}

module.exports = {originFor, launchArgs, mainEnvironment, startWelcome, readOrigin};
