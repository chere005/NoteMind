// Hidden app check of timeline blocks in the editor: the Insert menu entry, the editor popup (Escape, invalid dates,
// Save), where Insert puts the block, where the caret goes after editing, Backspace/Delete next to a graphic and the
// caret gaps before and after one. Writes light and dark pictures of the rendered timeline.
// Run: node_modules/.bin/electron test/hidden-runner.cjs timeline-editor-app
const {app, nativeTheme} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve('test-results/timeline-editor-app-' + Date.now());
fs.mkdirSync(root, {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: [], pictures: []};
let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once('did-finish-load', async () => {
    const js = source => w.webContents.executeJavaScript(source);
    const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name); };
    const key = async (keyCode, modifiers = []) => {
      w.webContents.sendInputEvent({type: 'keyDown', keyCode, modifiers});
      if (keyCode.length === 1 && !modifiers.length) w.webContents.sendInputEvent({type: 'char', keyCode, modifiers});
      w.webContents.sendInputEvent({type: 'keyUp', keyCode, modifiers});
      await pause(120);
    };
    const open = async text => {
      await js(`(()=>{addTab({path:null,text:${JSON.stringify(text)},assets:{},meta:{}});switchMode(true);rich.focus();})()`);
      await pause(300);
    };
    const caretAt = async (selector, end) => {
      await js(`(()=>{const block=[...rich.children].find(n=>n.matches(${JSON.stringify(selector)})),walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT),nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);const node=${end}?nodes.at(-1):nodes[0],r=document.createRange();if(node)r.setStart(node,${end}?node.length:0);else r.setStart(block,0);r.collapse(true);rich.focus();getSelection().removeAllRanges();getSelection().addRange(r);})()`);
      await pause(60);
    };
    const text = () => js('currentText()');
    const caretInRich = () => js(`(()=>{const s=getSelection();return !!s.rangeCount&&rich.contains(s.anchorNode)})()`);
    const graphicSelected = () => js(`(()=>{const s=getSelection();if(!s.rangeCount||s.isCollapsed)return false;const r=s.getRangeAt(0);return r.startContainer===rich&&rich.childNodes[r.startOffset]?.matches?.('.notemind-graphic')&&r.endOffset===r.startOffset+1})()`);
    const dialogOpen = () => js(`!!document.querySelector('dialog.timeline-dialog[open]')`);
    try {
      w.setContentSize(1100, 800);
      w.webContents.focus();
      await js(`(async()=>{for(let n=0;n<200&&!window.NoteMindNotes?.ready;n++)await new Promise(r=>setTimeout(r,25));})()`);
      await pause(500);

      const labels = await js(`window.NoteMindMenus.insertItems().map(item=>item==='-'?'-':item.label)`);
      check(labels[labels.indexOf('Timeline…') - 1] === 'Date', 'Insert → Timeline… follows Date: ' + JSON.stringify(labels));

      // The popup on its own: Escape, invalid dates, a Save with and without changes.
      await js(`window.__edit=window.NoteMindGraphicBlocks.timelineEditor('- 2026: B\\n- 2025: A # first\\n',{editing:true});undefined`);
      await pause(200);
      check(await dialogOpen(), 'the editor opens');
      await key('Escape');
      check(await js('window.__edit') === null && !await dialogOpen(), 'Escape closes the editor without a change');
      await js(`window.__edit=window.NoteMindGraphicBlocks.timelineEditor('- 2026: B\\n- 2025: A # first\\nstray words\\n',{editing:true});undefined`);
      await pause(200);
      check(/1 line NoteMind could not read is kept/.test(await js(`document.querySelector('.timeline-dialog .graphic-kept').textContent`)), 'the editor says unread lines are kept');
      await js(`(()=>{const d=document.querySelector('.timeline-dialog .graphic-date');d.value='2025-13';d.dispatchEvent(new Event('input'));})()`);
      check(await js(`(()=>{const d=document.querySelector('.timeline-dialog .graphic-date');return d.getAttribute('aria-invalid')==='true'&&document.querySelector('.timeline-dialog button.default').disabled})()`), 'an invalid date is flagged and Save is disabled');
      await js(`(()=>{const d=document.querySelector('.timeline-dialog .graphic-date');d.value='2027';d.dispatchEvent(new Event('input'));document.querySelector('.timeline-dialog button.default').click();})()`);
      await pause(150);
      check(await js('window.__edit') === '- 2025: A # first\nstray words\n- 2027: B\n', 'Save returns the sorted source, comment and unread line kept: ' + JSON.stringify(await js('window.__edit')));
      await js(`window.__edit=window.NoteMindGraphicBlocks.timelineEditor('- 2025: A # first\\n',{editing:true});undefined`);
      await pause(200);
      await js(`document.querySelector('.timeline-dialog button.default').click()`);
      await pause(150);
      check(await js('window.__edit') === null, 'Save without a change leaves the block alone');

      // Markdown mode: Insert puts the block at the caret, not at the top.
      await js(`(()=>{addTab({path:null,text:'abc\\ndef',assets:{},meta:{}});switchMode(false);source.focus();source.setSelectionRange(3,3);})()`);
      await pause(200);
      await js(`window.NoteMindGraphicBlocks.create('timeline');undefined`);
      await pause(250);
      await js(`document.querySelector('.timeline-dialog button.default').click()`);
      await pause(250);
      const markdown = await js('source.value');
      check(/^abc\n\n```timeline\n[\s\S]*```\n\ndef$/.test(markdown), 'Markdown-mode Insert goes at the caret: ' + JSON.stringify(markdown));

      // Visual mode: Backspace and Delete next to a graphic select it first, and never join the paragraphs around it.
      const doc = 'Before paragraph\n\n```timeline\n- 2025-03: First # comment\n```\n\nAfter paragraph';
      await open(doc);
      await caretAt('p:last-of-type', false);
      await key('Backspace');
      check(await text() === doc && await graphicSelected(), 'Backspace after a graphic selects it and changes nothing');
      await key('Backspace');
      check(await text() === 'Before paragraph\n\nAfter paragraph', 'a second Backspace removes only the graphic: ' + JSON.stringify(await text()));
      await key('z', ['meta']);
      await pause(200);
      check(await text() === doc, 'one Undo brings it back: ' + JSON.stringify(await text()));
      await open(doc);
      await caretAt('p', true);
      await key('Delete');
      check(await text() === doc && await graphicSelected(), 'Delete before a graphic selects it and changes nothing');

      // After the editor closes, the caret is back in the text: Escape restores it, Save puts it after the graphic.
      await open(doc);
      await caretAt('p:last-of-type', false);
      await js(`window.NoteMindGraphicBlocks.edit(rich.querySelector('.notemind-graphic'));undefined`);
      await pause(250);
      await key('Escape');
      await pause(100);
      check(await caretInRich(), 'Escape puts the caret back in the text');
      await key('Q');
      check(await text() === doc.replace('After paragraph', 'QAfter paragraph'), 'typing after Escape lands where the caret was: ' + JSON.stringify(await text()));
      await open(doc);
      await caretAt('p', false);
      await js(`window.NoteMindGraphicBlocks.edit(rich.querySelector('.notemind-graphic'));undefined`);
      await pause(250);
      await js(`document.querySelector('.timeline-dialog button.default').click()`);
      await pause(200);
      check(await text() === doc, 'Save with no change keeps the comment and the block as written');
      await js(`window.NoteMindGraphicBlocks.edit(rich.querySelector('.notemind-graphic'));undefined`);
      await pause(250);
      await js(`(()=>{const t=document.querySelector('.timeline-dialog .graphic-title input');t.value='Plan';t.dispatchEvent(new Event('input'));document.querySelector('.timeline-dialog button.default').click();})()`);
      await pause(250);
      check(await caretInRich(), 'Save puts the caret back in the text');
      await key('Z');
      check(/```\n\nZAfter paragraph$/.test(await text()) && /title: Plan\n- 2025-03: First # comment/.test(await text()), 'typing after Save goes after the graphic: ' + JSON.stringify(await text()));

      // Caret gaps: a timeline that ends or starts the Notepad still has a line after or before it.
      await open('Before\n\n```timeline\n- 2025: A\n```');
      await caretAt('p', true);
      await key('Down');
      await key('Down');
      await key('Y');
      check(/```\n\nY$/.test(await text()), 'ArrowDown past a final timeline opens a line after it: ' + JSON.stringify(await text()));
      await open('```timeline\n- 2025: A\n```\n\nAfter');
      await caretAt('p', false);
      await key('Up');
      await key('Up');
      await key('X');
      check(/^X\n\n```timeline/.test(await text()), 'ArrowUp past a leading timeline opens a line before it: ' + JSON.stringify(await text()));

      // Pictures of the rendered timeline in both appearances.
      const sample = 'Project notes\n\n```timeline\ntitle: NoteMind timeline\ntoday: true\n- 2025-03: First sketch\n  note: Paper prototype\n  icon: ✏️\n- 2025-09-14: Launch\n  note: Shipped 1.0 to everyone who asked for it, with a much longer note that has to wrap onto a second line\n  color: green\n- 2026-01 .. 2026-03: Beta of the next big thing with a very long title that wraps\n  color: #222222\n- 2026-06: Later\n  color: purple\n```\n\n```timeline\nlayout: horizontal\nscale: time\n- 2025-01: Start\n- 2025-02 .. 2025-05: Build\n  color: orange\n- 2025-05-31: Review\n- 2025-09: Ship\n  color: green\nstray line\n```\n\nAfter the timelines.';
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        await open(sample);
        await pause(500);
        const file = path.join(process.env.NOTEMIND_SHOTS || root, 'timeline-' + theme + '.png');
        fs.writeFileSync(file, (await w.webContents.capturePage()).toPNG());
        report.pictures.push(file);
      }
      nativeTheme.themeSource = 'system';
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
    }
    fs.mkdirSync('test-results', {recursive: true});
    fs.writeFileSync('test-results/timeline-editor-app.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main.cjs'));
setTimeout(() => app.exit(1), 60000).unref();
