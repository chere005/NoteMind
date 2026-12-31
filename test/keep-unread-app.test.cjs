// A draft or a changed note with a picture whose file cannot be read: every way out of it ends. It goes through, or asks one question that says what is
// not kept, and whose answer goes through. The words are never lost, and never said to be.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const {buildWorkers} = require('../scripts/build-workers.cjs'), app = path.resolve(__dirname, '..');
// Nobody may read a file without its permissions there; Windows has none that a test can take away like that.
const options = {skip: process.platform === 'darwin' ? false : 'the hidden app check needs the desktop app on a Mac', timeout: 600000};
const words = {words: true, picture: 0}, LOST = /only in this window|will be lost|not saved anywhere|can lose|drawing sheets/;
const UNREAD = '"p.png" could not be read just now', WHY = '"Source.nm" cannot be opened: another program is using it, or access is denied.';
const closed = {closed: true, kept: words}, page = /^Close this Notepad\?[^]*"p\.png" could not be read just now and is not in the recovered draft\. /, gone = {closed: true, deleted: 1}, anyway = action => new RegExp('^' + action + ' anyway\\?$');
// What each way reports, and the questions about the picture: one, or none.
const ways = {
  'close, cancelled': [{stays: true, ...closed}, page], 'close at once': [closed, page], 'middle click': [closed, page], 'tab menu': [closed, page], menu: [closed, page], 'close others': [closed, page],
  'close of note': [closed, page], 'close of markdown': [closed, page], 'close of project': [closed, page], 'keep as draft of note': [{detached: true, ...closed}, page], 'delete for good': [{closed: true}, null],
  delete: [gone, anyway('Delete')], 'delete from the sidebar': [gone, anyway('Delete')], 'delete, cancelled': [{closed: false, deleted: 0}, anyway('Delete')], 'delete of note': [{...gone, file: false}, anyway('Delete')], 'delete of markdown': [{...gone, file: false}, anyway('Delete')],
  'reload of note': [{reloaded: true, versions: true}, anyway('Reload')], 'reload of markdown': [{reloaded: true, versions: true}, anyway('Reload')],
  // Nothing whole can be written: it says so, the tab stays, and Keep Draft closes it.
  'save as': [{closed: false, saved: false, closedSecond: true}, page],
  'readable again': [{unread: false, closed: true, kept: {words: true, picture: 1}}, null],
};
function run(t, way) {
  const root = path.join(app, 'test-results', 'keep-unread-' + way.replace(/\W+/g, '-') + '-' + Date.now()); fs.mkdirSync(root, {recursive: true});
  t.after(() => { try { fs.chmodSync(path.join(root, 'docs', 'Source.nm'), 0o644); } catch { /* it was never made */ } if (!process.env.NOTEMIND_KEEP_RESULTS) fs.rmSync(root, {recursive: true, force: true, maxRetries: 5}); });
  const env = {...process.env, NOTEMIND_KEEP_JOB: JSON.stringify({root, way})}; delete env.ELECTRON_RUN_AS_NODE;
  const ran = cp.spawnSync(require('./helpers/electron-bin.cjs').electronBin(), [path.join(__dirname, 'hidden-runner.cjs'), 'keep-unread-app'], {windowsHide: true, cwd: app, env, encoding: 'utf8', timeout: 120000});
  const file = path.join(root, 'report.json'); assert.ok(fs.existsSync(file), 'no report: ' + String(ran.stderr).slice(0, 600));
  const report = JSON.parse(fs.readFileSync(file, 'utf8')); assert.equal(report.error, undefined, report.error); assert.equal(ran.status, 0);
  for (const box of report.asked) assert.doesNotMatch(box.message + '\n' + (box.detail || ''), LOST);
  return report;
}
test('a tab whose picture cannot be read closes, is deleted or read again after one question', options, async t => {
  buildWorkers();
  for (const [way, [wanted, question]] of Object.entries(ways)) await t.test(way, t => {
    const {out, asked} = run(t, way), about = asked.filter(box => (box.message + box.detail).includes(UNREAD)), said = JSON.stringify(asked);
    assert.deepEqual(Object.fromEntries(Object.keys(wanted).map(key => [key, out[key]])), wanted, said); if (way !== 'close at once') assert.equal(out.known, true);
    assert.equal(about.length, question ? 1 : 0, said); if (!question) return;
    assert.match(about[0].message, question); assert.ok((about[0].message + about[0].detail).includes(WHY), said); if (about[0].by === 'main') assert.equal(about[0].offered, 'Cancel');
  });
});
test('NoteMind ends with a picture that cannot be read, and the box says what it is about', options, async t => {
  buildWorkers();
  for (const way of ['quit', 'window', 'update', 'quit of markdown', 'window of markdown']) await t.test(way, t => {
    const report = run(t, way), boxes = report.asked.filter(box => box.buttons?.includes('Close without saving'));
    assert.deepEqual([report.out.askedToEnd, report.out.stays, report.out.kept, report.ended], [true, true, words, true]); assert.deepEqual(boxes.map(box => box.answer), ['Keep editing', 'Close without saving']); assert.equal(report.asked.length, 2, JSON.stringify(report.asked));
    // The last window goes back to Welcome, and neither that nor the Quit after it asks again.
    if (/^window/.test(way)) assert.deepEqual([report.out.hidden, report.out.welcome, report.out.askedAfter], [true, true, 2]);
    for (const box of boxes) { assert.equal(box.message, / of markdown$/.test(way) ? '"Note.md" does not have your latest changes.' : 'Something in "one" could not be read.'); assert.ok(box.detail.includes(UNREAD) && box.detail.includes(WHY)); assert.match(box.detail, /keeps the words in NoteMind, but not what could not be read\.$/); }
  });
});
