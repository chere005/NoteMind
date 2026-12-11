// Hidden app check of the fountain pen's Nib submenu (NibControl.tsx) on a real drawing sheet: it opens beside the
// Fountain Pen, its sliders change the pressures NEW strokes capture, strokes already made stay as they were, the
// choice is remembered, and Reset is the classic nib. Screenshots in light and dark go to the run's folder.
// Wrapped by test/nib-app.test.cjs. Run: node_modules/.bin/electron test/hidden-runner.cjs nib-app
const {app, nativeTheme} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve('test-results/nib-app-' + Date.now());
fs.mkdirSync(root, {recursive: true});
process.env.NOTEMIND_DATA = root;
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
    const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const sheets = () => js('window.notemind.loadSheets()');
    const shot = async name => fs.writeFileSync(path.join(root, name + '.png'), (await w.webContents.capturePage()).toPNG());
    const pointer = (type, x, y, pressure) => js(`(()=>{const s=document.querySelector('[data-tablet=surface]'),r=s.getBoundingClientRect();s.dispatchEvent(new PointerEvent('${type}',{bubbles:true,cancelable:true,pointerId:31,pointerType:'pen',isPrimary:true,button:0,buttons:${type === 'pointerup' ? 0 : 1},pressure:${pressure},clientX:r.left+r.width*${x},clientY:r.top+r.height*${y}}))})()`);
    // A wavy stroke across the sheet at height `y`.
    const write = async y => {
      await pointer('pointerdown', .15, y, .6); await pause(20);
      for (let at = 1; at <= 40; at++) { await pointer('pointermove', .15 + at * .015, y + Math.sin(at / 4) * .05, .3 + at / 70); await pause(8); }
      await pointer('pointerup', .75, y, 0); await pause(700);
    };
    const openNib = async () => {
      await click('[data-bar=pen-kinds]'); await pause(80);
      await js(`document.querySelector('.float-menu [data-bar=pen-nib]').closest('.float-row').dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))`);
      await js(`document.querySelector('.float-menu [data-bar=pen-nib]').click()`); await pause(120);
    };
    const slide = (name, value) => js(`(()=>{const input=document.querySelector('.nib-control [data-nib=${name}]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(input,'${value}');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    try {
      await pause(1200);
      await click('[data-bar=pen-kinds]'); await pause(80);
      check(await js(`!document.querySelector('.float-menu [data-bar=pen-nib]')`), 'The Nib row is not there for the plain pen');
      await click('.float-menu [data-bar=pen-kind-fountain]'); await pause(120);
      await write(.25);
      const classic = (await sheets())[0].strokes.at(-1);
      check(classic.pressures?.length === classic.points.length, 'The fountain pen writes its pressures');
      await openNib();
      check(await js(`!!document.querySelector('.float-menu.sub .nib-control')&&document.querySelectorAll('.nib-control input[type=range]').length===7`), 'Nib opens beside the Fountain Pen with seven settings');
      check(await js(`[...document.querySelectorAll('.nib-control .nib-row')].every(row=>row.title.length>10)`), 'Every setting has a tooltip');
      check(await js(`document.querySelector('[data-bar=nib-reset]').disabled`), 'Reset is off for the classic nib');
      const before = await js(`document.querySelector('[data-bar=nib-preview]').innerHTML`);
      await slide('angle', 135); await slide('contrast', .9); await slide('entry', 0); await slide('flow', .9); await pause(120);
      check(await js(`document.querySelector('[data-bar=nib-preview]').innerHTML`) !== before, 'The preview follows the settings');
      check(await js(`document.querySelector('.nib-control [data-nib=angle]').nextElementSibling.textContent==='135°'`), 'Each setting shows its value');
      check(await js(`JSON.parse(localStorage.getItem('notemind.pen')).nib.angle===135`), 'The nib is remembered with the pen settings');
      for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await pause(250); await shot('nib-menu-' + theme); }
      nativeTheme.themeSource = 'system';
      await js(`document.dispatchEvent(new CustomEvent('notemind-menu-dismiss'))`); await pause(150);
      check(await js(`!document.querySelector('.float-menu')`), 'The menu closes');
      await write(.6);
      const all = (await sheets())[0].strokes, shaped = all.at(-1);
      check(JSON.stringify(all.at(-2)) === JSON.stringify(classic), 'A stroke already made is unchanged');
      check(shaped.pressures[0] > classic.pressures[0] * 2, 'No entry taper: the new stroke starts at full width (' + shaped.pressures[0] + ' against ' + classic.pressures[0] + ')');
      check(JSON.stringify(shaped.pressures) !== JSON.stringify(classic.pressures), 'The new stroke has the new nib');
      for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await pause(250); await shot('nib-strokes-' + theme); }
      nativeTheme.themeSource = 'system';
      await openNib();
      check(await js(`!document.querySelector('[data-bar=nib-reset]').disabled`), 'Reset is on for a changed nib');
      await click('[data-bar=nib-reset]'); await pause(80);
      check(await js(`!('nib' in JSON.parse(localStorage.getItem('notemind.pen')))`), 'Reset returns the classic nib');
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      try { fs.writeFileSync(path.join(root, 'failure.png'), (await w.webContents.capturePage()).toPNG()); } catch { /* none */ }
    }
    fs.writeFileSync('test-results/nib-app.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 120000).unref();
