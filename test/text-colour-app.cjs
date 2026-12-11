// Hidden desktop check of the palette colours and text colour (docs/NM-FORMAT-v2.md §3, §4.17, §8.1): headings, links, code, highlight and
// each colour span in light and dark against the palette, contrast against the page, applying a colour from the Format menu by mouse and by
// keyboard, the saved file text, and Markdown mode (no control, no spans). Pictures go to NOTEMIND_TEXT_SHOTS (default: the report folder).
const {app, nativeTheme, Menu} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const nmdoc = require('../src/archive/nm-document.cjs');
const palette = require('../src/shared/palette-data.cjs');

const root = path.resolve('test-results', 'text-colour-app-' + Date.now());
const notes = path.join(root, 'notes');
fs.mkdirSync(notes, {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
process.env.NOTEMIND_WORKSPACES = path.join(root, 'workspaces');
app.setPath('documents', root);
app.disableHardwareAcceleration();
const shots = process.env.NOTEMIND_TEXT_SHOTS || path.join(root, 'shots');
fs.mkdirSync(shots, {recursive: true});

const names = Object.keys(palette.colors);
const source = [
  '# Heading one', '## Heading two', '### Heading three', '#### Heading four', '##### Heading five',
  'Body text with a [plain link](https://example.com), `inline code` and ==highlighted words== in a paragraph.',
  '```js\nconst answer = 42; // a code block\n```',
  '> A quotation with a [quoted link](https://example.com).',
  names.map(name => '[' + name + ' text]{color=' + name + '}').join(' '),
  '[`coloured code`]{color=red} [[coloured link](https://example.com)]{color=green} # [==coloured highlight==]{color=blue}',
  '## [Coloured heading]{color=purple}',
  'TARGET alpha beta gamma.',
  'KEYBOARD delta epsilon zeta.',
  '[x]{color=chartreuse} stays plain text.',
].join('\n\n');
const markdownSource = '# Plain file\n\n[x]{color=red} is literal in a Markdown file.\n\nEnd.\n';
const report = {root, checks: [], pictures: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let started = false;

app.on('browser-window-created', (_, window) => {
  if (started) return;
  started = true;
  window.webContents.setBackgroundThrottling(false);
  window.webContents.once('did-finish-load', async () => {
    const js = (fn, ...args) => window.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
    const until = async (name, ready) => { for (let attempt = 0; attempt < 120; attempt++) { if (await ready()) return; await pause(50); } throw Error('Timed out waiting for ' + name); };
    const check = (value, label) => { if (!value) throw Error(label); report.checks.push(label); };
    // A hidden window repaints on request: ask, wait two frames, then capture.
    const shot = async name => { window.webContents.invalidate(); await js(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); await pause(500); const file = path.join(shots, name + '.png'); fs.writeFileSync(file, (await window.webContents.capturePage()).toPNG()); report.pictures.push(file); };
    const theme = async mode => { nativeTheme.themeSource = mode; await until(mode + ' theme', () => js(mode => matchMedia('(prefers-color-scheme: ' + mode + ')').matches, mode)); await pause(150); };
    const open = async file => {
      await js(file => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: file})), file);
      await until('the file ' + path.basename(file), () => js(name => activeTab?.doc?.path && activeTab.doc.path.replace(/\\/g, '/').endsWith(name), path.basename(file)));
      await pause(400);
    };
    // Save, then read the file itself until it holds `expect` (the working copy reaches the file on Save).
    const saved = async (file, expect) => { await js(() => NoteMindNotes.flush({requireDurable: true})); await js(() => document.getElementById('save').click()); let text = ''; for (let i = 0; i < 80; i++) { await pause(100); text = (await nmdoc.read(file, {assets: 'inline'})).text; if (text.includes(expect)) break; } return text; };
    // Select the first occurrence of `text` in the page, across text nodes (an existing span splits it).
    const select = text => js(text => {
      const walker = document.createTreeWalker(rich, NodeFilter.SHOW_TEXT), nodes = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
      const all = nodes.map(node => node.nodeValue).join(''), at = all.indexOf(text);
      if (at < 0) return false;
      const point = offset => { let left = offset; for (const node of nodes) { if (left <= node.length) return [node, left]; left -= node.length; } };
      const range = document.createRange(); range.setStart(...point(at)); range.setEnd(...point(at + text.length));
      rich.focus(); getSelection().removeAllRanges(); getSelection().addRange(range); return true;
    }, text);
    const key = (name, mods = {}) => js((name, mods) => { const target = document.activeElement || document.body; target.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true, ...mods})); }, name, mods);
    try {
      window.setContentSize(1100, 1000);
      await until('the editor', () => js(() => window.NoteMindNotes?.ready));
      await js(() => { if (!$('pane').hidden) $('paneToggle').click(); });
      const file = path.join(notes, 'Colour.nm');
      await nmdoc.write({id: '0000000a-1111-4111-8111-111111111111', text: source + '\n', assets: {}, meta: {}}, file, {workRoot: path.join(root, 'work')});
      await open(file);
      await js(() => { switchMode(true); rich.parentElement.scrollTop = 0; });

      // 1. Display colours in both modes, from the palette.
      for (const mode of ['light', 'dark']) {
        await theme(mode);
        const found = await js((palette, mode) => {
          const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
          const context = canvas.getContext('2d', {willReadFrequently: true});
          const rgba = text => { context.clearRect(0, 0, 1, 1); context.fillStyle = '#000'; context.fillStyle = text; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data]; };
          const hex = text => '#' + rgba(text).slice(0, 3).map(n => n.toString(16).padStart(2, '0')).join('');
          const luminance = text => { const [r, g, b] = rgba(text).slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return r * .2126 + g * .7152 + b * .0722; };
          const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
          const backdrop = el => { for (let p = el; p; p = p.parentElement) { const value = getComputedStyle(p).backgroundColor; if (rgba(value)[3] === 255 || (rgba(value)[3] > 0 && p === document.documentElement)) return value; if (rgba(value)[3] > 0) { /* translucent: keep climbing, the page is opaque */ } } return getComputedStyle(document.body).backgroundColor; };
          const probe = (label, el, expected, onto) => {
            const style = getComputedStyle(el), colour = style.color, behind = onto || backdrop(el);
            return {label, actual: hex(colour), expected: palette[expected[0]][expected[1]][mode], contrast: ratio(colour, behind)};
          };
          const role = name => ['roles', name], colour = name => ['colors', name];
          const out = [], q = selector => rich.querySelector(selector);
          const page = getComputedStyle(document.documentElement).getPropertyValue('--wm-page').trim();
          const p = Object.fromEntries(Object.entries(palette.roles).map(([k, v]) => [k, v[mode]]));
          const rows = [
            ['body text', q('p'), ['roles', 'text']], ['h1', q('h1'), ['roles', 'heading-1']], ['h2', q('h2'), ['roles', 'heading-2']], ['h3', q('h3'), ['roles', 'heading-3']],
            ['h4', q('h4'), ['roles', 'heading-3']], ['h5', q('h5'), ['roles', 'heading-3']], ['link', q('p a'), ['roles', 'link']], ['quoted link', q('blockquote a'), ['roles', 'link']],
            ['inline code', q('p code'), ['roles', 'code-text']], ['code block', q('pre'), ['roles', 'code-text']], ['quotation text', q('blockquote'), ['roles', 'text']],
          ];
          for (const [label, el, expected] of rows) {
            const onto = /code/.test(label) ? p['code-background'] : null;
            out.push(probe(label, el, expected, onto));
          }
          const mark = q('mark'), markStyle = getComputedStyle(mark);
          out.push({label: 'highlight text', actual: hex(markStyle.color), expected: p.text, contrast: ratio(markStyle.color, markStyle.backgroundColor)});
          out.push({label: 'highlight background', actual: hex(markStyle.backgroundColor), expected: p['highlight-background'], contrast: 21});
          out.push({label: 'inline code background', actual: hex(getComputedStyle(q('p code')).backgroundColor), expected: p['code-background'], contrast: 21});
          out.push({label: 'code block background', actual: hex(getComputedStyle(q('pre')).backgroundColor), expected: p['code-background'], contrast: 21});
          out.push({label: 'quotation rule', actual: hex(getComputedStyle(q('blockquote')).borderLeftColor), expected: p.border, contrast: 21});
          for (const name of Object.keys(palette.colors)) {
            const el = q('span.nm-color[data-color=' + name + ']');
            out.push(probe(name + ' span', el, colour(name), null));
            out.push({label: name + ' span class', actual: el.className, expected: 'nm-color nm-color-' + name, contrast: 21});
          }
          out.push(probe('code inside a red span', q('span.nm-color[data-color=red] > code'), colour('red'), p['code-background']));
          out.push(probe('link inside a green span', q('span.nm-color[data-color=green] a'), colour('green'), null));
          out.push(probe('highlight inside a blue span', q('span.nm-color[data-color=blue] mark'), colour('blue'), p['highlight-background']));
          out.push(probe('coloured heading', q('span.nm-color[data-color=purple]'), colour('purple'), null));
          out.push({label: 'unknown name is plain text', actual: String(!!q('[data-color=chartreuse]')), expected: 'false', contrast: 21});
          out.push({label: 'unknown name shown as written', actual: String(rich.textContent.includes('[x]{color=chartreuse} stays plain text.')), expected: 'true', contrast: 21});
          return {page, rows: out};
        }, palette, mode);
        const wrong = found.rows.filter(row => row.actual !== row.expected);
        check(!wrong.length, mode + ': every colour equals the palette (' + found.rows.length + ' probes)' + (wrong.length ? ' ' + JSON.stringify(wrong) : ''));
        const dim = found.rows.filter(row => row.contrast < 4.5);
        check(!dim.length, mode + ': every text colour reads at 4.5:1 or better' + (dim.length ? ' ' + JSON.stringify(dim) : ''));
        await shot(mode);
      }

      // 2. Apply a colour from the Format menu with the mouse, then with the keyboard; the file holds the Markdown.
      await theme('light');
      const menuRows = () => js(() => [...document.querySelectorAll('.float-menu button[data-menu-label]')].map(button => ({label: button.dataset.menuLabel, title: button.title, checked: button.getAttribute('aria-checked'), disabled: button.disabled, colour: getComputedStyle(button.querySelector('.float-label')).color})));
      const openFormat = async () => { await js(() => document.querySelector('button.format-menu').click()); await until('the Format menu', () => js(() => !!document.querySelector('.float-menu'))); };
      const closeMenus = async () => { await js(() => document.dispatchEvent(new Event('notemind-menu-dismiss'))); await pause(150); };
      check(await select('beta'), 'selected "beta"');
      await openFormat();
      const top = await menuRows();
      check(top.some(row => row.label === 'Text Colour'), 'the Format menu offers Text Colour next to Highlight: ' + top.map(row => row.label).join(', '));
      await js(() => [...document.querySelectorAll('.float-menu button[data-menu-label]')].find(button => button.dataset.menuLabel === 'Text Colour').click());
      await until('the colour list', () => js(() => !!document.querySelector('.float-menu.sub')));
      const rows = await js(() => [...document.querySelectorAll('.float-menu.sub button[data-menu-label]')].map(button => ({label: button.dataset.menuLabel, title: button.title, checked: button.getAttribute('aria-checked'), colour: getComputedStyle(button.querySelector('.float-label')).color, disabled: button.disabled})));
      check(JSON.stringify(rows.map(row => row.label)) === JSON.stringify(['Default', ...names.map(name => name[0].toUpperCase() + name.slice(1))]), 'the list holds Default and the nine names: ' + rows.map(row => row.label).join(', '));
      check(rows.every(row => !row.disabled && row.title), 'every row is enabled and has a tooltip');
      await shot('menu-light');
      check(rows.find(row => row.label === 'Default').checked === 'true', 'Default is ticked on uncoloured text');
      let text, beforePurple;
      const swatches = await js(palette => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const context = canvas.getContext('2d', {willReadFrequently: true}); const hex = text => { context.fillStyle = text; context.fillRect(0, 0, 1, 1); return '#' + [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(n => n.toString(16).padStart(2, '0')).join(''); }; return [...document.querySelectorAll('.float-menu.sub button[data-menu-label]')].slice(1).map(button => [button.dataset.menuLabel.toLowerCase(), hex(getComputedStyle(button.querySelector('.float-label')).color), palette.colors[button.dataset.menuLabel.toLowerCase()].light]); }, palette);
      check(swatches.every(([name, actual, expected]) => actual === expected), 'each name is drawn in its light colour: ' + JSON.stringify(swatches.filter(([, a, e]) => a !== e)));
      await js(() => [...document.querySelectorAll('.float-menu.sub button[data-menu-label]')].find(button => button.dataset.menuLabel === 'Red').click());
      await pause(300);
      text = await saved(file, 'TARGET alpha [beta]{color=red} gamma.');
      check(text.includes('TARGET alpha [beta]{color=red} gamma.'), 'mouse: the saved file holds [beta]{color=red}: ' + text.split('\n').find(line => line.includes('TARGET')) + ' | ' + await js(() => [...rich.querySelectorAll('p')].find(p => p.textContent.startsWith('TARGET'))?.innerHTML + ' | status=' + $('status').textContent));

      // Over a span: replaced, never nested.
      check(await select('alpha beta gamma'), 'selected across the span');
      await openFormat();
      await js(() => [...document.querySelectorAll('.float-menu button[data-menu-label]')].find(button => button.dataset.menuLabel === 'Text Colour').click());
      await until('the colour list', () => js(() => !!document.querySelector('.float-menu.sub')));
      await js(() => [...document.querySelectorAll('.float-menu.sub button[data-menu-label]')].find(button => button.dataset.menuLabel === 'Blue').click());
      await pause(300);
      text = await saved(file, 'TARGET [alpha beta gamma]{color=blue}.');
      check(text.includes('TARGET [alpha beta gamma]{color=blue}.'), 'a colour over a span replaces it: ' + text.split('\n').find(line => line.startsWith('TARGET')));
      check(await js(() => !rich.querySelector('.nm-color .nm-color') && rich.querySelectorAll('span.nm-color[data-color=blue]').length >= 2), 'no span holds another span');
      check(await js(() => { const el = [...rich.querySelectorAll('span.nm-color[data-color=blue]')].find(s => s.textContent === 'alpha beta gamma'); return !!el; }), 'the three words are one span');

      // Default removes the colour from part of a span; the rest keeps it.
      check(await select('beta'), 'selected "beta" again');
      await openFormat();
      await js(() => [...document.querySelectorAll('.float-menu button[data-menu-label]')].find(button => button.dataset.menuLabel === 'Text Colour').click());
      await until('the colour list', () => js(() => !!document.querySelector('.float-menu.sub')));
      const ticked = await js(() => [...document.querySelectorAll('.float-menu.sub button[data-menu-label]')].filter(button => button.getAttribute('aria-checked') === 'true').map(button => button.dataset.menuLabel));
      check(JSON.stringify(ticked) === '["Blue"]', 'the current colour is ticked: ' + ticked);
      await js(() => [...document.querySelectorAll('.float-menu.sub button[data-menu-label]')].find(button => button.dataset.menuLabel === 'Default').click());
      await pause(300);
      text = await saved(file, 'TARGET [alpha]{color=blue} beta [gamma]{color=blue}.');
      check(text.includes('TARGET [alpha]{color=blue} beta [gamma]{color=blue}.'), 'Default takes the colour off the selection only: ' + text.split('\n').find(line => line.startsWith('TARGET')));

      beforePurple = text;
      // The keyboard: Format button, arrow keys, Enter.
      await theme('dark');
      check(await select('epsilon'), 'selected "epsilon"');
      await js(() => document.querySelector('button.format-menu').focus());
      await key('ArrowDown');
      await until('the Format menu by keyboard', () => js(() => !!document.querySelector('.float-menu') && document.activeElement?.closest('.float-menu')));
      for (let i = 0; i < 30; i++) { if (await js(() => document.activeElement?.dataset?.menuLabel === 'Text Colour')) break; await key('ArrowDown'); await pause(20); }
      check(await js(() => document.activeElement?.dataset?.menuLabel === 'Text Colour'), 'arrow keys reach Text Colour');
      await key('ArrowRight');
      await until('the colour list by keyboard', () => js(() => !!document.querySelector('.float-menu.sub') && document.activeElement?.closest('.float-menu.sub')));
      for (let i = 0; i < 30; i++) { if (await js(() => document.activeElement?.dataset?.menuLabel === 'Purple')) break; await key('ArrowDown'); await pause(20); }
      check(await js(() => document.activeElement?.dataset?.menuLabel === 'Purple'), 'arrow keys reach Purple');
      await key('Enter');
      await pause(400);
      text = await saved(file, 'KEYBOARD delta [epsilon]{color=purple} zeta.');
      check(text.includes('KEYBOARD delta [epsilon]{color=purple} zeta.'), 'keyboard: the saved file holds [epsilon]{color=purple}: ' + text.split('\n').find(line => line.startsWith('KEYBOARD')));
      const darkSpan = await js(() => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const context = canvas.getContext('2d', {willReadFrequently: true}); context.fillStyle = getComputedStyle(rich.querySelector('span.nm-color[data-color=purple]:not(h2 *)')).color; context.fillRect(0, 0, 1, 1); return '#' + [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(n => n.toString(16).padStart(2, '0')).join(''); });
      check(darkSpan === palette.colors.purple.dark, 'dark mode shows the dark variant of a span the menu just made: ' + darkSpan);
      await closeMenus();
      await shot('dark-after-edit');
      check(text.includes('[`coloured code`]{color=red}') && text.includes('[[coloured link](https://example.com)]{color=green}') && text.includes('[Coloured heading]{color=purple}') && text.includes('[==coloured highlight==]{color=blue}') && /\\?\[x\\?\]\{color=chartreuse\}/.test(text), 'coloured code, link, highlight and heading, and the plain-text lookalike, survive the save');
      for (const name of names) check(text.includes('[' + name + ' text]{color=' + name + '}'), 'saved: ' + name);

      // Undo and redo step a colour like typing: Ctrl+Z / Ctrl+Y (Cmd on a Mac), in the rendered page and in the Markdown view.
      const press = (name, mods = {}) => js((name, mods) => { const el = visual ? rich : source; el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true, ...mods})); }, name, mods);
      const savedIs = async exact => { await js(() => NoteMindNotes.flush({requireDurable: true})); await js(() => document.getElementById('save').click()); let now = ''; for (let i = 0; i < 80; i++) { await pause(100); now = (await nmdoc.read(file, {assets: 'inline'})).text; if (now === exact) break; } return now; };
      const stepped = async (label, before, after, mods = {ctrlKey: true}) => {
        check(await savedIs(before) === before, label + ': undo restores the exact file text');
        await press('y', mods);
        check(await savedIs(after) === after, label + ': redo reapplies it');
        await press('z', mods);
        check(await savedIs(before) === before, label + ': undo again');
        await press('y', mods);
        check(await savedIs(after) === after, label + ': and redo again');
      };
      const snap = async () => { await js(() => NoteMindNotes.flush({requireDurable: true})); await js(() => document.getElementById('save').click()); await pause(1200); return (await nmdoc.read(file, {assets: 'inline'})).text; };
      await theme('light');
      const withPurple = text;
      await press('z', {ctrlKey: true});
      await stepped('colour (rendered page)', beforePurple, withPurple);
      check(await select('epsilon'), 'selected "epsilon" to remove its colour');
      await js(() => NoteMindColour.apply(null)); await pause(200);
      const removed = await snap();
      check(removed.includes('KEYBOARD delta epsilon zeta.'), 'removing the colour is saved');
      await press('z', {ctrlKey: true});
      await stepped('removing a colour', withPurple, removed);
      check(await select('zeta'), 'selected "zeta"');
      await js(() => NoteMindWriting.format('highlight')); await pause(200);
      const marked = await snap();
      check(marked.includes('==zeta=='), 'highlight is saved');
      await press('z', {ctrlKey: true});
      await stepped('highlight', removed, marked);
      await press('z', {ctrlKey: true});
      check(await savedIs(removed) === removed, 'back to the text before the highlight');
      // The Markdown view, with Cmd (metaKey) as on a Mac.
      await js(() => switchMode(false)); await pause(300);
      await js(() => { const at = source.value.indexOf('zeta'); source.focus(); source.setSelectionRange(at, at + 4); });
      check(await js(() => NoteMindColour.apply('green')), 'applied a colour in the Markdown view');
      const green = await snap();
      check(green.includes('[zeta]{color=green}'), 'the Markdown view wrote [zeta]{color=green}');
      await press('z', {metaKey: true});
      await stepped('colour (Markdown view)', removed, green, {metaKey: true});
      await js(() => switchMode(true)); await pause(300);

      // The application menu (the native Format menu on a Mac) carries the same list and sends the same command.
      const formatMenu = () => Menu.getApplicationMenu().items.find(item => item.label === 'Format').submenu.items.find(item => item.label === 'Text Colour');
      check(formatMenu() && formatMenu().submenu.items.filter(item => item.label).length === 10, 'the application Format menu has Text Colour with Default and nine names');
      check(await select('zeta'), 'selected "zeta" for the menu');
      formatMenu().submenu.items.find(item => item.label === 'Pink').click(); await pause(300);
      check((await snap()).includes('[zeta]{color=pink}'), 'Format ▸ Text Colour ▸ Pink from the application menu is saved');

      // 3. Markdown mode: no control, no spans, nothing written.
      await theme('light');
      const md = path.join(notes, 'Plain.md');
      fs.writeFileSync(md, markdownSource);
      await open(md);
      check(await js(() => window.NoteMindMode.markdown() && window.NoteMindColour.available() === false), 'a .md file is in Markdown mode and Text Colour is unavailable');
      check(await js(() => !rich.querySelector('.nm-color') && rich.textContent.includes('[x]{color=red} is literal in a Markdown file.')), 'the colour markup shows as literal text');
      check(await select('literal'), 'selected text in the .md');
      await openFormat();
      const mdTop = await menuRows();
      check(!mdTop.some(row => row.label === 'Text Colour' || row.label === 'Highlight'), 'Markdown mode hides Text Colour: ' + mdTop.map(row => row.label).join(', '));
      await closeMenus();
      check(formatMenu().visible === false, 'the application menu hides Text Colour in Markdown mode');
      check(await js(() => window.NoteMindColour.apply('red') === false && !rich.querySelector('.nm-color')), 'applying a colour in Markdown mode does nothing');
      await js(() => { rich.focus(); const selection = getSelection(), range = document.createRange(); range.selectNodeContents(rich.lastElementChild); range.collapse(false); selection.removeAllRanges(); selection.addRange(range); document.execCommand('insertText', false, ' More.'); });
      await js(() => NoteMindNotes.flush({requireDurable: true}));
      await pause(400);
      const mdText = fs.readFileSync(md, 'utf8');
      check(mdText.includes('[x]{color=red} is literal in a Markdown file.') && !/nm-color/.test(mdText) && mdText.includes('More.'), 'the .md keeps its bytes outside the edit and gains no colour: ' + JSON.stringify(mdText));

      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      try { fs.writeFileSync(path.join(root, 'failed.png'), (await window.webContents.capturePage()).toPNG()); } catch { /* the window is gone */ }
    }
    fs.writeFileSync('test-results/text-colour-app.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});

require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 120000).unref();
