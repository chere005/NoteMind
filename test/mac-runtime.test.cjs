'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { copyKoffi } = require('../scripts/mac-runtime.cjs');

function fixture(t) {
  const from = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-mac-'));
  t.after(() => fs.rmSync(from, { recursive: true, force: true }));
  const destination = path.join(from, 'app');
  const archive = Buffer.from('test data');
  const integrity = 'sha512-' + createHash('sha512').update(archive).digest('base64');
  const version = '3.0.0';
  const name = arch => `@koromix/koffi-darwin-${arch}`;
  const folder = (dir, arch) => path.join(dir, 'node_modules', name(arch));
  const write = (dir, arch) => {
    const pkg = folder(dir, arch);
    fs.mkdirSync(path.join(pkg, 'darwin_' + arch), { recursive: true });
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: name(arch), version }));
    fs.writeFileSync(path.join(pkg, 'darwin_' + arch, 'koffi.node'), '');
  };
  const packages = {};
  for (const arch of ['arm64', 'x64']) {
    packages['node_modules/' + name(arch)] = { version, integrity, resolved: 'https://example.invalid/' + arch };
  }
  fs.writeFileSync(path.join(from, 'package-lock.json'), JSON.stringify({ packages }));
  write(from, 'arm64');
  return { archive, from, destination, write, folder };
}

test('Mac staging copies only the host binary or verifies the locked Intel package before extraction', async t => {
  const { from, archive, destination, folder, write } = fixture(t);
  const run = (tool, args, options) => {
    assert.equal(tool, '/usr/bin/tar');
    assert.equal(args[args.indexOf('-C') + 1], folder(destination, 'x64'));
    assert.deepEqual(options.input, archive);
    write(destination, 'x64');
  };
  const get = async url => {
    assert.equal(url, 'https://example.invalid/x64');
    return { ok: true, arrayBuffer: async () => archive };
  };
  await copyKoffi('x64', destination, { from, get, run });
  assert.ok(fs.existsSync(folder(destination, 'x64')));
  assert.ok(!fs.existsSync(folder(destination, 'arm64')));
  assert.ok(!fs.existsSync(folder(from, 'x64')));
  const native = path.join(from, 'native');
  await copyKoffi('arm64', native, { from, get: assert.fail, run: assert.fail });
  assert.ok(fs.existsSync(folder(native, 'arm64')));
});

test('a corrupt Intel package cannot reach the extractor', async t => {
  const { from, destination } = fixture(t);
  const get = async () => ({ ok: true, arrayBuffer: async () => Buffer.from('bad archive') });
  await assert.rejects(copyKoffi('x64', destination, { from, get, run: assert.fail }), /does not match package-lock/);
  assert.ok(!fs.existsSync(destination));
});
