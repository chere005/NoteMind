const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {hiddenCheck} = require('./helpers/hidden-check.cjs'), {KINDS, sample, inventory} = require('./helpers/keep-kinds.cjs');
const {CONTENT, NO_CONTENT, OPERATIONS, PROPERTIES, NOT_A_PROPERTY} = require('./helpers/keep-coverage.cjs');

const root = path.resolve(__dirname, '..'), script = fs.readFileSync(path.join(__dirname, 'keep-everything-app.cjs'), 'utf8');
const sources = fs.readdirSync(path.join(root, 'src'), {recursive: true}).filter(name => /\.c?js$/.test(name) && !/^(generated|vendor)[\\/]|[\\/](generated|vendor)[\\/]/.test(name)).map(name => fs.readFileSync(path.join(root, 'src', name), 'utf8'));
const found = pattern => [...new Set(sources.flatMap(text => [...text.matchAll(pattern)].map(match => match[1])))].sort();
const missing = (names, ...lists) => names.filter(name => !lists.some(list => Object.hasOwn(list, name)));
// A path of the app check by its name (some are made in a loop: `a saved note`, `.txt`), or a test file that is there.
const proved = by => /\.cjs$/.test(by) ? fs.existsSync(path.join(__dirname, by)) : script.includes(`'${by}'`) || by.startsWith('Save As .') || /^(Cancel of )?Save As Markdown from (a saved note|a note that was never saved)$/.test(by);

test('nothing a note holds is lost by any path that writes, copies or converts it', {
  skip: !['win32', 'darwin'].includes(process.platform) && 'the hidden app check needs the desktop app', timeout: 660000,
}, () => {
  const {run, result} = hiddenCheck('keep-everything-app', 600000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.deepEqual(result.losses, [], ['these would be lost:', ...result.losses, result.error || ''].join('\n'));
  assert.equal(result.ok, true, result.error || 'the check did not finish'); assert.equal(run.status, 0);
  const named = [...new Set(Object.values(CONTENT).flat().concat(Object.values(OPERATIONS)))].filter(by => by && !/\.cjs$/.test(by));
  assert.deepEqual(named.filter(name => !result.checks.includes(name)), [], 'these paths did not run');
});

test('every channel of the app that touches a note has a path in the check, or a reason why it cannot lose anything', () => {
  const channels = found(/\bhandle\('([\w:-]+)'/g);
  assert.ok(channels.length > 150, 'the channels are found: ' + channels.length);
  assert.deepEqual(missing(channels, CONTENT, NO_CONTENT), [], 'add these to test/helpers/keep-coverage.cjs, and a path to test/keep-everything-app.cjs when they write, copy or convert a note');
  assert.deepEqual(Object.keys({...CONTENT, ...NO_CONTENT}).filter(name => !channels.includes(name)), [], 'these are gone from the app');
  assert.deepEqual(Object.keys(CONTENT).filter(name => Object.hasOwn(NO_CONTENT, name)), []);
  assert.deepEqual([...Object.values(CONTENT).flat(), ...Object.values(OPERATIONS).filter(Boolean)].filter(by => !proved(by)), [], 'no such path or test');
  const bridge = fs.readFileSync(path.join(root, 'src', 'document', 'document-bridge.js'), 'utf8'), operations = [...new Set([...bridge.matchAll(/\b(?:call|queueCall)\('(\w+)'/g)].map(match => match[1]))];
  assert.ok(operations.includes('save') && operations.includes('autosave'));
  assert.deepEqual(missing(operations, OPERATIONS), [], 'a new operation of the document bridge');
});

test('every property of a note is a kind of content the check compares', async () => {
  assert.deepEqual(missing(found(/\bmeta\??\.([a-zA-Z]\w*)/g), PROPERTIES, NOT_A_PROPERTY), [], 'a new note property: add it to helpers/keep-kinds.cjs and to helpers/keep-coverage.cjs');
  assert.deepEqual(Object.values(PROPERTIES).flat().filter(kind => !Object.hasOwn(KINDS, kind)), []);
  const note = await sample('kinds'), held = inventory(note);
  assert.deepEqual(Object.keys(KINDS).filter(kind => held[kind] === undefined), [], 'the made-up note holds every kind');
  assert.deepEqual(Object.keys(note.meta).filter(name => !Object.hasOwn(PROPERTIES, name)), []);
});

test('a release cannot be built before this check has passed', () => {
  const lane = fs.readFileSync(path.join(root, 'scripts', 'release.cjs'), 'utf8');
  assert.ok(lane.indexOf('test/keep-everything.test.cjs') > 0 && lane.indexOf('test/keep-everything.test.cjs') < lane.indexOf("step('Building the signed app')"));
});
