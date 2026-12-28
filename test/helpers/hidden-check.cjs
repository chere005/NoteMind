// Runs one of the hidden Electron checks (test/hidden-runner.cjs <name>) and reads the report it writes.
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const {buildWorkers} = require('../../scripts/build-workers.cjs');
let workersReady = false;

function hiddenCheck(name, timeout) {
  // The app loads its worker bundles from src/generated/, which only a build makes; a fresh checkout has none.
  if (!workersReady) { buildWorkers(); workersReady = true; }
  const report = path.join(root, 'test-results', name + '.json');
  fs.rmSync(report, {force: true});
  const env = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  // Only a guard against a check that never ends (each script stops itself after ten minutes), so a busy machine cannot reach it.
  timeout = Math.max(timeout, 660000);
  const run = cp.spawnSync(require('./electron-bin.cjs').electronBin(), [path.join(root, 'test', 'hidden-runner.cjs'), name], {windowsHide:true,cwd: root, env, encoding: 'utf8', timeout});
  let result = null;
  try { result = JSON.parse(fs.readFileSync(report, 'utf8')); } catch { /* the run never got to write it */ }
  return {run, result};
}

module.exports = {hiddenCheck};
