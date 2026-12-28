const test = require('node:test'), assert = require('node:assert/strict');
const { whenReleasedInPlace } = require('../src/ink/drawing-menu-press.cjs');

function press(buttons) {
  const listeners = new Map(); let opened = 0;
  const view = {
    addEventListener: (type, run) => listeners.set(type, run),
    removeEventListener: (type, run) => { if (listeners.get(type) === run) listeners.delete(type); },
    setTimeout: run => run(),
  };
  whenReleasedInPlace({ buttons, clientX: 100, clientY: 100, currentTarget: { ownerDocument: { defaultView: view } } }, () => opened++);
  return { opened: () => opened, listening: () => listeners.size, send: (type, clientX = 100, clientY = 100) => listeners.get(type)?.({ type, clientX, clientY }) };
}

test('the drawing menu opens at once when the button is already up', () => {
  const it = press(0);
  assert.equal(it.opened(), 1); assert.equal(it.listening(), 0);
});
test('a right press that stays in place opens the drawing menu at its release', () => {
  const it = press(2);
  assert.equal(it.opened(), 0);
  it.send('pointermove', 103, 102); assert.equal(it.opened(), 0);
  it.send('pointerup'); assert.equal(it.opened(), 1); assert.equal(it.listening(), 0);
});
test('a right drag never opens the drawing menu, not even when it ends where it began', () => {
  const it = press(2);
  it.send('pointermove', 160, 100); it.send('pointerup');
  assert.equal(it.opened(), 0); assert.equal(it.listening(), 0);
});
test('a cancelled press opens no drawing menu', () => {
  for (const type of ['pointercancel', 'blur']) { const it = press(2); it.send(type); it.send('pointerup'); assert.equal(it.opened(), 0); assert.equal(it.listening(), 0); }
});
