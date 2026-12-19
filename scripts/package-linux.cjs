#!/usr/bin/env node
// The Linux AppImages: dist/installer/NoteMind-<version>-linux-x86_64.AppImage with latest-linux.yml, or
// NoteMind-<version>-linux-arm64.AppImage with latest-linux-arm64.yml, made from the portable folder `npm run build` leaves in
// dist/NoteMind on a Linux machine of that CPU. Run by .github/workflows/linux-release.yml on ubuntu-latest (x86_64) and
// ubuntu-24.04-arm (arm64); cross builds are not attempted, because the native modules must match the CPU. The AppImages are
// not signed (like the Windows installer); updates go through electron-updater, which checks the sha512 in the feed.
'use strict';
const cp = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { packagedLicense } = require('./installer-license.cjs');
const { appUpdateYml } = require('./package-win.cjs');

const root = path.resolve(__dirname, '..');

/** The release file names for a version and a Node CPU name (x64 or arm64). */
function linuxNames(version, arch) {
  if (arch !== 'x64' && arch !== 'arm64') throw Error(`NoteMind is not built for Linux on ${arch}.`);
  const cpu = arch === 'x64' ? 'x86_64' : 'arm64';
  return { cpu, appImage: `NoteMind-${version}-linux-${cpu}.AppImage`, feed: arch === 'x64' ? 'latest-linux.yml' : 'latest-linux-arm64.yml' };
}

/** ELF machine numbers (e_machine, offset 18, little-endian) for the two CPUs. */
const ELF_MACHINE = { x64: 0x3e, arm64: 0xb7 };

/**
 * Why the first bytes are not a type-2 AppImage for this CPU, or null. A type-2 AppImage is an ELF runtime with the magic
 * 'AI' 0x02 at offset 8 (the ELF padding bytes), followed by the squashfs image.
 */
function appImageProblem(header, arch) {
  if (header.length < 20 || header[0] !== 0x7f || header.toString('latin1', 1, 4) !== 'ELF') return 'is not an ELF executable';
  if (header[8] !== 0x41 || header[9] !== 0x49 || header[10] !== 0x02) return 'has no AppImage type-2 magic';
  if (header[4] !== 2 || header[5] !== 1) return 'is not a 64-bit little-endian executable';
  if (header.readUInt16LE(18) !== ELF_MACHINE[arch]) return `is not built for ${linuxNames('0', arch).cpu}`;
  return null;
}

function readHeader(file, fileSystem = fs) {
  const header = Buffer.alloc(64);
  const fd = fileSystem.openSync(file, 'r');
  try { fileSystem.readSync(fd, header, 0, header.length, 0); } finally { fileSystem.closeSync(fd); }
  return header;
}

const sha512 = (file, fileSystem = fs) => crypto.createHash('sha512').update(fileSystem.readFileSync(file)).digest('base64');

/** Why an electron-updater feed does not describe this AppImage, or null. Every sha512 it lists for the file must match. */
function feedProblem(yml, { version, name, digest }) {
  if (!new RegExp(`^version: ${version.replace(/\./g, '\\.')}$`, 'm').test(yml)) return `names another version than ${version}`;
  if (!new RegExp(`^path: ${name.replace(/\./g, '\\.')}$`, 'm').test(yml) || !yml.includes(`url: ${name}`)) return `does not name ${name}`;
  const sums = [...yml.matchAll(/sha512: (\S+)/g)].map(match => match[1]);
  if (!sums.length) return 'has no sha512';
  if (sums.some(sum => sum !== digest)) return `lists a sha512 that is not ${name}'s`;
  return null;
}

/** The folder electron-builder wraps: the portable build without the second, unrenamed copy of the runtime. */
function stage({ source = path.join(root, 'dist', 'NoteMind'), destination = path.join(root, 'dist', 'linux-prepackaged'), fileSystem = fs } = {}) {
  if (!fileSystem.existsSync(path.join(source, 'NoteMind'))) throw Error(`${source} has no NoteMind executable; run npm run build on Linux first.`);
  if (!fileSystem.existsSync(path.join(source, 'resources', 'app', 'package.json'))) throw Error(`${source} has no resources/app; run npm run build on Linux first.`);
  if (!fileSystem.existsSync(path.join(source, 'resources', 'app', 'node_modules', 'electron-updater'))) throw Error('The build does not carry electron-updater; the AppImage could not update itself.');
  packagedLicense(path.join(source, 'resources', 'app'), fileSystem);
  fileSystem.rmSync(destination, { recursive: true, force: true });
  fileSystem.cpSync(source, destination, { recursive: true, filter: file => path.relative(source, file) !== 'electron' });
  fileSystem.writeFileSync(path.join(destination, 'resources', 'app-update.yml'), appUpdateYml());
  return destination;
}

/** Check what electron-builder wrote: the AppImage's header and the feed that names it. Returns the AppImage path. */
function verifyOutput({ version, arch, folder = path.join(root, 'dist', 'installer'), fileSystem = fs }) {
  const { appImage, feed } = linuxNames(version, arch);
  const file = path.join(folder, appImage), feedFile = path.join(folder, feed);
  for (const name of [file, feedFile]) if (!fileSystem.existsSync(name)) throw Error(`electron-builder did not write ${path.basename(name)}.`);
  const problem = appImageProblem(readHeader(file, fileSystem), arch);
  if (problem) throw Error(`${appImage} ${problem}.`);
  if (!(fileSystem.statSync(file).mode & 0o100)) throw Error(`${appImage} is not executable.`);
  const wrong = feedProblem(fileSystem.readFileSync(feedFile, 'utf8'), { version, name: appImage, digest: sha512(file, fileSystem) });
  if (wrong) throw Error(`${feed} ${wrong}.`);
  return file;
}

function main() {
  if (process.platform !== 'linux') throw Error('The Linux AppImages are built on Linux (CI runs it on ubuntu-latest and ubuntu-24.04-arm).');
  const arch = process.arch;
  const { version } = require('../package.json');
  linuxNames(version, arch);
  const prepackaged = stage();
  const cli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
  cp.execFileSync(process.execPath, [cli, '--linux', 'AppImage', `--${arch}`, '--prepackaged', prepackaged, '--publish', 'never'], { windowsHide: true, cwd: root, stdio: 'inherit' });
  const file = verifyOutput({ version, arch });
  console.log(`${path.relative(root, file)}  ${(fs.statSync(file).size / 1048576).toFixed(1)} MiB`);
}

if (require.main === module) {
  try { main(); } catch (error) { console.error(`package-linux: ${error.message}`); process.exit(1); }
}

module.exports = { linuxNames, appImageProblem, feedProblem, readHeader, sha512, stage, verifyOutput };
