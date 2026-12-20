// Replay the same gestures and assertions on the real sheet, varying only the source of the pen input.
const {app, shell} = require('electron'), fs = require('node:fs'), path = require('node:path');

module.exports = function penSheetCheck(name, input) {
  const results = path.resolve('test-results');
  fs.mkdirSync(results, {recursive: true});
  const root = fs.mkdtempSync(path.join(results, name + '-'));
  process.env.NOTEMIND_DATA = root;
  delete process.env.NOTEMIND_HOME;
  delete process.env.NOTEMIND_WORKSPACES;
  shell.trashItem = async () => { throw Error('Unexpected Trash request in the pen sheet check'); };
  app.setPath('documents', root);
  app.disableHardwareAcceleration();
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const report = {root, checks: []};
  let started = false;
  const TIP = 1, LOWER = 2, UPPER = 4;
  app.on('browser-window-created', (_, w) => {
    if (started) return;
    started = true;
    w.webContents.setBackgroundThrottling(false);
    w.webContents.once('did-finish-load', async () => {
      const js = source => w.webContents.executeJavaScript(source);
      const check = (ok, message) => { if (!ok) throw Error(message); report.checks.push(message); };
      // One pen sample on the sheet: `x`, `y` as fractions of it, the side buttons and whether the tip touches.
      const buttonOf = buttons => buttons & LOWER ? 2 : buttons & UPPER ? 1 : 0;
      const sample = (type, x, y, buttons, pressure = 0, button = type === 'pointerdown' ? buttonOf(buttons) : -1) =>
        js(`(()=>{const s=document.querySelector('[data-tablet=surface]'),
        r=s.getBoundingClientRect();s.dispatchEvent(new PointerEvent('${type}',{bubbles:true,cancelable:true,pointerId:7,
        pointerType:'pen',isPrimary:true,button:${button},
        buttons:${buttons},pressure:${pressure},clientX:r.left+r.width*${x},clientY:r.top+r.height*${y}}))})()`);
      const {prepare, hover, down, move, up, play} = input({w, js, pause, sample, buttonOf, TIP, LOWER, UPPER});
      // A side button pressed and let go in the air, the pen over the sheet; twice for a double tap.
      const tapSteps = (button, x = 0.5, y = 0.5) => [[x, y, button, 70], [x, y, 0, 10]];
      const doubleTap = async button => { await play([...tapSteps(button), [0.5, 0.5, 0, 90], ...tapSteps(button)]); await pause(300); };
      // The first button tapped, the second pressed and then held (the chord's arm).
      const arm = (first, second) => play([...tapSteps(first), [0.5, 0.5, 0, 90], [0.5, 0.5, second, 20]]);
      const strokes = () => js(`(()=>{const host=document.querySelector('[data-tablet=host]'),
        key=Object.getOwnPropertyNames(host).find(name=>name.startsWith('__reactFiber'));let fiber=host[key];
        while(fiber&&!fiber.memoizedProps?.page?.strokes)fiber=fiber.return;
        return fiber.memoizedProps.page.strokes.map(s=>({y:s.points[0].y,x:s.points[Math.floor(s.points.length/2)].x,count:s.points.length}))})()`);
      const view = () => js(`(()=>{const s=document.querySelector('[data-tablet=surface]');
        return {zoom:Number(s.dataset.precisionZoom),viewport:JSON.parse(s.dataset.sheetViewport)}})()`);
      const selected = () => js(`!!document.querySelector('[data-ink-selection=outline]')`);
      const write = async y => {
        await down(0.2, y, 0);
        for (const x of [0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) await move(x, y, 0);
        await up(0.8, y, 0);
      };
      try {
        w.setContentSize(1440, 900);
        await pause(2500);
        if (await js(`document.getElementById('pane').hidden`)) await js(`document.getElementById('paneToggle').click()`);
        await js(`window.dispatchEvent(new CustomEvent('notemind-command',{detail:'source:tablet'}))`);
        await pause(1500);

        await prepare?.();
        await write(0.3);
        await write(0.6);
        const drawn = await strokes();
        check(drawn.length === 2, 'The plain tip writes two strokes');

        // Bottom button: delete on tap, only when the tip touches.
        for (const x of [0.3, 0.5, 0.7]) await hover(x, 0.3, LOWER);
        check((await strokes()).length === 2, 'Bottom button held while hovering over ink erases nothing');
        await down(0.5, 0.3, LOWER);
        await up(0.5, 0.3, LOWER);
        await hover(0.5, 0.3, 0, 100);
        const now = await strokes();
        check(now.length === 1 && Math.abs(now[0].y - drawn[1].y) < 1e-9, 'Bottom button held, tip tapped on a stroke: that stroke (and only it) is deleted');

        // Bottom button double-tap: Undo. Top button double-tap: Redo.
        await doubleTap(LOWER);
        check((await strokes()).length === 2, 'Bottom button double-tap is Undo: the deleted stroke is back');
        await doubleTap(UPPER);
        check((await strokes()).length === 1, 'Top button double-tap is Redo: the stroke is deleted again');
        await doubleTap(LOWER);
        check((await strokes()).length === 2, 'Undo once more, ready for the next steps');

        // Top button: hold and tap-and-drag makes a selection box; hovering with it held selects nothing.
        for (const x of [0.2, 0.5]) await hover(x, 0.6, UPPER);
        check(!(await selected()), 'Top button held while hovering selects nothing');
        await down(0.1, 0.5, UPPER);
        for (const [x, y] of [[0.3, 0.55], [0.6, 0.65], [0.9, 0.72]]) await move(x, y, UPPER);
        await up(0.9, 0.72, UPPER);
        await pause(300);
        check(await selected(), 'Top button held, tip dragged over a stroke: the stroke is selected');
        // A missed initial press can still select the stroke by starting at the first move.
        const outline = await js(`(() => {
          const rect = document.querySelector('[data-ink-selection=outline] rect');
          return ['x', 'y', 'width', 'height'].map(key => Number(rect.getAttribute(key)) / 1000);
        })()`);
        check([0.1, 0.5, 0.8, 0.22].every((value, i) => Math.abs(outline[i] - value) < 0.02),
          'Selection follows the entire drag from the first press: ' + JSON.stringify(outline));
        check((await strokes()).length === 2, 'Selecting erases nothing');
        await js(`window.dispatchEvent(new CustomEvent('notemind-command',{detail:'pen:clearSelection'}))`);
        await pause(300);
        check(!(await selected()), 'The selection clears');
        await hover(0.5, 0.5, 0, 100);

        // Chords. Top then bottom, held: scroll, which does nothing until the page is zoomed in.
        let before = await view();
        await arm(UPPER, LOWER);
        await down(0.5, 0.5, LOWER);
        await move(0.6, 0.6, LOWER);
        await move(0.7, 0.7, LOWER);
        await up(0.7, 0.7, LOWER);
        await hover(0.5, 0.5, 0, 100);
        let after = await view();
        check(after.zoom === before.zoom && (await strokes()).length === 2, 'Scroll chord on a page that is not zoomed in changes nothing and erases nothing');

        // Bottom then top, held: zoom. Hovering with it held zooms nothing; touching and dragging up zooms in.
        await arm(LOWER, UPPER);
        for (const y of [0.5, 0.4, 0.3]) await hover(0.5, y, UPPER);
        check((await view()).zoom === before.zoom, 'Zoom chord while hovering zooms nothing');
        await down(0.5, 0.5, UPPER);
        for (const y of [0.45, 0.4, 0.35, 0.3, 0.25]) await move(0.5, y, UPPER);
        await up(0.5, 0.25, UPPER);
        const zoomed = await view();
        check(zoomed.zoom > before.zoom * 1.3, 'Zoom chord, tip dragged up: zoomed in (' + before.zoom + ' to ' + zoomed.zoom + ')');
        check((await strokes()).length === 2, 'Zooming selects and erases nothing');
        await down(0.5, 0.3, UPPER);
        for (const y of [0.35, 0.4, 0.45, 0.5, 0.55]) await move(0.5, y, UPPER);
        await up(0.5, 0.55, UPPER);
        const back = await view();
        check(back.zoom < zoomed.zoom, 'A second drag in the same hold, tip dragged down: zoomed out (' + zoomed.zoom + ' to ' + back.zoom + ')');
        await down(0.5, 0.3, UPPER);
        for (const y of [0.25, 0.2, 0.15, 0.1]) await move(0.5, y, UPPER);
        await up(0.5, 0.1, UPPER);
        const zoomedAgain = await view();
        await hover(0.5, 0.5, 0, 100);
        check(zoomedAgain.zoom > 1.3, 'Zoomed in again for the scroll check');

        // Top then bottom, held, on a zoomed page: scroll moves the view.
        before = await view();
        await arm(UPPER, LOWER);
        await down(0.5, 0.5, LOWER);
        // Pan toward the stroke so it stays reachable at the default drawing scale.
        for (const [x, y] of [[0.45, 0.55], [0.4, 0.6], [0.35, 0.65]]) await move(x, y, LOWER);
        await up(0.35, 0.65, LOWER);
        await hover(0.5, 0.5, 0, 100);
        after = await view();
        check(Math.abs(after.viewport.x - before.viewport.x) > 1e-4 || Math.abs(after.viewport.y - before.viewport.y) > 1e-4,
          'Scroll chord on a zoomed page moves the view');
        check(after.zoom === before.zoom && (await strokes()).length === 2, 'Scrolling changes no zoom and erases nothing');

        // After a chord the buttons are the buttons again: aim at where the first stroke is on screen now (the view is zoomed and moved).
        const where = async index => {
          const stroke = (await strokes())[index], {viewport} = await view();
          return [(stroke.x - viewport.x) / viewport.width, (stroke.y - viewport.y) / viewport.height];
        };
        const [fx, fy] = await where(0);
        check(fx > 0 && fx < 1 && fy > 0 && fy < 1, 'The first stroke is on screen after the chords: ' + [fx, fy]);
        await down(fx, fy, LOWER);
        await up(fx, fy, LOWER);
        await hover(fx, fy, 0, 100);
        check((await strokes()).length === 1, 'After the chord, the bottom button held and tapped deletes again');
        await doubleTap(LOWER);
        check((await strokes()).length === 2, 'After the chord, the bottom button double-tap is still Undo');
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        try { fs.writeFileSync(path.join(root, 'failure.png'), (await w.webContents.capturePage()).toPNG()); } catch { /* none */ }
      }
      fs.writeFileSync(path.join(results, name + '.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 150000).unref();
};
