// Caret positions beside pictures in the rich view.
//
// The edge of a standalone picture leads to the neighboring Body paragraph, or to a temporary Body line when
// its neighbor is another picture, a heading, a list, or another non-Body block. Unused lines are removed when
// the caret leaves them, and their editor-only line break never reaches the saved Markdown.
(function (root) {
  const REACH = 10;
  // How far, in steps of PROBE, a press in the space between blocks looks for the blocks on either side.
  const SPACE = 96;
  const PROBE = 8;
  const FILLER = 'image-gap';
  // Pictures, and graphic blocks (```timeline), which are just as solid: no caret position inside them.
  const GRAPHIC = '.notemind-graphic[data-graphic]';
  const PICTURE = 'img[data-asset],' + GRAPHIC;
  const CONTROLS = 'button,a,input,select,textarea,[data-editor-control]';
  // Top-level blocks that are not Body paragraphs: a picture next to one of them has no Body line beside it.
  const SOLID = /^(H[1-6]|BLOCKQUOTE|PRE|UL|OL|TABLE|HR|FIGURE|DL)$/;

  const isImage = block => !!block && block.image === true;
  // A picture, or a block that is not a Body paragraph: a boundary between two of them has no caret position.
  const isHard = block => isImage(block) || (!!block && block.solid === true);

  // blocks: top-level blocks in document order, each {top, bottom, image, solid}; solid marks a block that is not a
  // Body paragraph (heading, quote, list, code, table, rule). Returns the nearest picture boundary for a press
  // at y as {index, kind}, with blocks[index] below the boundary, or null.
  // atStart/atEnd say whether the list reaches the first/last block of the document.
  function findGap(blocks, y, options = {}) {
    const reach = options.reach === undefined ? REACH : options.reach;
    let best = null;
    for (let index = 0; index <= blocks.length; index += 1) {
      const above = blocks[index - 1];
      const below = blocks[index];
      if (!isImage(above) && !isImage(below)) continue;
      if ((above && !isHard(above) && (above.bottom <= above.top || y < above.bottom)) ||
          (below && !isHard(below) && (below.bottom <= below.top || y > below.top))) continue;
      if ((!above && options.atStart === false) || (!below && options.atEnd === false)) continue;
      const upper = above ? above.bottom : below.top;
      const lower = below ? below.top : above.bottom;
      const from = Math.min(upper, lower);
      const to = Math.max(upper, lower);
      if (y < from - reach || y > to + reach) continue;
      const distance = Math.max(from - y, y - to, 0);
      if (best && best.distance <= distance) continue;
      best = { index, kind: !above ? 'leading' : !below ? 'trailing' : 'between', distance };
    }
    return best && { index: best.index, kind: best.kind };
  }

  // The caret is in blocks[at] and moves one line up (direction < 0) or down. Returns the index an empty
  // paragraph goes before when the next stop is a gap (a boundary between a picture and a picture, a solid block
  // or the document edge), otherwise -1.
  function findArrowGap(blocks, at, direction, options = {}) {
    const step = direction < 0 ? -1 : 1;
    let near = at;
    if (!isImage(blocks[at])) {
      near = at + step;
      if (!isImage(blocks[near])) return -1;
      // From a heading, quote, list or code block the first stop is the boundary with the picture next to it.
      if (isHard(blocks[at])) return step < 0 ? at : near;
    }
    const far = near + step;
    if (far < 0) return options.atStart === false ? -1 : 0;
    if (far >= blocks.length) return options.atEnd === false ? -1 : blocks.length;
    if (!isHard(blocks[far])) return -1;
    return step < 0 ? near : far;
  }

  // Whether a caret rectangle sits on the first (direction < 0) or last line of its block.
  function caretOnEdgeLine(block, caret, direction) {
    if (!block || !caret) return false;
    const height = caret.bottom - caret.top;
    if (!(height > 0)) return false;
    const distance = direction < 0 ? caret.top - block.top : block.bottom - caret.bottom;
    return distance < height * 0.75;
  }

  function hasOwnText(node) {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3 && /\S/.test(child.data)) return true;
      if (child.nodeType === 1 && !child.hasAttribute('data-editor-control') && hasOwnText(child)) return true;
    }
    return false;
  }

  // A top-level block that shows pictures and nothing else: a paragraph around an image or a drawing pane.
  function isImageBlock(node) {
    if (!node || node.nodeType !== 1 || !/^(P|DIV|SPAN|IMG)$/.test(node.tagName)) return false;
    if (node.matches(GRAPHIC)) return true;
    if (!node.matches(PICTURE) && !node.querySelector(PICTURE)) return false;
    return !node.querySelector('.attachment-card') && !hasOwnText(node);
  }

  function isStandalonePicture(node) {
    return isImageBlock(node) && node.querySelectorAll(PICTURE).length <= 1;
  }

  // A top-level block that is not a Body paragraph and not a picture: a heading, quote, list, code block, table,
  // rule or another block the caret cannot type a Body line into.
  function isSolidBlock(node) {
    if (!node || node.nodeType !== 1 || isImageBlock(node)) return false;
    if (SOLID.test(node.tagName) || node.getAttribute('contenteditable') === 'false') return true;
    // The editor wraps a table in a scrolling box.
    return node.tagName === 'DIV' && Array.from(node.children).some(child => child.tagName === 'TABLE');
  }

  function isBlank(node) {
    return !!node && node.nodeType === 1 && !/\S/.test(node.textContent) && !node.querySelector('img,table,hr,input');
  }

  function createGapParagraph(owner) {
    const paragraph = owner.createElement('p');
    const filler = owner.createElement('br');
    filler.setAttribute('data-editor-control', FILLER);
    paragraph.appendChild(filler);
    return paragraph;
  }

  // True while the paragraph still holds nothing but its line break.
  function isUnusedGap(paragraph) {
    let breaks = 0;
    for (let child = paragraph.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3 && child.data === '') continue;
      if (child.nodeType !== 1 || child.tagName !== 'BR') return false;
      breaks += 1;
    }
    return breaks <= 1;
  }

  function install(editor) {
    const wrap = editor.parentElement;
    let gap = null;
    let caretHome = null;
    let pointerDown = false;
    let swallowClick = false;

    const editable = () => !editor.hidden && editor.isContentEditable;
    const isBlockNode = node => node.nodeType === 1 || (node.nodeType === 3 && /\S/.test(node.data));

    function topLevel(node) {
      while (node && node.parentNode !== editor) node = node.parentNode;
      return node || null;
    }

		function markPicture(node) {
			const block = topLevel(node);
			if (block?.tagName === 'P') block.classList.toggle('image-paragraph', isImageBlock(block));
		}
		for (const node of editor.children) markPicture(node);
		new MutationObserver(records => {
			for (const record of records) {
				markPicture(record.target);
				if (record.target === editor) for (const node of record.addedNodes) markPicture(node);
			}
		}).observe(editor, {childList:true, subtree:true, characterData:true});

    function neighbour(node, step) {
      let next = step < 0 ? node.previousSibling : node.nextSibling;
      while (next && !isBlockNode(next)) next = step < 0 ? next.previousSibling : next.nextSibling;
      return next;
    }

    function measure(node) {
      let rect;
      if (node.nodeType === 1) {
        rect = node.getBoundingClientRect();
      } else {
        const range = document.createRange();
        range.selectNode(node);
        rect = range.getBoundingClientRect();
      }
      const shown = rect.bottom > rect.top;
      const image = shown && isImageBlock(node);
      const solid = shown && !image && isSolidBlock(node);
      const block = { top: rect.top, bottom: rect.bottom, image, solid };
      return solid ? textLines(node, block) : block;
    }

    // The blocks from `spread` before `first` to `spread` after `last`. The empty paragraph the editor keeps
    // after a final picture is reported as `tail` instead of a block, unless it is `keep`.
    function span(first, last, spread, keep) {
      let start = first;
      let end = last;
      for (let count = 0; count < spread; count += 1) {
        start = neighbour(start, -1) || start;
        end = neighbour(end, 1) || end;
      }
      const nodes = [];
      for (let node = start; node && nodes.length < 12; node = neighbour(node, 1)) {
        nodes.push(node);
        if (node === end) break;
      }
      const final = nodes[nodes.length - 1];
      const spare = final !== keep && final.nodeType === 1 && final.hasAttribute('data-editor-tail');
      const tail = spare && isBlank(final) && !neighbour(final, 1) ? nodes.pop() : null;
      const atStart = !nodes.length || !neighbour(nodes[0], -1);
      const atEnd = !!tail || !nodes.length || !neighbour(nodes[nodes.length - 1], 1);
      return { nodes, tail, atStart, atEnd };
    }

    function boundaryPlace(above, below) {
      if (above && !isImageBlock(above) && !isSolidBlock(above)) return { reuse: above, end: true };
      if (below && !isImageBlock(below) && !isSolidBlock(below)) return { reuse: below };
      return { before: below || null };
    }

    function blockSide(block, direction) {
      const next = neighbour(block, direction);
      return direction < 0 ? boundaryPlace(next, block) : boundaryPlace(block, next);
    }

    function pictureSide(image, direction) {
      const block = topLevel(image);
      if (isStandalonePicture(block)) return blockSide(block, direction);
      const picture = pictureNode(image);
      return { inline: picture.closest('a') || picture, end: direction > 0 };
    }

    // A press in the space next to a picture goes to the text on that side. The picture's center still selects it.
    function placeAtPoint(target, x, y) {
      if (!editable() || !target || !target.closest) return null;
      if (target !== wrap && !editor.contains(target)) return null;
      const image = target.closest('img[data-asset]');
      const control = target.closest(CONTROLS);
      if (control && !(image && control.matches('a:not(.attachment-card)'))) return null;
      const bounds = editor.getBoundingClientRect();
      if (x < bounds.left || x > bounds.right) return null;
      if (image) {
        const rect = image.getBoundingClientRect();
        const reach = Math.min(REACH, rect.width / 4);
        if (x <= rect.left + reach) return pictureSide(image, -1);
        if (x >= rect.right - reach) return pictureSide(image, 1);
      }
      const under = topLevel(target);
      if (under) {
        const block = measure(under);
        if (block.image) {
          const reach = Math.min(REACH, (block.bottom - block.top) / 4);
          if (y > block.top + reach && y < block.bottom - reach) return null;
        } else if (!block.solid) return null;
        else {
          // A heading's box can receive clicks in the whitespace above its text. Keep ordinary text clicks
          // native, while letting that blank margin open the Body paragraph beside the picture.
          const lines = textLines(under, block);
          if (y >= lines.top && y <= lines.bottom) return null;
        }
      }
      let first = null;
      let last = null;
      const probe = offset => {
        const node = topLevel(document.elementFromPoint(x, y + offset));
        if (!node) return false;
        if (!first || first.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING) first = node;
        if (!last || last.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) last = node;
        return true;
      };
      for (const offset of [-REACH, 0, REACH]) probe(offset);
      // The margin above a heading is wider than the reach: look further for the blocks on either side of it.
      if (!under) {
        for (let offset = REACH + PROBE; offset <= SPACE && !probe(-offset); offset += PROBE);
        for (let offset = REACH + PROBE; offset <= SPACE && !probe(offset); offset += PROBE);
      }
      if (!first) return null;
      const waiting = !!gap && gap.isConnected && isUnusedGap(gap);
      const { nodes, tail, atStart, atEnd } = span(first, last, waiting ? 2 : 1, null);
      // The paragraph that is already open does not separate its pictures: their edges lead back into it.
      const opened = waiting ? nodes.indexOf(gap) : -1;
      if (opened >= 0) nodes.splice(opened, 1);
      const found = findGap(nodes.map(measure), y, { reach: REACH, atStart, atEnd });
      if (!found) return null;
      if (found.index === opened) return { reuse: gap };
      return boundaryPlace(nodes[found.index - 1], nodes[found.index] || tail);
    }

    function caretInside(node) {
      const selection = getSelection();
      if (!selection || !selection.rangeCount) return false;
      return node.contains(selection.anchorNode) || node.contains(selection.focusNode);
    }

    function dropUnusedGap() {
      const paragraph = gap;
      gap = null;
      if (paragraph && paragraph.isConnected && isUnusedGap(paragraph)) paragraph.remove();
    }

    // Removes the paragraph once the caret has left it empty; a paragraph with content belongs to the note.
    function settleGap() {
      if (!gap) return;
      if (!gap.isConnected || !isUnusedGap(gap)) {
        gap = null;
        return;
      }
      if (pointerDown || caretInside(gap)) return;
      dropUnusedGap();
    }

    function open(place, reveal) {
      if (place.reuse !== gap) dropUnusedGap();
      root.NoteMindPicture?.clear();
      caretHome = place.inline ? topLevel(place.inline) : place.reuse;
      if (!caretHome) {
        gap = createGapParagraph(document);
        editor.insertBefore(gap, place.before);
        caretHome = gap;
      }
      editor.focus({ preventScroll: true });
      const range = document.createRange();
      if (place.inline) {
        if (place.end) range.setStartAfter(place.inline);
        else range.setStartBefore(place.inline);
        range.collapse(true);
      } else {
        range.selectNodeContents(caretHome);
        range.collapse(!place.end);
      }
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      if (reveal) (place.inline || (caretHome.nodeType === 1 ? caretHome : caretHome.parentElement))?.scrollIntoView({ block: 'nearest' });
    }

    function showZone(active) {
      const cursor = active ? 'text' : '';
      if (wrap.style.cursor !== cursor) wrap.style.cursor = cursor;
    }

    wrap.addEventListener('mousemove', event => {
      if (event.buttons) return;
      showZone(!!placeAtPoint(event.target, event.clientX, event.clientY));
    });
    wrap.addEventListener('mouseleave', () => showZone(false));

    wrap.addEventListener('mousedown', event => {
      if (event.button !== 0 || event.defaultPrevented) return;
      if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      const place = placeAtPoint(event.target, event.clientX, event.clientY);
      if (!place) return;
      event.preventDefault();
      swallowClick = true;
      open(place, false);
    }, true);

    // The click that ends such a press would otherwise select the picture under it; the paragraph gets it.
    wrap.addEventListener('click', event => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
      if (caretHome && caretHome.isConnected) {
        const target = caretHome.nodeType === 1 ? caretHome : caretHome.parentElement;
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      }
    }, true);

    document.addEventListener('pointerdown', () => {
      pointerDown = true;
      swallowClick = false;
    }, true);
    // Removal waits for the end of a press, so the page does not shift under the pointer in the middle of a click.
    const release = () => {
      pointerDown = false;
      settleGap();
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', event => {
      if (event.target === window) release();
    });
    document.addEventListener('selectionchange', settleGap);

    // Typing or Return in the paragraph makes it the note's own.
    document.addEventListener('input', event => {
      if (!gap || !editor.contains(event.target)) return;
      if (!gap.isConnected || !isUnusedGap(gap) || /^insert/.test(event.inputType || '')) gap = null;
    }, true);

    // Deleting in the unused paragraph would only merge it into a picture's paragraph and mark the note changed.
    document.addEventListener('beforeinput', event => {
      if (!gap || !gap.isConnected || !/^delete/.test(event.inputType || '')) return;
      const selection = getSelection();
      if (selection.isCollapsed && caretInside(gap) && isUnusedGap(gap)) event.preventDefault();
    }, true);

    function caretRect(selection) {
      const range = selection.getRangeAt(0);
      const rect = range.getClientRects()[0] || range.getBoundingClientRect();
      if (rect.bottom > rect.top) return rect;
      // A collapsed range has no box at some positions, such as after the last character of a code block: use the
      // character before it, or else the one after it.
      const node = range.startContainer;
      const offset = range.startOffset;
      if (node.nodeType !== 3) return rect;
      const probe = document.createRange();
      if (offset > 0) probe.setStart(node, offset - 1), probe.setEnd(node, offset);
      else if (offset < node.length) probe.setStart(node, offset), probe.setEnd(node, offset + 1);
      else return rect;
      const rects = probe.getClientRects();
      return rects[rects.length - 1] || rect;
    }

    // The lines of text a heading, quote, list, code block or table shows, without the padding around them and
    // without controls such as a code block's language button: the caret's first and last lines are measured
    // against these, not against the block's border box.
    function textLines(node, block) {
      let top = Infinity;
      let bottom = -Infinity;
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      while (walker.nextNode()) {
        const text = walker.currentNode;
        if (!/\S/.test(text.data) || text.parentElement.closest('[data-editor-control]')) continue;
        range.selectNodeContents(text);
        for (const rect of range.getClientRects()) {
          if (!(rect.bottom > rect.top)) continue;
          top = Math.min(top, rect.top);
          bottom = Math.max(bottom, rect.bottom);
        }
      }
      return bottom > top ? { ...block, top, bottom } : block;
    }

    function pictureNode(image) {
      return image.closest('.graphics-pane') || image;
    }

    function deletePicture(image, selection) {
      const picture = pictureNode(image);
      const range = document.createRange();
      range.selectNode(picture);
      if (selection.rangeCount && !selection.isCollapsed) {
        const selected = selection.getRangeAt(0);
        if (selected.compareBoundaryPoints(Range.START_TO_START, range) ||
            selected.compareBoundaryPoints(Range.END_TO_END, range)) return false;
      }
      const block = topLevel(picture);
      const remove = isImageBlock(block) && block.querySelectorAll(PICTURE).length <= 1 ? block : picture;
      const name = image.dataset.asset;
      root.NoteMindHistory.transaction(() => {
        root.NoteMindPicture.clear();
        range.selectNode(remove);
        range.collapse(true);
        remove.remove();
        selection.removeAllRanges();
        selection.addRange(range);
        richChanged = true;
        const kept = root.NoteMindPruneReplacedAssets(NoteMindDocument.md, { ...doc, text: currentText() }, name);
        for (const asset of kept.removed) delete doc.assets[asset];
        doc.meta = kept.meta;
        markDirty();
      });
      return true;
    }

    editor.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || !editable()) return;
      const selection = getSelection();
      const picture = root.NoteMindPicture?.selected?.();
      if (picture && (event.key === 'Backspace' || event.key === 'Delete')) {
        if (deletePicture(picture, selection)) event.preventDefault();
        return;
      }
      const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
      const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
      const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
      if (picture && (horizontal || vertical) && (selection.isCollapsed || !selection.toString())) {
        event.preventDefault();
        open(pictureSide(picture, direction), true);
        return;
      }
      if (horizontal && gap && caretInside(gap) && isUnusedGap(gap)) {
        const next = neighbour(gap, direction);
        const image = isImageBlock(next) && (next.matches(PICTURE) ? next : next.querySelector(PICTURE));
        if (image && image.matches(GRAPHIC)) {
          event.preventDefault();
          const range = document.createRange();
          range.selectNode(image);
          selection.removeAllRanges();
          selection.addRange(range);
          dropUnusedGap();
          return;
        }
        if (image) {
          event.preventDefault();
          root.NoteMindPicture.select(image);
          const range = document.createRange();
          range.selectNode(pictureNode(image));
          selection.removeAllRanges();
          selection.addRange(range);
          dropUnusedGap();
          return;
        }
      }
      if (picture && !event.key.startsWith('Shift')) root.NoteMindPicture.clear();
      if (!horizontal && !vertical) return;
      if (!selection.rangeCount || !selection.isCollapsed) return;
      const current = topLevel(selection.anchorNode);
      if (!current) return;
      if (isStandalonePicture(current)) {
        event.preventDefault();
        open(blockSide(current, direction), true);
        return;
      }
      if (!vertical) return;
      const { nodes, tail, atStart, atEnd } = span(current, current, 2, current);
      const blocks = nodes.map(measure);
      const at = nodes.indexOf(current);
      if (at < 0) return;
      if (!isBlank(current) && !caretOnEdgeLine(blocks[at], caretRect(selection), direction)) return;
      const index = findArrowGap(blocks, at, direction, { atStart, atEnd });
      if (index < 0) {
        if (!isImage(blocks[at + direction])) return;
        event.preventDefault();
        open(blockSide(nodes[at + direction], direction), true);
        return;
      }
      event.preventDefault();
      open(index === nodes.length && tail ? { reuse: tail } : { before: nodes[index] || null }, true);
    });
  }

  const api = { REACH, findGap, findArrowGap, caretOnEdgeLine, isImageBlock, isSolidBlock, createGapParagraph, isUnusedGap };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteMindImageGaps = api;
  if (typeof document !== 'undefined' && typeof rich !== 'undefined') install(rich);
})(typeof window === 'undefined' ? globalThis : window);
