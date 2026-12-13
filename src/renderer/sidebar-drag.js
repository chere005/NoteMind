((root, factory) => { if (typeof module !== 'undefined' && module.exports) module.exports = factory(); else root.sidebarDrag = factory(); })(globalThis, () => {
  // Address arithmetic for dragging rows in the sidebar of a container project (docs/NM-FORMAT-v2.md section 8.2). An address is the
  // list of indices from the root of project.json's items; moveItem(addr, parent, index) takes the destination's address before the
  // move and an index counted before the item is taken out of its old list.
  const same = (a, b) => a.length === b.length && a.every((n, i) => n === b[i]);
  const startsWith = (addr, base) => base.length <= addr.length && base.every((n, i) => addr[i] === n);
  const valid = addr => Array.isArray(addr) && addr.every(n => Number.isSafeInteger(n) && n >= 0);
  // Where dropping `drag` on `target` puts it: {parent, index} (index null = the end), or null when the drop means nothing (itself, into
  // its own descendants, or where it already is). position: 'before' | 'after' | 'inside' (target is a group) | 'end' (the root's end).
  function dropPlan(drag, target, position) {
    if (!valid(drag) || !drag.length) return null;
    if (position === 'end') return { parent: [], index: null };
    if (!valid(target) || !target.length) return null;
    if (position === 'inside') return startsWith(target, drag) ? null : { parent: [...target], index: null };
    if (position !== 'before' && position !== 'after') return null;
    if (startsWith(target, drag)) return null;
    const parent = target.slice(0, -1), index = target[target.length - 1] + (position === 'after' ? 1 : 0);
    if (same(parent, drag.slice(0, -1))) { const from = drag[drag.length - 1]; if (index === from || index === from + 1) return null; }
    return { parent, index };
  }
  // Move Up / Move Down: the plan to pass the nearest visible sibling in that direction. `siblings` = [{visible}] of the item's list.
  function stepPlan(addr, direction, siblings) {
    if (!valid(addr) || !addr.length) return null;
    const at = addr[addr.length - 1], step = direction === 'up' ? -1 : 1;
    for (let i = at + step; i >= 0 && i < siblings.length; i += step) {
      if (siblings[i]?.visible === false) continue;
      return { parent: addr.slice(0, -1), index: direction === 'up' ? i : i + 1 };
    }
    return null;
  }
  // The part of a row the pointer is over: a note or file splits at the middle; a group has a top quarter (before), a bottom quarter
  // when it is collapsed (after) and otherwise means "inside".
  function zone(isGroup, collapsed, fraction) {
    if (!isGroup) return fraction < .5 ? 'before' : 'after';
    if (fraction < .25) return 'before';
    if (fraction > .75 && collapsed) return 'after';
    return 'inside';
  }
  // Spring-loaded groups: a drag that stays over one collapsed group for `delay` ms opens it. over(key) is called on every dragover
  // with the group under the pointer (null when it is anywhere else); a different key, null or cancel() before the delay opens nothing.
  function hoverOpener(open, { delay = 700, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    let key = null, timer = null;
    const cancel = () => { if (timer !== null) clearTimer(timer); timer = null; key = null; };
    const over = next => {
      if (next === key) return;
      cancel();
      if (next === null || next === undefined) return;
      key = next;
      timer = setTimer(() => { timer = null; if (key === next) open(next); }, delay);
    };
    return { over, cancel };
  }
  return { dropPlan, stepPlan, zone, same, startsWith, hoverOpener };
});
