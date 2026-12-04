// Hidden app check: with real pointer input, a press on the boundary between a picture and a heading (or a quote,
// list, code block, table or timeline) opens a Body paragraph there, on either side of the picture; ArrowUp and
// ArrowDown stop there too; a boundary with a Body paragraph keeps the press for that paragraph; and a click on the
// picture or timeline itself still selects it. Writes light and dark pictures of an opened gap.
// Run: node_modules/.bin/electron test/hidden-runner.cjs picture-heading-gap-app
const {app, nativeTheme} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(process.env.NOTEMIND_GAP_ROOT || 'test-results/picture-heading-gap-app-' + Date.now());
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
    const cdp = w.webContents.debugger;
    const mouse = (type, x, y, extra = {}) => cdp.sendCommand('Input.dispatchMouseEvent', {type, x, y,
      button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0,
      clickCount: type === 'mouseMoved' ? 0 : 1, ...extra});
    const click = async (x, y) => {
      await mouse('mouseMoved', x, y);
      await pause(40);
      await mouse('mousePressed', x, y);
      await pause(30);
      await mouse('mouseReleased', x, y);
      await pause(200);
    };
    const key = async keyCode => {
      w.webContents.sendInputEvent({type: 'keyDown', keyCode});
      w.webContents.sendInputEvent({type: 'keyUp', keyCode});
      await pause(150);
    };
    const type = async value => { await cdp.sendCommand('Input.insertText', {text: value}); await pause(300); };
    const text = () => js('currentText()');
    // What sits in the note, in order: 'picture', 'graphic', 'gap' for an unused opened gap, or the tag and text.
    const blocks = () => js(`[...rich.children].filter(e=>!e.hasAttribute('data-editor-tail')).map(e=>
      e.matches('.notemind-graphic')?'graphic':e.classList.contains('image-paragraph')?'picture':
      e.querySelector('[data-editor-control="image-gap"]')?'gap':e.tagName.toLowerCase()+':'+[...e.childNodes].filter(n=>!(n.nodeType===1&&n.hasAttribute('data-editor-control'))).map(n=>n.textContent).join('').trim())`);
    const caretBlock = () => js(`(()=>{const s=getSelection();if(!s.rangeCount)return -1;let n=s.getRangeAt(0).startContainer;
      while(n&&n.parentNode!==rich)n=n.parentNode;return n?[...rich.children].indexOf(n):-1})()`);
    const style = () => js(`document.getElementById('heading').dataset.style`);
    let png = '';
    const open = async source => {
      await js(`(()=>{addTab({path:null,text:${JSON.stringify(source)},assets:{'assets/pic.png':${JSON.stringify(png)}},meta:{}});
        switchMode(true);rich.focus();})()`);
      await js(`(async()=>{for(let n=0;n<80;n++){const i=rich.querySelector('img[data-asset]');if(!i||i.complete&&i.naturalWidth)break;
        await new Promise(r=>setTimeout(r,25));}})()`);
      await pause(300);
    };
    // The middle of the space between top-level blocks a and b (indexes into rich.children).
    const boundary = (a, b) => js(`(()=>{const k=[...rich.children],r=k[${a}].getBoundingClientRect(),s=k[${b}].getBoundingClientRect(),
      e=rich.getBoundingClientRect();return {x:Math.round(e.left+Math.min(r.width,e.width)/2),y:Math.round((r.bottom+s.top)/2),space:s.top-r.bottom}})()`);
    const caretAt = async (index, end) => {
      await js(`(()=>{const block=rich.children[${index}],walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT),nodes=[];
        while(walker.nextNode())if(walker.currentNode.data.trim()&&!walker.currentNode.parentElement.closest('[data-editor-control]'))nodes.push(walker.currentNode);const node=${end}?nodes.at(-1):nodes[0],r=document.createRange();
        r.setStart(node,${end}?node.length:0);r.collapse(true);rich.focus();getSelection().removeAllRanges();getSelection().addRange(r);})()`);
      await pause(80);
    };
    try {
      w.setContentSize(1100, 900);
      w.webContents.focus();
      cdp.attach('1.3');
      await js(`(async()=>{for(let n=0;n<200&&!window.NoteMindNotes?.ready;n++)await new Promise(r=>setTimeout(r,25));})()`);
      await pause(500);
      png = await js(`(()=>{const c=document.createElement('canvas');c.width=480;c.height=220;const g=c.getContext('2d');
        g.fillStyle='#3a7bd5';g.fillRect(0,0,480,220);g.fillStyle='#f4c542';g.beginPath();g.arc(240,110,70,0,7);g.fill();
        return c.toDataURL('image/png').split(',')[1]})()`);
      const pic = '![Image](assets/pic.png)';
      const timeline = '```timeline\n- 2025: A\n```';

      // A press between a picture and each kind of block that is not a Body paragraph opens a Body line there.
      const cases = [
        {name: 'picture then heading', source: [pic, '# COVID-19', 'After'], at: 1},
        {name: 'heading then picture', source: ['# COVID-19', pic, 'After'], at: 1},
        {name: 'picture then quote', source: [pic, '> Quoted', 'After'], at: 1},
        {name: 'picture then list', source: [pic, '- One\n- Two', 'After'], at: 1},
        {name: 'picture then code block', source: [pic, '```\ncode\n```', 'After'], at: 1},
        {name: 'picture then table', source: [pic, '| a | b |\n| --- | --- |\n| 1 | 2 |', 'After'], at: 1},
        {name: 'timeline then heading', source: [timeline, '## Plan', 'After'], at: 1},
        {name: 'heading then timeline', source: ['## Plan', timeline, 'After'], at: 1},
      ];
      for (const item of cases) {
        const shoot = async label => {
          if (item.name !== 'picture then heading') return;
          for (const theme of ['light', 'dark']) {
            nativeTheme.themeSource = theme;
            await pause(400);
            const file = path.join(root, 'picture-heading-gap-' + label + '-' + theme + '.png');
            fs.writeFileSync(file, (await w.webContents.capturePage()).toPNG());
            report.pictures.push(file);
          }
          nativeTheme.themeSource = 'system';
          await pause(200);
        };
        await open(item.source.join('\n\n'));
        const before = await blocks();
        const baseline = await text();
        const spot = await boundary(item.at - 1, item.at);
        check(spot.space > 0, item.name + ': there is space between the blocks: ' + JSON.stringify(spot));
        await click(spot.x, spot.y);
        const order = await blocks();
        check(order[item.at] === 'gap' && order.length === before.length + 1,
          item.name + ': a click on the boundary opens a line there: ' + JSON.stringify(order));
        check(await caretBlock() === item.at, item.name + ': the text cursor is in that line');
        check(await style() === 'p', item.name + ': the style menu shows Body');
        await shoot('open');
        await type('Between');
        await shoot('typed');
        // The first block holds no blank line; the rest is as the serializer writes it (a list as '-   One').
        const cut = baseline.indexOf('\n\n');
        const expected = baseline.slice(0, cut) + '\n\nBetween' + baseline.slice(cut);
        check(cut > 0 && baseline.startsWith(item.source[0]), item.name + ': the note opens as written: ' + JSON.stringify(baseline));
        // Saving from the rich view writes list markers as '-   One'; that is the serializer, not the gap.
        const markers = value => value.replace(/^(\s*(?:[-*+]|\d+\.))\s+/gm, '$1 ');
        check(markers(await text()) === markers(expected), item.name + ': typed text saves as its own paragraph: ' + JSON.stringify(await text()));
      }

      // A click that opens a line and then goes elsewhere leaves nothing behind.
      await open([pic, '# COVID-19', 'After'].join('\n\n'));
      let spot = await boundary(0, 1);
      await click(spot.x, spot.y);
      check((await blocks())[1] === 'gap', 'the line opens before a heading');
      const after = await js(`(()=>{const r=rich.children[3].getBoundingClientRect();return {x:Math.round(r.left+20),y:Math.round(r.top+r.height/2)}})()`);
      await click(after.x, after.y);
      check(JSON.stringify(await blocks()) === JSON.stringify(['picture', 'h1:COVID-19', 'p:After']),
        'an unused line goes away when the cursor leaves: ' + JSON.stringify(await blocks()));
      check(await text() === [pic, '# COVID-19', 'After'].join('\n\n'), 'and the note is unchanged');

      // Both sides of a picture lead into the neighboring Body text at the correct end.
      await open(['Before', pic, 'After'].join('\n\n'));
      spot = await boundary(0, 1);
      await click(spot.x, spot.y);
      check(await caretBlock() === 0, 'the boundary above a picture puts the cursor in the preceding Body paragraph');
      await type(' above');
      spot = await boundary(1, 2);
      await click(spot.x, spot.y);
      check(await caretBlock() === 2, 'the boundary below a picture puts the cursor in the following Body paragraph');
      await type('Below ');
      check(await text() === ['Before above', pic, 'Below After'].join('\n\n'), 'typing at both boundaries keeps the original paragraphs');

      const picturePoint = (x, y) => js(`(()=>{const r=rich.querySelector('img[data-asset]').getBoundingClientRect();
        return {x:Math.round(r.left+r.width*${x}),y:Math.round(r.top+r.height*${y})}})()`);
      await open(pic);
      spot = await picturePoint(.5, .02);
      await click(spot.x, spot.y);
      check(await caretBlock() === 0 && (await blocks())[0] === 'gap', 'clicking the top edge of the first picture opens a line before it');
      await type('Above');
      spot = await picturePoint(.5, .98);
      await click(spot.x, spot.y);
      check(await caretBlock() === 2, 'clicking the bottom edge of the last picture puts the cursor after it');
      await type('Below');
      check(await text() === ['Above', pic, 'Below'].join('\n\n'), 'typing on either side of a lone picture saves both lines');
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        await pause(350);
        const file = path.join(root, 'picture-both-sides-' + theme + '.png');
        fs.writeFileSync(file, (await w.webContents.capturePage()).toPNG());
        report.pictures.push(file);
      }
      nativeTheme.themeSource = 'system';

      for (const [move, index, expected] of [
        ['Left', 0, ['Typed', pic]], ['Up', 0, ['Typed', pic]],
        ['Right', 1, [pic, 'Typed']], ['Down', 1, [pic, 'Typed']],
      ]) {
        await open(pic);
        spot = await picturePoint(.5, .5);
        await click(spot.x, spot.y);
        check(await js(`NoteMindPicture.selected()?.dataset.asset`) === 'assets/pic.png', 'the center selects the picture before ' + move);
        await key(move);
        check(await caretBlock() === index && !await js(`NoteMindPicture.selected()`), move + ' places a text cursor beside the selected picture');
        await type('Typed');
        check(await text() === expected.join('\n\n'), move + ' then typing saves text on the expected side');
      }

      await open('Before ' + pic + ' after');
      spot = await picturePoint(.01, .5);
      await click(spot.x, spot.y);
      await type('left ');
      spot = await picturePoint(.99, .5);
      await click(spot.x, spot.y);
      await type(' right');
      const inline = await text();
      check(inline.replaceAll('\u00a0', ' ') === 'Before left ' + pic + ' right after',
        'left and right edges of an inline picture keep the text in one paragraph: ' + JSON.stringify(inline));

      // ArrowDown from the text above the picture stops between the picture and the heading.
      await open(['Intro', pic, '# COVID-19'].join('\n\n'));
      await caretAt(0, true);
      await key('Down');
      check(JSON.stringify(await blocks()) === JSON.stringify(['p:Intro', 'picture', 'gap', 'h1:COVID-19']),
        'ArrowDown passes the picture to the line above the heading: ' + JSON.stringify(await blocks()));
      await type('D');
      check(await text() === ['Intro', pic, 'D', '# COVID-19'].join('\n\n'), 'ArrowDown, then typing: ' + JSON.stringify(await text()));
      // ArrowUp from the start of the heading stops right above it.
      await open([pic, '# COVID-19', 'After'].join('\n\n'));
      await caretAt(1, false);
      await key('Up');
      check((await blocks())[1] === 'gap' && await caretBlock() === 1, 'ArrowUp from a heading under a picture opens the line above it');
      await type('U');
      check(await text() === [pic, 'U', '# COVID-19', 'After'].join('\n\n'), 'ArrowUp, then typing: ' + JSON.stringify(await text()));
      // ArrowDown from the end of a heading stops right below it, above the picture.
      await open(['# COVID-19', pic, 'After'].join('\n\n'));
      await caretAt(0, true);
      await key('Down');
      check((await blocks())[1] === 'gap' && await caretBlock() === 1, 'ArrowDown from a heading above a picture opens the line below it');
      await type('N');
      check(await text() === ['# COVID-19', 'N', pic, 'After'].join('\n\n'), 'ArrowDown, then typing: ' + JSON.stringify(await text()));
      // A code block and a table pad their text, and a code block carries its language button: the arrows still
      // stop at the picture from their first or last line.
      const code = '```\na\nb\n```';
      const table = '| a | b |\n| --- | --- |\n| 1 | 2 |';
      const arrows = [
        {name: 'ArrowDown from the last line of a code block above a picture', source: [code, pic, 'After'], from: 0, end: true, key: 'Down', expect: [code, 'Z', pic, 'After']},
        {name: 'ArrowUp from the first line of a code block under a picture', source: [pic, code, 'After'], from: 1, end: false, key: 'Up', expect: [pic, 'Z', code, 'After']},
        {name: 'ArrowDown from the last row of a table above a picture', source: [table, pic, 'After'], from: 0, end: true, key: 'Down', expect: [table, 'Z', pic, 'After']},
        {name: 'ArrowUp from the first row of a table under a picture', source: [pic, table, 'After'], from: 1, end: false, key: 'Up', expect: [pic, 'Z', table, 'After']},
      ];
      for (const item of arrows) {
        await open(item.source.join('\n\n'));
        await caretAt(item.from, item.end);
        await key(item.key);
        check((await blocks())[1] === 'gap' && await caretBlock() === 1, item.name + ' opens the line: ' + JSON.stringify(await blocks()) + ' caret ' + await caretBlock());
        await type('Z');
        check(await text() === item.expect.join('\n\n'), item.name + ', then typing: ' + JSON.stringify(await text()));
      }
      // From a line that is not the edge one the arrow stays inside the code block or table.
      for (const item of [
        {name: 'ArrowDown from the first line of a code block above a picture', source: [code, pic, 'After'], from: 0, end: false, key: 'Down'},
        {name: 'ArrowUp from the last row of a table under a picture', source: [pic, table, 'After'], from: 1, end: true, key: 'Up'},
      ]) {
        await open(item.source.join('\n\n'));
        await caretAt(item.from, item.end);
        await key(item.key);
        check(!(await blocks()).includes('gap') && await caretBlock() === item.from, item.name + ' stays in it: ' + JSON.stringify(await blocks()));
      }
      // The caret after a code block's final line break has no box of its own; ArrowDown from there stops too.
      await open([code, pic, 'After'].join('\n\n'));
      const trailing = await js(`(()=>{const pre=rich.children[0],walker=document.createTreeWalker(pre,NodeFilter.SHOW_TEXT);let last=null;
        while(walker.nextNode())if(!walker.currentNode.parentElement.closest('[data-editor-control]'))last=walker.currentNode;
        const r=document.createRange();r.setStart(last,last.length);r.collapse(true);rich.focus();getSelection().removeAllRanges();getSelection().addRange(r);
        return JSON.stringify(last.data)})()`);
      await pause(80);
      await key('Down');
      check((await blocks())[1] === 'gap', 'ArrowDown from the very end of a code block (' + trailing + ') opens the line: ' + JSON.stringify(await blocks()));

      // A click on the picture still selects it, and its resize handle still takes the press.
      await open([pic, '# COVID-19', 'After'].join('\n\n'));
      const middle = await js(`(()=>{const r=rich.querySelector('img[data-asset]').getBoundingClientRect();
        return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
      await click(middle.x, middle.y);
      check(await js(`NoteMindPicture.selected()?.dataset.asset`) === 'assets/pic.png', 'a click on the picture selects it');
      const handle = await js(`(()=>{const h=document.querySelector('.picture-selection:not([hidden]) .picture-resize-handle');if(!h)return null;
        const r=h.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
      check(!!handle, 'the selected picture shows its resize handle');
      const width = await js(`rich.querySelector('img[data-asset]').getBoundingClientRect().width`);
      await mouse('mouseMoved', handle.x, handle.y);
      await mouse('mousePressed', handle.x, handle.y);
      for (let step = 1; step <= 6; step++) { await mouse('mouseMoved', handle.x - step * 20, handle.y - step * 9, {button: 'left', buttons: 1}); await pause(30); }
      await mouse('mouseReleased', handle.x - 120, handle.y - 54);
      await pause(300);
      const resized = await js(`rich.querySelector('img[data-asset]').getBoundingClientRect().width`);
      check(resized < width - 40 && !(await blocks()).includes('gap'),
        'the resize handle still resizes the picture and opens no line: ' + width + ' -> ' + resized);
      // A click on a timeline still selects it.
      await open([timeline, '## Plan', 'After'].join('\n\n'));
      const graphic = await js(`(()=>{const r=rich.querySelector('.notemind-graphic').getBoundingClientRect();
        return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
      await click(graphic.x, graphic.y);
      check(await js(`[...document.querySelectorAll('.graphic-selection')].some(b=>!b.hidden)`) &&
        !(await blocks()).includes('gap'), 'a click on a timeline selects it');
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      fs.writeFileSync(path.join(root, 'failure.png'), (await w.webContents.capturePage()).toPNG());
    }
    fs.mkdirSync('test-results', {recursive: true});
    fs.writeFileSync('test-results/picture-heading-gap-app.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main.cjs'));
setTimeout(() => app.exit(1), 90000).unref();
