const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createFolderWatch} = require('../src/main/folder-watch.cjs');

function fixture(existing = []) {
  const present = new Set(existing), opened = [], closed = [];
  const watch = (folder, options) => {
    if (!present.has(folder)) throw Object.assign(Error('missing'), {code: 'ENOENT'});
    const listeners = {}, watcher = {folder, options, on: (name, fn) => { listeners[name] = fn; }, close: () => closed.push(folder), fail: () => listeners.error?.(Error('gone'))};
    opened.push(watcher); return watcher;
  };
  return {present, opened, closed, watcher: createFolderWatch({watch, onChange: () => {}})};
}

test('the same lists keep their watchers and only retry the folders that could not be watched', () => {
  const f = fixture(['/a']);
  f.watcher.set(['/a'], ['/n']);
  assert.equal(f.opened.length, 1);
  f.watcher.set(['/a'], ['/n']);
  assert.equal(f.opened.length, 1);
  f.present.add('/n');
  f.watcher.set(['/a'], ['/n']);
  assert.deepEqual(f.opened.map(w => [w.folder, w.options.recursive]), [['/a', true], ['/n', false]]);
  f.watcher.set(['/a'], ['/n']);
  assert.equal(f.opened.length, 2);
  assert.deepEqual(f.closed, []);
});

test('new lists close the old watchers and close() closes all', () => {
  const f = fixture(['/a', '/b', '/n']);
  f.watcher.set(['/a'], ['/n']);
  f.watcher.set(['/b'], ['/n']);
  assert.deepEqual(f.closed, ['/a', '/n']);
  assert.equal(f.watcher.count(), 2);
  f.watcher.close();
  assert.equal(f.watcher.count(), 0);
  assert.deepEqual(f.closed.sort(), ['/a', '/b', '/n', '/n']);
});

test('a watcher that errors is watched again on the next call', () => {
  const f = fixture(['/n']);
  f.watcher.set([], ['/n']);
  f.opened[0].fail();
  f.watcher.set([], ['/n']);
  assert.equal(f.opened.length, 2);
});

test('invalid lists are refused', () => {
  const f = fixture();
  assert.throws(() => f.watcher.set('x'), /Invalid folders/);
  assert.throws(() => f.watcher.set([], [1]), /Invalid folders/);
});

test('a watcher that errors twice is retried once', () => {
  const f = fixture(['/n']);
  f.watcher.set([], ['/n']);
  f.opened[0].fail();
  f.opened[0].fail();
  f.watcher.set([], ['/n']);
  assert.equal(f.opened.length, 2);
  assert.equal(f.watcher.count(), 1);
});
