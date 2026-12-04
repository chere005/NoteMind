// Hidden visual check of every callout type beside ordinary Notepad text and a quotation.
const { app, nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve('test-results', 'callout-appearance-' + Date.now());
fs.mkdirSync(root, { recursive: true });
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
process.env.NOTEMIND_WORKSPACES = path.join(root, 'workspaces');
delete process.env.NOTEMIND_ICLOUD_DIR;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const source = [
  '# Field notes',
  'Record the settings and check the reference marks before the next survey.',
  '> [!NOTE]\n> Check the calibration again after moving the stand. Record the time and location so the next person can follow the same procedure at the start of the next session.',
  '> [!TIP]\n>\n> Make the reference marks first.\n>\n> - Start with the east wall.\n> - Confirm the first reading before moving on.',
  '> [!IMPORTANT]\n> Keep a copy of the original measurements.',
  '> [!WARNING]\n> Keep clear of the service area while the equipment is running.',
  '> [!CAUTION]\n> Review the orientation before using the updated drawing.',
  '> Measure twice before recording the reading.',
].join('\n\n');
const kinds = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'];
const report = { root, checks: [], pictures: [] };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let started = false;

app.on('browser-window-created', (_, window) => {
  if (started) return;
  started = true;
  window.webContents.setBackgroundThrottling(false);
  window.webContents.once('did-finish-load', async () => {
    const js = (fn, ...args) => window.webContents.executeJavaScript(
      '(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')',
    );
    const until = async (name, ready) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await ready()) return;
        await pause(50);
      }
      throw Error('Timed out waiting for ' + name);
    };
    const check = (value, label) => {
      if (!value) throw Error(label);
      report.checks.push(label);
    };
    try {
      window.setContentSize(1100, 900);
      await until('the editor', () => js(() => window.NoteMindNotes?.ready));
      await js(text => {
        if (!$('pane').hidden) $('paneToggle').click();
        addTab({ path: null, text, assets: {}, meta: {} });
        switchMode(true);
        rich.parentElement.scrollTop = 0;
      }, source);
      const format = await js(() => {
        const saved = NoteMindDocument.toMarkdown(rich.innerHTML);
        return {
          types: [...saved.matchAll(/^> \[!(\w+)\]$/gm)].map(match => match[1]),
          quote: !!rich.querySelector('blockquote:not([data-callout])'),
          list: rich.querySelectorAll('[data-callout=TIP] li').length,
        };
      });
      check(JSON.stringify(format.types) === JSON.stringify(kinds) && format.quote && format.list === 2,
        'All five callout types, list items and the ordinary quotation remain intact');

      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        await until(theme + ' theme', () => js(theme => matchMedia('(prefers-color-scheme: ' + theme + ')').matches, theme));
        await pause(100);
        const callouts = await js(() => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          const luminance = colour => {
            context.fillStyle = colour;
            context.fillRect(0, 0, 1, 1);
            const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(channel => {
              const value = channel / 255;
              return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
            });
            return r * .2126 + g * .7152 + b * .0722;
          };
          const page = luminance(getComputedStyle(document.documentElement).getPropertyValue('--wm-page').trim());
          return [...rich.querySelectorAll('.note-callout')].map(node => {
            const layout = getComputedStyle(node), label = node.querySelector('.notemind-callout-label');
            const title = getComputedStyle(label), text = luminance(title.color), body = luminance(layout.color);
            return {
              kind: node.dataset.callout,
              label: label.textContent,
              titleContrast: (Math.max(page, text) + .05) / (Math.min(page, text) + .05),
              bodyContrast: (Math.max(page, body) + .05) / (Math.min(page, body) + .05),
              accent: layout.borderInlineStartColor,
              rule: layout.borderInlineStartWidth,
              top: layout.borderTopWidth,
              fill: layout.backgroundColor,
              fits: node.scrollWidth <= node.clientWidth + 1,
            };
          });
        });
        check(callouts.length === kinds.length && callouts.every(value =>
          value.titleContrast >= 4.5 && value.bodyContrast >= 4.5 && value.fits &&
          value.rule === '2px' && value.top === '0px' && value.fill === 'rgba(0, 0, 0, 0)') &&
          callouts[0].accent !== callouts[3].accent, theme + ' callouts have readable labels, a slim rail and no boxed fill');
        const file = path.join(root, theme + '.png');
        fs.writeFileSync(file, (await window.webContents.capturePage()).toPNG());
        report.pictures.push(file);
      }
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      fs.writeFileSync(path.join(root, 'failed.png'), (await window.webContents.capturePage()).toPNG());
    }
    fs.writeFileSync('test-results/callout-appearance.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});

require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main.cjs'));
setTimeout(() => app.exit(1), 45000).unref();
