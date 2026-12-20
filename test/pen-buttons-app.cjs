// The driver's pen events carry both the tip bit and the side buttons.
require('./helpers/pen-sheet-check.cjs')('pen-buttons-app', ({js, pause, sample, TIP}) => {
  const hover = async (x, y, buttons, ms = 30) => { await sample('pointermove', x, y, buttons); await pause(ms); };
  const down = async (x, y, buttons) => { await sample('pointerdown', x, y, buttons | TIP, 0.5); await pause(40); };
  const move = async (x, y, buttons) => { await sample('pointermove', x, y, buttons | TIP, 0.5); await pause(30); };
  const up = async (x, y, buttons) => { await sample('pointerup', x, y, buttons); await pause(700); };
  // Timed button sequences run inside the page, so the gaps are the page's own timers and not this process's round trips.
  const play = steps => js(`(async()=>{const s=document.querySelector('[data-tablet=surface]'),r=s.getBoundingClientRect();
    for(const [x,y,buttons,wait] of ${JSON.stringify(steps)}){
      s.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,cancelable:true,pointerId:7,pointerType:'pen',isPrimary:true,
        button:-1,buttons,pressure:0,clientX:r.left+r.width*x,clientY:r.top+r.height*y}));
      await new Promise(done=>setTimeout(done,wait))}})()`);
  return {hover, down, move, up, play};
});
