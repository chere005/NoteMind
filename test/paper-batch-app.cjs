const {app, Menu, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const format = require('../src/archive/notepad-format.cjs');
const {decodeAny} = require('./nm-test-helpers.cjs');

const root = require('./helpers/fixture-root.cjs').fixtureRoot('paper-batch');
const data = path.join(root, 'data');
fs.mkdirSync(data, {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const file = path.join(root, 'Field notebook with working scans and original references.nm');
const red = {asset: 'assets/north-scan.png', alt: 'North transect observations in red pencil', width: 305};
const blue = {asset: 'assets/south-scan.png', alt: 'South transect measurements in blue ink', width: 285};
const reference = {...red, alt: 'Original north transect scan retained for comparison'};
const pages = [red, blue];
const pictures = [reference, ...pages];
const link = (picture, asset = picture.asset) => `![${picture.alt}](${asset})`;
const note = [
  '# Field notebook with original measurements and working transcriptions',
  'The team met at the access gate before sunrise. Keep the photo of the original notebook below for comparison with the working transcription and subsequent corrections.',
  link(reference), '## Conditions and sampling notes',
  'Rain stopped around midnight. Standing water remained on the lower trail and a shallow stream crossed the approach to the second marker. We moved both stakes to slightly higher ground so they would remain visible.',
  'The north-facing slope held more leaf litter than the south-facing slope. Samples from the wet hollow looked darker than the samples collected near the ridge. Record the soil texture before comparing the measurements.',
  '## Scans for the working transcription',
  'The marks below identify the repeat measurements. Keep the red and blue annotations distinct when cleaning the paper.',
  link(red), link(blue),
  '## Follow-up observations',
  'Verify the time on the handheld meter and compare it with the field recording before copying the measurements into the shared log.',
].join('\n\n');
const report = {root, checks: [], consoleErrors: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function scanFixture(north) {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 290;
  const context = canvas.getContext('2d');
  const background = context.createLinearGradient(0, 0, 480, 290);
  background.addColorStop(0, north ? '#ebd9b6' : '#d2dce3');
  background.addColorStop(1, north ? '#faefdb' : '#f0f3e9');
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = north ? '#962e37' : '#21477e';
  context.fillStyle = context.strokeStyle;
  context.lineWidth = 3;
  context.font = 'italic 27px Georgia';
  context.fillText(north ? 'North transect' : 'South transect', 50, 55);
  context.beginPath();
  context.moveTo(48, 75);
  context.lineTo(270, 76);
  context.lineTo(314, 72);
  context.stroke();
  context.fillText(north ? '7:25  •  wet hollow' : '8:10  •  near the ridge', 74, 124);
  context.fillText(north ? '12 cm at stake B' : '8 cm at stake C', 78, 179);
  context.fillText(north ? 'Repeat at noon' : 'Compare after drying', 65, 237);
  context.fillStyle = north ? '#f38e94' : '#84b8f6';
  context.fillRect(47, 102, 8, 99);
  context.fillStyle = '#323232';
  context.fillRect(66, 128, 3, 65);
  const paper = context.getImageData(90, 150, 1, 1).data;
  context.fillStyle = `rgb(${[...paper.slice(0, 3)].map(channel => Math.round(channel * 0.80)).join(',')})`;
  context.fillRect(89, 139, 3, 19);
  return canvas.toDataURL('image/png').split(',')[1];
}

function sampleScan(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const pixel = (x, y) => [...context.getImageData(Math.floor((x + .5) * canvas.width / 480), Math.floor((y + .5) * canvas.height / 290), 1, 1).data];
  return {paper: pixel(15, 15), marker: pixel(51, 150), ink: pixel(67, 150), pencil: pixel(90, 150)};
}

app.once('browser-window-created', (_, window) => {
  window.setContentSize(1240, 860);
  window.webContents.setBackgroundThrottling(false);
  window.webContents.on('console-message', (_event, details) => {
    if (details?.level === 'error') report.consoleErrors.push(details.message);
  });
  window.webContents.once('did-finish-load', async () => {
    const js = (fn, ...args) => window.webContents.executeJavaScript(`(${fn})(${args.map(arg => JSON.stringify(arg)).join(', ')})`);
    const check = (value, label) => { assert.ok(value, label); report.checks.push(label); };
    const until = async (label, read) => {
      const end = Date.now() + 6500;
      while (Date.now() < end) {
        const result = await read();
        if (result) return result;
        await pause(50);
      }
      throw Error('Timed out waiting for ' + label);
    };
    const screenshot = async name => fs.writeFileSync(path.join(root, name + '.png'), (await window.webContents.capturePage()).toPNG());
    const selector = alt => `#rich img[alt=${JSON.stringify(alt)}]`;
    const menuItem = '.float-menu [data-menu-label="Adjust Paper Cleanup…"]';
    const dialog = 'dialog[data-paper-cleanup][open]';
    const preview = dialog + ' [data-cleanup-preview]';
    const thumbnails = dialog + ' [data-cleanup-thumbnails]';
    const tile = index => thumbnails + ' [data-cleanup-thumbnail="'+index+'"]';
    const open = () => js(selector => !!document.querySelector(selector), dialog);
    const click = selector => js(selector => {
      const control = document.querySelector(selector);
      if (!control || control.disabled) throw Error('Missing enabled control: ' + selector);
      control.click();
    }, selector);
    const choosePage = index => click(tile(index));
    const pointAt = target => js(selector => {
      const image = document.querySelector(selector);
      image.scrollIntoView({block: 'center'});
      const rect = image.getBoundingClientRect();
      return {x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2)};
    }, target);
    const clickScan = async (picture, modifiers = []) => {
      const point = await pointAt(selector(picture.alt));
      window.webContents.focus();
      window.webContents.sendInputEvent({type: 'mouseMove', ...point, modifiers});
      window.webContents.sendInputEvent({type: 'mouseDown', ...point, clickCount: 1, button: 'left', modifiers});
      window.webContents.sendInputEvent({type: 'mouseUp', ...point, clickCount: 1, button: 'left', modifiers});
    };
    const clickAt = async (target, button = 'left') => {
      const point = await pointAt(target);
      window.webContents.sendInputEvent({type: 'mouseMove', ...point});
      window.webContents.sendInputEvent({type: 'mouseDown', ...point, clickCount: 1, button});
      window.webContents.sendInputEvent({type: 'mouseUp', ...point, clickCount: 1, button});
    };
    const selected = () => js(() => [...document.querySelectorAll('#rich img[data-paper-selected]')].map(image => image.alt));
    const matches = (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected);
    const selectBatch = async () => {
      await clickScan(blue);
      await js(() => new Promise(resolve => requestAnimationFrame(resolve)));
      await clickScan(red, ['shift']);
      await until('the two working scans selected', async () => matches(await selected(), pages.map(page => page.alt)));
    };
    const adjustBatch = async () => {
      const target = selector(blue.alt);
      const {x, y} = await pointAt(target);
      await js((target, clientX, clientY) => {
        document.querySelector(target).dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true, cancelable: true, button: 2, clientX, clientY,
        }));
      }, target, x, y);
      await until('the batch cleanup menu', () => js(selector => !!document.querySelector(selector), menuItem));
      await clickAt(menuItem);
      await until('the two-page cleanup dialog', () => js(selector => document.querySelectorAll(selector + ' [data-cleanup-thumbnail]').length === 2, thumbnails));
    };
    const adjustAll = async target => {
      await clickAt(target, 'right');
      await until('the cleanup action for selected pages', () => js(selector => !!document.querySelector(selector), menuItem));
      await clickAt(menuItem);
      return until('the complete cleanup selection', () => js((selector, count) => {
        const previews = [...document.querySelectorAll(selector + ' [data-cleanup-thumbnail]')];
        return previews.length === count && previews.map(button => button.getAttribute('aria-label'));
      }, thumbnails, pictures.length));
    };
    const cancelCleanup = async () => {
      await click(dialog + ' [data-cleanup-cancel]');
      await until('Cancel to close the batch dialog', async () => !await open());
    };
    const captureAllPages = async theme => {
      await until('all Select All thumbnails to render', () => js((selector, count) => {
        const previews = [...document.querySelectorAll(selector + ' [data-cleanup-thumbnail] img')];
        return previews.length === count && previews.every(image => !image.hidden && image.complete && image.naturalWidth);
      }, thumbnails, pictures.length));
      await screenshot('paper-select-all-' + theme);
    };
    const state = () => js(() => [...rich.querySelectorAll('img[data-asset]')].map(image => {
      let block = image;
      while (block.parentElement !== rich) block = block.parentElement;
      const rect = image.getBoundingClientRect();
      return {asset: image.dataset.asset, alt: image.alt, block: [...rich.children].indexOf(block),
        width: Math.round(rect.width), height: Math.round(rect.height), docked: !!image.closest('.graphics-pane:not(.floating-graphics)')};
    }));
    const pixels = selector => window.webContents.executeJavaScript(`(() => {
      const image = document.querySelector(${JSON.stringify(selector)});
      return image?.complete && image.naturalWidth && !image.hidden ? (${sampleScan})(image) : null;
    })()`);
    const slider = (name, value) => js((dialog, name, value) => {
      const input = document.querySelector(`${dialog} input[name="${name}"]`);
      input.value = String(value);
      input.dispatchEvent(new Event('input', {bubbles: true}));
    }, dialog, name, value);
    const choosePaper = value => js((dialog, value) => {
      const select = document.querySelector(`${dialog} select[name=paperColour]`);
      select.value = value;
      select.dispatchEvent(new Event('change', {bubbles: true}));
    }, dialog, value);
    const setAdjustments = async () => {
      await slider('backgroundCleanup', 100);
      await slider('textLightness', 60);
      await slider('highlightPickup', 100);
    };
    const readyPreview = () => js(selector => document.querySelector(selector)?.disabled === false, dialog + ' [data-cleanup-apply]');
    const white = rgba => rgba.every(channel => channel === 255);
    const cream = [247, 240, 220, 255];
    const markers = [[243, 142, 148, 255], [132, 184, 246, 255]];
    const brightness = rgba => (rgba[0] + rgba[1] + rgba[2]) / 3;
    const gray = rgba => rgba[0] === rgba[1] && rgba[1] === rgba[2];
    const inspectThumbnails = (condition, label) => until(label, async () => {
      const samples = [];
      for (let index = 0; index < pages.length; index++) {
        const sample = await pixels(tile(index) + ' img');
        if (!sample || !condition(sample.marker, index, sample)) return false;
        samples.push(sample);
      }
      return samples;
    });
    const inspectPreview = (index, condition, label, hasPaper = white) => until(label, async () => {
      if (!await readyPreview()) return false;
      const sample = await pixels(preview);
      return sample && hasPaper(sample.paper) && matches(sample.marker, markers[index]) && condition(sample) && sample;
    });
    const save = () => js(() => window.NoteMindNotes.saveActive());
    const archive = () => decodeAny(fs.readFileSync(file));   // version 1 or 2: saving converts a version 1 file
    const reload = () => js(file => window.NoteMindNotes.reloadFromDisk(activeTab, file), file);

    try {
      await until('editor startup', () => js(() => window.NoteMindNotes?.ready));
      const assets = {[red.asset]: await js(scanFixture, true), [blue.asset]: await js(scanFixture, false)};
      const imageWidths = Object.fromEntries(pages.map(page => [page.asset, page.width]));
      const graphicsPanes = Object.fromEntries(pages.map(page => [page.asset, {version: 1, docked: true}]));
      fs.writeFileSync(file, format.encode({id: 'paper-batch-fixture', text: note, assets, meta: {imageWidths, graphicsPanes}}));
      const initialBytes = fs.readFileSync(file);
      await js(async file => addTab(await window.notemind.openPath(file)), file);
      await until('the three original scans', async () =>
        (await state()).length === pictures.length && await pixels(selector(blue.alt)));
      const before = await state();
      check(before.every((image, index) => image.asset === pictures[index].asset && image.width === pictures[index].width && image.docked),
        'the working scans and unselected shared reference start at their saved sizes');

      nativeTheme.themeSource = 'light';
      await until('light appearance', () => js(() => !matchMedia('(prefers-color-scheme: dark)').matches));

      const heading = '#rich > h1';
      const allThumbnails = pictures.map((picture, index) => `Page ${index + 1} — ${picture.alt}`);
      await selectBatch();
      await until('the Notepad editor to receive focus', () => js(() => document.activeElement === rich));
      const selectAll = Menu.getApplicationMenu().items.find(item => item.label === 'Edit')?.submenu.items
        .find(item => item.label === 'Select All');
      assert.ok(selectAll, 'Select All is in the native Edit menu');
      selectAll.click(selectAll, window);
      await until('Select All to include the Notepad text', () => js(() => getSelection().toString().includes('Follow-up observations')));
      check(matches(await adjustAll(selector(blue.alt)), allThumbnails),
        'Edit > Select All and right-clicking a docked scan include every occurrence in document order');
      await captureAllPages('light');
      await cancelCleanup();

      nativeTheme.themeSource = 'dark';
      await until('dark appearance', () => js(() => matchMedia('(prefers-color-scheme: dark)').matches));
      await clickAt(heading);
      await clickAt(heading, 'right');
      const selectAllItem = '.float-menu [data-menu-label="Select All"]';
      await until('the editor Select All action', () => js(selector => !!document.querySelector(selector), selectAllItem));
      await clickAt(selectAllItem);
      await until('context Select All to include the Notepad text', () => js(() => getSelection().toString().includes('Follow-up observations')));
      check(matches(await adjustAll(heading), allThumbnails),
        'context Select All and right-clicking selected text offer cleanup for all three scans');
      await captureAllPages('dark');
      await cancelCleanup();

      nativeTheme.themeSource = 'light';
      await until('light appearance', () => js(() => !matchMedia('(prefers-color-scheme: dark)').matches));
      await selectBatch();
      await adjustBatch();
      assert.deepEqual(await js(selector => [...document.querySelector(selector).querySelectorAll('button')].map(button =>
        [button.dataset.cleanupThumbnail, button.getAttribute('aria-label')]), thumbnails),
        pages.map((page, index) => [String(index), `Page ${index + 1} — ${page.alt}`]));
      check(await js(selector => {
        const modal = document.querySelector(selector);
        return !modal.querySelector('[data-cleanup-thumbnails] select') && modal.querySelector('[data-cleanup-apply]').textContent === 'Apply to 2 Pages';
      }, dialog), 'only the thumbnails select the two working pages in order');
      check(matches(await selected(), pages.map(page => page.alt)),
        'opening the batch dialog by mouse keeps its two pages selected');
      const darkRed = await inspectPreview(0, sample => !white(sample.pencil), 'the red marks and pencil in the initial preview');
      const thumbMatches = (rgba, index) => rgba.every((value, channel) => Math.abs(value - markers[index][channel]) < 12);
      await inspectThumbnails(thumbMatches, 'both cleaned color thumbnails at once');
      check(await js(selector => {
        const grid = document.querySelector(selector);
        return [...grid.querySelectorAll('button')].length === 2 &&
          [...grid.querySelectorAll('img')].every(image => image.naturalWidth > 0 && image.naturalWidth < 480 && image.getBoundingClientRect().width > 0);
      }, thumbnails), 'both cleaned pages appear at once in a reduced-size grid');
      check(await js(selector => {
        const controls = document.querySelector(selector);
        const input = controls.querySelector('input[name=highlightPickup]');
        const paper = controls.querySelector('select[name=paperColour]');
        return controls.querySelector('input[name=backgroundCleanup]').value === '38' &&
          controls.querySelector('input[name=textLightness]').value === '12' && input.value === '66' &&
          input.closest('label').textContent.includes('Highlight pickup') && input.getAttribute('aria-valuetext') === '66%' &&
          paper.value === 'white' && [...paper.options].map(option => option.value).join(',') === 'white,cream,dark';
      }, dialog), 'batch cleanup starts at the Myst settings and offers the tablet paper palette');
      await screenshot('paper-batch-light');
      await choosePage(1);
      check(await js(selector => document.querySelector(selector)?.getAttribute('aria-pressed') === 'true', tile(1)),
        'clicking a thumbnail selects its corresponding full preview');
      await js(selector => {
        const button = document.querySelector(selector);
        button.focus();
        button.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true, cancelable: true}));
      }, tile(1));
      check(await js(selector => {
        const button = document.querySelector(selector);
        return document.activeElement === button && button.tabIndex === 0 && button.getAttribute('aria-pressed') === 'true';
      }, tile(0)), 'the thumbnail picker moves focus and selection together with the arrow keys');
      await inspectPreview(0, sample => !white(sample.pencil), 'the first full preview after arrow navigation');
      await choosePage(1);
      const darkBlue = await inspectPreview(1, sample => !white(sample.pencil), 'the blue marks and pencil in the second preview');
      await slider('highlightPickup', 0);
      await inspectThumbnails(gray, 'both previews remove color pickup at zero');
      await until('the full preview also removes color pickup at zero', async () => {
        const sample = await pixels(preview);
        return await readyPreview() && sample && gray(sample.marker);
      });
      report.checks.push('the pickup slider applies simultaneously to both thumbnails and the large preview');
      await setAdjustments();
      const adjustedBlue = await inspectPreview(1, sample => white(sample.pencil) && brightness(sample.ink) - brightness(darkBlue.ink) > 30,
        'the shared settings to brighten dark ink and remove faint marks on the blue-marked page');
      await choosePage(0);
      const adjustedRed = await inspectPreview(0, sample => white(sample.pencil) && brightness(sample.ink) - brightness(darkRed.ink) > 30,
        'the same settings to brighten dark ink and remove faint marks on the red-marked page');
      check(await js(selector => [...document.querySelector(selector).querySelectorAll('input[type=range]')].map(input => input.value).join(',') === '100,60,100', dialog),
        'changing pages keeps all three settings and each page retains its original highlight hue');
      await inspectThumbnails(thumbMatches, 'both cleaned thumbnails reflect restored pickup');
      nativeTheme.themeSource = 'dark';
      await until('dark appearance', () => js(() => matchMedia('(prefers-color-scheme: dark)').matches));
      await choosePage(1);
      await inspectPreview(1, sample => matches(sample, adjustedBlue), 'the final blue preview');
      await screenshot('paper-batch-dark');

      // Pause the real worker's result on the second page so Cancel is exercised during Apply.
      await choosePage(0);
      await inspectPreview(0, sample => matches(sample, adjustedRed), 'the cached first page before applying');
      await js(() => {
        const service = window.NoteMindPaperCleanup;
        window.paperBatchFixture = {};
        window.NoteMindPaperCleanup = {clean: async (...args) => {
          const result = await service.clean(...args);
          const {signal} = args[2];
          await new Promise(resolve => {
            window.paperBatchFixture.resume = () => {
              window.NoteMindPaperCleanup = service;
              window.paperBatchFixture.aborted = signal.aborted;
              resolve();
            };
          });
          return result;
        }};
      });
      await click(dialog + ' [data-cleanup-apply]');
      await until('the second page result during Apply', () => js(() => !!window.paperBatchFixture.resume));
      await click(dialog + ' [data-cleanup-cancel]');
      check(await js(() => {
        window.paperBatchFixture.resume();
        return window.paperBatchFixture.aborted;
      }), 'Cancel aborts the in-progress batch even when the first page is ready');
      await until('Cancel to close the batch dialog', async () => !await open());
      const assetNames = await js(() => Object.keys(doc.assets).sort());
      check(matches(await state(), before) && matches(assetNames, Object.keys(assets).sort()) &&
        await js(() => currentText()) === note && fs.readFileSync(file).equals(initialBytes),
        'cancelling an in-progress Apply leaves every page and the saved archive unchanged');

      await selectBatch();
      await adjustBatch();
      await choosePaper('cream');
      await setAdjustments();
      const hasCream = rgba => matches(rgba, cream);
      const creamRed = await inspectPreview(0, sample => hasCream(sample.pencil) && matches(sample.ink, adjustedRed.ink), 'the red preview with Cream paper', hasCream);
      await choosePage(1);
      const creamBlue = await inspectPreview(1, sample => hasCream(sample.pencil) && matches(sample.ink, adjustedBlue.ink), 'the blue preview with Cream paper', hasCream);
      await inspectThumbnails((marker, index, sample) => hasCream(sample.paper) && thumbMatches(marker, index), 'both thumbnails to show Cream paper and their original highlights');
      await screenshot('paper-batch-cream-paper');
      await click(dialog + ' [data-cleanup-apply]');
      const after = await until('Apply to close and replace both scans', async () => {
        const scans = await state();
        return scans.length === 3 && scans[1].asset !== red.asset && scans[2].asset !== blue.asset && !await open() && scans;
      });
      const next = after.slice(1).map(picture => picture.asset);
      const nextText = pages.reduce((text, page, index) => text.replace(link(page), link(page, next[index])), note);
      const nextPlacement = [before[0], ...before.slice(1).map((picture, index) => ({...picture, asset: next[index]}))];
      check(next[0] !== next[1] && matches(after, nextPlacement) && await js(() => currentText()) === nextText,
        'Apply replaces both selected scans in place and leaves their shared reference untouched');
      check(await save(), 'the adjusted batch saves to the existing Notepad');
      const saved = (await archive());
      check(saved.text === nextText && saved.assets[red.asset] === assets[red.asset] &&
        next.every((asset, index) => saved.assets[asset] && saved.meta.imageWidths[asset] === pages[index].width && saved.meta.graphicsPanes[asset]?.docked),
        'the saved archive preserves both widths and docked metadata plus the exact bytes of the shared original');

      for (const [index, expected] of [creamRed, creamBlue].entries()) {
        const png = saved.assets[next[index]];
        const archived = await window.webContents.executeJavaScript(`(async () => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + ${JSON.stringify(png)};
          await image.decode();
          return (${sampleScan})(image);
        })()`);
        assert.deepEqual(archived, expected, 'Saved page ' + (index + 1) + ' differs from its preview');
      }
      report.checks.push('both archived Cream cleanup images match their selected previews');
      await js(() => {
        rich.focus();
        window.dispatchEvent(new CustomEvent('notemind-command', {detail: 'undoText'}));
      });
      await until('one Undo to restore both original scans', async () => matches(await state(), before));
      const undone = await save() && await archive();
      check(undone && undone.text === note && next.every(asset => !undone.assets[asset]) &&
        Object.entries(assets).every(([asset, png]) => undone.assets[asset] === png),
        'one Undo restores both source scans and removes both generated images from the saved archive');
      check(await reload() && matches(await state(), before), 'the restored Notepad reopens with all three pictures at their original sizes');
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      await screenshot('failure').catch(() => {});
    }
    fs.writeFileSync(path.resolve('test-results', 'paper-batch-app.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 50000).unref();
