// The display reports the physical switches and tip, without contactPosition or pen:contact-point.
// Driver events supply the coordinates. A barrel press replaces the tip bit with Right or Middle.
require('./helpers/pen-sheet-check.cjs')('pen-buttons-driver', ({w, js, pause, sample, buttonOf, TIP, LOWER, UPPER}) => {
  const reportPen = async (buttons, tip) => {
    w.webContents.send('pen:buttons-push', {
      present: true, range: true, tip, lower: !!(buttons & LOWER), upper: !!(buttons & UPPER),
    });
    await pause(25);
  };
  const prepare = async () => {
    // The app must own the simulated pen, without ever focusing a real window.
    await js(`document.hasFocus=()=>true;window.dispatchEvent(new Event('focus'))`);
    await reportPen(0, false);
  };
  const hover = async (x, y, buttons, ms = 30) => {
    await reportPen(buttons, false);
    await sample('pointermove', x, y, buttons);
    await pause(ms);
  };
  // Exercise both paths in each run. The lower hold has no pressure but a confirmed tip.
  // The upper hold has real pen pressure before the asynchronous tip report arrives.
  const pressureOf = buttons => buttons & LOWER ? 0 : buttons & UPPER ? 0.7 : 0.5;
  const down = async (x, y, buttons) => {
    if (!(buttons & UPPER)) await reportPen(buttons, true);
    await sample('pointerdown', x, y, buttons || TIP, pressureOf(buttons));
    if (buttons & UPPER) await reportPen(buttons, true);
    await pause(40);
  };
  const move = async (x, y, buttons) => {
    await sample('pointermove', x, y, buttons || TIP, pressureOf(buttons));
    await pause(30);
  };
  const up = async (x, y, buttons) => {
    await reportPen(buttons, false);
    await sample('pointerup', x, y, 0, 0, buttonOf(buttons));
    await pause(700);
  };
  const play = async steps => {
    for (const [, , buttons, wait] of steps) {
      await reportPen(buttons, false);
      await pause(wait);
    }
  };
  return {prepare, hover, down, move, up, play};
});
