const fs = require('node:fs');
const cp = require('node:child_process');
const {refreshPortableRuntime,refreshLinuxEntry,refreshWindowsEntry}=require('./portable-runtime.cjs');
const { validateMacTarget } = require('./mac-target.cjs');
const { copiedPackages, generateNotices, noticesFile } = require('./notices.cjs');
if (process.platform === 'darwin') {
  const executable = 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron';
  const arch = fs.existsSync(executable) ? cp.execFileSync('lipo', ['-archs', executable], { encoding: 'utf8' }) : null;
  validateMacTarget(process.platform, process.arch, arch);
}
fs.writeFileSync(noticesFile, generateNotices());
cp.execFileSync(process.execPath, ['--check', 'src/paper-cleanup.js'], { stdio: 'inherit' });
if (process.platform === 'darwin') {
  fs.mkdirSync('src/helpers', { recursive: true });
  cp.execFileSync('swiftc', ['-O', '-target', 'arm64-apple-macos13.0', '-o', 'src/helpers/wm-pen', 'tools/pen/wm-pen.swift', '-framework', 'IOKit'], { stdio: 'inherit' });
  cp.execFileSync('swiftc', ['-O', '-target', 'arm64-apple-macos13.0', '-o', 'src/helpers/wm-pen-display', 'tools/pen/wm-pen-display.swift', '-framework', 'IOKit'], { stdio: 'inherit' });
}
cp.execFileSync(process.execPath, ['scripts/build-documents.cjs'], { stdio: 'inherit' });
cp.execFileSync(process.execPath, ['scripts/build-tablet.cjs'], { stdio: 'inherit' });
cp.execFileSync(require('electron'), ['scripts/build-icon.cjs'], { stdio: 'inherit',windowsHide:true });
fs.mkdirSync('dist', { recursive: true });
for (const file of ['archive-assets.cjs','archive-codec.cjs','archive-input-ownership.cjs','archive-raw-spool.cjs','archive-raw-owner.cjs','archive-raw-slots.cjs','archive-raw-assets.cjs','archive-limits.cjs','archive-worker.cjs','archive-file-inspection.cjs','archive-version-source.cjs','image-picker.cjs','image-picker-ipc.cjs','word-template.cjs','word-package.cjs','zip-stream.cjs','word-file.cjs','word-import-file.cjs','word-import-source.cjs','word-import-xml.cjs','word-import-metadata.cjs','word-import-stream.cjs','word-preview.cjs','word-preview-files.cjs','word-preview-budget.cjs','word-preview-budget-files.cjs','word-preview-builder.cjs','word-preview-html.cjs','word-preview-sessions.cjs','word-preview-worker.cjs','word-preview-ipc.cjs','word-preview-client.cjs','word-temp.cjs','word-export-media.cjs','timeline.cjs','graphic-blocks.cjs','word-export-jobs.cjs','word-export-worker.cjs','word-export-operations.cjs','document-continuation.cjs','word-markdown.cjs','word-stream-package.cjs','word-inline.cjs','word-link-matches.cjs','owned-ink-packet.js','owned-ink-metadata.js','affine-ink-identity.cjs','ink-scene-deltas.js','attachment-io.cjs','asset-admission.js','prune-replaced-assets.js','document-byte-tools.js','document-file-input.cjs','document-worker-bytes.cjs','print-asset-files.cjs','print-file-leases.cjs','document-io.cjs','document-import-route.cjs','document-helper-lifetime.cjs','image-index-source.cjs','image-index-dimensions.cjs','image-index-working.cjs','image-index-stop-wait.cjs','ocr-cache-bytes.cjs','ocr-reading-order.cjs','ocr-pixels.cjs','document-worker.js','image-conversion-worker.js','image-index-raster-client.cjs','image-index-raster-host.js','image-index-raster-worker.js','document-asset-sessions.cjs','document-asset-ipc.cjs','document-asset-upload.js','document-sync.js','binary-drawing.js','binary-normalize.js','drawing-save-transport.cjs','drawing-save-upload.js','ink-mutations.js','ink-constraints.cjs','precision-view.cjs','page-overview-model.cjs','page-overview-source.cjs','page-overview-pointer.cjs','page-overview-coordinator.cjs','overview-thumbnail-client.cjs','overview-packet.cjs','overview-thumbnail-file.cjs','overview-background.js','ink-selection.cjs','ink-selection-bits.cjs','ink-selection-edit.cjs','ink-selection-input.cjs','ink-selection-query.cjs','ink-selection-work.cjs','transform-ink.js','notepad-format.cjs','notepad-file.cjs','notepad-validation.cjs','prepared-archive-file.cjs','archive-preparation-temps.cjs','drawing-export.js','drawing-history.js','drawing-resource-ledger.js','hydrate-sheet-state.js','load-sheet-state.js','sheet-load-transport.cjs','stroke-bounds.js','native-file-lock.cjs','print-preview.cjs','sheet-persistence-worker.cjs','sheet-persistence.cjs','sheet-revision.cjs','sheet-save-queue.js','sheet-private-ids.js','sheet-delta-upload.js','sheet-delta-header.js','sheet-id-set.js','sheet-store.cjs','sheet-ordered-records.cjs','sheet-sparse-order.cjs','sheet-shared-records.cjs','sheet-record-table.cjs','sheet-pack-store.cjs','sheet-pack-lock.cjs','sheet-staging.cjs','sheet-order-index.cjs','sheet-geometry.cjs','sheet-schema.cjs','sheet-json-tokens.cjs','sheet-legacy-reader.cjs','sheet-compaction.cjs','sheet-lazy-loader.js','sheet-model-cache.js','fs-durability.cjs','snapshot-store.cjs','stroke-signature.js','sheet-signature-work.cjs','recovery-commit.cjs','version-publisher.cjs','scan-color.cjs','scan-asset-pdf.cjs','scan-pdf-worker.cjs','scan-pdf-requests.cjs','scan-png.cjs','scan-limits.js','camera-editing.js','camera-device-watch.cjs','camera-media.js','camera-models.js','camera-persistence.js','camera-picture-bytes.js','camera-pictures.js','camera-rescan.js','camera-scan-pages.js','camera-schema.cjs','camera-session.js','scan-page-selection.js','scan-image-blob.js','preview-documents.js','sheet-read-requests.cjs','sheet-read-work.cjs','pdf-ink-archive.cjs','pdf-ink-transfer.js','pdf-reference-document.cjs','pdf-reference-views.cjs','pdf-reference-source.cjs','pdf-reference-reconcile.cjs','pdf-reference-service.cjs','pdf-reference-jobs.cjs','pdf-reference-jobs-worker.cjs','pdf-ink-store.cjs','pdf-ink-codec.cjs','pdf-export-leases.cjs']) {
  cp.execFileSync(process.execPath, ['--check', `src/${file}`], { stdio: 'inherit' });
}
for (const file of ['main.cjs', 'updater.cjs', 'update-bundle.cjs', 'updater-win.cjs', 'close-flush-watchdog.cjs', 'close-flush-drain.js', 'features.cjs', 'workspaces.cjs', 'file-actions.cjs', 'ui.js', 'preload.cjs', 'renderer.js', 'graphics-pane.js', 'image-previews.js', 'image-preview-urls.js', 'image-preview-url-worker.js', 'workspace-ui.js', 'shell.js', 'sidebar-order.js', 'python.cjs', 'zip.cjs','notes-title.js','notes-core.js','notes-history.js','notes-writing.js','notes-references.js','notes-graphics.js','notes-code.js','syntax-highlighter.cjs','notes-tables.js','notes-styles.js','notes-format.js','paste-image.js','notes-clipboard.js','picture-geometry.js','notes-picture.js','notes-image-gaps.js','notes-footer.js','notes-pdf.js','notes-help.js','shortcuts.cjs','quick-reference.cjs','icloud-copy.cjs','icloud-sync.cjs','icloud-sync-host.cjs','icloud-sync-service.cjs','icloud-web.cjs','icloud-web-bridge.cjs', 'link-target.cjs','icloud-web-preload.cjs','icloud-web-page.js','apple-signin.cjs','welcome-note.cjs','pdf-options.cjs','print-images.cjs','input-monitoring.cjs','pad-display.cjs','pad-controller.cjs','pad-ownership.cjs','notes-structure.js','notes-tabs.js','keys.cjs','projectfile.cjs','projects.cjs','recents.cjs','notes-find.js','notes-library.js','notes-attachments.js','notes-store.cjs','notes-ipc.cjs','markdown-files.cjs','markdown-reference-rewrite.js','index-images.cjs','read-limited.cjs','guarded-write.cjs','path-key.cjs','tiff-images.cjs']) {
  cp.execFileSync(process.execPath, ['--check', `src/${file}`], { stdio: 'inherit' });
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
  if(process.platform==='darwin')cp.execFileSync(process.execPath,['scripts/package-mac.cjs'],{stdio:'inherit'});
  console.log('Built the portable application in dist/NoteMind.');
} else console.log('Built application files in dist. Install dependencies to build the portable app.');
