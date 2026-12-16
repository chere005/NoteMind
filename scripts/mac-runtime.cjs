'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { macTarget, validateMacTarget } = require('./mac-target.cjs');

// npm ci installs the host's Electron runtime and skips other CPUs' optional
// Koffi packages. Keep that host installation intact for tests and icon generation.
async function electronZip(arch) {
  const { downloadArtifact } = await import('@electron/get');
  return downloadArtifact({
    artifactName: 'electron', platform: 'darwin', arch,
    version: require('electron/package.json').version,
    checksums: require('electron/checksums.json'),
    cacheRoot: process.env.electron_config_cache || process.env.ELECTRON_CACHE || path.resolve('dist/electron-cache'),
  });
}

async function copyKoffi(arch, destination, { from = process.cwd(), get = fetch, run = execFileSync } = {}) {
  const name = `@koromix/koffi-darwin-${arch}`;
  const key = `node_modules/${name}`;
  const source = path.join(from, key);
  const target = path.join(destination, key);
  const lock = JSON.parse(fs.readFileSync(path.join(from, 'package-lock.json'), 'utf8'));
  const { version, integrity, resolved } = lock.packages[key];
  if (fs.existsSync(source)) {
    fs.cpSync(source, target, { recursive: true });
  } else {
    const response = await get(resolved);
    if (!response.ok) throw Error(`Download of ${name} failed (HTTP ${response.status}).`);
    const archive = Buffer.from(await response.arrayBuffer());
    if ('sha512-' + createHash('sha512').update(archive).digest('base64') !== integrity) {
      throw Error(`${name} does not match package-lock.json.`);
    }
    fs.mkdirSync(target, { recursive: true });
    run('/usr/bin/tar', ['-xzf', '-', '-C', target, '--strip-components=1'], { input: archive, windowsHide: true });
  }
  const installed = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
  if (installed.name !== name || installed.version !== version ||
      !fs.existsSync(path.join(target, `darwin_${arch}`, 'koffi.node'))) {
    throw Error(`Missing or wrong native binary for ${name}@${version}.`);
  }
}

async function stageMacRuntime({ arch, output, bundle }) {
  if (process.platform !== 'darwin') throw Error('The Mac application must be packaged on macOS.');
  fs.mkdirSync(output, { recursive: true });
  const electron = path.join(output, 'Electron.app');
  fs.rmSync(electron, { recursive: true, force: true });
  if (arch === process.arch) {
    fs.cpSync('node_modules/electron/dist', output, { recursive: true, verbatimSymlinks: true });
  } else {
    execFileSync('/usr/bin/ditto', ['-x', '-k', await electronZip(arch), output], { windowsHide: true });
  }
  const binary = path.join(electron, 'Contents/MacOS/Electron');
  const cpu = execFileSync('/usr/bin/lipo', ['-archs', binary], { encoding: 'utf8', windowsHide: true });
  validateMacTarget(process.platform, process.arch, cpu, arch);
  const resources = path.join(electron, 'Contents/Resources');
  fs.copyFileSync(path.join(output, 'LICENSES.chromium.html'), path.join(resources, 'LICENSES.chromium.html'));
  await copyKoffi(arch, path.join(resources, 'app'));
  fs.rmSync(bundle, { recursive: true, force: true });
  fs.renameSync(electron, bundle);
}

if (require.main === module) {
  stageMacRuntime(macTarget(process.env.NOTEMIND_MAC_ARCH)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { copyKoffi };
