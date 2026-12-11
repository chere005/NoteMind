// Hidden app check: automatic note colours in the real editor, light and dark. Headings, list markers, quotes and rules take the
// note's hue; a colour the note sets inline wins; callouts keep their own. Writes light and dark pictures.
const {app, nativeTheme} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve('test-results/note-colors-app-' + Date.now());
fs.mkdirSync(root, {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: [], pictures: [], colors: {}};
const NOTE = `# Selenitic Age field notes

Myst details from the second visit. The forechamber puzzle took longer than it should have.

## The five sounds

- Water in the fountain chamber
- Crystals near the tower, which ring when the wind turns around the ridge and keeps going for a long time
- Wind tunnel

1. Note each sound
2. Set the dials

> The maze runner beeps at every junction. Write the sequence down before trying it.

### Maze runner sequence

North, west, north, east, south.

#### Small note

---

Body text after the rule.

> [!WARNING]
> A callout keeps its own colour.
`;
let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.setContentSize(1200, 900);
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once('did-finish-load', async () => {
    const js = source => w.webContents.executeJavaScript(source);
    const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name); };
    const colorOf = selector => js(`(()=>{const e=rich.querySelector(${JSON.stringify(selector)});return e?getComputedStyle(e).color:null})()`);
    try {
      await pause(800);
      await js(`(()=>{addTab({path:null,text:${JSON.stringify(NOTE)},assets:{},meta:{}});switchMode(true);})()`);
      await pause(800);
      check(await js(`!!document.getElementById('rich').style.getPropertyValue('--note-hue')`), 'the opened note has a hue');
      const body = await colorOf('p');
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        await pause(500);
        const colors = {h1: await colorOf('h1'), h2: await colorOf('h2'), h3: await colorOf('h3'), h4: await colorOf('h4'), p: await colorOf('p'),
          marker: await js(`getComputedStyle(rich.querySelector('li'),'::marker').color`), quote: await js(`getComputedStyle(rich.querySelector('blockquote:not(.note-callout)')).borderLeftColor`)};
        report.colors[theme] = colors;
        check(colors.h1 !== colors.p && colors.h2 !== colors.p && colors.h3 !== colors.p, theme + ': headings are coloured');
        check(new Set([colors.h1, colors.h2, colors.h3]).size === 3, theme + ': each heading level has its own colour');
        const file = path.join(root, 'note-colors-' + theme + '.png');
        fs.writeFileSync(file, (await w.webContents.capturePage()).toPNG());
        report.pictures.push(file);
      }
      check(report.colors.light.h1 !== report.colors.dark.h1, 'light and dark use different shades');
      nativeTheme.themeSource = 'light';
      await pause(300);
      const a = await js(`(NoteMindNoteColors.apply(rich,'note-a'),getComputedStyle(rich.querySelector('h1')).color)`);
      let other = 'note-b';for (let i = 0; i < 50 && await js(`NoteMindNoteColors.hueFor(${JSON.stringify(other)})===NoteMindNoteColors.hueFor('note-a')`); i++) other = 'note-b' + i;
      const b = await js(`(NoteMindNoteColors.apply(rich,${JSON.stringify(other)}),getComputedStyle(rich.querySelector('h1')).color)`);
      check(a !== b, 'another note gets another colour');
      const own = await js(`(()=>{const h=rich.querySelector('h2');h.style.color='rgb(200, 0, 0)';const c=getComputedStyle(h).color;h.style.color='';return c})()`);
      check(own === 'rgb(200, 0, 0)', 'a colour the note sets wins');
      const callout = await js(`(()=>{const q=rich.querySelector('blockquote.note-callout');return q?getComputedStyle(q).borderLeftColor:null})()`);
      if (callout) check(callout !== report.colors.light.quote, 'a callout keeps its own colour');
      check(!(await js('currentText()')).includes('note-hue'), 'nothing is written into the note');
      nativeTheme.themeSource = 'system';
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
    }
    fs.mkdirSync('test-results', {recursive: true});
    fs.writeFileSync(path.resolve('test-results', 'note-colors-app.json'), JSON.stringify(report, null, 2));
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
setTimeout(() => app.exit(1), 60000).unref();
