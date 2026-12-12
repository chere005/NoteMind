// Hidden app check: with real pointer input, a press between adjacent pictures places a text cursor there.
// A press between a picture and a heading (or a quote, list, code block, table or timeline) opens a Body paragraph there; ArrowUp and
// ArrowDown stop there too. A boundary with Body text opens its own line without changing the neighboring text.
// A click on the picture or timeline itself still selects it. Writes light and dark pictures of an opened gap.
// Run: node_modules/.bin/electron test/hidden-runner.cjs picture-heading-gap-app
// Run only the adjacent-picture checks by appending --adjacent-only.
// Run only the mixed-layout margin and style check by appending --purple-only.
// Run only the docked-picture gaps beside empty blocks by appending --empty-heading-only.
const {app, nativeTheme} = require('electron'), fs = require('node:fs'), path = require('node:path');
const adjacentOnly = process.argv.includes('--adjacent-only');
const purpleOnly = process.argv.includes('--purple-only');
const emptyHeadingOnly = process.argv.includes('--empty-heading-only');
const reportName = emptyHeadingOnly ? 'picture-empty-heading-gap-app' : purpleOnly ? 'picture-purple-gap-app' : adjacentOnly ? 'picture-adjacent-gap-app' : 'picture-heading-gap-app';
const root = path.resolve(process.env.NOTEMIND_GAP_ROOT || 'test-results/' + reportName + '-' + Date.now());
fs.mkdirSync(root, {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: [], pictures: [], purplePictures: []};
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
    const open = async (source, {assets = {'assets/pic.png': png}, meta = {}} = {}) => {
      await js(`(()=>{addTab({path:null,text:${JSON.stringify(source)},assets:${JSON.stringify(assets)},meta:${JSON.stringify(meta)}});
        switchMode(true);rich.focus();})()`);
      await js(`(async()=>{for(let n=0;n<80;n++){const images=[...rich.querySelectorAll('img[data-asset]')];if(images.every(img=>img.complete&&img.naturalWidth))break;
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
    async function verifyAdjacentPictures(pic) {
      const next = '![Second image](assets/next.png)';
      const assets = {'assets/pic.png': png, 'assets/next.png': png};
      const pointBetweenPictures = (margin, corner, right, wide) => js(`(()=>{
        const [first,second]=rich.querySelectorAll('img[data-asset]'),a=first.getBoundingClientRect(),b=second.getBoundingClientRect();
        const horizontal=Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)&&b.left>=a.right-1;
        // The pane divider extends six pixels over the scrolled editor's right edge.
        const edge=${wide}?Math.min(a.right-3,rich.parentElement.getBoundingClientRect().right-12):a.right-3;
        const x=Math.round(horizontal?(a.right+b.left)/2:${margin}?a.left-6:${corner}?a.left+2:${right}?edge:(Math.max(a.left,b.left)+Math.min(a.right,b.right))/2);
        const y=Math.round(horizontal?(Math.max(a.top,b.top)+Math.min(a.bottom,b.bottom))/2:${corner}?a.bottom-2:(a.bottom+b.top)/2);
        const target=document.elementFromPoint(x,y);
        return {x,y,horizontal,firstHeight:a.height,secondHeight:b.height,overhang:x>rich.getBoundingClientRect().right,inEditor:rich.parentElement.contains(target),target:target?.className||target?.tagName};
      })()`);
      const caretBesidePictures = position => js(`(()=>{
        const [first,second]=rich.querySelectorAll('img[data-asset]'),selection=getSelection();
        if(!first||!second||!selection.isCollapsed||!selection.rangeCount||!rich.contains(selection.anchorNode))return false;
        const caret=selection.getRangeAt(0),edge=document.createRange();
        const compare=(image,side)=>{edge[side==='before'?'setStartBefore':'setStartAfter'](image);edge.collapse(true);return caret.compareBoundaryPoints(Range.START_TO_START,edge);};
        if(${JSON.stringify(position)}==='before')return compare(first,'before')<=0;
        if(${JSON.stringify(position)}==='after')return compare(second,'after')>=0;
        return compare(first,'after')>=0&&compare(second,'before')<=0;
      })()`);
      const picturePoint = (index, height) => js(`(()=>{const rect=rich.querySelectorAll('img[data-asset]')[${index}].getBoundingClientRect();return {x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height*${height})};})()`);
      for (const example of [
        {name: 'adjacent standalone pictures near the left margin', separator: '\n\n', margin: true},
        {name: 'adjacent standalone pictures near the first bottom corner', separator: '\n\n', corner: true},
        {name: 'adjacent standalone pictures at the center', separator: '\n\n'},
        {name: 'adjacent standalone pictures with the first selected', separator: '\n\n', selected: true},
        {name: 'adjacent standalone pictures at the selected picture’s right edge', separator: '\n\n', selected: true, right: true},
        {name: 'wide pictures after scrolling horizontally', separator: '\n\n', wide: true, right: true},
        {name: 'pictures separated by a single Markdown newline', separator: '\n'},
        {name: 'imported picture panes in one paragraph', separator: '\n', panes: true},
        {name: 'side-by-side pictures separated by Markdown spaces', separator: '   ', horizontal: true},
      ]) {
        const width = example.wide ? 900 : example.horizontal ? 160 : null;
        const meta = width ? {imageWidths: {'assets/pic.png': width, 'assets/next.png': width}} : {};
        if (example.panes) meta.graphicsPanes = {'assets/pic.png': {version: 1}, 'assets/next.png': {version: 1}};
        await open(pic + example.separator + next, {assets, meta});
        if (example.wide) await js(`rich.parentElement.scrollLeft=rich.parentElement.scrollWidth`);
        if (example.selected) {
          const first = await picturePoint(0, .5);
          await click(first.x, first.y);
          check(await js(`NoteMindPicture.selected()?.dataset.asset`) === 'assets/pic.png', 'the first picture can be selected before clicking the gap');
        }
        const point = await pointBetweenPictures(!!example.margin, !!example.corner, !!example.right, !!example.wide);
        check(point.firstHeight > 0 && point.secondHeight > 0 && point.horizontal === !!example.horizontal,
          example.name + ': both pictures are visible in the intended layout: ' + JSON.stringify(point));
        if (example.wide) check(point.overhang && point.inEditor, 'the wide-picture click is inside the editor and outside the document column');
        await click(point.x, point.y);
        check(await caretBesidePictures('between') && !await js('NoteMindPicture.selected()'),
          example.name + ': clicking between puts the text cursor there: ' + JSON.stringify({point,blocks:await blocks()}));
        await type('Between');
        const written = await text();
        check(example.separator === '\n\n' ? written === [pic, 'Between', next].join('\n\n') :
          written.startsWith(pic) && written.endsWith(next) && written.slice(pic.length, -next.length).trim() === 'Between',
          example.name + ': typed text saves between the pictures: ' + JSON.stringify(written));
        if (example.margin) {
          for (const theme of ['light', 'dark']) {
            nativeTheme.themeSource = theme;
            await pause(200);
            const file = path.join(root, 'picture-adjacent-gap-' + theme + '.png');
            fs.writeFileSync(file, (await w.webContents.capturePage()).toPNG());
            report.pictures.push(file);
          }
          nativeTheme.themeSource = 'system';
        }
        if (example.wide) await js(`rich.parentElement.scrollLeft=0`);
      }

      const standalone = [pic, next].join('\n\n');
      await open(standalone, {assets});
      const firstEdge = await picturePoint(0, .02);
      await click(firstEdge.x, firstEdge.y);
      check(await caretBesidePictures('before'), 'vertical navigation starts at the caret before the first picture');
      for (const [move, stop] of [['Down', 'between'], ['Down', 'after'], ['Up', 'between'], ['Up', 'before']]) {
        await key(move);
        check(await caretBesidePictures(stop) && !await js('NoteMindPicture.selected()'),
          'Arrow' + move + ' reaches the ' + stop + ' position in the picture run: ' + JSON.stringify(await blocks()));
      }
      check(await text() === standalone, 'moving across picture boundaries leaves the document unchanged');
      await key('Down');
      await type('Keyboard');
      check(await text() === [pic, 'Keyboard', next].join('\n\n'), 'typing at the keyboard stop saves a paragraph between the pictures');

      await open([pic, next].join('\n'), {assets});
      for (const [index, move] of [[0, 'Down'], [1, 'Up']]) {
        const point = await picturePoint(index, .5);
        await click(point.x, point.y);
        check(await js('NoteMindPicture.selected()?.dataset.asset') === ['assets/pic.png', 'assets/next.png'][index],
          'the picture before Arrow' + move + ' is selected in the shared paragraph');
        await key(move);
        check(await caretBesidePictures('between') && !await js('NoteMindPicture.selected()'),
          'Arrow' + move + ' from a selected picture reaches the shared paragraph boundary');
      }
      for (const [move, stop] of [['Down', 'after'], ['Up', 'between'], ['Up', 'before']]) {
        await key(move);
        check(await caretBesidePictures(stop), 'Arrow' + move + ' reaches the ' + stop + ' spot for pictures in the same paragraph');
      }
    }

    async function verifyMixedLayoutMargins(pic, timeline) {
      const opening = 'The opening paragraph has several lines of ordinary writing. There is enough text to wrap and to distinguish the end of this paragraph from a new line underneath it. The next block is an image.';
      const following = 'This paragraph follows the timeline. It has its own text and needs to remain independent when a new line is inserted before or after it. Another image follows this paragraph.';
      const firstAsset = 'assets/pic.png', secondAsset = 'assets/lower.png';
      const note = [opening, pic, '## References', '## Field notes', timeline, following, '![Another image](' + secondAsset + ')'];
      const original = note.join('\n\n');
      const openMixed = () => open(original, {
        assets: { [firstAsset]: png, [secondAsset]: png },
        meta: { graphicsPanes: {
          [firstAsset]: { version: 1, docked: true },
          [secondAsset]: { version: 1, docked: true },
        } },
      });
      const cases = [
        {name: 'Body to image', at: 1, from: 0, end: true, key: 'Down'},
        {name: 'image to heading', at: 2, from: 2, end: false, key: 'Up'},
        {name: 'heading to timeline', at: 4, from: 3, end: true, key: 'Down'},
        {name: 'timeline to Body', at: 5, from: 5, end: false, key: 'Up'},
        {name: 'Body to second image', at: 6, from: 5, end: true, key: 'Down'},
      ];
      const margin = (at, offset) => js(`(()=>{
        const above=rich.children[${at - 1}],below=rich.children[${at}];
        below.scrollIntoView({block:'center',inline:'nearest'});
        const upper=above.getBoundingClientRect(),lower=below.getBoundingClientRect();
        const bounds=rich.getBoundingClientRect(),paper=rich.parentElement.getBoundingClientRect();
        const x=Math.round(bounds.left+${offset}),y=Math.round((upper.bottom+lower.top)/2);
        return {x,y,space:lower.top-upper.bottom,onPaper:x>=paper.left&&x<paper.right&&y>=paper.top&&y<paper.bottom};
      })()`);
      const assertBodyLine = async (item, before, context) => {
        const after = await blocks();
        const [line] = after.splice(item.at, 1);
        check((line === 'gap' || line === 'p:') && await caretBlock() === item.at && await style() === 'p' &&
          JSON.stringify(after) === JSON.stringify(before), context + ' opens a new Body line at ' + item.at + ': ' + JSON.stringify(after));
        check(await text() === original, context + ' changes no Markdown until the line is used');
      };
      const expectedText = (at, addition) => [...note.slice(0, at), addition, ...note.slice(at)].join('\n\n');
      for (const item of cases) {
        for (const offset of [-6, 7]) {
          await openMixed();
          const before = await blocks();
          const spot = await margin(item.at, offset);
          const context = item.name + ' mouse ' + (offset < 0 ? 'in the left paper inset' : 'inside the text inset');
          check(spot.onPaper && spot.space > 0, context + ' has visible whitespace: ' + JSON.stringify(spot));
          await click(spot.x, spot.y);
          await assertBodyLine(item, before, context);
          if (offset > 0) {
            await type('Inserted text');
            check(await text() === expectedText(item.at, 'Inserted text'), context + ' saves a standalone paragraph');
          }
        }
        await openMixed();
        const before = await blocks();
        await caretAt(item.from, item.end);
        await key(item.key);
        const context = item.name + ' Arrow' + item.key;
        await assertBodyLine(item, before, context);
        await type('Typed after the arrow');
        check(await text() === expectedText(item.at, 'Typed after the arrow'), context + ' keeps the typed text in the new paragraph');
      }

      await openMixed();
      const before = await blocks(), item = cases[2], spot = await margin(item.at, -6);
      await click(spot.x, spot.y);
      await assertBodyLine(item, before, 'the line receiving a text style');
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        await pause(350);
        const file = path.join(root, 'picture-purple-gap-' + theme + '.png');
        fs.writeFileSync(file, (await w.webContents.capturePage()).toPNG());
        report.purplePictures.push(file);
      }
      nativeTheme.themeSource = 'system';
      w.webContents.send('menu:command', 'fmtHeading2');
      await pause(150);
      check(await style() === 'h2' && await caretBlock() === item.at, 'Heading 2 changes the style of the new Body line');
      await type('Inserted styled heading');
      check(await text() === expectedText(item.at, '## Inserted styled heading'), 'the styled line saves as Heading 2 between the preceding heading and timeline: ' + JSON.stringify(await text()));

      await openMixed();
      const menuSpot = await margin(item.at, 7);
      await click(menuSpot.x, menuSpot.y);
      const centerOf = selector => js(`(()=>{const e=${selector},r=e.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
      const picker = await centerOf(`document.getElementById('heading')`);
      await click(picker.x, picker.y);
      const heading = await centerOf(`[...document.querySelectorAll('.float-menu button')].find(e=>e.textContent.trim()==='Heading 3')`);
      await click(heading.x, heading.y);
      check(await style() === 'h3' && await caretBlock() === item.at, 'the style picker changes the new line to Heading 3');
      await type('Inserted from the style picker');
      check(await text() === expectedText(item.at, '### Inserted from the style picker'), 'the line retains the style chosen in the menu');
    }

    async function verifyEmptyHeadingMargins(pic, timeline) {
      const firstAsset = 'assets/pic.png';
      const secondAsset = 'assets/later.png';
      const second = `![Later picture](${secondAsset})`;
      const firstHeading = '## Following notes';
      const secondHeading = '## Later notes';
      const note = ['Body text before the first docked picture.', pic, '## ', firstHeading, timeline,
        'Body text between the timeline and the later picture.', second, '## ', '## ', '## ', secondHeading];
      const original = note.join('\n\n');
      const options = {
        assets: { [firstAsset]: png, [secondAsset]: png },
        meta: { graphicsPanes: {
          [firstAsset]: {version: 1, docked: true}, [secondAsset]: {version: 1, docked: true},
        } },
      };
      const spotAt = (picture, neighbor, xOffset, row, before = false) => js(`(()=>{
        const pane=rich.children[${picture}].querySelector('.graphics-pane:not(.floating-graphics)'),
          neighbor=rich.children[${neighbor}],wrap=rich.parentElement;
        neighbor.scrollIntoView({block:'center',inline:'nearest'});
        const image=pane.getBoundingClientRect(),next=neighbor.getBoundingClientRect(),
          column=rich.getBoundingClientRect(),viewport=wrap.getBoundingClientRect();
        const before=${before},direction=before?-1:1;
        const edge=before?Math.floor(image.top)-1:Math.ceil(image.bottom);
        const last=before?Math.ceil(next.bottom)+3:Math.floor(next.top)-3;
        const row=${JSON.stringify(row)},x=Math.round(column.left+${xOffset});
        const y=row==='edge'?edge:row==='near'?edge+direction*Math.min(8,Math.abs(last-edge)):Math.round(edge+(last-edge)*.8);
        const target=document.elementFromPoint(x,y);
        return {x,y,edge,last,hit:target?.className||target?.tagName,
          inGap:(last-y)*direction>=0&&x>=viewport.left&&x<viewport.right&&y>=viewport.top&&y<viewport.bottom};
      })()`);
      const insert = async (spot, label, source, renderedIndex, sourceIndex = renderedIndex) => {
        const before = await blocks();
        await click(spot.x, spot.y);
        const after = await blocks(), at = await caretBlock();
        const [line] = after.splice(at, 1);
        check(at === renderedIndex && (line === 'gap' || line === 'p:') && await style() === 'p' &&
          JSON.stringify(after) === JSON.stringify(before) && await text() === source.join('\n\n'),
        label + ' opens its own Body line immediately beside the picture: ' + JSON.stringify({spot, at, line, after}));
        await type('Words beside picture');
        check(await text() === [...source.slice(0, sourceIndex), 'Words beside picture', ...source.slice(sourceIndex)].join('\n\n'),
          label + ' saves its own Body paragraph and preserves existing blocks: ' + JSON.stringify(await text()));
      };
      for (const item of [
        {image: pic, heading: firstHeading, emptyCount: 1},
        {image: second, heading: secondHeading, emptyCount: 3},
      ]) {
        const picture = note.indexOf(item.image), heading = note.indexOf(item.heading);
        for (const xOffset of [-6, 12]) for (const row of ['edge', 'near', 'lower margin']) {
          await open(original, options);
          const before = await blocks();
          const spot = await spotAt(picture, heading, xOffset, row);
          const label = `${item.emptyCount} empty H2 blocks, ${row}, ${xOffset < 0 ? 'left inset' : 'inside the paper'}`;
          const empty = before.slice(picture + 1, heading);
          check(before[picture] === 'picture' && empty.length === item.emptyCount && empty.every(block => block === 'h2:') &&
            spot.inGap, label + ' has the intended docked layout: ' + JSON.stringify({spot, before}));
          await insert(spot, label, note, picture + 1);
        }
      }

      await open(original, options);
      await caretAt(note.indexOf(firstHeading), false);
      await key('Up');
      check(await caretBlock() === 2 && (await blocks())[2] === 'gap' && await style() === 'p',
        'ArrowUp skips the empty H2 and opens a Body line immediately after the picture');

      const above = [firstHeading, '## ', '## ', pic, 'Body text below the picture.', timeline];
      for (const [xOffset, row] of [[-6, 'edge'], [12, 'upper margin']]) {
        await open(above.join('\n\n'), options);
        const spot = await spotAt(3, 0, xOffset, row, true);
        check(spot.inGap, 'there is room above the picture under two empty H2 blocks: ' + JSON.stringify(spot));
        await insert(spot, 'two empty H2 blocks above the picture, ' + row, above, 3);
      }

      await open(above.join('\n\n'), options);
      await caretAt(0, true);
      await key('Down');
      check(await caretBlock() === 3 && (await blocks())[3] === 'gap' && await style() === 'p',
        'ArrowDown skips the empty H2 blocks and opens a Body line immediately before the picture');

      const bare = [firstHeading, pic, secondHeading, timeline];
      for (const before of [false, true]) {
        await open(bare.join('\n\n'), options);
        const height = await js(`(()=>{
          const blank=document.createElement('div');
          rich.children[1].insertAdjacentElement('${before ? 'beforebegin' : 'afterend'}',blank);
          return blank.getBoundingClientRect().height;
        })()`);
        const spot = await spotAt(before ? 2 : 1, before ? 0 : 3, -6, 'near', before);
        check(height === 0 && spot.inGap, 'a zero-height DIV sits beside the docked picture: ' + JSON.stringify({height, spot}));
        await insert(spot, 'zero-height DIV ' + (before ? 'above' : 'below') + ' the picture', bare, 2, before ? 1 : 2);
      }

      const folded = [firstHeading, pic, 'Ordinary text in a hidden paragraph.', secondHeading, timeline];
      await open(folded.join('\n\n'), options);
      await js(`rich.children[2].classList.add('heading-folded')`);
      const foldedSpot = await spotAt(1, 3, 12, 'near');
      check(foldedSpot.inGap && await js(`rich.children[2].getBoundingClientRect().height===0`),
        'a folded paragraph is outside the visible layout');
      await insert(foldedSpot, 'folded paragraph below the picture', folded, 2);

      await open(bare.join('\n\n'), options);
      const blank = await js(`(()=>{
        const line=document.createElement('p');
        line.dataset.fixtureBlank='';
        line.append(document.createElement('br'));
        rich.children[1].insertAdjacentElement('afterend',line);
        return line.getBoundingClientRect().height;
      })()`);
      const spot = await spotAt(1, 2, -6, 'edge');
      check(blank > 0 && spot.inGap, 'a visible, editable Body line follows the docked picture: ' + JSON.stringify({blank, spot}));
      const before = await blocks();
      await click(spot.x, spot.y);
      check(await js(`rich.children[2].matches('p[data-fixture-blank]')`) && await caretBlock() === 2 && await style() === 'p' &&
        JSON.stringify(await blocks()) === JSON.stringify(before), 'the boundary click reuses the existing blank Body line');
      await type('Words in existing line');
      check(await text() === [bare[0], pic, 'Words in existing line', ...bare.slice(2)].join('\n\n'),
        'typing in the reused line saves its own Body paragraph: ' + JSON.stringify(await text()));
    }

    async function run() {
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
      if (emptyHeadingOnly) {
        await verifyEmptyHeadingMargins(pic, timeline);
        return;
      }
      if (purpleOnly) {
        await verifyMixedLayoutMargins(pic, timeline);
        return;
      }
      await verifyAdjacentPictures(pic);
      if (adjacentOnly) return;
      await verifyMixedLayoutMargins(pic, timeline);
      await verifyEmptyHeadingMargins(pic, timeline);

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

      // Both sides of a picture open their own Body line between it and neighboring text.
      await open(['Before', pic, 'After'].join('\n\n'));
      spot = await boundary(0, 1);
      await click(spot.x, spot.y);
      check(await caretBlock() === 1 && (await blocks())[1] === 'gap', 'the boundary above a picture opens its own Body line');
      await type('Above');
      spot = await boundary(2, 3);
      await click(spot.x, spot.y);
      check(await caretBlock() === 3 && (await blocks())[3] === 'gap', 'the boundary below a picture opens its own Body line');
      await type('Below');
      check(await text() === ['Before', 'Above', pic, 'Below', 'After'].join('\n\n'), 'typing at both boundaries keeps the original paragraphs');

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

      // ArrowDown from text stops before the picture, then between the picture and the heading.
      await open(['Intro', pic, '# COVID-19'].join('\n\n'));
      await caretAt(0, true);
      await key('Down');
      check(JSON.stringify(await blocks()) === JSON.stringify(['p:Intro', 'gap', 'picture', 'h1:COVID-19']),
        'ArrowDown stops in a Body line before the picture: ' + JSON.stringify(await blocks()));
      await key('Down');
      check(JSON.stringify(await blocks()) === JSON.stringify(['p:Intro', 'picture', 'gap', 'h1:COVID-19']),
        'the next ArrowDown stops in a Body line after the picture: ' + JSON.stringify(await blocks()));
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
    }
    try {
      await run();
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      fs.writeFileSync(path.join(root, 'failure.png'), (await w.webContents.capturePage()).toPNG());
    }
    fs.mkdirSync('test-results', {recursive: true});
    fs.writeFileSync(path.resolve('test-results', reportName + '.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
const appSource = process.env.NOTEMIND_TEST_APP || path.resolve('src');
// Keep background OCR out of this caret fixture, including its native telemetry shutdown.
require(path.join(appSource, 'ocr', 'index-images.cjs')).createIndexer = () => Object.assign(
  async () => ({count: 0, errors: []}),
  {activity() {}, foreground: async run => run(), dispose: async () => {}},
);
require(path.join(appSource, 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 90000).unref();
