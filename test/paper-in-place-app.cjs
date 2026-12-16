const {app, dialog, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const format = require('../src/archive/notepad-format.cjs');
const {decodeAny} = require('./nm-test-helpers.cjs');

const root = require('./helpers/fixture-root.cjs').fixtureRoot('paper-in-place');
fs.mkdirSync(root, {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();

const file = path.join(root, 'Field notebook.nm');
const original = 'assets/field-scan.png';
const width = 160;
const note = [
  '# Field notebook', 'Reference scan for comparison.', `![Reference scan](${original})`,
  'Observations transcribed from the second scan.', `![Working scan](${original})`,
  'Measurements and accompanying notes go here.',
].join('\n\n');
const report = {root, checks: [], consoleErrors: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let saveDialogs = 0;
dialog.showSaveDialog = async () => { saveDialogs++; return {canceled: true}; };

function scanFixture() {
  const canvas = document.createElement('canvas');
  canvas.width = 180; canvas.height = 120;
  const context = canvas.getContext('2d'), image = context.createImageData(canvas.width, canvas.height);
  for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
    const at = (y * canvas.width + x) * 4, base = 229 + Math.floor(x / 60) + Math.floor(y / 40);
    image.data.set([base + 12, base + 5, base - 10, 255], at);
  }
  const stroke = (left, right, top, bottom, strength) => {
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
      const at = (y * canvas.width + x) * 4;
      for (let channel = 0; channel < 3; channel++) image.data[at + channel] -= strength;
    }
  };
  stroke(32, 36, 24, 86, 105);
  stroke(55, 58, 24, 86, 43);
  stroke(132, 135, 27, 83, 18);
  stroke(96, 97, 17, 18, 210);
  context.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png').split(',')[1];
}

function sample(image) {
  const canvas = document.createElement('canvas');
  canvas.width = 180; canvas.height = 120;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixel = (x, y) => [...context.getImageData(x, y, 1, 1).data];
  return {paper: pixel(10, 10), ink: pixel(33, 50), pencil: pixel(56, 50), faint: pixel(133, 50), speck: pixel(96, 17)};
}

app.once('browser-window-created', (_, window) => {
  window.webContents.setBackgroundThrottling(false);
  window.webContents.on('console-message', (_event, details) => {
    if (details?.level === 'error') report.consoleErrors.push(details.message);
  });
  window.webContents.once('did-finish-load', async () => {
    const js = source => window.webContents.executeJavaScript(source);
    const call = (code, ...args) => js(`(${code})(${args.map(arg => JSON.stringify(arg)).join(', ')})`);
    const check = (value, label) => { if (!value) throw Error(label); report.checks.push(label); };
    const until = async (label, read) => {
      const end = Date.now() + 7000;
      while (Date.now() < end) {
        const result = await read();
        if (result) return result;
        await pause(50);
      }
      throw Error('Timed out waiting for ' + label);
    };
    const screenshot = async name => fs.writeFileSync(path.join(root, name + '.png'), (await window.webContents.capturePage()).toPNG());
    const wanted = '#rich img[alt="Working scan"]';
    const settings = '[data-paper-cleanup]';
    const preview = '[data-cleanup-preview]';
    const assetName = () => js(`document.querySelector(${JSON.stringify(wanted)})?.dataset.asset`);
    const archive = () => decodeAny(fs.readFileSync(file));   // version 1 or 2: saving converts a version 1 file
    const openSettings = () => js(`!!document.querySelector(${JSON.stringify(settings)})?.closest('dialog')?.open`);
    const focusImage = () => call(selector => {
      const image = document.querySelector(selector);
      image.scrollIntoView({block: 'center'});
      const rect = image.getBoundingClientRect();
      image.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, button: 2,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2}));
    }, wanted);
    const menuItem = label => `.float-menu [data-menu-label="${label}"]`;
    const click = (selector) => call(selector => {
      const button = document.querySelector(selector);
      if (!button || button.disabled) throw Error('Missing enabled control: ' + selector);
      button.click();
    }, selector);
    const choose = async label => {
      await focusImage();
      await until(label, () => call(selector => !!document.querySelector(selector), menuItem(label)));
      await click(menuItem(label));
    };
    const picState = () => call(() => [...rich.querySelectorAll('img[data-asset]')].map(image => {
      let block = image;
      while (block.parentElement !== rich) block = block.parentElement;
      const rect = image.getBoundingClientRect();
      return {asset: image.dataset.asset, alt: image.alt, block: [...rich.children].indexOf(block),
        width: Math.round(rect.width), height: Math.round(rect.height), docked: !!image.closest('.graphics-pane:not(.floating-graphics)')};
    }));
    const pixels = selector => js(`(()=>{
      const image=document.querySelector(${JSON.stringify(selector)});
      return image?.complete&&image.naturalWidth?(${sample})(image):null;
    })()`);
    const slider = (name, value) => call((name, value) => {
      const input = document.querySelector(`dialog[open] input[name="${name}"]`);
      if (!input) throw Error('Missing cleanup setting: ' + name);
      input.value = String(value);
      input.dispatchEvent(new Event('input', {bubbles: true}));
      input.dispatchEvent(new Event('change', {bubbles: true}));
    }, name, value);
    const choosePaper = value => call(value => {
      const select = document.querySelector('dialog[open] select[name=paperColour]');
      select.value = value;
      select.dispatchEvent(new Event('change', {bubbles: true}));
    }, value);
    const cream = [247, 240, 220, 255], dark = [30, 32, 37, 255];
    const samePixels = (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected);
    const paperWhite = rgba => rgba.every(channel => channel === 255);
    const defaultPixels = state => state && paperWhite(state.paper) && paperWhite(state.faint) && paperWhite(state.speck) &&
      state.ink.every((channel, index) => index === 3 ? channel === 255 : channel >= 25 && channel <= 32) && state.pencil[0] < 245;
    const paneState = () => js(`({hidden:document.getElementById('pane').hidden,sheets:[...document.querySelectorAll('.sheet-tab')].map(tab=>tab.textContent),tabs:tabs.length,tabletEdits:window.fixtureTabletEdits})`);
    const save = () => js('window.NoteMindNotes.saveActive()');
    const reload = () => call(file => window.NoteMindNotes.reloadFromDisk(activeTab, file), file);
    const undo = () => js(`rich.focus();window.dispatchEvent(new CustomEvent('notemind-command',{detail:'undoText'}))`);
    try {
      await until('editor startup', () => js('window.NoteMindNotes?.ready'));
      const originalPng = await call(scanFixture);
      fs.writeFileSync(file, format.encode({id: 'paper-cleanup-fixture', text: note, assets: {[original]: originalPng},
        meta: {imageWidths: {[original]: width}, graphicsPanes: {[original]: {version: 1, docked: true}}}}));
      const initialBytes = fs.readFileSync(file);
      await call(async file => addTab(await window.notemind.openPath(file)), file);
      await until('both original scans', async () => (await picState()).length === 2 && await pixels(wanted));
      await call(() => {
        window.fixtureTabletEdits = 0;
        window.addEventListener('tablet-edit-image', () => { window.fixtureTabletEdits++; });
        if (!document.getElementById('pane').hidden) document.getElementById('paneToggle').click();
      });
      const before = await picState(), panes = await paneState();
      check(before.every(image => image.asset === original && image.width === width && image.docked), 'the fixture opens two docked occurrences of one scan at the saved width');
      check(panes.hidden && panes.tabletEdits === 0, 'the drawing pane starts closed for the in-place actions');
      const samePlacement = (state, name) => JSON.stringify(state) === JSON.stringify([before[0], {...before[1], asset: name}]);
      const expectedText = name => note.replace(`![Working scan](${original})`, `![Working scan](${name})`);

      nativeTheme.themeSource = 'light';
      await focusImage();
      await until('image menu', () => call(selector => !!document.querySelector(selector), menuItem('Clean Up Paper in Place')));
      check(await call(selectors => selectors.every(selector => document.querySelector(selector)),
        ['Clean Up Paper in Place', 'Adjust Paper Cleanup…', 'Clean up paper for Tablet…'].map(menuItem)), 'the image menu offers in-place, adjustable and Tablet cleanup');
      await screenshot('paper-menu-light');
      await click(menuItem('Adjust Paper Cleanup…'));
      await until('the cleanup controls', openSettings);
      check(await js(`document.querySelector('dialog[open] [name=backgroundCleanup]').value==='38'&&
        document.querySelector('dialog[open] [name=textLightness]').value==='12'&&
        document.querySelector('dialog[open] [name=highlightPickup]').value==='66'`), 'the sliders start at the Myst cleanup settings');
      check(await call(() => {
        const select = document.querySelector('dialog[open] select[name=paperColour]');
        return select.value === 'white' && [...select.options].map(option => option.value).join(',') === 'white,cream,dark';
      }), 'cleanup offers the tablet paper palette and initially selects White');
      const moderate = await until('the default preview pixels', async () => {
        const state = await pixels(preview);
        return defaultPixels(state) && state;
      });
      await screenshot('paper-settings-light');
      nativeTheme.themeSource = 'dark';
      await until('dark cleanup appearance', () => js(`matchMedia('(prefers-color-scheme: dark)').matches`));
      await screenshot('paper-settings-dark');
      await choosePaper('dark');
      await until('Dark paper with readable light ink', async () => {
        const state = await pixels(preview);
        return state && samePixels(state.paper, dark) && state.ink.every((channel, index) => index === 3 ? channel === 255 : channel >= 220 && channel <= 228);
      });
      check(await js(`document.querySelector('dialog[open] input[name=textLightness]').value==='88'`), 'Dark paper reflects the Myst default to 88% text lightness');
      await screenshot('paper-settings-dark-paper');
      await choosePaper('white');
      await until('White paper and its original ink settings', async () => samePixels(await pixels(preview), moderate));
      check(await js(`document.querySelector('dialog[open] input[name=textLightness]').value==='12'`), 'returning to White restores 12% text lightness');
      await slider('backgroundCleanup', 0);
      const lightPass = await until('the faint stroke to appear at lower cleanup', async () => {
        const state = await pixels(preview);
        return state && state.faint[0] < 245 && state;
      });
      check(JSON.stringify(lightPass.ink) === JSON.stringify(moderate.ink), 'background cleanup changes which strokes remain while keeping dark ink RGB');
      await slider('backgroundCleanup', 100);
      const strongPass = await until('stronger cleanup to remove the pencil mark', async () => {
        const state = await pixels(preview);
        return state && paperWhite(state.pencil) && paperWhite(state.faint) && state;
      });
      check(JSON.stringify(strongPass.ink) === JSON.stringify(moderate.ink), 'stronger cleanup preserves the retained dark ink');
      await slider('textLightness', 70);
      await until('the retained ink to lighten independently', async () => {
        const state = await pixels(preview);
        return state && state.ink.slice(0, 3).every(channel => channel >= 175 && channel <= 181) &&
          paperWhite(state.paper) && paperWhite(state.pencil) && paperWhite(state.faint);
      });
      await click('[data-cleanup-cancel]');
      await until('Cancel to close the cleanup dialog', async () => !await openSettings());
      check(samePlacement(await picState(), original) && await js('currentText()') === note && fs.readFileSync(file).equals(initialBytes), 'Cancel leaves both pictures and the saved note unchanged');
      await choose('Adjust Paper Cleanup…');
      await until('the cleanup dialog to reopen', openSettings);
      window.webContents.sendInputEvent({type: 'keyDown', keyCode: 'Escape'});
      window.webContents.sendInputEvent({type: 'keyUp', keyCode: 'Escape'});
      await until('Escape to close the cleanup dialog', async () => !await openSettings());
      check(samePlacement(await picState(), original) && fs.readFileSync(file).equals(initialBytes), 'Escape dismisses the cleanup without applying it');

      await choose('Clean Up Paper in Place');
      const quick = await until('quick cleanup to replace the clicked scan', async () => {
        const name = await assetName();
        return name && name !== original && name;
      });
      await until('one-click cleanup to match the default preview', async () => JSON.stringify(await pixels(wanted)) === JSON.stringify(moderate));
      check(!await openSettings() && samePlacement(await picState(), quick) && await js('currentText()') === expectedText(quick), 'quick cleanup replaces only the clicked occurrence in its existing position and size');
      check(await save() && (await archive()).text === expectedText(quick) && (await archive()).assets[original] === originalPng && !!(await archive()).assets[quick], 'saving the quick cleanup retains the duplicate and stores the cleaned image');
      const firstCleanup = (await archive()).assets[quick];
      await choose('Clean Up Paper in Place');
      const cleanedAgain = await until('cleanup to replace the first cleaned asset', async () => {
        const name = await assetName();
        return name && name !== quick && name !== original && name;
      });
      check(await save() && (await archive()).text === expectedText(cleanedAgain) && (await archive()).assets[original] === originalPng &&
        (await archive()).assets[cleanedAgain] && !(await archive()).assets[quick], 'a second cleanup removes the unreferenced intermediate asset and retains the original duplicate');
      await undo();
      await until('Undo to restore the first cleaned image', async () => await assetName() === quick);
      check(await save() && (await archive()).assets[quick] === firstCleanup && !(await archive()).assets[cleanedAgain], 'one Undo restores the retired cleaned asset and its exact bytes');
      await undo();
      await until('Undo to restore the original image', async () => await assetName() === original);
      check(await save() && (await archive()).text === note && (await archive()).assets[original] === originalPng && !(await archive()).assets[quick], 'another Undo restores and saves the original scan pixels and position');
      check(await reload() && samePlacement(await picState(), original), 'reloading after Undo shows the two originals');

      await choose('Adjust Paper Cleanup…');
      await until('adjustment dialog to reopen', openSettings);
      nativeTheme.themeSource = 'light';
      await until('light cleanup appearance', () => js(`!matchMedia('(prefers-color-scheme: dark)').matches`));
      await choosePaper('cream');
      await slider('backgroundCleanup', 100);
      await slider('textLightness', 70);
      const adjustedPixels = await until('the Cream adjustment preview', async () => {
        const state = await pixels(preview);
        return state && state.ink[0] >= 175 && state.ink[0] <= 181 && samePixels(state.paper, cream) && samePixels(state.pencil, cream) && state;
      });
      await screenshot('paper-settings-cream-paper');
      await click('[data-cleanup-apply]');
      const adjusted = await until('Apply to replace the scan and close the dialog', async () => {
        const name = await assetName();
        return name && name !== original && !await openSettings() && name;
      });
      check(await save() && (await archive()).text === expectedText(adjusted) && (await archive()).meta.imageWidths[adjusted] === width &&
        (await archive()).assets[original] === originalPng && !!(await archive()).assets[adjusted], 'Apply writes just the adjusted occurrence with its existing display size');
      check(await reload(), 'the adjusted note reopens from its saved archive');
      const reopenedPixels = await until('the reloaded adjusted image to decode', () => pixels(wanted));
      check(samePlacement(await picState(), adjusted) && samePixels(reopenedPixels, adjustedPixels), 'the saved and reloaded Cream image matches the preview');
      check(JSON.stringify(await paneState()) === JSON.stringify(panes) && saveDialogs === 0, 'in-place cleanup leaves the drawing pane and sheets unchanged and uses the existing Notepad file');
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      await screenshot('failure').catch(() => {});
    }
    fs.writeFileSync(path.resolve('test-results', 'paper-in-place-app.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 50000).unref();
