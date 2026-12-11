// strokeOutline.ts: the same cases as ScrollMind's twin, src/core/stroke-outline.mjs (tests/stroke-outline.test.mjs).
const {test} = require('node:test'), assert = require('node:assert/strict');
const {load} = require('./helpers/tablet-surface.cjs');
const {smoothLine, strokeOutline} = load('src/tablet/renderer/strokeOutline.ts');

test('a plain stroke is one curve through the midpoints of its samples, rounded to hundredths', () => {
  const wavy = Array.from({length: 12}, (_, i) => ({x: 10 + i * 5.123456, y: 50 + Math.sin(i) * 5}));
  const d = smoothLine(wavy);
  assert.match(d, /^M\S+ \S+ L\S+ \S+( Q\S+ \S+ \S+ \S+){10} L\S+ \S+$/);
  assert.doesNotMatch(d, /\d\.\d{3}/);
  assert.equal(smoothLine([{x: 1, y: 2}]), 'M1 2 L1 2');
});

test('samples closer than 0.35 are dropped and the last sample is kept', () => {
  assert.equal(smoothLine([{x: 0, y: 0}, {x: .1, y: 0}, {x: .2, y: 0}, {x: 10, y: 0}, {x: 10.1, y: 0}]), 'M0 0 L10.1 0');
});

test('a pressure stroke is one closed outline with round ends; a tap is a circle', () => {
  const d = strokeOutline([{x: 0, y: 0}, {x: 10, y: 5}, {x: 20, y: 0}, {x: 30, y: 5}], [2, 4, 6, 8]);
  assert.match(d, /^M[^AZ]* A[^AZ]* A[^AZ]* Z$/);
  assert.equal((d.match(/Q/g) ?? []).length, 4);
  assert.match(strokeOutline([{x: 5, y: 5}], [4]), /^M3 5 A2 2 0 1 0 7 5 A2 2 0 1 0 3 5 Z$/);
});
