// Display-size copies (src/renderer/image-display.js): a picture that takes too long fails alone; the others being made then are finished.
const {test} = require('node:test'), assert = require('node:assert/strict');
const {create} = require('../src/renderer/image-display.js');
const turn = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve)); };

// Workers that work on one message at a time, as a stuck decode makes them; 'slow' pictures are never answered.
function setup(options = {}) {
  const workers = [], timers = new Map(); let now = 0, next = 0;
  class WorkerClass {
    constructor() { this.waiting = []; this.ended = false; this.seen = []; workers.push(this); }
    postMessage(message) { this.seen.push(message.blob.name); this.waiting.push(message); setImmediate(() => this.work()); }
    work() { while (!this.ended && this.waiting.length && this.waiting[0].blob.name !== 'slow') { const {id} = this.waiting.shift(); this.onmessage({data: {id, buffer: new ArrayBuffer(8), type: 'image/webp'}}); } }
    terminate() { this.ended = true; }
  }
  const display = create({WorkerClass, timeoutMs: 100, idleMs: 1000, schedule: (run, ms) => { timers.set(++next, {run, at: now + ms}); return next; }, cancel: timer => timers.delete(timer), ...options});
  const advance = async ms => { now += ms; for (const [id, timer] of [...timers]) if (timer.at <= now && timers.delete(id)) timer.run(); await turn(); };
  const make = (name, source = {name, size: 1}, settings) => { const state = {}; display.make(source, {width: 1, height: 1}, settings).then(copy => { state.done = copy.type; }, error => { state.failed = error.message; }); return state; };
  return {workers, make, advance, display};
}

test('one picture that takes too long does not fail the one being made beside it', async () => {
  const {workers, make, advance, display} = setup(), slow = make('slow');
  await advance(60);
  const healthy = make('healthy'), later = make('later');
  await advance(40);
  assert.match(slow.failed, /timed out/);
  assert.equal(healthy.failed, undefined);
  assert.equal(healthy.done, 'image/webp');
  assert.equal(later.done, 'image/webp');
  assert.equal(workers.length, 2);
  assert.equal(workers[0].ended, true, 'the stuck worker is ended');
  assert.deepEqual([...workers[1].seen].sort(), ['healthy', 'later'], 'each waiting picture is given to the new one once');
  assert.deepEqual([display.stats().made, display.stats().failed, display.stats().running], [2, 1, 0]);
});

test('a picture whose bytes come too slowly does not disturb the worker', async () => {
  const {workers, make, advance} = setup(), reading = make('reading', () => new Promise(() => {}));
  const slow = make('slow');
  await advance(100);
  assert.match(reading.failed, /timed out/);
  assert.match(slow.failed, /timed out/);
  const next = make('next'); await turn();
  assert.equal(next.done, 'image/webp');
  assert.equal(workers.length, 2);
  const again = make('again', () => new Promise(() => {})), quick = make('quick'); await turn();
  assert.equal(quick.done, 'image/webp');
  await advance(100);
  assert.match(again.failed, /timed out/);
  assert.equal(workers.length, 2, 'the worker that did nothing wrong stays');
});

test('a cancelled picture is not made again, and two slow ones both end', async () => {
  const {make, advance, display} = setup(), controller = new AbortController(), slow = make('slow'), cancelled = make('cancelled', undefined, {signal: controller.signal});
  await advance(50); controller.abort(); await advance(50);
  assert.match(slow.failed, /timed out/);
  assert.match(cancelled.failed, /cancelled/);
  const one = make('slow'), two = make('slow');
  await advance(100); await advance(100);
  assert.match(one.failed, /timed out/); assert.match(two.failed, /timed out/);
  assert.equal(display.stats().running, 0);
});
