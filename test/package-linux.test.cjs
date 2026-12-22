const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {linuxNames, appImageProblem, feedProblem, stage, verifyOutput: checkOutput} = require('../scripts/package-linux.cjs');
const pkg = require('../package.json');
const {appUpdateYml} = require('../scripts/package-win.cjs');
const license = fs.readFileSync(path.join(__dirname, '..', 'LICENSE'), 'utf8');

const scratch = prefix => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); after(() => fs.rmSync(dir, {recursive: true, force: true})); return dir; };

/** The first bytes of a type-2 AppImage for a CPU: ELF64 little-endian, 'AI' 0x02 at offset 8, e_machine at 18. */
function appImageBytes(arch, {magic = true, elf = true, body = 'squashfs'} = {}) {
  const header = Buffer.alloc(64);
  if (elf) { header[0] = 0x7f; header.write('ELF', 1, 'latin1'); }
  header[4] = 2; header[5] = 1;
  if (magic) { header[8] = 0x41; header[9] = 0x49; header[10] = 0x02; }
  header.writeUInt16LE(arch === 'x64' ? 0x3e : 0xb7, 18);
  return Buffer.concat([header, Buffer.from(body)]);
}
const feedFor = (version, name, bytes, extra = '') => {
  const sum = crypto.createHash('sha512').update(bytes).digest('base64');
  return `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sum}\n    size: ${bytes.length}\n    blockMapSize: 12\npath: ${name}\nsha512: ${sum}\n${extra}releaseDate: '2026-12-19T00:00:00.000Z'\n`;
};

function portable({updater = true, exe = true} = {}) {
  const dir = scratch('notemind-linux-stage-');
  const source = path.join(dir, 'NoteMind');
  fs.mkdirSync(path.join(source, 'resources', 'app', 'node_modules', ...(updater ? ['electron-updater'] : [])), {recursive: true});
  fs.writeFileSync(path.join(source, 'resources', 'app', 'package.json'), '{}');
  fs.writeFileSync(path.join(source, 'resources', 'app', 'LICENSE'), license);
  if (exe) fs.writeFileSync(path.join(source, 'NoteMind'), 'ELF');
  fs.writeFileSync(path.join(source, 'electron'), 'ELF duplicate');
  fs.writeFileSync(path.join(source, 'chrome-sandbox'), 'ELF');
  return {dir, source, destination: path.join(dir, 'prepackaged')};
}

test('the release names are the ones the workflow uploads and the lane verifies', () => {
  assert.deepEqual(linuxNames('3.1.0', 'x64'), {cpu: 'x86_64', appImage: 'NoteMind-3.1.0-linux-x86_64.AppImage', feed: 'latest-linux.yml'});
  assert.deepEqual(linuxNames('3.1.0', 'arm64'), {cpu: 'arm64', appImage: 'NoteMind-3.1.0-linux-arm64.AppImage', feed: 'latest-linux-arm64.yml'});
  assert.throws(() => linuxNames('3.1.0', 'ia32'), /not built for Linux on ia32/);
});

test('an AppImage must be an ELF type-2 AppImage for its own CPU', () => {
  assert.equal(appImageProblem(appImageBytes('x64'), 'x64'), null);
  assert.equal(appImageProblem(appImageBytes('arm64'), 'arm64'), null);
  assert.match(appImageProblem(appImageBytes('x64'), 'arm64'), /not built for arm64/);
  assert.match(appImageProblem(appImageBytes('arm64'), 'x64'), /not built for x86_64/);
  assert.match(appImageProblem(appImageBytes('x64', {magic: false}), 'x64'), /no AppImage type-2 magic/);
  assert.match(appImageProblem(appImageBytes('x64', {elf: false}), 'x64'), /not an ELF/);
  assert.match(appImageProblem(Buffer.from('MZ'), 'x64'), /not an ELF/);
});

test('a feed must name the version and the AppImage, and every sha512 must be the AppImage\'s', () => {
  const bytes = appImageBytes('x64'), name = 'NoteMind-3.1.0-linux-x86_64.AppImage', digest = crypto.createHash('sha512').update(bytes).digest('base64');
  assert.equal(feedProblem(feedFor('3.1.0', name, bytes), {version: '3.1.0', name, digest}), null);
  assert.match(feedProblem(feedFor('3.0.0', name, bytes), {version: '3.1.0', name, digest}), /another version/);
  assert.match(feedProblem(feedFor('3.1.0', 'NoteMind-3.1.0-linux-arm64.AppImage', bytes), {version: '3.1.0', name, digest}), /does not name/);
  assert.match(feedProblem(feedFor('3.1.0', name, Buffer.from('other')), {version: '3.1.0', name, digest}), /sha512 that is not/);
  assert.match(feedProblem(`version: 3.1.0\nfiles:\n  - url: ${name}\npath: ${name}\n`, {version: '3.1.0', name, digest}), /no sha512/);
  assert.match(feedProblem(feedFor('3.1.0', name, bytes).replace(/^sha512: .*$/m, 'sha512: AAAA'), {version: '3.1.0', name, digest}), /sha512 that is not/);
});

test('the AppImage stage keeps the app, drops the duplicate runtime and writes the update feed address', () => {
  const h = portable();
  stage(h);
  assert.ok(fs.existsSync(path.join(h.destination, 'NoteMind')));
  assert.ok(fs.existsSync(path.join(h.destination, 'chrome-sandbox')));
  assert.ok(!fs.existsSync(path.join(h.destination, 'electron')));
  assert.equal(fs.readFileSync(path.join(h.destination, 'resources', 'app-update.yml'), 'utf8'), appUpdateYml(), 'the same feed address as the Windows installer');
  assert.match(appUpdateYml(), /^provider: github\nowner: \S+\nrepo: NoteMind\n/);
  assert.throws(() => stage(portable({updater: false})), /does not carry electron-updater/);
  assert.throws(() => stage(portable({exe: false})), /no NoteMind executable/);
  const stale = portable();
  fs.writeFileSync(path.join(stale.source, 'resources', 'app', 'LICENSE'), 'stale');
  assert.throws(() => stage(stale), /packaged license/);
});

test('the packaged output is checked: header, executable bit and feed', () => {
  // Windows keeps no executable bit (every file reads as 0o666): there the check is given the bit this test set, and all else is real.
  let executable = true;
  const fileSystem = process.platform === 'win32' ? {...fs, statSync: (...args) => { const stat = fs.statSync(...args); stat.mode = executable ? stat.mode | 0o100 : stat.mode & ~0o100; return stat; }} : fs;
  const chmod = (file, mode) => { fs.chmodSync(file, mode); executable = !!(mode & 0o100); };
  const verifyOutput = options => checkOutput({...options, fileSystem});
  for (const arch of ['x64', 'arm64']) {
    const folder = scratch('notemind-linux-out-'), {appImage, feed} = linuxNames('3.1.0', arch), bytes = appImageBytes(arch);
    fs.writeFileSync(path.join(folder, appImage), bytes, {mode: 0o755});
    fs.writeFileSync(path.join(folder, feed), feedFor('3.1.0', appImage, bytes));
    assert.equal(verifyOutput({version: '3.1.0', arch, folder}), path.join(folder, appImage));
    chmod(path.join(folder, appImage), 0o644);
    assert.throws(() => verifyOutput({version: '3.1.0', arch, folder}), /not executable/);
    chmod(path.join(folder, appImage), 0o755);
    fs.writeFileSync(path.join(folder, appImage), appImageBytes(arch === 'x64' ? 'arm64' : 'x64'));
    assert.throws(() => verifyOutput({version: '3.1.0', arch, folder}), /not built for/);
    fs.writeFileSync(path.join(folder, appImage), bytes);
    fs.writeFileSync(path.join(folder, feed), feedFor('3.1.0', appImage, Buffer.from('x')));
    assert.throws(() => verifyOutput({version: '3.1.0', arch, folder}), new RegExp(`${feed.replace(/\./g, '\\.')} lists a sha512`));
    fs.rmSync(path.join(folder, feed));
    assert.throws(() => verifyOutput({version: '3.1.0', arch, folder}), /did not write latest-linux/);
  }
});

test('the electron-builder configuration builds AppImages for both CPUs with the file types, category and icon', () => {
  const {linux, appImage} = pkg.build;
  assert.deepEqual(linux.target, [{target: 'AppImage', arch: ['x64', 'arm64']}]);
  assert.equal(linux.artifactName, 'NoteMind-${version}-linux-${arch}.${ext}');
  assert.equal(linux.executableName, 'NoteMind');
  assert.equal(linux.category, 'Office');
  assert.ok(fs.existsSync(path.join(__dirname, '..', linux.icon)) && linux.icon.startsWith('assets/icons/'));
  assert.deepEqual(linux.fileAssociations.map(item => [item.ext, item.mimeType]), [['nm', 'application/x-notemind'], ['nmpr', 'application/x-notemind-project']]);
  // The AppRun probes user namespaces and adds --no-sandbox only where Chromium's sandbox cannot run; the desktop entry adds nothing.
  assert.deepEqual(appImage.executableArgs, []);
  assert.ok(!('license' in linux) && !('license' in appImage), 'no license dialog before the app starts');
  assert.equal(pkg.desktopName, 'NoteMind.desktop');
  assert.equal(pkg.scripts['package:linux'], 'node scripts/package-linux.cjs');
});

test('packaging refuses to run anywhere but Linux', {skip: process.platform === 'linux'}, () => {
  const result = require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'package-linux.cjs')], {encoding: 'utf8'});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /built on Linux/);
});

test('the Linux workflow builds both CPUs, smoke-tests each AppImage and never replaces files already on the release', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', name), 'utf8');
  const workflow = read('linux-release.yml'), windows = read('windows-release.yml');
  const pins = text => [...text.matchAll(/uses: (\S+)/g)].map(match => match[1]).sort();
  assert.deepEqual([...new Set(pins(workflow))], [...new Set(pins(windows))], 'the same pinned actions as the Windows workflow');
  assert.match(workflow, /cpu: x86_64\s+arch: x64\s+runner: ubuntu-latest/);
  assert.match(workflow, /cpu: arm64\s+arch: arm64\s+runner: ubuntu-24\.04-arm/);
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(workflow.split('\n').filter(line => !/^\s*#/.test(line)).join('\n'), /upload-artifact|download-artifact|gh run rerun|cancel-in-progress: true/);
  const smoke = workflow.slice(workflow.indexOf('name: Smoke test'), workflow.indexOf('name: Upload into the release'));
  assert.match(smoke, /APPIMAGE_EXTRACT_AND_RUN=1 NOTEMIND_DATA=/);
  assert.match(smoke, /seq 20/);
  assert.match(smoke, /LINUX-SMOKE-PNG-BEGIN \$CPU[\s\S]*LINUX-SMOKE-PNG-END/);
  assert.doesNotMatch(smoke.split('\n').filter(line => !/^\s*#/.test(line)).join('\n'), /"\$image"[^\n]*--no-sandbox/, 'the AppRun, not the workflow, decides about the sandbox');
  const upload = workflow.slice(workflow.indexOf('name: Upload into the release'), workflow.indexOf('# always(): a build'));
  assert.ok(upload.indexOf('nothing is replaced') > 0 && upload.indexOf('nothing is replaced') < upload.indexOf('gh release upload'));
  assert.match(workflow, /for look in 1 2 3 4 5 6; do[\s\S]*sleep 10[\s\S]*Missing:/);
  for (const name of ['linux-x86_64.AppImage', 'latest-linux.yml', 'linux-arm64.AppImage', 'latest-linux-arm64.yml']) assert.ok(workflow.includes(name), name);
  assert.match(workflow, /MAX_ATTEMPTS: "3"/);
});
