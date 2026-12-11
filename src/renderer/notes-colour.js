// Text colour (docs/NM-FORMAT-v2.md §4.17): the Format menu's Text Colour list and the edit that backs it. In the rendered page a colour is
// <span class="nm-color nm-color-red" data-color="red"> around text; saving writes [text]{color=red}. Spans never nest: applying a
// colour over an existing span splits the old one around the selection. Markdown mode (§8.1) has no colour, so nothing is offered or written.
(() => {
 const T = NoteMindDocument.textColour, NAMES = T.NAMES;
 const available = () => !window.NoteMindMode?.markdown?.();
 const label = name => name[0].toUpperCase() + name.slice(1);
 // Text a colour never covers: code blocks, footnote marks, attachment cards, drawings, the editor's own controls.
 const SKIP = 'pre,[contenteditable=false],[data-editor-control],.notemind-callout-label,.notemind-graphic,.graphics-pane,svg,sup[data-notemind-footnote],[data-attachment],.attachment-card,.code-language,.heading-toggle,textarea';
 const say = text => { try { $('status').textContent = text; } catch { /* no status line */ } };
 const colourable = node => !!node.nodeValue && !!node.parentElement && rich.contains(node) && !node.parentElement.closest(SKIP);
 const insideColour = node => node.parentElement?.closest('.nm-color');
 // The text nodes of a range with the selected part of each: [{node, from, to}] in document order. Nothing is changed.
 function pieces(range) {
  const root = range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentNode : range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), out = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
   const start = node === range.startContainer ? range.startOffset : 0, end = node === range.endContainer ? range.endOffset : node.length;
   const inside = node === range.startContainer || node === range.endContainer || range.comparePoint(node, 0) === 0 && range.comparePoint(node, node.length) === 0;
   if (inside && end > start && colourable(node)) out.push({ node, from: start, to: end });
  }
  return out;
 }
 const liveRange = () => { const selection = getSelection(); return selection?.rangeCount && !selection.isCollapsed && rich.contains(selection.anchorNode) && rich.contains(selection.focusNode) ? selection.getRangeAt(0) : null; };
 function hasSelection() {
  if (!available()) return false;
  if (!visual) return source.selectionEnd > source.selectionStart;
  const range = liveRange(); return !!range && pieces(range).length > 0;
 }
 // The one colour the whole selection has, 'default' when none of it is coloured, else null (mixed).
 function current() {
  if (!available() || !visual) return null;
  const range = liveRange(); if (!range) return null;
  const names = new Set(pieces(range).map(({ node }) => insideColour(node)?.dataset.color || 'default'));
  return names.size === 1 ? [...names][0] : null;
 }
 // Take `node` out of the colour span `span`: what came before and after stays coloured in copies of the span.
 function splitOut(node, span) {
  const after = document.createRange(); after.setStartAfter(node); after.setEnd(span, span.childNodes.length);
  const tail = after.extractContents();
  const before = document.createRange(); before.setStart(span, 0); before.setEndBefore(node);
  const head = before.extractContents();
  if (head.textContent) { const copy = span.cloneNode(false); copy.append(head); span.before(copy); }
  if (tail.textContent) { const copy = span.cloneNode(false); copy.append(tail); span.after(copy); }
  span.replaceWith(...span.childNodes);
 }
 function wrap(node, name) {
  let target = node;
  // A code span is written whole inside the brackets: the colour goes around it, never inside it.
  while (target.parentElement?.matches('code') && !target.parentElement.closest('pre')) target = target.parentElement;
  const span = document.createElement('span'); span.className = 'nm-color nm-color-' + name; span.dataset.color = name;
  target.replaceWith(span); span.append(target); return span;
 }
 const mergeNext = span => { for (let next = span.nextSibling; next?.nodeType === 1 && next.matches('span.nm-color') && next.dataset.color === span.dataset.color; next = span.nextSibling) { span.append(...next.childNodes); next.remove(); } };
 function applyVisual(name) {
  restoreCaret();
  const range = liveRange(); if (!range) return false;
  const picked = pieces(range); if (!picked.length) return false;
  const nodes = [];
  for (const { node, from, to } of picked) {
   if (to < node.length) node.splitText(to);
   nodes.push(from > 0 ? node.splitText(from) : node);
  }
  const results = [];
  for (const node of nodes) {
   const span = insideColour(node);
   if (span) splitOut(node, span);
   if (name && /\S/.test(node.nodeValue)) { const made = wrap(node, name); results.push(made); } else results.push(node);
  }
  for (const item of results) if (item.nodeType === 1 && item.isConnected) { mergeNext(item); const previous = item.previousSibling; if (previous?.nodeType === 1 && previous.matches('span.nm-color') && previous.dataset.color === item.dataset.color) { mergeNext(previous); } }
  const first = results.find(item => item.isConnected), last = results.findLast(item => item.isConnected);
  if (first && last) { const selection = getSelection(), next = document.createRange(); next.setStartBefore(first); next.setEndAfter(last); selection.removeAllRanges(); selection.addRange(next); }
  richChanged = true; markDirty(); window.NoteMindWriting?.decorate?.();
  return true;
 }
 // The Markdown view: write or remove the brackets and block in the text itself, one span per line.
 function applySource(name) {
  const from = source.selectionStart, to = source.selectionEnd; if (to <= from) return false;
  if (window.NoteMindWriting?.insideFence?.(source.value, from)) { say('Code blocks have no text colour.'); return false; }
  const whole = source.value; let offset = from, changed = false;
  const text = whole.slice(from, to).split('\n').map(line => {
   const start = offset; offset += line.length + 1;
   const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(line);
   if (!body) return line;
   let inner = body; const own = T.match(body, 0);
   if (own && own.end === body.length) inner = body.slice(1, own.close);
   if (!name) { if (inner !== body) changed = true; return lead + inner + trail; }
   const candidate = '[' + inner + ']{color=' + name + '}', tested = whole.slice(0, start + lead.length) + candidate + whole.slice(start + lead.length + body.length), found = T.match(tested, start + lead.length);
   if (!found || found.end !== start + lead.length + candidate.length) return line;
   changed = true; return lead + candidate + trail;
  }).join('\n');
  if (!changed) { say(name ? 'That text cannot take a colour (a picture, footnote or line break).' : 'No text colour to remove.'); return false; }
  source.setRangeText(text, from, to, 'select'); markDirty(); return true;
 }
 function apply(name) {
  if (!available()) return false;
  if (name !== null && !NAMES.includes(name)) throw Error('Unknown text colour: ' + name);
  const done = visual ? applyVisual(name) : applySource(name);
  if (!done && !hasSelection()) say('Select some text first.');
  return done;
 }
 const sampleStyle = name => ({ color: 'var(--pal-color-' + name + ')', fontWeight: 600 });
 function items() {
  if (!available()) return [];
  const chosen = current(), enabled = hasSelection(), off = enabled ? {} : { disabled: true, title: 'Select some text first' };
  return [
   { label: 'Default', title: 'Remove the text colour from the selection', checked: chosen === 'default', dataBar: 'text-colour-default', ...off, run: () => apply(null) },
   '-',
   ...NAMES.map(name => ({ label: label(name), title: 'Text colour: ' + label(name), checked: chosen === name, labelStyle: sampleStyle(name), dataBar: 'text-colour-' + name, ...off, run: () => apply(name) })),
  ];
 }
 const menuItem = () => available() ? [{ label: 'Text Colour', submenu: items() }] : [];
 // The native Format menu (macOS) sends fmtColour:<name> or fmtColour:default.
 window.addEventListener('notemind-command', event => {
  const match = /^fmtColour:([a-z]+)$/.exec(String(event.detail)); if (!match) return;
  const name = match[1] === 'default' ? null : match[1];
  if (name === null || NAMES.includes(name)) apply(name);
 });
 window.NoteMindColour = { available, hasSelection, current, apply, items, menuItem, names: NAMES };
})();
