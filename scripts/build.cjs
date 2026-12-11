const fs = require('node:fs');
const cp = require('node:child_process');
const {refreshPortableRuntime,refreshLinuxEntry,refreshWindowsEntry}=require('./portable-runtime.cjs');
const { validateMacTarget } = require('./mac-target.cjs');
const { copiedPackages, generateNotices, noticesFile } = require('./notices.cjs');
if (process.platform === 'darwin') {
  const executable = 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron';
  const arch = fs.existsSync(executable) ? cp.execFileSync('lipo', ['-archs', executable], { windowsHide: true, encoding: 'utf8' }) : null;
  validateMacTarget(process.platform, process.arch, arch);
}
fs.writeFileSync(noticesFile, generateNotices());
cp.execFileSync(process.execPath, ['scripts/build-palette.cjs'], { windowsHide: true, stdio: 'inherit' });
cp.execFileSync(process.execPath, ['--check', 'src/camera/paper-cleanup.js'], { windowsHide: true, stdio: 'inherit' });
if (process.platform === 'darwin') {
  fs.mkdirSync('src/helpers', { recursive: true });
  cp.execFileSync('swiftc', ['-O', '-target', 'arm64-apple-macos13.0', '-o', 'src/helpers/wm-pen', 'tools/pen/wm-pen.swift', '-framework', 'IOKit'], { windowsHide: true, stdio: 'inherit' });
  cp.execFileSync('swiftc', ['-O', '-target', 'arm64-apple-macos13.0', '-o', 'src/helpers/wm-pen-display', 'tools/pen/wm-pen-display.swift', '-framework', 'IOKit'], { windowsHide: true, stdio: 'inherit' });
}
cp.execFileSync(process.execPath, ['scripts/build-documents.cjs'], { windowsHide: true, stdio: 'inherit' });
cp.execFileSync(process.execPath, ['scripts/build-tablet.cjs'], { windowsHide: true, stdio: 'inherit' });
cp.execFileSync(require('electron'), ['scripts/build-icon.cjs'], { stdio: 'inherit',windowsHide:true });
fs.mkdirSync('dist', { recursive: true });
// Syntax-check every hand-written script under src/. Generated bundles, vendored code, models and the TypeScript tablet sources are skipped.
const checkScripts = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const file = `${dir}/${entry.name}`;
  if (entry.isDirectory()) return ['vendor', 'helpers', 'tablet', 'generated'].includes(entry.name) ? [] : checkScripts(file);
  return /\.(cjs|mjs|js)$/.test(entry.name) ? [file] : [];
});
for (const file of checkScripts('src')) {
  cp.execFileSync(process.execPath, ['--check', file], { windowsHide: true, stdio: 'inherit' });
}
fs.cpSync('src', 'dist', { recursive: true });
const runtime = 'node_modules/electron/dist';
if (fs.existsSync(runtime)) {
  const runtimeEntry = process.platform === 'darwin' ? 'dist/NoteMind/NoteMind.app' : process.platform === 'win32' ? 'dist/NoteMind/electron.exe' : 'dist/NoteMind/electron';
  if (process.platform === 'darwin') {
    fs.rmSync(runtimeEntry, { recursive: true, force: true });
    fs.cpSync(runtime, 'dist/NoteMind', { recursive: true, verbatimSymlinks: true });
    fs.renameSync('dist/NoteMind/Electron.app', runtimeEntry);
    fs.copyFileSync(runtime + '/LICENSES.chromium.html', runtimeEntry + '/Contents/Resources/LICENSES.chromium.html');
  }
  else refreshPortableRuntime(runtime, 'dist/NoteMind');
  const appDir = process.platform === 'darwin' ? 'dist/NoteMind/NoteMind.app/Contents/Resources/app' : 'dist/NoteMind/resources/app';
  fs.mkdirSync(appDir, { recursive: true });
  fs.cpSync('src', `${appDir}/src`, { recursive: true });
  fs.copyFileSync('package.json', `${appDir}/package.json`);
  fs.copyFileSync('LICENSE', `${appDir}/LICENSE`);
  fs.copyFileSync('THIRD-PARTY-NOTICES.txt', `${appDir}/THIRD-PARTY-NOTICES.txt`);
  const koffiBinaries = 'node_modules/@koromix';
  if (fs.existsSync(koffiBinaries) && !fs.existsSync(appDir + '/' + koffiBinaries)) {
    fs.cpSync(koffiBinaries, appDir + '/' + koffiBinaries, { recursive: true });
  }
  const dependencies=new Set();function copyDependency(name,from=process.cwd()){if(name.startsWith("@types/")||require("node:module").isBuiltin(name))return;const {root:folder,pkg}=require('./package-root.cjs')(name,from);if(dependencies.has(pkg.name))return;dependencies.add(pkg.name);fs.cpSync(folder,`${appDir}/node_modules/${pkg.name}`,{recursive:true});for(const child of Object.keys(pkg.dependencies||{}))copyDependency(child,folder);}
  for (const name of copiedPackages) copyDependency(name);
  require('./ocr-runtime.cjs').copyOcrRuntime(`${appDir}/node_modules`);
  // Only the Windows installer updates through electron-updater; the Mac app updates through Squirrel.Mac and does not carry it.
  if(process.platform==='win32')copyDependency('electron-updater');
  if (process.platform === 'linux') refreshLinuxEntry('dist/NoteMind');
  if (process.platform === 'win32') refreshWindowsEntry('dist/NoteMind');
  if(process.platform==='win32')cp.execFileSync(process.execPath,['scripts/stamp-icon.cjs'],{stdio:'inherit',windowsHide:true});
  if(process.platform==='darwin')cp.execFileSync(process.execPath,['scripts/package-mac.cjs'],{windowsHide:true,stdio:'inherit'});
  console.log('Built the portable application in dist/NoteMind.');
} else console.log('Built application files in dist. Install dependencies to build the portable app.');
