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
      check(labels[labels.indexOf('Timeline…') - 1] === 'Date Format', 'Insert → Timeline… follows the date actions: ' + JSON.stringify(labels));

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

      // Resizing: a click selects the timeline with the picture's box, on the block's one frame (the graphic's own
      // box); the corner handle changes the width the timeline lays itself out in, live, with text at its normal size;
      // letting go writes width: N into the fence as one Undo step, and Escape during the drag puts it back. Real
      // pointer input: sendInputEvent mouse events do not make working pointer-capture drags, CDP Input.dispatchMouseEvent does.
      const cdp = w.webContents.debugger;
      cdp.attach('1.3');
      const mouse = (type, x, y, extra = {}) => cdp.sendCommand('Input.dispatchMouseEvent', {type, x, y, button: type === 'mouseMoved' && !extra.buttons ? 'none' : 'left', buttons: 0, clickCount: type === 'mouseMoved' ? 0 : 1, ...extra});
      const press = async (x, y) => { await mouse('mousePressed', x, y, {buttons: 1}); };
      const moveHeld = async (x, y) => { await mouse('mouseMoved', x, y, {button: 'left', buttons: 1}); await pause(30); };
      const release = async (x, y) => { await mouse('mouseReleased', x, y); await pause(150); };
      const click = async (x, y) => { await press(x, y); await release(x, y); };
      const rect = selector => js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();return r&&{x:r.left,y:r.top,w:r.width,h:r.height}})()`);
      const svgWidth = () => js(`rich.querySelector('.notemind-graphic svg').getBoundingClientRect().width`);
      // The drawn width over the viewBox width: 1 when the drawing is laid out at its frame (text at its normal size).
      const drawScale = () => js(`(()=>{const s=rich.querySelector('.notemind-graphic svg');return Math.round(s.getBoundingClientRect().width/Number(s.getAttribute('viewBox').split(' ')[2])*100)/100;})()`);
      const oneFrame = () => js(`(()=>{const b=rich.querySelector('.notemind-graphic').getBoundingClientRect(),s=rich.querySelector('.notemind-graphic svg').getBoundingClientRect();return Math.abs(b.width-s.width)<1.5&&Math.abs(b.height-s.height)<1.5&&Math.abs(b.left-s.left)<1;})()`);
      const sized = 'Intro\n\n```timeline\ntitle: Resize me # keep\nfoo: bar\n- 2025-01: Start\n- 2026-01: Finish\n  note: Long enough to wrap when narrower\n```\n\nAfter';
      const withWidth = n => sized.replace('title: Resize me # keep\n', 'title: Resize me # keep\nwidth: ' + n + '\n');
      await open(sized);
      const natural = await svgWidth(), naturalHeight = (await rect('.notemind-graphic svg')).h;
      check(natural > 300 && await oneFrame() && await drawScale() === 1, 'the timeline is drawn, and its block is exactly the graphic: ' + natural);
      let r = await rect('.notemind-graphic');
      await click(r.x + r.w / 2, r.y + 30);
      const box = await rect('.graphic-selection');
      check(box && Math.abs(box.w - r.w) < 2 && Math.abs(box.h - r.h) < 2 && Math.abs(box.x - r.x) < 2 && !await js(`document.querySelector('.graphic-selection').hidden`), 'a click selects the timeline with the selection box on its frame');
      let h = await rect('.graphic-selection .picture-resize-handle');
      check(Math.abs(h.x + h.w / 2 - (r.x + r.w)) < 3 && Math.abs(h.y + h.h / 2 - (r.y + r.h)) < 3, 'the resize handle sits on the bottom-right corner');
      // Smaller: laid out again live at the new width, text at its size, taller as the note wraps.
      let hx = h.x + h.w / 2, hy = h.y + h.h / 2;
      await press(hx, hy);
      for (let step = 1; step <= 5; step++) await moveHeld(hx - step * 24, hy);
      await pause(60);
      const live = await svgWidth();
      check(Math.abs(live - (natural - 120)) < 3 && await drawScale() === 1 && await oneFrame() && await text() === sized, 'the drawing lays itself out live at the drag, text at its size, the source waits: ' + live);
      const liveBox = await rect('.graphic-selection');
      check(Math.abs(liveBox.w - live) < 2, 'the selection box follows the frame live');
      await release(hx - 120, hy);
      const smaller = Math.round(natural - 120);
      check(await text() === withWidth(smaller), 'letting go writes width into the fence and nothing else: ' + JSON.stringify(await text()));
      check(Math.abs(await svgWidth() - smaller) < 2 && await drawScale() === 1 && (await rect('.notemind-graphic svg')).h > naturalHeight, 'the timeline is laid out at the new width, taller, not scaled');
      check(!await js(`document.querySelector('.graphic-selection').hidden`), 'the resized timeline stays selected');
      await key('z', ['meta']);
      await pause(250);
      check(await text() === sized, 'one Undo restores the natural size: ' + JSON.stringify(await text()));
      // Larger: the frame grows to the editor's width and no further (wider would only be shrunk to fit).
      r = await rect('.notemind-graphic');
      await click(r.x + r.w / 2, r.y + 30);
      h = await rect('.graphic-selection .picture-resize-handle'); hx = h.x + h.w / 2; hy = h.y + h.h / 2;
      await press(hx, hy);
      for (let step = 1; step <= 6; step++) await moveHeld(hx + step * 150, hy + step * 5);
      await release(hx + 900, hy + 30);
      const larger = Number((await text()).match(/\nwidth: (\d+)\n/)?.[1]);
      const column = await js(`rich.clientWidth`);
      check(Math.abs(larger - column) <= 2 && Math.abs(await svgWidth() - larger) < 2 && await drawScale() === 1, 'dragging larger stops at the editor width, laid out there: ' + larger + ' / ' + column);
      // Escape during a drag puts it back.
      r = await rect('.notemind-graphic');
      await click(r.x + r.w / 2, r.y + 30);
      h = await rect('.graphic-selection .picture-resize-handle'); hx = h.x + h.w / 2; hy = h.y + h.h / 2;
      const before = await text(), shown = await svgWidth();
      await press(hx, hy);
      for (let step = 1; step <= 4; step++) await moveHeld(hx - step * 50, hy);
      await pause(60);
      check(await svgWidth() < shown - 100, 'the drag narrows it live');
      await cdp.sendCommand('Input.dispatchKeyEvent', {type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
      await cdp.sendCommand('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
      await pause(60);
      await release(hx - 200, hy);
      check(await text() === before && Math.abs(await svgWidth() - shown) < 2, 'Escape during the drag cancels it');
      // Display Size… and Reset Size from the context menu.
      const runItem = label => js(`(()=>{const node=rich.querySelector('.notemind-graphic'),item=window.NoteMindGraphicBlocks.items(node).find(i=>i.label===${JSON.stringify(label)});if(item.disabled)return 'disabled';item.run();return 'ran';})()`);
      await runItem('Display Size…');
      await pause(150);
      await js(`(()=>{const d=document.querySelector('dialog.graphic-size-dialog[open]');d.querySelector('input').value='480';d.querySelector('[data-apply]').click();})()`);
      await pause(200);
      check(await text() === withWidth(480) && Math.abs(await svgWidth() - 480) < 2 && await drawScale() === 1, 'Display Size… writes the width it is laid out in: ' + JSON.stringify(await text()));
      check(await runItem('Reset Size') === 'ran', 'Reset Size is offered for a sized timeline');
      await pause(200);
      check(await text() === sized, 'Reset Size removes the width line and nothing else: ' + JSON.stringify(await text()));
      check(await runItem('Reset Size') === 'disabled', 'Reset Size is off for a timeline at its natural size');
      await runItem('Display Size…');
      await pause(150);
      const least = await js(`NoteMindDocument.graphics.minWidthOf(NoteMindDocument.graphics.kinds.timeline,rich.querySelector('.notemind-graphic').getAttribute('data-source'))`);
      check(await js(`(()=>{const d=document.querySelector('dialog.graphic-size-dialog[open]'),f=d.querySelector('input');f.value=String(${least}-1);const below=!f.checkValidity();d.querySelector('[data-cancel]').click();return below&&f.min===String(${least});})()`), 'Display Size… does not offer less than the narrowest layout: ' + least);
      // Dragging far left stops at the narrowest width this timeline lays itself out in.
      r = await rect('.notemind-graphic');
      await click(r.x + r.w / 2, r.y + 30);
      h = await rect('.graphic-selection .picture-resize-handle'); hx = h.x + h.w / 2; hy = h.y + h.h / 2;
      await press(hx, hy);
      for (let step = 1; step <= 6; step++) await moveHeld(hx - step * 150, hy);
      await pause(60);
      check(Math.abs(await svgWidth() - least) < 2, 'the live drawing stops at the minimum: ' + await svgWidth() + ' / ' + least);
      await release(hx - 900, hy);
      check(await text() === withWidth(least), 'letting go there writes the minimum: ' + JSON.stringify(await text()));
      await key('z', ['meta']);
      await pause(250);
      // The editor popup keeps the width and edits it.
      await open(withWidth(400));
      await js(`window.NoteMindGraphicBlocks.edit(rich.querySelector('.notemind-graphic'));undefined`);
      await pause(250);
      check(await js(`document.querySelector('.timeline-dialog .graphic-width').value`) === '400', 'the editor shows the width');
      await js(`document.querySelector('.timeline-dialog button.default').click()`);
      await pause(200);
      check(await text() === withWidth(400), 'Save without a change keeps the width line as written');
      await js(`window.NoteMindGraphicBlocks.edit(rich.querySelector('.notemind-graphic'));undefined`);
      await pause(250);
      await js(`(()=>{const f=document.querySelector('.timeline-dialog .graphic-width');f.value='90';f.dispatchEvent(new Event('input'));})()`);
      check(await js(`document.querySelector('.timeline-dialog button.default').disabled`), 'a width out of range disables Save');
      await js(`(()=>{const f=document.querySelector('.timeline-dialog .graphic-width');f.value='';f.dispatchEvent(new Event('input'));document.querySelector('.timeline-dialog button.default').click();})()`);
      await pause(250);
      check(!/\nwidth:/.test(await text()), 'an empty Width field saves automatic width: ' + JSON.stringify(await text()));
      // A two-entry horizontal timeline hugs its entries: no full-column frame around a small drawing.
      await open('Intro\n\n```timeline\nlayout: horizontal\n- 2020-02-01: Covid\n- 2026-12-02: Today\n```\n\nAfter');
      check(await svgWidth() < 450 && await oneFrame() && await js(`rich.querySelector('.notemind-graphic').getBoundingClientRect().width<rich.clientWidth-100`), 'a two-entry horizontal timeline hugs its entries: ' + await svgWidth());
      // A timeline whose narrowest layout is wider than the column (data-wide) keeps its own width and scrolls
      // sideways at full size; its handle is on the visible frame, and dragging it changes nothing (any width it could
      // write would still scroll).
      const wide = 'Intro\n\n```timeline\nlayout: horizontal\n' + Array.from({length: 40}, (_, i) => '- ' + (2000 + i) + ': Entry ' + i + '\n').join('') + '```\n\nAfter';
      await open(wide);
      const wideColumn = await js(`rich.querySelector('.notemind-graphic').getBoundingClientRect().width`), wideLeast = await js(`NoteMindDocument.graphics.minWidthOf(NoteMindDocument.graphics.kinds.timeline,rich.querySelector('.notemind-graphic').getAttribute('data-source'))`);
      check(wideLeast > wideColumn && await js(`rich.querySelector('.notemind-graphic').hasAttribute('data-wide')`) && await svgWidth() > 3000 && await drawScale() === 1, 'the wide timeline is drawn at full size and scrolls: ' + await svgWidth() + ' / ' + wideLeast);
      r = await rect('.notemind-graphic');
      await click(r.x + 100, r.y + r.h / 2);
      h = await rect('.graphic-selection .picture-resize-handle'); hx = h.x + h.w / 2; hy = h.y + h.h / 2;
      check(Math.abs(hx - (r.x + wideColumn)) < 3 && await js(`document.elementFromPoint(${hx},${hy})?.classList.contains('picture-resize-handle')`), 'a selected wide timeline\'s handle is on the visible frame and can be pressed: ' + hx + ' / ' + wideColumn);
      await press(hx, hy);
      for (let step = 1; step <= 5; step++) await moveHeld(hx - step * 20, hy);
      await pause(60);
      const wideLive = {w: await svgWidth(), scale: await drawScale()};
      await release(hx - 100, hy);
      check(wideLive.w > 3000 && wideLive.scale === 1 && await text() === wide && await svgWidth() > 3000 && await drawScale() === 1, 'dragging a timeline that cannot fit the column neither shrinks it nor writes a width: ' + JSON.stringify(wideLive));
      // Any timeline that can fit the column is laid out at the width it is shown, never shrunk: five entries,
      // spacing by date, a saved width wider than the column, long vertical ones; and again when the window narrows.
      const five = 'Intro\n\n```timeline\nlayout: horizontal\n' + Array.from({length: 5}, (_, i) => '- ' + (2000 + i) + ': Entry ' + i + '\n').join('') + '```\n\nAfter';
      const editorColumn = () => js(`(()=>{const s=getComputedStyle(rich),z=Number(getComputedStyle(rich).zoom)||1;return Math.floor(rich.getBoundingClientRect().width/z-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight));})()`);
      const atColumn = async name => { const c = await editorColumn(), w = await svgWidth(); check(await drawScale() === 1 && Math.abs(w - c) <= 2 && !await js(`rich.querySelector('.notemind-graphic').hasAttribute('data-wide')`) && await oneFrame(), name + ' is laid out at the column, text at its size: ' + w + ' / ' + c); };
      await open(five); await atColumn('five horizontal entries');
      await open(five.replace('layout: horizontal\n', 'layout: horizontal\nwidth: 700\n')); await atColumn('a saved width wider than the column');
      w.setContentSize(820, 800); await pause(400);
      await atColumn('after the window narrows, the saved width');
      w.setContentSize(1100, 800); await pause(400);
      await open('Intro\n\n```timeline\nlayout: horizontal\nscale: time\ntoday: true\n- 2020: Start\n- 2021-02 .. 2022-05: Build\n- 2024: Ship\n```\n\nAfter'); await atColumn('spacing by date');
      await open('Intro\n\n```timeline\n' + Array.from({length: 40}, (_, i) => '- ' + (2000 + i) + ': Entry number ' + i + ' with a fairly long title to wrap\n').join('') + '```\n\nAfter');
      check(await drawScale() === 1 && await svgWidth() <= await editorColumn() + 1, 'forty vertical entries are not shrunk: ' + await svgWidth());
      // Six entries are wider than the column at their natural spacing, so they are laid out at the column's width;
      // dragging the frame narrower lays them out at that width with text at its normal size.
      const six = 'Intro\n\n```timeline\nlayout: horizontal\n' + Array.from({length: 6}, (_, i) => '- ' + (2000 + i) + ': Entry ' + i + '\n').join('') + '```\n\nAfter';
      await open(six);
      r = await rect('.notemind-graphic');
      await atColumn('six entries');
      await click(r.x + 100, r.y + r.h / 2);
      h = await rect('.graphic-selection .picture-resize-handle'); hx = h.x + h.w / 2; hy = h.y + h.h / 2;
      await press(hx, hy);
      for (let step = 1; step <= 5; step++) await moveHeld(hx - step * 20, hy);
      await release(hx - 100, hy);
      const sixSaved = Number((await text()).match(/\nwidth: (\d+)\n/)?.[1]);
      check(Math.abs(sixSaved - Math.round(r.w - 100)) <= 3 && Math.abs(await svgWidth() - sixSaved) < 2 && await drawScale() === 1 && await oneFrame(), 'dragging it narrower lays it out within the column, text at its size: ' + sixSaved + ' / ' + r.w);
      cdp.detach();

      // Pictures of the rendered timeline in both appearances.
      const sample = 'Project notes\n\n```timeline\ntitle: NoteMind timeline\ntoday: true\n- 2025-03: First sketch\n  note: Paper prototype\n  icon: ✏️\n- 2025-09-14: Launch\n  note: Shipped 1.0 to everyone who asked for it, with a much longer note that has to wrap onto a second line\n  color: green\n- 2026-01 .. 2026-03: Beta of the next big thing with a very long title that wraps\n  color: #222222\n- 2026-06: Later\n  color: purple\n```\n\n```timeline\nlayout: horizontal\nscale: time\n- 2025-01: Start\n- 2025-02 .. 2025-05: Build\n  color: orange\n- 2025-05-31: Review\n- 2025-09: Ship\n  color: green\nstray line\n```\n\nAfter the timelines.';
      const wider = 'Five entries, then twelve at their narrowest\n\n```timeline\nlayout: horizontal\n' + Array.from({length: 5}, (_, i) => '- ' + (2000 + i) + '-0' + (i + 1) + ': Entry ' + i + ' title\n  note: A note for entry ' + i + '\n').join('') + '```\n\n```timeline\nlayout: horizontal\nwidth: 160\n' + Array.from({length: 12}, (_, i) => '- 2004-' + String(i + 1).padStart(2, '0') + ': Entry number ' + i + ' long title\n').join('') + '```\n\n```timeline\n- 2020-02-01: Covid\n```\n\nAfter.';
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        for (const [name, doc] of [['timeline', sample], ['timeline-fit', wider]]) {
          await open(doc);
          await pause(500);
          const file = path.join(process.env.NOTEMIND_SHOTS || root, name + '-' + theme + '.png');
          fs.writeFileSync(file, (await w.webContents.capturePage()).toPNG());
          report.pictures.push(file);
        }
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
