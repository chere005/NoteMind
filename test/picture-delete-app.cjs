// Hidden app check: pictures delete, cut, copy and extend like any other content, with real key and clipboard input.
// A selected or adjacent picture goes with Delete, Backspace and Cut (undoably); select-all + Delete empties the note;
// Shift+Home/End from a picture stay inside its block; the picture's selected look follows the text selection;
// copied pictures paste into another Notepad with their assets.
// Run: node_modules/.bin/electron test/hidden-runner.cjs picture-delete-app
const {app} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve('test-results/picture-delete-app-' + Date.now());
fs.mkdirSync(root, {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: []};
let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once('did-finish-load', async () => {
    const js = source => w.webContents.executeJavaScript(source);
    const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name); };
    const cdp = w.webContents.debugger;
    const codes = {Delete: 46, Backspace: 8, Home: 36, End: 35, z: 90};
    const key = async (name, modifiers = 0) => {
      const base = {key: name, code: name.length === 1 ? 'Key' + name.toUpperCase() : name, windowsVirtualKeyCode: codes[name], nativeVirtualKeyCode: codes[name], modifiers};
      await cdp.sendCommand('Input.dispatchKeyEvent', {type: 'rawKeyDown', ...base});
      await cdp.sendCommand('Input.dispatchKeyEvent', {type: 'keyUp', ...base});
      await pause(200);
    };
    const click = async (x, y) => {
      for (const [type, button] of [['mouseMoved', 'none'], ['mousePressed', 'left'], ['mouseReleased', 'left']])
        await cdp.sendCommand('Input.dispatchMouseEvent', {type, x, y, button, buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1});
      await pause(250);
    };
    let png = '';
    const open = async (text, assets = {'assets/pic.png': png}, meta = {}) => {
      await js(`(()=>{addTab({path:null,text:${JSON.stringify(text)},assets:${JSON.stringify(assets)},meta:${JSON.stringify(meta)}});switchMode(true);rich.focus();})()`);
      await js(`(async()=>{for(let n=0;n<80;n++){const i=[...rich.querySelectorAll('img[data-asset]')];if(i.every(x=>x.complete&&x.naturalWidth))break;await new Promise(r=>setTimeout(r,25));}})()`);
      await pause(300);
    };
    const note = pane => open('Intro\n\nSecond\n\n![Image](assets/pic.png)\n\nMiddle\n\n![Image](assets/pic.png)\n\nEnd', {'assets/pic.png': png}, pane ? {graphicsPanes: {'assets/pic.png': {version: 1}}} : {});
    const images = () => js(`rich.querySelectorAll('img[data-asset]').length`);
    const point = index => js(`(()=>{const r=rich.querySelectorAll('img[data-asset]')[${index}].getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
    const caretIn = (text, offset) => js(`(()=>{const p=[...rich.children].find(c=>c.textContent===${JSON.stringify(text)}),r=document.createRange();r.setStart(p.firstChild,${offset});r.collapse(true);rich.focus();getSelection().removeAllRanges();getSelection().addRange(r)})()`);
    async function run() {
      w.setContentSize(1100, 900);
      w.webContents.focus();
      cdp.attach('1.3');
      await js(`(async()=>{for(let n=0;n<200&&!window.NoteMindNotes?.ready;n++)await new Promise(r=>setTimeout(r,25));})()`);
      await pause(500);
      png = await js(`(()=>{const c=document.createElement('canvas');c.width=480;c.height=220;const g=c.getContext('2d');g.fillStyle='#3a7bd5';g.fillRect(0,0,480,220);return c.toDataURL('image/png').split(',')[1]})()`);
      for (const pane of [true, false]) {
        const kind = pane ? 'graphics pane' : 'plain picture';
        await note(pane);
        let at = await point(0);
        await click(at.x, at.y);
        check(await js('!!NoteMindPicture.selected()'), kind + ': a click selects the picture');
        await key('Delete');
        check(await images() === 1, kind + ': Delete removes the selected picture');
        await key('z', 4);
        await key('z', 8);
        await note(pane);
        at = await point(0);
        await click(at.x, at.y);
        await key('Backspace');
        check(await images() === 1, kind + ': Backspace removes the selected picture');
        await note(pane);
        await caretIn('Middle', 0);
        await key('Backspace');
        check(await images() === 1, kind + ': Backspace at the start of the line after a picture removes it');
        await note(pane);
        await caretIn('Second', 6);
        await key('Delete');
        check(await images() === 1, kind + ': Delete at the end of the line before a picture removes it');
        await note(pane);
        const edge = await js(`(()=>{const r=rich.querySelectorAll('img[data-asset]')[0].getBoundingClientRect();return{x:Math.round(r.left)+3,y:Math.round(r.bottom)+1}})()`);
        await click(edge.x, edge.y);
        await key('Backspace');
        check(await images() === 1, kind + ': Backspace in the line opened beside a picture removes the picture');
        await note(pane);
        await js(`NoteMindPicture.selectAll()`);
        await key('Backspace');
        check(await images() === 0 && !(await js('currentText()')).includes('!['), kind + ': select all + Backspace removes the pictures too');
        await key('z', 4);
        check(await images() === 2, kind + ': that deletion is one undo step');
        await note(pane);
        at = await point(0);
        await click(at.x, at.y);
        w.webContents.cut();
        await pause(400);
        check(await images() === 1, kind + ': Cut removes the selected picture');
        await note(pane);
        at = await point(0);
        await click(at.x, at.y);
        await key('Home', 8);
        const reach = await js(`(()=>{const s=getSelection();return s.toString().length<200&&rich.textContent.includes('Intro')&&!s.toString().includes('Intro')&&!s.toString().includes('Second')})()`);
        check(reach, kind + ': Shift+Home from a picture stays inside its block');
        await note(pane);
        at = await point(0);
        await click(at.x, at.y);
        await caretIn('End', 1);
        await cdp.sendCommand('Input.insertText', {text: 'x'});
        await pause(200);
        check(!(await js('!!NoteMindPicture.selected()')) && await js(`[...document.querySelectorAll('.picture-selection')].every(b=>b.hidden)`), kind + ': typing elsewhere ends the picture\'s selected look');
        await note(pane);
        await js(`NoteMindPicture.selectAll()`);
        w.webContents.copy();
        await pause(300);
        await open('Other', {}, {});
        await caretIn('Other', 5);
        w.webContents.paste();
        await pause(1200);
        const carried = await js(`({images:rich.querySelectorAll('img[data-asset]').length,text:currentText(),assets:Object.keys(doc.assets)})`);
        check(carried.images === 2 && carried.assets.length === 1 && !/\bImage\b(?!\])/.test(carried.text.replace(/!\[Image\]/g, '')), kind + ': copied pictures paste into another Notepad with their assets: ' + JSON.stringify(carried));
      }
    }
    try {
      await run();
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
    }
    fs.mkdirSync('test-results', {recursive: true});
    fs.writeFileSync(path.resolve('test-results', 'picture-delete-app.json'), JSON.stringify(report, null, 2));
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
setTimeout(() => app.exit(1), 120000).unref();
