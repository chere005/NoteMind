'use strict';

// Which NoteMind processes run. Every project window is its own process, so each one keeps an entry named by its pid in the shared
// data folder until it has really ended, its last save included. The entry says whether a window is on screen (`open`): closing a
// window ends only that window, and the last one anywhere returns to Welcome. An update that replaces NoteMind waits until no other
// process is left at all (`running`).

const fs = require('node:fs');
const path = require('node:path');
const {ownerRecord, ownerRunning} = require('../archive/lock-owner.cjs');

// A crash or a shutdown leaves the entry behind, and the system soon gives its pid to another program.
const processAlive = (pid, entry, written) => ownerRunning({...entry, pid}, written);

function windowPresence({dir, pid = process.pid, alive = processAlive, kind = 'main'}) {
  const mine = path.join(dir, String(pid));
  let open = null; // what the entry of this process says; null while it has none
  function set(present) {
    present = !!present;
    if (present !== open && (present || open !== null)) write(present);
  }
  function write(present) {
    try {
      fs.mkdirSync(dir, {recursive: true});
      fs.writeFileSync(mine, JSON.stringify({...ownerRecord(), kind, open: present}));
      open = present;
    } catch { /* an unreadable registry only means this window is not counted */ }
  }
  function end() {
    if (open === null) return;
    try { fs.rmSync(mine, {force: true}); } catch { /* the next process drops it */ }
    open = null;
  }
  // The other processes that still run. Entries left by a process that died are removed.
  function live() {
    let names;
    try { names = fs.readdirSync(dir); } catch { return []; }
    const found = [];
    for (const name of names) {
      if (!/^\d+$/.test(name) || Number(name) === pid) continue;
      const file = path.join(dir, name);
      let entry = null, written = NaN;
      try { written = fs.statSync(file).mtimeMs; entry = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') continue; }
      if (!entry || typeof entry !== 'object') entry = {open: true}; // from an older version, or being written just now
      if (alive(Number(name), entry, written)) found.push({open: !!entry.open, kind: entry.kind, pid: Number(name)});
      else try { fs.rmSync(file, {force: true}); } catch { /* the next look drops it */ }
    }
    return found;
  }
  const others = () => live().filter(other => other.open).length;
  const running = () => live().length;
  // Work that one NoteMind process does for all of them (looking for updates): the main NoteMind always, a project window only
  // while no main NoteMind runs, and of several project windows the one with the lowest pid.
  const first = () => kind === 'main' || live().every(other => other.kind !== 'main' && other.pid > pid);
  return {begin: () => write(false), set, end, others, running, first};
}

module.exports = {windowPresence};
