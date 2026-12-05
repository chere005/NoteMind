'use strict';

const fs = require('node:fs/promises');
const {watchFile, unwatchFile} = require('node:fs');
const path = require('node:path');
const {randomUUID, createHash} = require('node:crypto');
const {keyPath} = require('./path-key.cjs');
const {readLimited} = require('./read-limited.cjs');

// Named workspace windows are separate Electron instances. The project registry is their
// shared local directory, while the home distinguishes separate libraries using that directory.
function workspaceQuit({root, home, launchedAt, onQuit, onError = () => {}, clock = process.hrtime.bigint}) {
 const family = createHash('sha256').update(keyPath(home)).digest('hex').slice(0, 24);
 const name = '.notemind-quit-' + family + '.json';
 const file = path.join(root, name);
 const origin = randomUUID();
 const started = clock();
 const launch = typeof launchedAt === 'string' && /^\d{1,24}$/.test(launchedAt) ? BigInt(launchedAt) : started;
 // A project already accepted by the launcher is part of Quit, even if its Main starts later.
 let last = launch <= started && started - launch < 60_000_000_000n ? launch : started;
 let starting, writing, stopped = false;

 async function receive() {
  let request;
  try {
   request = JSON.parse((await readLimited(file, 256, 'Invalid workspace quit request.')).toString('utf8'));
  } catch (error) {
   if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) onError(error);
   return;
  }
  if (stopped || request?.origin === origin || typeof request?.origin !== 'string' ||
      !/^[\da-f-]{36}$/.test(request.origin) || typeof request.stamp !== 'string' || !/^\d{1,24}$/.test(request.stamp)) return;
  const stamp = BigInt(request.stamp);
  if (stamp <= last || stamp > clock()) return;
  last = stamp;
  onQuit();
 }

 const changed = () => { void receive().catch(onError); };
 function start() {
  if (stopped) return Promise.resolve();
  return starting ||= (async () => {
   await fs.mkdir(root, {recursive: true});
   if (stopped) return;
   // Watching the pathname also catches a newly published inode after an atomic rename.
   watchFile(file, {persistent: false, interval: 250}, changed);
   await receive();
  })();
 }

 function publish() {
  if (writing) return writing;
  writing = (async () => {
   const stamp = clock();
   if (stamp > last) last = stamp;
   const temp = file + '.' + randomUUID() + '.tmp';
   await fs.mkdir(root, {recursive: true});
   try {
    await fs.writeFile(temp, JSON.stringify({origin, stamp: String(stamp)}), {flag: 'wx', mode: 0o600});
    await fs.rename(temp, file);
   } finally {
    await fs.rm(temp, {force: true}).catch(() => {});
   }
  })().finally(() => { writing = null; });
  return writing;
 }

 function stop() {
  stopped = true;
  unwatchFile(file, changed);
 }

 return {start, publish, stop};
}

module.exports = {workspaceQuit};
