const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the project documents describe the container as implemented', () => {
  assert.doesNotMatch(read('docs/NM-FORMAT-v2.md'), /planned, not yet written/);
  const spec = read('docs/NM-FORMAT-v2.md');
  assert.doesNotMatch(spec, /not implemented yet/);
  assert.match(spec, /converted at the first save by full rewrite/);
  assert.doesNotMatch(read('AGENTS.md'), /§8\.2, planned/);
});

test('the Quick Reference says how a project file takes notes in', () => {
  const text = read('src/main/quick-reference.cjs');
  assert.match(text, /Import Files and Import Folder/);
  assert.match(text, /Export as \.nm/);
  assert.match(text, /drag a result onto a group/);
  assert.match(text, /Move Up and Move Down/);
  assert.match(text, /Default Workspace shows every Notepad and folder in Documents\/NoteMind on its own/);
  assert.match(text, /Remove from Project hides an item \(Hidden Items brings it back\)/);
});
