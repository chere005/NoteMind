'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Every NoteMind process (the main one and each project window) is its own Electron process. While a process
// has a window on screen it keeps a file named after its pid in one shared folder, so a closing window can tell
// whether any other NoteMind window is still open anywhere.
const processAlive = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
};

function windowPresence({dir, pid = process.pid, alive = processAlive}) {
  const mine = path.join(dir, String(pid));
  let registered = false;
  function set(present) {
    present = !!present;
    if (present === registered) return;
    try {
      if (present) { fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(mine, String(Date.now())); }
      else fs.rmSync(mine, {force: true});
      registered = present;
    } catch { /* an unreadable registry only means this window is not counted */ }
  }
  // How many other live processes have a window open. Entries left by a process that died are removed.
  function others() {
    let names;
    try { names = fs.readdirSync(dir); } catch { return 0; }
    let count = 0;
    for (const name of names) {
      if (!/^\d+$/.test(name) || Number(name) === pid) continue;
      if (alive(Number(name))) count++;
      else fs.rmSync(path.join(dir, name), {force: true});
    }
    return count;
  }
  return {set, others};
}

module.exports = {windowPresence};
