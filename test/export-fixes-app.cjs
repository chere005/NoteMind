// Hidden app check: a .md file opened with File > Open goes to PDF and to Word through the app's own dialogs, and the finished files are read back.
// Run: node_modules/.bin/electron test/hidden-runner.cjs export-fixes-app
const {app, dialog} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve('test-results/export-fixes-app-' + Date.now());
fs.mkdirSync(path.join(root, 'img'), {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: [], messages: []};
const TEXT = '---\ntitle: My post\ntags: [a, b]\n---\n# Real title\n\nif a == b and c == d\n\nWord^[aside] and numbered[^1]\n\n\\newpage\n\n> [!WARNING]\n> Hot\n\n1. One\n\n   More of one\n2. Two\n\n'
  + '![Here](img/here.png)\n\n![Badge](https://pictures.invalid/badge.png)\n\n[^1]: The source.\n';
const file = path.join(root, 'post.md'), pdf = path.join(root, 'post.pdf'), word = path.join(root, 'post.docx');
fs.writeFileSync(file, TEXT);
fs.copyFileSync('test/fixtures/ocr-english.png', path.join(root, 'img', 'here.png'));

async function pdfText(name) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({data: new Uint8Array(fs.readFileSync(name)), useSystemFonts: true, verbosity: 0}), loaded = await task.promise;
  let text = '';
  for (let i = 1; i <= loaded.numPages; i++) text += (await (await loaded.getPage(i)).getTextContent()).items.map(item => item.str + (item.hasEOL ? '\n' : '')).join('') + '\n';
  const pages = loaded.numPages;
  await task.destroy();
  return {text, pages};
}

let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once('did-finish-load', async () => {
    const js = source => w.webContents.executeJavaScript(source);
    const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name); };
    const until = async (ready, name) => { for (let i = 0; i < 150; i++) { if (await ready()) return; await pause(100); } throw Error('Waited too long: ' + name); };
    const go = async (command, selector, target) => {
      dialog.showSaveDialog = async () => ({canceled: false, filePath: target});
      await js(`window.dispatchEvent(new CustomEvent('notemind-command',{detail:'${command}'}));void 0`);
      await until(() => js(`!!document.querySelector('${selector}')`), command + ' options');
      await pause(500);
      await js(`document.querySelector('${selector}').click();void 0`);
      await until(() => fs.existsSync(target), command);
      await pause(500);
    };
    try {
      dialog.showMessageBox = async (...args) => { report.messages.push(args.at(-1)); return {response: 0}; };
      dialog.showOpenDialog = async () => ({canceled: false, filePaths: [file]});
      await pause(800);
      const opened = await js(`(async()=>{const next=await window.notemind.open();await addTab(next);return {path:doc.path,text:doc.text,pictures:Object.keys(doc.assets)}})()`);
      check(opened.path === file && opened.text === TEXT && opened.pictures.join() === 'img/here.png', 'The .md file is open with its own picture');

      await go('exportPDF', '.pdf-dialog [data-go]', pdf);
      const {text, pages} = await pdfText(pdf);
      report.pdf = text;
      check(pages === 1 && text.trim().startsWith('Real title'), 'The PDF starts with the title and \\newpage makes no page');
      check(!/My post|tags:/.test(text), 'The PDF leaves out the properties');
      check(text.includes('if a == b and c == d') && text.includes('Word^[aside]') && text.includes('\\newpage'), 'The PDF keeps note-only marks as text');
      check(text.includes('The source.'), 'The PDF has the numbered footnote');

      await go('exportWord', '.shell-dialog [data-go]', word);
      const files = require('../src/archive/zip.cjs').unpack(fs.readFileSync(word)), xml = files['word/document.xml'].toString();
      const lines = xml.match(/<w:p>.*?<\/w:p>/gs).map(p => [...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1]).join('')).filter(Boolean);
      report.word = lines;
      check(JSON.stringify(lines) === JSON.stringify(['Real title', 'if a == b and c == d', 'Word^[aside] and numbered', '\\newpage', 'Warning', 'Hot', 'One', 'More of one', 'Two', 'Badge (https://pictures.invalid/badge.png)']), 'Word has every line once and in order: ' + JSON.stringify(lines));
      check((xml.match(/<w:numPr>/g) || []).length === 2 && (xml.match(/<w:drawing>/g) || []).length === 1, 'Word numbers two items and holds the one picture');
      check((xml.match(/<w:footnoteReference /g) || []).length === 1 && files['word/footnotes.xml'].toString().includes('The source.'), 'Word has the numbered footnote as a footnote');
      await until(() => report.messages.length, 'the export warning');
      check(report.messages.some(message => String(message?.detail).includes('Badge (https://pictures.invalid/badge.png)')), 'The app names the picture it left out');
      check(fs.readFileSync(file, 'utf8') === TEXT, 'The .md file is unchanged');
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      report.status = await js("document.getElementById('status')?.textContent").catch(() => null);
    }
    fs.writeFileSync(path.resolve('test-results', 'export-fixes-app.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
const appSource = process.env.NOTEMIND_TEST_APP || path.resolve('src');
require(path.join(appSource, 'ocr', 'index-images.cjs')).createIndexer = () => Object.assign(
  async () => ({count: 0, errors: []}),
  {activity() {}, foreground: async run => run(), dispose: async () => {}},
);
require(path.join(appSource, 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 80000).unref();
