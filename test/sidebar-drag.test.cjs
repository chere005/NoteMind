const test = require('node:test');
const assert = require('node:assert/strict');
const { dropPlan, stepPlan, zone } = require('../src/renderer/sidebar-drag.js');

test('dropping before and after a row gives its parent and index', () => {
  assert.deepEqual(dropPlan([0], [3], 'before'), { parent: [], index: 3 });
  assert.deepEqual(dropPlan([0], [3], 'after'), { parent: [], index: 4 });
  assert.deepEqual(dropPlan([4], [1, 2], 'after'), { parent: [1], index: 3 });
});
test('a drop that changes nothing, or a group on itself or its descendants, is refused', () => {
  assert.equal(dropPlan([2], [2], 'before'), null);
  assert.equal(dropPlan([2], [1], 'after'), null);
  assert.equal(dropPlan([2], [3], 'before'), null);
  assert.equal(dropPlan([1], [1, 0], 'before'), null);
  assert.equal(dropPlan([1], [1, 0, 4], 'inside'), null);
  assert.equal(dropPlan([1], [1], 'inside'), null);
  assert.equal(dropPlan([], [1], 'before'), null);
});
test('inside a group and the end of the root', () => {
  assert.deepEqual(dropPlan([0], [2], 'inside'), { parent: [2], index: null });
  assert.deepEqual(dropPlan([0, 1], [2], 'inside'), { parent: [2], index: null });
  assert.deepEqual(dropPlan([1, 0], [], 'end'), { parent: [], index: null });
  assert.deepEqual(dropPlan([1], [2, 5], 'inside'), { parent: [2, 5], index: null });
});
test('bad addresses and positions are refused', () => {
  assert.equal(dropPlan([0], [-1], 'before'), null);
  assert.equal(dropPlan([0], [1], 'sideways'), null);
  assert.equal(dropPlan('x', [1], 'before'), null);
});
test('Move Up and Down pass the nearest visible sibling', () => {
  const list = [{ visible: true }, { visible: false }, { visible: true }, { visible: true }];
  assert.deepEqual(stepPlan([2], 'up', list), { parent: [], index: 0 });
  assert.deepEqual(stepPlan([0], 'down', list), { parent: [], index: 3 });
  assert.deepEqual(stepPlan([3], 'up', list), { parent: [], index: 2 });
  assert.equal(stepPlan([0], 'up', list), null);
  assert.equal(stepPlan([3], 'down', list), null);
  assert.deepEqual(stepPlan([1, 0], 'down', [{ visible: true }, { visible: true }]), { parent: [1], index: 2 });
});
test('the row zones', () => {
  assert.equal(zone(false, false, .2), 'before');
  assert.equal(zone(false, false, .8), 'after');
  assert.equal(zone(true, false, .1), 'before');
  assert.equal(zone(true, false, .9), 'inside');
  assert.equal(zone(true, true, .9), 'after');
  assert.equal(zone(true, true, .5), 'inside');
});
test('a drag that stays over one collapsed group for the delay opens it; leaving or moving on first opens nothing', () => {
  const { hoverOpener } = require('../src/renderer/sidebar-drag.js');
  let now = 0; const timers = [], opened = [];
  const setTimer = (fn, ms) => { const timer = { at: now + ms, fn }; timers.push(timer); return timer; };
  const clearTimer = timer => { const i = timers.indexOf(timer); if (i >= 0) timers.splice(i, 1); };
  const advance = ms => { now += ms; for (const timer of timers.filter(t => t.at <= now)) { clearTimer(timer); timer.fn(); } };
  const hover = hoverOpener(key => opened.push(key), { setTimer, clearTimer });
  hover.over('A'); advance(400); hover.over('A'); advance(299);
  assert.deepEqual(opened, [], 'nothing before 700 ms, and repeated dragovers do not restart the wait');
  advance(1); assert.deepEqual(opened, ['A']);
  hover.over('A'); advance(2000); assert.deepEqual(opened, ['A'], 'an opened group is not opened again while the pointer stays');
  hover.over('B'); advance(500); hover.over(null); advance(1000);
  assert.deepEqual(opened, ['A'], 'leaving before the delay does nothing');
  hover.over('B'); advance(500); hover.over('C'); advance(500);
  assert.deepEqual(opened, ['A'], 'moving to another group restarts the wait');
  advance(200); assert.deepEqual(opened, ['A', 'C']);
  hover.over('D'); advance(600); hover.cancel(); advance(500);
  assert.deepEqual(opened, ['A', 'C'], 'the end of the drag cancels the wait');
});
