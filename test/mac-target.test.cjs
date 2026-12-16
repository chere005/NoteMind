const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { macTarget, validateMacTarget } = require('../scripts/mac-target.cjs');

test('Mac builds require an Apple Silicon host and default to a thin Apple Silicon runtime', () => {
  assert.doesNotThrow(() => validateMacTarget('darwin', 'arm64', 'arm64'));
  assert.throws(() => validateMacTarget('darwin', 'x64', 'x86_64'), /Apple Silicon/);
  assert.throws(() => validateMacTarget('darwin', 'arm64', 'x86_64 arm64'), /Apple Silicon/);
  assert.throws(() => validateMacTarget('darwin', 'arm64', 'x86_64'), /Apple Silicon/);
  assert.doesNotThrow(() => validateMacTarget('win32', 'x64', 'x86_64'));
  assert.doesNotThrow(() => validateMacTarget('linux', 'x64', 'x86_64'));
});

test('Intel cross-builds have their own output and validate the target Electron runtime', () => {
  assert.equal(macTarget().bundle, path.join('dist', 'NoteMind', 'NoteMind.app'));
  assert.equal(macTarget('x64').bundle, path.join('dist', 'NoteMind-x64', 'NoteMind.app'));
  assert.doesNotThrow(() => validateMacTarget('darwin', 'arm64', 'x86_64\n', 'x64'));
  for (const cpu of [null, 'arm64', 'x86_64 arm64']) {
    assert.throws(() => validateMacTarget('darwin', 'arm64', cpu, 'x64'), /thin x86_64/);
  }
  assert.throws(() => validateMacTarget('darwin', 'x64', 'x86_64', 'x64'), /Apple Silicon host/);
  assert.throws(() => macTarget('other'), /NOTEMIND_MAC_ARCH/);
});
