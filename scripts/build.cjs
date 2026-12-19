const fs = require('node:fs');
const cp = require('node:child_process');
const {refreshPortableRuntime,refreshLinuxEntry,refreshWindowsEntry}=require('./portable-runtime.cjs');
const { macTarget, validateMacTarget } = require('./mac-target.cjs');
const { copiedPackages, generateNotices, noticesFile } = require('./notices.cjs');
const mac = process.platform === 'darwin' ? macTarget(process.env.NOTEMIND_MAC_ARCH) : null;
if (mac) {
  // The build tools always run natively, even when generating an Intel app.
  const host = cp.execFileSync('/usr/bin/lipo', ['-archs', require('electron')], { windowsHide: true, encoding: 'utf8' });
  validateMacTarget(process.platform, process.arch, host);
}
fs.writeFileSync(noticesFile, generateNotices());
cp.execFileSync(process.execPath, ['scripts/build-palette.cjs'], { windowsHide: true, stdio: 'inherit' });
cp.execFileSync(process.execPath, ['--check', 'src/camera/paper-cleanup.js'], { windowsHide: true, stdio: 'inherit' });
function buildPenHelpers(folder) {
  fs.mkdirSync(folder, { recursive: true });
  for (const name of ['wm-pen', 'wm-pen-display']) {
    cp.execFileSync('swiftc', ['-O', '-target', `${mac.cpu}-apple-macos13.0`, '-o', `${folder}/${name}`, `tools/pen/${name}.swift`, '-framework', 'IOKit'], { windowsHide: true, stdio: 'inherit' });
  }
}
// Cross-compiled helpers stay inside their app. Keep native development helpers usable.
if (mac && mac.arch === process.arch) buildPenHelpers('src/helpers');
cp.execFileSync(process.execPath, ['scripts/build-documents.cjs'], { windowsHide: true, stdio: 'inherit' });
cp.execFileSync(process.execPath, ['scripts/build-tablet.cjs'], { windowsHide: true, stdio: 'inherit' });
const renderer = mac ? require('../test/helpers/electron-bin.cjs').electronBin() : require('electron');
if (mac && renderer === require('electron')) throw Error('Could not prepare the hidden Electron runtime for icons.');
// On Linux the development Electron's chrome-sandbox is not setuid root, and where unprivileged user namespaces are off
// (Ubuntu 24.04's AppArmor default, CI runners) Chromium refuses to start. This run only draws the app's own SVG into a hidden
// window, so it runs unsandboxed there; the shipped AppImage decides for itself in its AppRun. It needs a display (CI: xvfb-run).
cp.execFileSync(renderer, [...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'scripts/build-icon.cjs'], { stdio: 'inherit',windowsHide:true });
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
if (mac || fs.existsSync(runtime)) {
  if (mac) cp.execFileSync(process.execPath, ['scripts/mac-runtime.cjs'], { windowsHide: true, stdio: 'inherit' });
  else refreshPortableRuntime(runtime, 'dist/NoteMind');
  const appDir = mac ? `${mac.bundle}/Contents/Resources/app` : 'dist/NoteMind/resources/app';
  fs.mkdirSync(appDir, { recursive: true });
  fs.cpSync('src', `${appDir}/src`, { recursive: true });
  if (mac && mac.arch !== process.arch) buildPenHelpers(`${appDir}/src/helpers`);
  fs.copyFileSync('package.json', `${appDir}/package.json`);
  fs.copyFileSync('LICENSE', `${appDir}/LICENSE`);
  fs.copyFileSync('THIRD-PARTY-NOTICES.txt', `${appDir}/THIRD-PARTY-NOTICES.txt`);
  const koffiBinaries = 'node_modules/@koromix';
  if (!mac && fs.existsSync(koffiBinaries) && !fs.existsSync(appDir + '/' + koffiBinaries)) {
    fs.cpSync(koffiBinaries, appDir + '/' + koffiBinaries, { recursive: true });
  }
  const dependencies=new Set();function copyDependency(name,from=process.cwd()){if(name.startsWith("@types/")||require("node:module").isBuiltin(name))return;const {root:folder,pkg}=require('./package-root.cjs')(name,from);if(dependencies.has(pkg.name))return;dependencies.add(pkg.name);fs.cpSync(folder,`${appDir}/node_modules/${pkg.name}`,{recursive:true});for(const child of Object.keys(pkg.dependencies||{}))copyDependency(child,folder);}
  for (const name of copiedPackages) copyDependency(name);
  require('./ocr-runtime.cjs').copyOcrRuntime(`${appDir}/node_modules`, { arch: mac?.arch ?? process.arch });
  // The Windows installer and the Linux AppImages update through electron-updater; the Mac app updates through Squirrel.Mac and does not carry it.
  if(process.platform==='win32'||process.platform==='linux')copyDependency('electron-updater');
  if (process.platform === 'linux') refreshLinuxEntry('dist/NoteMind');
  if (process.platform === 'win32') refreshWindowsEntry('dist/NoteMind');
  if(process.platform==='win32')cp.execFileSync(process.execPath,['scripts/stamp-icon.cjs'],{stdio:'inherit',windowsHide:true});
  if(process.platform==='darwin')cp.execFileSync(process.execPath,['scripts/package-mac.cjs'],{windowsHide:true,stdio:'inherit'});
  console.log(`Built the portable application in ${mac?.output ?? 'dist/NoteMind'}.`);
} else console.log('Built application files in dist. Install dependencies to build the portable app.');
