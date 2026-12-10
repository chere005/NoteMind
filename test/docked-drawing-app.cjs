const { app, dialog, nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const format = require('../src/archive/notepad-format.cjs');
const { decodeAny } = require('./nm-test-helpers.cjs');
const graphics = require('../src/shared/graphics-pane.js');

const root = path.resolve('test-results', 'docked-drawing-' + Date.now());
fs.mkdirSync(root, { recursive: true });
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();

const noteFile = path.join(root, 'Docked.nm');
const otherFile = path.join(root, 'Other.nm');
const sharedFile = path.join(root, 'Shared drawing.nm');
const originalImage = 'assets/docked.svg';
const originalId = 'docked-drawing-fixture';
const sheetName = 'Docked fixture';
const firstColor = '#d32f2f';
const preview = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 220" width="400" height="220"><path d="M45 35L135 70" stroke="' + firstColor + '" stroke-width="3" fill="none"/></svg>';
const originalText = 'Before the drawing\n\n![Docked drawing](' + originalImage + ')\n\nAfter the drawing';
const seedStroke = { colorHex: firstColor, width: 8, points: [{ x: .1125, y: .1591 }, { x: .3375, y: .3182 }] };
fs.writeFileSync(noteFile, format.encode({
  id: originalId,
  text: originalText,
  assets: {
    [originalImage]: Buffer.from(preview).toString('base64'),
    [originalImage + '.json']: graphics.encodeBase64({ name: sheetName, aspect: 400 / 220, backdrop: null, strokes: [seedStroke] }),
  },
  meta: { graphicsPanes: { [originalImage]: { version: 1, inkOnly: true, docked: true } }, imageWidths: { [originalImage]: 400 } },
}));
const otherBytes = format.encode({ id: 'unrelated-note-fixture', text: '# Other note\n\nThis note stays as it is.', assets: {} });
fs.writeFileSync(otherFile, otherBytes);
const sharedText = `![First shared occurrence](${originalImage})\n\n![Second shared occurrence](${originalImage})`;
fs.writeFileSync(sharedFile, format.encode({
  ...format.decode(fs.readFileSync(noteFile)), id: 'shared-docked-fixture', text: sharedText,
}));

const report = { root, checks: [], pictures: [], unexpectedSaveDialogs: 0 };
dialog.showSaveDialog = async () => {
  report.unexpectedSaveDialogs += 1;
  return { canceled: true };
};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let started = false;

app.on('browser-window-created', (_, window) => {
  if (started) return;
  started = true;
  window.webContents.setBackgroundThrottling(false);
  window.webContents.once('did-finish-load', async () => {
    const JS = (fn, ...args) => window.webContents.executeJavaScript(
      '(' + fn.toString() + ')(' + args.map(arg => JSON.stringify(arg)).join(', ') + ')',
    );
    const check = (passed, name) => {
      if (!passed) throw Error(name);
      report.checks.push(name);
    };
    const until = async (name, read, timeout = 12000) => {
      const deadline = Date.now() + timeout;
      do {
        const value = await read();
        if (value) return value;
        await pause(70);
      } while (Date.now() < deadline);
      throw Error('Timed out waiting for ' + name);
    };
    const pane = '#rich .graphics-pane[data-graphics-pane]';
    const drawControl = pane + ' [data-draw-graphics]';
    const dockedSurface = pane + ' [data-docked-surface]';
    const surface = '#pane [data-tablet=surface]';
    const menu = '#pane .sheet-tabs [data-bar=pane-menu]';
    const updateItem = '.float-menu [data-bar=pane-save-original]';
    const cdp = window.webContents.debugger;
    const point = (selector, x, y) => JS((selector, x, y) => {
      const node = document.querySelector(selector);
      const rect = node?.getBoundingClientRect();
      if (!rect?.width || !rect.height) throw Error('Missing visible surface ' + selector);
      return { x: rect.left + rect.width * x, y: rect.top + rect.height * y };
    }, selector, x, y);
    const drag = async (selector, pointerType, from, to) => {
      const start = await point(selector, ...from);
      const end = await point(selector, ...to);
      await cdp.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...start, pointerType, button: 'none', buttons: 0 });
      await cdp.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, pointerType, button: 'left', buttons: 1, clickCount: 1, force: .6 });
      for (let step = 1; step <= 5; step++) {
        const fraction = step / 5;
        await cdp.sendCommand('Input.dispatchMouseEvent', {
          type: 'mouseMoved', pointerType, button: 'left', buttons: 1, force: .6,
          x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction,
        });
        await pause(25);
      }
      await cdp.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, pointerType, button: 'left', buttons: 0, clickCount: 1 });
    };
    const open = async file => {
      await JS(file => window.dispatchEvent(new CustomEvent('notemind-open-path', { detail: file })), file);
      await until('Notepad to open', () => JS(file => doc.path === file, file));
    };
    const click = selector => JS(selector => {
      const button = document.querySelector(selector);
      if (!button || button.disabled) throw Error('Missing enabled control ' + selector);
      button.click();
    }, selector);
    const archiveCell = async file => {
      const document = await decodeAny(fs.readFileSync(file));   // version 1 or 2: saving converts a version 1 file
      const images = [...document.text.matchAll(/!\[[^\]]*\]\((assets\/[^)]+)\)/g)].map(match => match[1]);
      if (images.length !== 1) return { document, images };
      const [name] = images;
      const sheet = document.assets[name + '.json'] ? graphics.decodeBase64(document.assets[name + '.json']) : null;
      return { document, images, name, sheet };
    };
    // An open version 2 Notepad autosaves into its working copy and writes the file 30 s after the last change
    // (docs/NM-FORMAT-v2.md 7.3); `save` asks for the explicit Save that writes it now, as a person would.
    let lastSave = 0;
    const savedInk = (count, { save = false } = {}) => until(count + ' strokes in the saved Notepad', async () => {
      const cell = await archiveCell(noteFile);
      if (cell.sheet?.strokes.length === count) return cell;
      if (save && Date.now() - lastSave > 1000) { lastSave = Date.now(); await JS(() => window.NoteMindNotes.saveActive()); }
      return null;
    });
    const sheetInk = count => until(count + ' strokes on the Wacom sheet', () => JS(async count => {
      const sheets = await window.notemind.loadSheets();
      const active = sheets?.at(-1);
      return active?.strokes?.length === count;
    }, count));
    const slopeSign = stroke => Math.sign(stroke.points.at(-1).y - stroke.points[0].y);
    const preserved = cell => cell.document.id === originalId && cell.images.length === 1 &&
      cell.document.text === originalText.replace(originalImage, cell.name) &&
      cell.document.meta.graphicsPanes[cell.name]?.docked === true &&
      cell.document.meta.graphicsPanes[cell.name]?.inkOnly === true &&
      cell.document.meta.imageWidths[cell.name] === 400 &&
      cell.sheet.strokes[0].colorHex.toLowerCase() === firstColor &&
      slopeSign(cell.sheet.strokes[1]) === 1 && slopeSign(cell.sheet.strokes[2]) === -1 &&
      cell.sheet.strokes.every(stroke => stroke.points.length >= 2);
    const capture = async label => {
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        await until(theme + ' appearance', () => JS(theme => matchMedia('(prefers-color-scheme: ' + theme + ')').matches, theme));
        await pause(120);
        const file = path.join(root, label + '-' + theme + '.png');
        fs.writeFileSync(file, (await window.webContents.capturePage()).toPNG());
        report.pictures.push(file);
      }
      nativeTheme.themeSource = 'system';
    };

    try {
      window.setContentSize(1440, 900);
      window.webContents.focus();
      cdp.attach('1.3');
      await until('the editor to finish startup', () => JS(() => window.NoteMindNotes?.ready));
      await JS(() => {
        window.fixtureAlerts = [];
        window.alert = message => window.fixtureAlerts.push(String(message));
        window.fixturePointers = [];
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
          window.addEventListener(type, event => {
            if (!(event.target instanceof Element) || !event.target.closest('#rich,#pane')) return;
            window.fixturePointers.push([event.type, event.pointerType, event.buttons, event.target.tagName,
              event.target.getAttribute('data-tablet') || event.target.className]);
            if (window.fixturePointers.length > 24) window.fixturePointers.shift();
          }, true);
        }
        if (!$('pane').hidden) $('paneToggle').click();
      });
      await open(noteFile);
      await until('the embedded image to decode', () => JS(selector => {
        const image = document.querySelector(selector + ' img');
        return image?.complete && image.naturalWidth > 0;
      }, pane));
      const before = await JS(selector => ({
        count: document.querySelectorAll(selector).length,
        docked: !document.querySelector(selector)?.classList.contains('floating-graphics'),
        paneHidden: $('pane').hidden,
      }), pane);
      check(before.count === 1 && before.docked && before.paneHidden, 'the saved drawing opens as one docked cell with the capture pane hidden');

      await drag(pane + ' img', 'pen', [.42, .55], [.74, .66]);
      await until('the first direct stroke to update the cell', () => JS(async selector => {
        const image = document.querySelector(selector + ' img');
        if (!image?.getClientRects().length) return false;
        const name = image.dataset.asset + '.json';
        const sidecar = doc.assets[name];
        if (!sidecar) return false;
        const strokes = typeof sidecar === 'string'
          ? NoteMindGraphics.decodeBase64(sidecar).strokes
          : await NoteMindDocumentSync.withAssetBytes(doc.assets, name, {}, bytes => NoteMindGraphics.decode(bytes).strokes);
        return strokes.length === 2;
      }, pane));
      await drag(pane + ' img', 'pen', [.38, .78], [.58, .53]);
      const direct = await savedInk(3);
      check(preserved(direct) && direct.document.assets[direct.name] !== Buffer.from(preview).toString('base64'),
        'two consecutive pen strokes update the cell preview and sidecar in the same saved Notepad');
      check(await JS(selector => document.querySelectorAll(selector).length === 1 && $('pane').hidden, pane),
        'drawing in the cell leaves the capture pane hidden and adds no cell');

      const waitForDrawingMode = active => until(active ? 'Draw Here to open the docked surface' : 'Done Drawing to return to the preview', () =>
        JS((control, target, active) => {
          const button = document.querySelector(control);
          const surface = document.querySelector(target);
          return button?.textContent === (active ? 'Done Drawing' : 'Draw Here') && $('pane').hidden &&
            (active ? surface?.getBoundingClientRect().width > 0 : !surface);
        }, drawControl, dockedSurface, active));
      await click(drawControl);
      await waitForDrawingMode(false);
      await click(drawControl);
      await waitForDrawingMode(true);
      check(true, 'Draw Here opens the docked mouse surface with the capture pane hidden');
      await drag(dockedSurface, 'mouse', [.25, .45], [.71, .59]);
      await click(drawControl);
      await waitForDrawingMode(false);
      const mouseDrawing = await savedInk(4, { save: true });
      check(preserved(mouseDrawing) && slopeSign(mouseDrawing.sheet.strokes[3]) === 1 &&
        mouseDrawing.document.assets[mouseDrawing.name] !== direct.document.assets[direct.name],
        'Done Drawing closes the mouse surface and keeps its new stroke in the same docked cell');
      await capture('docked-direct');

      await click(pane + ' [data-edit-graphics]');
      await until('the Wacom editing surface to open', () => JS(selector => {
        const node = document.querySelector(selector);
        return !$('pane').hidden && node?.getBoundingClientRect().width > 0;
      }, surface));
      await until('the originating drawing sheet to be selected', () => JS(name =>
        document.querySelector('#pane [role=tab][aria-selected=true] .name')?.textContent === name, sheetName));
      await sheetInk(4);
      check(true, 'Edit in Wacom opens the same drawing with the original, both pen strokes and the mouse stroke');
      await drag(surface, 'mouse', [.25, .58], [.39, .75]);
      await sheetInk(5);
      await JS(selector => document.querySelector(selector).focus(), surface);
      window.webContents.send('menu:command', 'save');
      const normalSave = await savedInk(5);
      check(preserved(normalSave) && normalSave.document.assets[normalSave.name] !== mouseDrawing.document.assets[mouseDrawing.name],
        'the normal Wacom Save updates the original docked preview and strokes without adding a cell');
      check(report.unexpectedSaveDialogs === 0, 'normal Save in a linked Wacom sheet does not open Save As');

      await open(otherFile);
      await drag(surface, 'mouse', [.54, .62], [.68, .78]);
      await sheetInk(6);
      await click(menu);
      await until('the Save to Original menu item', () => JS(selector => !!document.querySelector(selector), updateItem));
      await click(updateItem);
      const explicitSave = await savedInk(6);
      check(preserved(explicitSave) && explicitSave.document.assets[explicitSave.name] !== normalSave.document.assets[normalSave.name] &&
        fs.readFileSync(otherFile).equals(otherBytes) && await JS(file => doc.path === file, otherFile),
        'Save to Original updates the same cell even with another Notepad active');

      await until('the original tab to accept the save receipt', () => JS(file => {
        const owner = tabs.find(tab => tab.doc.path === file);
        return owner && !owner.dirty && !owner.saveError;
      }, noteFile));
      await JS(file => {
        const control = [...$('documentTabs').querySelectorAll('[role=tab]')].find(tab => tab.title === file);
        if (!control) throw Error('The original Notepad tab is missing.');
        control.click();
      }, noteFile);
      await until('the original Notepad tab to activate', () => JS(file => doc.path === file, noteFile));
      check(await JS((selector, name) => document.querySelectorAll(selector).length === 1 &&
        document.querySelector(selector + ' img')?.dataset.asset === name, pane, explicitSave.name),
        'the original Notepad displays its single updated cell after both Wacom saves');
      check(await JS(() => window.fixtureAlerts.length === 0), 'drawing and saving show no error dialog');
      await capture('docked-wacom');

      await open(sharedFile);
      await JS(() => { if (!$('pane').hidden) $('paneToggle').click(); });
      const second = pane + ' img[alt="Second shared occurrence"]';
      await until('both shared previews to decode', () => JS(selector => {
        const images = [...document.querySelectorAll(selector + ' img')];
        return images.length === 2 && images.every(image => image.complete && image.naturalWidth > 0);
      }, pane));
      await JS(selector => document.querySelector(selector).scrollIntoView({block:'nearest'}), second);
      await drag(second, 'pen', [.39, .42], [.72, .64]);
      const sharedName = await until('both shared previews to refresh together', () => JS((selector, original) => {
        const names = [...document.querySelectorAll(selector + ' img')].map(image => image.dataset.asset);
        return names.length === 2 && names[0] && names[0] !== original && names[0] === names[1] && names[0];
      }, pane, originalImage));
      check(await JS(selector => {
        const cells = [...document.querySelectorAll(selector)];
        return !cells[0]?.querySelector('[data-docked-surface]') &&
          !!cells[1]?.querySelector('[data-docked-surface]') && $('pane').hidden;
      }, pane), 'shared preview refresh keeps the direct drawing surface on the second occurrence');
      await until('the updated shared drawing to reach disk', async () => {
        const shared = await decodeAny(fs.readFileSync(sharedFile));
        const sidecar = shared.assets[sharedName + '.json'];
        return shared.text === sharedText.replaceAll(originalImage, sharedName) &&
          !!sidecar && graphics.decodeBase64(sidecar).strokes.length === 2;
      });
      check(true, 'both shared occurrences save the same updated drawing and sidecar');
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      report.state = await JS(() => ({
        status: $('status').textContent,
        captureStatus: document.querySelector('#pane .tablet-footer')?.textContent,
        sheet: document.querySelector('#pane [role=tab][aria-selected=true] .name')?.textContent,
        paneHidden: $('pane').hidden,
        alerts: window.fixtureAlerts,
        notes: tabs.map(tab => ({title: tab.doc.title, dirty: tab.dirty, active: tab === activeTab, saveError: tab.saveError})),
        pointers: window.fixturePointers,
        docked: [...document.querySelectorAll('#rich [data-docked-drawing]')].map(pane => ({
          preview: pane.dataset.graphicsPane,
          surface: pane.querySelector('[data-docked-surface]')?.getBoundingClientRect().toJSON(),
        })),
      })).catch(() => null);
      fs.writeFileSync(path.join(root, 'failed.png'), (await window.webContents.capturePage()).toPNG());
    }
    fs.writeFileSync('test-results/docked-drawing-app.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});

require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 75000).unref();
