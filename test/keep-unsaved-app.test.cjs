// Files that cannot be saved, and pictures another program deleted, through every way of ending NoteMind, with both answers, and opened again on the same data folder.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const {buildWorkers} = require('../scripts/build-workers.cjs'), app = path.resolve(__dirname, '..');
const options = {skip: ['win32', 'darwin'].includes(process.platform) ? false : 'the hidden app check needs the desktop app', timeout: 600000};
for (const [full, mixed] of [[false, false], [true, false], [false, true], [true, true]]) test(mixed && full ? "a project note on a full disk of NoteMind's own is asked about once, in plain words" : mixed ? 'files of every sort behind for every reason are asked about once in each closing' : full ? "NoteMind's own disk is full: the files are written, and only a deleted picture is asked about" : 'a file that is behind, or has lost a picture, is named at every way out and is whole afterwards', options, async t => {
  buildWorkers();
  for (const end of mixed && full ? process.platform === 'darwin' ? ['quit'] : [] : ['tab', 'window', 'quit', 'update']) await t.test(end, () => {
    const root = path.join(app, 'test-results', 'keep-unsaved-' + (full ? 'full-' : '') + (mixed ? 'mixed-' : '') + end + '-' + Date.now()); fs.mkdirSync(root, {recursive: true});
    // Pictures are only opened while 2 GB are free, so the small disk has a little more than that.
    const disk = full && process.platform === 'darwin' && ['tab', 'quit'].includes(end), data = path.join(root, 'data'), hdiutil = (...args) => cp.spawnSync('hdiutil', args, {encoding: 'utf8', windowsHide: true});
    try {
      if (disk) { fs.mkdirSync(data); for (const args of [['create', '-size', '2700m', '-fs', 'HFS+', '-volname', 'keep-unsaved', '-quiet', path.join(root, 'disk.dmg')], ['attach', '-nobrowse', '-quiet', '-mountpoint', data, path.join(root, 'disk.dmg')]]) { const made = hdiutil(...args); assert.equal(made.status, 0, made.stderr); } }
      for (const phase of ['a', 'b']) {
        if (disk && phase === 'b') fs.rmSync(path.join(data, 'filler.bin'));   // there is room again
        const env = {...process.env, NOTEMIND_KEEP_JOB: JSON.stringify({root, end, full, disk, mixed, phase})}; delete env.ELECTRON_RUN_AS_NODE;
        const run = cp.spawnSync(require('./helpers/electron-bin.cjs').electronBin(), [path.join(__dirname, 'hidden-runner.cjs'), 'keep-unsaved-app'], {windowsHide: true, cwd: app, env, encoding: 'utf8', timeout: 150000});
        const file = path.join(root, phase + '.json'); assert.ok(fs.existsSync(file), 'no report: ' + String(run.stderr).slice(0, 600)); const report = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(report.error, undefined, phase + ': ' + report.error); assert.equal(report.done, true, phase);
        const wrong = report.checks.filter(item => !item.ok); assert.equal(wrong.length, 0, phase + ': ' + JSON.stringify(wrong, null, 1).slice(0, 3000) + (wrong.length ? '\nasked: ' + JSON.stringify(report.asked).slice(0, 3000) : ''));
        assert.ok(report.checks.length > (mixed ? 2 : 5), phase);
      }
    } finally { if (disk && hdiutil('detach', '-quiet', data).status) hdiutil('detach', '-force', '-quiet', data); for (const name of ['docs/Plain.md', 'docs/Note.nm', 'docs/RO.nm', 'docs/Field.nmpr']) try { fs.chmodSync(path.join(root, name), 0o644); } catch { /* it was never made */ } if (!process.env.NOTEMIND_KEEP_RESULTS) fs.rmSync(root, {recursive: true, force: true, maxRetries: 5}); }
  });
});
