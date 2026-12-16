'use strict';
const path = require('node:path');

// Build on the native Apple Silicon host. The packaged runtime, helpers and
// native dependencies all target the same CPU, including when cross-compiling.
function macTarget(arch = 'arm64') {
  if (arch !== 'arm64' && arch !== 'x64') throw Error('NOTEMIND_MAC_ARCH must be arm64 or x64.');
  const output = path.join('dist', arch === 'arm64' ? 'NoteMind' : 'NoteMind-x64');
  return { arch, cpu: arch === 'x64' ? 'x86_64' : 'arm64', output, bundle: path.join(output, 'NoteMind.app') };
}

function validateMacTarget(platform, hostArch, runtimeArch, arch = 'arm64') {
  if (platform !== 'darwin') return;
  const { cpu } = macTarget(arch);
  if (hostArch !== 'arm64' || runtimeArch?.trim() !== cpu) {
    throw Error(`macOS builds require an Apple Silicon host and a thin ${cpu} Electron runtime.`);
  }
}

module.exports = { macTarget, validateMacTarget };
