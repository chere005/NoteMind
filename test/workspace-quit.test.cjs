const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {workspaceQuit} = require('../src/main/workspace-quit.cjs');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(condition) {
 for (let i = 0; i < 100; i++) {
  if (condition()) return;
  await pause(20);
 }
 assert.fail('A workspace quit request was not delivered');
}

test('only running NoteMind instances in the same workspace family receive explicit Quit', async t => {
 const base = await fs.mkdtemp(path.join(os.tmpdir(), 'notemind-workspace-quit-'));
 const root = path.join(base, 'workspaces'), home = path.join(base, 'home');
 const received = [], errors = [], endpoints = [];
 const start = async (id, options = {}) => {
  const endpoint = workspaceQuit({root, home, onQuit: () => received.push(id), onError: error => errors.push(error), ...options});
  endpoints.push(endpoint);
  await endpoint.start();
  return endpoint;
 };
 t.after(async () => {
  for (const endpoint of endpoints) endpoint.stop();
  await fs.rm(base, {recursive: true, force: true});
 });

 const main = await start('main');
 await start('project');
 await start('other home', {home: path.join(base, 'unrelated')});
 await start('other registry', {root: path.join(base, 'unrelated-workspaces')});
 const launchedAt = String(process.hrtime.bigint());
 await main.publish();
 await waitFor(() => received.length === 1);
 assert.deepEqual(received, ['project']);

 // A new instance does not replay the last Quit command in the registry.
 const later = await start('later project');
 assert.deepEqual(received, ['project']);
 const starting = await start('launching project', {launchedAt});
 assert.deepEqual(received, ['project', 'launching project']);
 starting.stop();
 await later.publish();
 await waitFor(() => received.length === 4);
 assert.deepEqual(new Set(received.slice(2)), new Set(['main', 'project']));
 assert.deepEqual(errors, []);
});
