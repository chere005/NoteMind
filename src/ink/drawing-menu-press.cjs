// A Mac sends `contextmenu` at the press of the right button, Windows at its release. On a drawing a right drag selects and moves ink,
// so the menu opens only once the button is up again without having moved: at the press it would cover the ink and take the rest of the drag.
const SLOP = 6;
function whenReleasedInPlace(event, open) {
  if (!event.buttons) { open(); return; }
  const view = event.currentTarget.ownerDocument.defaultView, { clientX, clientY } = event, types = ['pointermove', 'pointerup', 'pointercancel', 'blur'];
  const follow = next => {
    const dragged = next.type === 'pointermove' ? Math.hypot(next.clientX - clientX, next.clientY - clientY) >= SLOP : next.type !== 'pointerup';
    if (next.type === 'pointermove' && !dragged) return;
    for (const type of types) view.removeEventListener(type, follow, true);
    // After the release itself has been handled, as on Windows.
    if (!dragged) view.setTimeout(open, 0);
  };
  for (const type of types) view.addEventListener(type, follow, true);
}
module.exports = { whenReleasedInPlace };
