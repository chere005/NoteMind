const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {stage, appUpdateYml} = require('../scripts/package-win.cjs');
const pkg = require('../package.json');
const license = fs.readFileSync(path.join(__dirname, '..', 'LICENSE'), 'utf8');

function portable({updater = true, exe = true} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-win-stage-'));
  after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const source = path.join(dir, 'NoteMind');
  fs.mkdirSync(path.join(source, 'resources', 'app', 'node_modules', ...(updater ? ['electron-updater'] : [])), {recursive: true});
  fs.writeFileSync(path.join(source, 'resources', 'app', 'package.json'), '{}');
  fs.writeFileSync(path.join(source, 'resources', 'app', 'LICENSE'), license);
  if (exe) fs.writeFileSync(path.join(source, 'NoteMind.exe'), 'MZ');
  fs.writeFileSync(path.join(source, 'electron.exe'), 'MZ duplicate');
  fs.writeFileSync(path.join(source, 'ffmpeg.dll'), 'dll');
  return {dir, source, destination: path.join(dir, 'prepackaged')};
}

test('the installer stage keeps the app, drops the duplicate runtime and writes the update feed address', () => {
  const h = portable();
  stage(h);
  assert.ok(fs.existsSync(path.join(h.destination, 'NoteMind.exe')));
  assert.ok(fs.existsSync(path.join(h.destination, 'ffmpeg.dll')));
  assert.ok(!fs.existsSync(path.join(h.destination, 'electron.exe')));
  assert.equal(fs.readFileSync(path.join(h.destination, 'resources', 'app-update.yml'), 'utf8'), 'provider: github\nowner: chere005\nrepo: NoteMind\nupdaterCacheDirName: notemind-updater\n');
});

test('a build that cannot update itself, or has no application, is not packaged', () => {
  assert.throws(() => stage(portable({updater: false})), /does not carry electron-updater/);
  assert.throws(() => stage(portable({exe: false})), /no NoteMind\.exe/);
});

test('Windows Setup presents the same license the user keeps in the app', () => {
  assert.equal(pkg.build.nsis.license, 'LICENSE');
  assert.match(license, /^BSD 3-Clause License/);
  const h = portable();
  stage(h);
  const relative = path.join('resources', 'app', 'LICENSE');
  assert.equal(fs.readFileSync(path.join(h.destination, relative), 'utf8'), license);
  const notices = path.join(h.destination, 'Installer Licenses');
  const read = name => fs.readFileSync(path.join(notices, name), 'utf8');
  assert.match(read('README.txt'), /7-Zip 19\.00[\s\S]+StdUtils/);
  assert.match(read('LGPL-2.1.txt'), /GNU LESSER GENERAL PUBLIC LICENSE/);
  for (const file of read('README.txt').match(/[\w.-]+\.txt/g)) {
    if (file !== 'THIRD-PARTY-NOTICES.txt') assert.ok(read(file).trim(), file);
  }
  fs.writeFileSync(path.join(h.source, relative), 'stale');
  assert.throws(() => stage(h), /packaged license/);
  fs.unlinkSync(path.join(h.source, relative));
  assert.throws(() => stage(h), /LICENSE/);
});

test('the electron-builder configuration builds a per-user NSIS installer named the way the workflow uploads it', () => {
  const {build} = pkg;
  assert.equal(build.appId, 'com.seancheren.notemind');
  assert.deepEqual(build.win.target, [{target: 'nsis', arch: ['x64']}]);
  assert.equal(build.artifactName, 'NoteMind-${version}-win-x64-setup.${ext}');
  assert.equal(build.nsis.perMachine, false);
  assert.equal(build.nsis.oneClick, true);
  assert.deepEqual(build.publish, [{provider: 'github', owner: 'chere005', repo: 'NoteMind'}]);
  assert.match(appUpdateYml(), /owner: chere005\nrepo: NoteMind/);
});

test('Windows installers are deliberately not Authenticode-signed: no signing is configured anywhere', () => {
  const text = JSON.stringify(pkg.build);
  assert.ok(!/signtool|signingHash|certificate|signExecutable|azureSignOptions|sign["']?:/i.test(text));
  const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'windows-release.yml'), 'utf8');
  assert.ok(!/CSC_LINK|WIN_CSC|signtool|Get-AuthenticodeSignature/i.test(workflow));
});

test('the app and the Windows build both carry the updater modules', () => {
  const build = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build.cjs'), 'utf8');
  assert.match(build, /checkScripts\('src'\)/);
  assert.match(build, /process\.platform==='win32'\|\|process\.platform==='linux'\)copyDependency\('electron-updater'\)/);
  assert.equal(pkg.dependencies['electron-updater'], '6.8.12');
});

test('the Windows workflow never replaces the files of a published release and looks again before calling one missing', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'windows-release.yml'), 'utf8');
  const upload = workflow.slice(workflow.indexOf('name: Upload into the release'), workflow.indexOf('# always(): a build'));
  assert.ok(upload.indexOf('nothing is replaced') > 0 && upload.indexOf('nothing is replaced') < upload.indexOf('gh release upload'));
  assert.match(upload, /\.draft' <<< "\$found"\)" = false/);
  assert.match(workflow, /for look in 1 2 3 4 5 6; do[\s\S]*sleep 10[\s\S]*Missing:/);
});

test('the Start menu shortcut goes in the MindSuite folder and an install removes the old top-level one', () => {
  const {nsis} = pkg.build;
  assert.equal(nsis.shortcutName, 'NoteMind');
  assert.equal(nsis.menuCategory, 'MindSuite');
  // A per-user install stays in %LOCALAPPDATA%\Programs\NoteMind: menuCategory moves the install folder only for per-machine installs.
  assert.equal(nsis.perMachine, false);
  assert.equal(nsis.include, 'installer-start-menu.nsh');
  const script = fs.readFileSync(path.join(__dirname, '..', nsis.include), 'utf8');
  const install = script.match(/^!macro customInstall\r?\n([\s\S]*?)^!macroend/m);
  assert.ok(install, 'the include defines customInstall');
  assert.deepEqual(install[1].split(/\r?\n/).map(line => line.trim()).filter(Boolean), ['Delete "$SMPROGRAMS\\NoteMind.lnk"']);
  // Nothing deletes the shared folder or another app's shortcut.
  assert.ok(!/RMDir|\$SMPROGRAMS\\MindSuite/i.test(script));
  const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'windows-release.yml'), 'utf8');
  assert.match(workflow, /Start Menu\\Programs\\MindSuite\\NoteMind\.lnk/);
});
