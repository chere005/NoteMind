// Run with test/hidden-runner.cjs to compare the two live tab rows without showing a window.
const { app, nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const format = require('../src/archive/notepad-format.cjs');

const root = path.resolve('test-results', 'drawing-sheet-tabs-' + Date.now());
fs.mkdirSync(root, { recursive: true });
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();

const longTitle = 'North hall field drawings, revised dimensions and electrical notes for the next inspection';
const titles = ['Field notes', longTitle];
const files = titles.map(title => {
  const file = path.join(root, title + '.nm');
  fs.writeFileSync(file, format.encode({ text: 'Dimensions recorded for the next inspection.', assets: {} }));
  return file;
});
const report = { root, checks: [], shots: [] };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let started = false;

app.on('browser-window-created', (_, window) => {
  if (started) return;
  started = true;
  window.webContents.setBackgroundThrottling(false);
  window.webContents.once('did-finish-load', async () => {
    const js = async (fn, ...args) => {
      const source = '(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')';
      const result = await window.webContents.executeJavaScript(
        '(async()=>{try{return {value:await ' + source + '}}catch(error){return {error:error.stack}}})()',
      );
      if (result.error) throw Error(result.error);
      return result.value;
    };
    const until = async (name, test) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await test()) return;
        await pause(40);
      }
      throw Error('Timed out waiting for ' + name);
    };
    const check = (value, label) => {
      if (!value) throw Error(label);
      report.checks.push(label);
    };
    const drawingRow = '.sheet-tabs[data-sheets=drawing]';
    const drawingTabs = drawingRow + ' .sheet-scroll>.sheet-tab';
    const activeTitle = () => js(selector => document.querySelector(selector + '.on .name')?.textContent, drawingTabs);
    const key = code => {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: code });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: code });
    };
    const cdp = window.webContents.debugger;
    const middleClick = async selector => {
      await js(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
      const point = await js(selector => {
        const label = document.querySelector(selector);
        label.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        const rect = label.getBoundingClientRect();
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        if (document.elementFromPoint(x, y) !== label) throw Error('Drawing tab label is not visible');
        return { x, y };
      }, selector);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await cdp.sendCommand('Input.dispatchMouseEvent', { type, ...point, button: 'middle', clickCount: 1 });
      }
    };
    try {
      window.setContentSize(1440, 900);
      window.webContents.focus();
      cdp.attach('1.3');
      await until('startup', () => js(() => window.NoteMindNotes?.ready));
      await js(() => window.dispatchEvent(new CustomEvent('notemind-command', { detail: 'source:tablet' })));
      await until('drawing tabs', () => js(selector => !!document.querySelector(selector)?.getClientRects().length, drawingTabs));
      for (const file of files) {
        await js(file => window.dispatchEvent(new CustomEvent('notemind-open-path', { detail: file })), file);
        await until('the fixture Notepad to open', () => js(file => doc.path === file, file));
      }
      await js(selector => document.querySelector(selector + ' .sheet-add').click(), drawingRow);
      await until('the new sheet', async () => await activeTitle() === 'Sheet 2');
      await js(selector => document.querySelector(selector + '.on').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })), drawingTabs);
      await until('the rename field to gain focus', () => js(() => document.activeElement.matches('.name-field')));
      await cdp.sendCommand('Input.insertText', { text: longTitle });
      key('Enter');
      await until('the sheet title to be saved', async () => await activeTitle() === longTitle);
      check(true, 'A long drawing tab title still saves through inline rename');

      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        await until(theme + ' appearance', () => js(theme => matchMedia('(prefers-color-scheme: ' + theme + ')').matches, theme));
        await pause(100);
        const look = await js(row => {
          const noteRow = document.querySelector('.tabs-row'), sheetRow = document.querySelector(row);
          const note = noteRow.querySelector('.document-tab.selected'), sheet = sheetRow.querySelector('.sheet-scroll>.sheet-tab.on');
          const face = (tab, closeSelector) => {
            const name = tab.querySelector('.name'), button = tab.querySelector(closeSelector), style = getComputedStyle(tab);
            const close = getComputedStyle(button), label = getComputedStyle(name);
            return {
              fill: style.backgroundColor, text: style.color, corner: style.borderRadius, height: tab.offsetHeight,
              label: [label.fontSize, label.fontWeight],
              close: [close.width, close.height, close.opacity, close.color, close.borderRadius],
              truncated: label.textOverflow === 'ellipsis' && name.scrollWidth > name.clientWidth,
            };
          };
          const noteBack = noteRow.querySelector('.document-tab:not(.selected)');
          const sheetBack = sheetRow.querySelector('.sheet-scroll>.sheet-tab:not(.on)');
          const readBack = (tab, close) => [getComputedStyle(tab).color, getComputedStyle(tab).boxShadow, getComputedStyle(tab.querySelector(close)).opacity];
          return {
            note: face(note, '.close-tab'), sheet: face(sheet, '.sheet-close'),
            noteRow: getComputedStyle(noteRow).backgroundColor, sheetRow: getComputedStyle(sheetRow).backgroundColor,
            noteBack: readBack(noteBack, '.close-tab'), sheetBack: readBack(sheetBack, '.sheet-close'),
          };
        }, drawingRow);
        check(JSON.stringify(look.note) === JSON.stringify(look.sheet) && look.sheet.truncated &&
          look.noteRow === look.sheetRow && JSON.stringify(look.noteBack) === JSON.stringify(look.sheetBack),
        'The ' + theme + ' sheet tabs match Notepad height, colors, corners, labels, close buttons and clipping: ' + JSON.stringify(look));
        const image = await window.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 72 });
        const file = path.join(root, theme + '.png');
        fs.writeFileSync(file, image.toPNG());
        report.shots.push(file);
      }
      nativeTheme.themeSource = 'system';

      await js(selector => document.querySelector(selector + '.on').focus(), drawingTabs);
      key('Left');
      await until('keyboard selection of the first sheet', async () => await activeTitle() === 'Sheet 1');
      key('Right');
      await until('keyboard selection of the renamed sheet', async () => await activeTitle() === longTitle);
      check(true, 'Arrow keys still move focus and selection between drawing tabs');
      await js(selector => {
        const [first, second] = document.querySelectorAll(selector);
        const dataTransfer = new DataTransfer();
        second.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
        first.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
      }, drawingTabs);
      await until('the reordered tabs', () => js((selector, title) => document.querySelector(selector + ' .name')?.textContent === title, drawingTabs, longTitle));
      check(await activeTitle() === longTitle, 'Reordering a drawing tab keeps the selected sheet active');
      await middleClick(drawingTabs + ':not(.on) .name');
      await until('the background sheet to close', () => js(selector => document.querySelectorAll(selector).length === 1, drawingTabs));
      check(await activeTitle() === longTitle, 'Middle-click closes only the background drawing');
      await middleClick(drawingTabs + '.on .name');
      await until('a fresh sheet after closing the last drawing', async () => await activeTitle() === 'Sheet 1');
      check(await js(selector => document.querySelectorAll(selector).length === 1, drawingTabs),
        'Middle-click closes the last named drawing and leaves a blank sheet');
      await js(row => {
        for (let i = 0; i < 12; i++) document.querySelector(row + ' .sheet-add').click();
      }, drawingRow);
      await until('the last tab in a scrolling row', async () => await activeTitle() === 'Sheet 13');
      check(await js(row => {
        const strip = document.querySelector(row + ' .sheet-scroll');
        return strip.scrollWidth > strip.clientWidth;
      }, drawingRow), 'Drawing tabs overflow the available width');
      await middleClick(drawingTabs + '.on .name');
      await until('the active sheet in a scrolling row to close', () => js(selector => document.querySelectorAll(selector).length === 12, drawingTabs));
      check(await activeTitle() !== 'Sheet 13', 'Middle-click closes the active drawing in a scrolling row');
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      fs.writeFileSync(path.join(root, 'failed.png'), (await window.webContents.capturePage()).toPNG());
    }
    fs.writeFileSync('test-results/drawing-sheet-tabs.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});

require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 45000).unref();
