const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the project documents describe the container as implemented', () => {
  assert.doesNotMatch(read('docs/NM-FORMAT-v2.md'), /planned, not yet written/);
  const format = read('FORMAT.md');
  assert.match(format, /ZIP container of docs\/NM-FORMAT-v2\.md §8\.2/);
  assert.doesNotMatch(format, /not implemented yet/);
  assert.match(format, /converted to the container by one full rewrite at its first save/);
  assert.doesNotMatch(read('AGENTS.md'), /§8\.2, planned/);
});

test('the Quick Reference says how a project file takes notes in', () => {
  const text = read('src/main/quick-reference.cjs');
  assert.match(text, /Import Files and Import Folder/);
  assert.match(text, /Export as \.nm/);
  assert.match(text, /drag a result onto a group/);
  assert.match(text, /Move Up and Move Down/);
});
