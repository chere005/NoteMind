const {app, dialog, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const format = require('../src/notepad-format.cjs');

const root = path.resolve('test-results', 'notepad-back-' + Date.now());
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_ICLOUD_DIR;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const archives = {
  A: {id: 'back-field-observations', file: path.join(root, 'Field observations and annotated project references.nm')},
  B: {id: 'back-working-interpretation', file: path.join(root, 'Supporting observations and working interpretation.nm')},
  C: {id: 'back-transcription-records', file: path.join(root, 'Transcription records and corrections for comparison.nm')},
};
const paragraphs = Array.from({length: 80}, (_, index) =>
  `Observation ${index + 1}. Review the page details beside the transcription and record any correction next to its source.`);
paragraphs.splice(28, 0, `[Open the supporting observations](notemind:${archives.B.id})`);
const texts = {
  A: ['# Field observations', ...paragraphs].join('\n\n'),
  B: '# Supporting observations\n\nThe retained working selection is inside this paragraph.\n\nKeep references in their original order.',
  C: '# Transcription records\n\nCompare the wording with the original notes. Revisit earlier observations as needed.',
};
for (const [name, archive] of Object.entries(archives)) {
  fs.writeFileSync(archive.file, format.encode({id: archive.id, text: texts[name], assets: {}}));
}
fs.writeFileSync(path.join(data, 'workspaces', 'index.json'), JSON.stringify([
  {id: 'default', name: 'Default Workspace', folders: [], files: Object.values(archives).map(archive => archive.file)},
]));

const report = {root, checks: [], screenshots: [], unexpectedDialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let draftCloseChoice = 1;
dialog.showMessageBox = async (owner, options) => {
  const request = options || owner;
  if (request.buttons?.includes('Keep Draft') && request.buttons?.includes('Delete Permanently')) return {response: draftCloseChoice};
  report.unexpectedDialogs.push(request.message || 'Unknown dialog');
  return {response: request.cancelId ?? 0};
};

app.once('browser-window-created', (_, win) => {
  win.setContentSize(1240, 860);
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', async () => {
    const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
    const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
    const until = async (label, read) => {
      const end = Date.now() + 6500;
      while (Date.now() < end) {
        const value = await read();
        if (value) return value;
        await pause(50);
      }
      throw Error('Timed out waiting for ' + label);
    };
    const activeId = () => js(() => doc.id);
    const arrives = key => until(`${key} to become active`, async () => await activeId() === archives[key].id);
    const isOpen = id => js(id => tabs.some(tab => tab.doc.id === id), id);
    const button = '[data-tab-back]';
    const forward = '[data-tab-forward]';
    const disabled = selector => js(selector => document.querySelector(selector)?.disabled === true, selector);
    const backDisabled = () => disabled(button);
    const forwardDisabled = () => disabled(forward);
    const exhausted = async label => check(await until(label, backDisabled), label);
    const sidebarToggle = '#tab-switches button[aria-controls="sidebar"]';
    const navigationOrder = () => js((backSelector, forwardSelector, toggleSelector) => {
      const back = document.querySelector(backSelector), forward = document.querySelector(forwardSelector);
      const toggle = document.querySelector(toggleSelector);
      if (!back || !forward || !toggle || back.nextElementSibling !== forward || forward.nextElementSibling !== toggle) return false;
      const [a, b, c] = [back, forward, toggle].map(control => control.getBoundingClientRect());
      const nextTo = (left, right) => {
        const gap = right.left - left.right;
        return gap >= -1 && gap <= 12 && Math.abs(left.top + left.height / 2 - right.top - right.height / 2) <= 1;
      };
      return [a, b, c].every(rect => rect.width >= 24) && nextTo(a, b) && nextTo(b, c) &&
        /back/i.test(back.getAttribute('aria-label') || back.title) && /forward/i.test(forward.getAttribute('aria-label') || forward.title);
    }, button, forward, sidebarToggle);
    const expectSidebar = shown => until(shown ? 'the sidebar to be revealed' : 'the sidebar to be hidden', () =>
      js((selector, shown) => document.getElementById('sidebar').hidden === !shown &&
        document.querySelector(selector)?.getAttribute('aria-expanded') === String(shown), sidebarToggle, shown));
    const toggleSidebar = () => js(selector => document.querySelector(selector).click(), sidebarToggle);
    const clickBack = async key => {
      await until('Back to become enabled', async () => !await backDisabled());
      await js(selector => document.querySelector(selector).click(), button);
      await arrives(key);
    };
    const pointerClick = async selector => {
      const point = await js(selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return {x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2)};
      }, selector);
      win.webContents.focus();
      win.webContents.sendInputEvent({type: 'mouseMove', ...point});
      win.webContents.sendInputEvent({type: 'mouseDown', ...point, clickCount: 1, button: 'left'});
      win.webContents.sendInputEvent({type: 'mouseUp', ...point, clickCount: 1, button: 'left'});
    };
    const clickForward = async key => {
      await until('Forward to become enabled', async () => !await forwardDisabled());
      await pointerClick(forward);
      await arrives(key);
    };
    const enterOn = async (selector, label, key) => {
      await until(`${label} to become enabled`, async () => !await disabled(selector));
      check(await js(selector => {
        const control = document.querySelector(selector);
        control.focus();
        return document.activeElement === control;
      }, selector), `${label} is keyboard focusable`);
      const input = win.webContents.debugger;
      input.attach('1.3');
      try {
        const enter = {key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13};
        await input.sendCommand('Input.dispatchKeyEvent', {type: 'keyDown', ...enter, text: '\r'});
        await input.sendCommand('Input.dispatchKeyEvent', {type: 'keyUp', ...enter});
      } finally {
        input.detach();
      }
      await arrives(key);
    };
    const clickTab = (id, action = '.name') => js((id, action) => {
      const index = tabs.findIndex(tab => tab.doc.id === id);
      const button = document.getElementById('documentTabs').children[index]?.querySelector(action);
      if (!button) throw Error('The tab button is missing: ' + id + ' ' + action);
      button.click();
    }, id, action);
    const switchTab = async key => { await clickTab(archives[key].id); await arrives(key); };
    const sidebar = async key => {
      const file = archives[key].file;
      await until('the linked Notepad in the sidebar', () => js(file => [...document.querySelectorAll('#sidebarTree [data-path]')]
        .some(row => row.dataset.path === file), file));
      await js(file => [...document.querySelectorAll('#sidebarTree [data-path]')].find(row => row.dataset.path === file).click(), file);
      await arrives(key);
    };
    const close = async id => {
      await clickTab(id, '.close-tab');
      await until('the previous tab to close', async () => !await isOpen(id));
      await js(() => NoteMindNotes.flush());
    };
    const screenshot = async theme => {
      nativeTheme.themeSource = theme;
      await until(theme + ' appearance', () => js(theme => matchMedia('(prefers-color-scheme: ' + theme + ')').matches, theme));
      await pause(120);
      const capture = path.join(root, `notepad-back-${theme}.png`);
      fs.writeFileSync(capture, (await win.webContents.capturePage()).toPNG());
      report.screenshots.push(capture);
    };

    try {
      await until('editor startup', () => js(() => !!window.NoteMindNotes?.ready));
      await arrives('A');
      await until('both history controls', () => js((back, forward) => !!document.querySelector(back) && !!document.querySelector(forward), button, forward));
      check(await backDisabled() && await forwardDisabled(), 'Back and Forward start disabled when a single Notepad opens');
      await expectSidebar(true);
      check(await navigationOrder(), 'Back and Forward sit in order immediately left of the sidebar toggle, with accessible names');

      await js(async file => { await window.notemind.notes.scan([file]); }, archives.B.file);
      const link = 'notemind:' + archives.B.id;
      await js(() => switchMode(true));
      await js(href => rich.querySelector(`a[href="${href}"]`).scrollIntoView({block: 'center'}), link);
      await pause(100);
      const beforeLink = await js(() => NoteMindScroll.anchor());
      check(beforeLink.v === 1 && beforeLink.block > 10, 'the link sits well into a long rendered Notepad');
      await pointerClick(`#rich a[href="${link}"]`);
      await arrives('B');
      check(!await backDisabled() && await forwardDisabled(), 'the clicked internal link enables Back and leaves Forward disabled');
      await toggleSidebar();
      await expectSidebar(false);
      check(await navigationOrder() && !await backDisabled() && await forwardDisabled(), 'the history controls stay in order while the sidebar is hidden');
      await toggleSidebar();
      await expectSidebar(true);
      check(await navigationOrder() && !await backDisabled() && await forwardDisabled(), 'the history controls and their states stay in place when the sidebar returns');
      await enterOn(button, 'Back', 'A');
      await until('the reading position to return', () => js(before => {
        const now = NoteMindScroll.anchor();
        return now.v === 1 && now.block === before.block && Math.abs(now.offset - before.offset) <= 2 && document.activeElement === rich;
      }, beforeLink));
      await exhausted('Enter on Back restores the link source and its reading position and exhausts history');
      await clickForward('B');
      check(await forwardDisabled() && !await backDisabled() && await js(text => currentText() === text && document.activeElement === rich, texts.B),
        'clicking Forward returns to the link destination and disables Forward at the end');
      await clickBack('A');
      await switchTab('A');
      check(await backDisabled() && !await forwardDisabled(), 'selecting the active tab leaves both sides of history intact');

      await switchTab('B');
      const selection = await js(() => {
        switchMode(false);
        const label = 'retained working selection', start = source.value.indexOf(label);
        source.setSelectionRange(start, start + label.length, 'backward');
        return {start, end: start + label.length, label};
      });
      check(selection.start >= 0, 'the Markdown selection is positioned inside the working note');
      await sidebar('C');
      await clickBack('B');
      const selectionRestored = () => js(({start, end, label}) => !visual && document.activeElement === source &&
        source.selectionStart === start && source.selectionEnd === end && source.selectionDirection === 'backward' &&
        source.value.slice(start, end) === label, selection);
      check(await selectionRestored(), 'Back restores the previous Markdown tab and its selection after a sidebar switch');
      check(!await backDisabled() && !await forwardDisabled() && await navigationOrder(), 'both arrows are enabled in the middle of the visit history');
      for (const theme of ['light', 'dark']) await screenshot(theme);
      nativeTheme.themeSource = 'system';
      await clickBack('A');
      await exhausted('two Back clicks walk earlier tab and sidebar visits without bouncing');
      await enterOn(forward, 'Forward', 'B');
      check(await selectionRestored(), 'Enter on Forward restores the Markdown tab and its selection');
      await clickForward('C');
      check(await forwardDisabled(), 'two Forward actions revisit the tab and sidebar destinations and reach the end');

      await clickBack('B');
      await clickBack('A');
      await switchTab('C');
      check(await forwardDisabled(), 'a new visit after Back drops the old forward path');
      await clickBack('A');
      await clickForward('C');
      check(await forwardDisabled(), 'Forward follows the new choice without returning to the discarded branch');
      await clickBack('A');

      await switchTab('B');
      await sidebar('C');
      await close(archives.B.id);
      await clickBack('B');
      check(await js(file => doc.path === file && tabs.filter(tab => tab.doc.path === file).length === 1, archives.B.file),
        'Back reopens the previous saved Notepad in one tab after it was closed');
      await clickBack('A');
      await exhausted('reopening a previous saved tab does not add a new visit');
      await close(archives.B.id);
      await clickForward('B');
      check(await js(file => doc.path === file && tabs.filter(tab => tab.doc.path === file).length === 1, archives.B.file),
        'Forward reopens the saved destination once after it was closed');
      await clickBack('A');

      for (const {choice, label} of [{choice: 1, label: 'kept'}, {choice: 2, label: 'permanently deleted'}]) {
        draftCloseChoice = choice;
        const draft = await js(label => {
          document.getElementById('new').click();
          insertText('Working transcription draft to be ' + label + '.');
          return doc.id;
        }, label);
        await js(() => NoteMindNotes.flush());
        await switchTab('C');
        await close(draft);
        await clickBack('A');
        check(!await isOpen(draft) && await backDisabled(), 'Back skips a closed draft that was ' + label);
      }

      await switchTab('B');
      await switchTab('C');
      await close(archives.B.id);
      fs.renameSync(archives.B.file, archives.B.file + '.missing-for-test');
      await clickBack('A');
      check(!await isOpen(archives.B.id) && await backDisabled(), 'Back skips a missing former Notepad and reaches the previous valid visit');
      check(report.unexpectedDialogs.length === 0, 'visiting earlier notes produces no unrelated dialogs');
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      report.state = await js(() => ({id: doc.id, visual, scroll: NoteMindScroll.anchor(), status: document.getElementById('status').textContent,
        backDisabled: document.querySelector('[data-tab-back]')?.disabled, forwardDisabled: document.querySelector('[data-tab-forward]')?.disabled,
        tabs: tabs.map(tab => ({id: tab.doc.id, path: tab.doc.path}))})).catch(() => null);
      const image = await win.webContents.capturePage().catch(() => null);
      if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
    }
    fs.writeFileSync(path.resolve('test-results', 'notepad-back-app.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});

require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main.cjs'));
app.emit('open-file', {preventDefault() {}}, archives.A.file);
setTimeout(() => app.exit(1), 52000).unref();
