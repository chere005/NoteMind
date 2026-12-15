// Real drags for the sidebar tests: the mouse goes down on a draggable row and moves, Chrome starts the drag and reports it over the
// debugger (Input.setInterceptDrags), then the drag events go to the target point. `js(fn, ...args)` runs fn in the page.
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function dragDriver({dbg, js}) {
  const label = row => (row.querySelector('.name,.title')?.textContent || row.textContent).replace(/^[▾▸] /, '');
  const pointNow = (name, fraction) => js((name, fraction) => {
    const row = [...document.querySelectorAll('#sidebarTree .tree-row, #sidebarTree .strip-chip')].find(node => (node.querySelector('.name,.title')?.textContent || node.textContent).replace(/^[▾▸] /, '') === name);
    if (!row) return null;
    const rect = row.getBoundingClientRect();
    return {x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height * fraction)};
  }, name, fraction);
  // the sidebar repaints after a change: wait until the row stays where it is
  async function rowPoint(name, fraction = .5) {
    let last = null;
    for (let tries = 0; tries < 40; tries++) {
      const now = await pointNow(name, fraction);
      if (now && last && now.x === last.x && now.y === last.y) return now;
      last = now; await pause(120);
    }
    return last;
  }
  const marks = () => js(() => [...document.querySelectorAll('#sidebarTree .drop-target,#sidebarTree .drop-before,#sidebarTree .drop-after')].map(node => node.className.match(/drop-(target|before|after)/)[0]).concat(document.getElementById('sidebarTree').classList.contains('drop-root') ? ['drop-root'] : []));
  const mouse = (type, x, y, extra = {}) => dbg.sendCommand('Input.dispatchMouseEvent', {type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra});
  // `where` returns the target point once the drag has started (a strip of folders may appear first). Returns the indicators seen over it.
  async function dragRow(from, where, {release = true, hold = null, pressed = null} = {}) {
    const start = await rowPoint(from);
    if (!start) throw Error('No row ' + from);
    let listener;
    const got = new Promise(resolve => { listener = (event, method, params) => { if (method === 'Input.dragIntercepted') resolve(params.data); }; });
    dbg.on('message', listener);
    await mouse('mouseMoved', start.x, start.y, {button: 'none', buttons: 0});
    await mouse('mousePressed', start.x, start.y);
    if (pressed) await pressed();   // runs with the button down, before the pointer moves
    for (let step = 1; step <= 4; step++) await mouse('mouseMoved', start.x + step * 3, start.y + step * 3);
    const drag = await Promise.race([got, pause(3000).then(() => null)]);
    dbg.removeListener('message', listener);
    if (!drag) { await mouse('mouseReleased', start.x, start.y); throw Error('The drag of ' + from + ' did not start'); }
    const target = await where();
    if (!target) { await mouse('mouseReleased', start.x, start.y); throw Error('No target for the drag of ' + from); }
    const send = (type, point) => dbg.sendCommand('Input.dispatchDragEvent', {type, x: point.x, y: point.y, data: drag});
    await send('dragEnter', target); await send('dragOver', target); await pause(80); await send('dragOver', target);
    const seen = {marks: await marks()};
    // `hold(move)` runs while the drag rests over the target; move(point) drags on to another point, where the drop then happens.
    let end = target;
    if (hold) await hold(async point => { end = point; await send('dragOver', point); await pause(80); await send('dragOver', point); });
    if (release) await send('drop', end);
    else await send('dragCancel', end).catch(() => {});
    await mouse('mouseReleased', end.x, end.y);
    return seen;
  }
  const at = (name, fraction) => () => rowPoint(name, fraction);
  return {rowPoint, marks, dragRow, at, label};
}

module.exports = {dragDriver, pause};
