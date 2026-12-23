// Caret positions beside pictures in the rich view.
//
// Each edge of a standalone picture offers its own Body line. Unused lines are removed when the caret
// leaves them, and their editor-only line break never reaches the saved Markdown.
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
  const LINE = 'p,li,h1,h2,h3,h4,h5,h6';
  // Top-level blocks that are not Body paragraphs: a picture next to one of them has no Body line beside it.
  const SOLID = /^(H[1-6]|BLOCKQUOTE|PRE|UL|OL|TABLE|HR|FIGURE|DL)$/;

  const isImage = block => !!block && block.image === true;
  // A picture, or a block that is not a Body paragraph: a boundary between two of them has no caret position.
  const isHard = block => isImage(block) || (!!block && block.solid === true);

  // blocks: top-level blocks in document order, each {top, bottom, image, solid}; solid marks a block that is not a
  // Body paragraph (heading, quote, list, code, table, rule). Returns the nearest picture or section boundary for a press
  // at y as {index, kind}, with blocks[index] below the boundary, or null.
  // atStart/atEnd say whether the list reaches the first/last block of the document.
  function findGap(blocks, y, options = {}) {
    const reach = options.reach === undefined ? REACH : options.reach;
    let best = null;
    for (let index = 0; index <= blocks.length; index += 1) {
      const above = blocks[index - 1];
      const below = blocks[index];
      if (!isImage(above) && !isImage(below)) {
        // Sections share the picture insertion behavior only in the whitespace between blocks.
        if (!above || !below || !(above.section || below.section) ||
            above.bottom <= above.top || below.bottom <= below.top ||
            y < above.bottom || y > below.top) continue;
      }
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
  // paragraph goes before when the next stop is a picture boundary, otherwise -1. An empty line already at a
  // boundary counts as a stop, so the next arrow press crosses the picture.
  function findArrowGap(blocks, at, direction, options = {}) {
    if (!blocks[at]) return -1;
    const step = direction < 0 ? -1 : 1;
    let near = at;
    if (!isImage(blocks[at])) {
      near = at + step;
      if (!isImage(blocks[near])) return -1;
      if (!blocks[at].blank) return step < 0 ? at : near;
    }
    const far = near + step;
    if (far < 0) return options.atStart === false ? -1 : 0;
    if (far >= blocks.length) return options.atEnd === false ? -1 : blocks.length;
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

  function createGapParagraph(owner, tag = 'p') {
    const paragraph = owner.createElement(tag);
    const filler = owner.createElement(tag === 'p' ? 'br' : 'span');
    if (tag !== 'p') {
      // A zero-width marker gives the inline caret a line box without changing Markdown whitespace.
      filler.textContent = '\u200b';
      filler.setAttribute('contenteditable', 'false');
    }
    filler.setAttribute('data-editor-control', FILLER);
    paragraph.appendChild(filler);
    return paragraph;
  }

  // True while the gap still holds only its placeholder.
  function isUnusedGap(paragraph) {
    let breaks = 0;
    for (let child = paragraph.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3 && child.data === '') continue;
      if (child.nodeType !== 1 || (child.tagName !== 'BR' && child.getAttribute('data-editor-control') !== FILLER)) return false;
      breaks += 1;
    }
    return breaks <= 1;
  }

  function install(editor) {
    const wrap = editor.parentElement;
    let gap = null;
    let gapJoin = null;
    let caretHome = null;
    let pointerDown = false;
    let swallowClick = false;

    const editable = () => !editor.hidden && editor.isContentEditable;
    // Blank Markdown blocks and folded content can remain in the DOM without occupying any page space.
    // They retain their source positions, while the pointer and vertical arrows use the visible neighbors.
    const isBlockNode = node => node.nodeType === 1 ? node.getBoundingClientRect().height > 0 :
      node.nodeType === 3 && /\S/.test(node.data);

    function topLevel(node) {
      while (node && node.parentNode !== editor) node = node.parentNode;
      return node || null;
    }

    function hitBlock(node) {
      const block = topLevel(node);
      return block && isBlockNode(block) ? block : null;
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
    api.beforeImage = block => block.parentNode === editor && isImageBlock(neighbour(block, 1));

    function measure(node, y) {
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
      const section = solid && /^(H[1-6]|HR)$/.test(node.tagName);
      const block = { top: rect.top, bottom: rect.bottom, image, solid, section };
      const bodyEdge = node.nodeType === 1 && node.tagName === 'P' && !image && !node.querySelector(PICTURE) &&
        (y <= rect.top + REACH || y >= rect.bottom - REACH);
      return solid || bodyEdge ? textLines(node, block) : block;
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
      if (above?.tagName === 'P' && isBlank(above)) return { reuse: above, end: true };
      // Keep a new line immediately beside its picture even when several blocks in between have no box.
      if (isImageBlock(above)) {
        let next = above.nextSibling;
        while (next?.nodeType === 3 && !/\S/.test(next.data)) next = next.nextSibling;
        if (next && next !== below && !isBlockNode(next)) return { before: next };
      }
      if (below?.tagName === 'P' && isBlank(below)) return { reuse: below };
      return { before: below || null };
    }

    function blockSide(block, direction) {
      const next = neighbour(block, direction);
      return direction < 0 ? boundaryPlace(next, block) : boundaryPlace(block, next);
    }

    function pictureAnchor(image) {
      const picture = pictureNode(image);
      const link = picture.closest('a');
      return link?.querySelectorAll('img[data-asset]').length === 1 ? link : picture;
    }

    function picturesIn(block) {
      return Array.from(block.querySelectorAll('img[data-asset]')).filter(image => !image.closest('.attachment-card'));
    }

    function pictureJoin(previous, next, stacked = previous.getBoundingClientRect().bottom <= next.getBoundingClientRect().top + 1) {
      const from = pictureAnchor(previous), before = pictureAnchor(next);
      if (from === before || from.parentNode !== before.parentNode) return null;
      const space = document.createRange();
      space.setStartAfter(from);
      space.setEndBefore(before);
      if (space.toString().trim() || space.cloneContents().querySelector('img,table,hr,input,button')) return null;
      return { previous, next, before, stacked };
    }

    // A Markdown soft break or a wrapped image row can put several pictures in one paragraph.
    // Use the images' own edges and give the seam an editable caret even in a zero-line-height paragraph.
    function joinAtPoint(block, x, y) {
      if (!block?.querySelector) return null;
      const pictures = picturesIn(block);
      if (pictures.length < 2) return null;
      const rects = pictures.map(picture => picture.getBoundingClientRect());
      for (let i = 1; i < pictures.length; i++) {
        const above = rects[i - 1], below = rects[i];
        if (!above.height || !below.height) continue;
        const stacked = above.bottom <= below.top + 1;
        const reach = Math.min(REACH, above.height / 4, below.height / 4);
        const near = stacked
          ? y >= above.bottom - reach && y <= below.top + reach
          : above.right <= below.left + 1 && x >= above.right - reach && x <= below.left + reach &&
            y >= Math.max(above.top, below.top) && y <= Math.min(above.bottom, below.bottom);
        if (near) {
          const join = pictureJoin(pictures[i - 1], pictures[i], stacked);
          if (join) return join;
        }
      }
      return null;
    }

    function pictureSide(image, direction) {
      const block = topLevel(image);
      if (isStandalonePicture(block)) return blockSide(block, direction);
      if (isImageBlock(block)) {
        const pictures = picturesIn(block);
        const next = pictures[pictures.indexOf(image) + direction];
        if (!next) return blockSide(block, direction);
        const join = direction < 0 ? pictureJoin(next, image) : pictureJoin(image, next);
        if (join) return { join };
      }
      return { inline: pictureAnchor(image), end: direction > 0 };
    }

    function crossPictureBlock(block, direction, caret = null) {
      const pictures = picturesIn(block);
      if (direction < 0) pictures.reverse();
      const boundary = document.createRange();
      const next = pictures.find(image => {
        if (!caret) return true;
        boundary.selectNode(pictureAnchor(image));
        boundary.collapse(direction < 0);
        return direction * caret.compareBoundaryPoints(Range.START_TO_START, boundary) < 0;
      });
      return next ? pictureSide(next, direction) : blockSide(block, direction);
    }

    // A press in the space next to a picture goes to the text on that side. The picture's center still selects it.
    function placeAtPoint(target, x, y) {
      if (!editable() || !target || !target.closest) return null;
      if (target !== wrap && !editor.contains(target)) return null;
      const image = target.closest('img[data-asset]');
      const block = topLevel(target);
      const under = block && isBlockNode(block) ? block : null;
      const control = target.closest(CONTROLS);
      if (control && !(image && control.matches('a:not(.attachment-card)')) &&
          !(block && !under && control.hasAttribute('data-editor-control'))) return null;
      if (gap?.contains(target)) return null;
      const bounds = editor.getBoundingClientRect();
      const join = joinAtPoint(under, x, y);
      if (join) return { join };
      let side = null;
      if (image) {
        const rect = image.getBoundingClientRect();
        const reach = Math.min(REACH, rect.width / 4);
        if (x <= rect.left + reach) side = pictureSide(image, -1);
        else if (x >= rect.right - reach) side = pictureSide(image, 1);
      }
      if (under) {
        const block = measure(under, y);
        if (block.image) {
          const reach = Math.min(REACH, (block.bottom - block.top) / 4);
          if (y > block.top + reach && y < block.bottom - reach) return side;
        } else if (y >= block.top && y <= block.bottom) return side;
      }
      let first = under;
      let last = under;
      const visible = wrap.getBoundingClientRect();
      const left = Math.max(bounds.left, visible.left);
      const right = Math.min(bounds.right, visible.right);
      const column = right - left > 2 ? Math.min(right - 1, Math.max(left + 1, x)) : x;
      const probe = offset => {
        const node = hitBlock(document.elementFromPoint(x, y + offset)) ||
          (column !== x && hitBlock(document.elementFromPoint(column, y + offset)));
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
      if (!first) return side;
      if (!under) {
        const inner = joinAtPoint(first, x, y) || (last !== first && joinAtPoint(last, x, y));
        if (inner) return { join: inner };
      }
      const waiting = !!gap && gap.isConnected && isUnusedGap(gap);
      const { nodes, tail, atStart, atEnd } = span(first, last, waiting ? 2 : 1, null);
      // The paragraph that is already open does not separate its pictures: their edges lead back into it.
      const opened = waiting ? nodes.indexOf(gap) : -1;
      if (opened >= 0) nodes.splice(opened, 1);
      const found = findGap(nodes.map(node => measure(node, y)), y, { reach: REACH, atStart, atEnd });
      if (!found) return side;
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
      gapJoin = null;
      if (paragraph && paragraph.isConnected && isUnusedGap(paragraph)) paragraph.remove();
    }

    // Removes the paragraph once the caret has left it empty; a paragraph with content belongs to the note.
    function settleGap() {
      if (!gap) return;
      if (!gap.isConnected || !isUnusedGap(gap)) {
        gap = null;
        gapJoin = null;
        return;
      }
      if (pointerDown || caretInside(gap)) return;
      dropUnusedGap();
    }

    function open(place, reveal) {
      if (place.join && gapJoin?.next === place.join.next && gap?.isConnected) place = { reuse: gap };
      if (place.reuse !== gap) dropUnusedGap();
      root.NoteMindPicture?.clear();
      root.NoteMindGraphicBlocks?.clear();
      caretHome = place.inline ? topLevel(place.inline) : place.reuse;
      if (!caretHome) {
        gap = createGapParagraph(document, place.join ? 'span' : 'p');
        if (place.join) {
          gapJoin = place.join;
          gap.classList.add('image-join-line');
          if (gapJoin.stacked) gap.classList.add('stacked');
          gapJoin.before.before(gap);
        } else {
          editor.insertBefore(gap, place.before);
        }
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
      if (!gap.isConnected || !isUnusedGap(gap) || /^insert/.test(event.inputType || '')) {
        gap = null;
        gapJoin = null;
      }
    }, true);

    // Deleting in the unused paragraph would only merge it into a picture's paragraph: it removes the picture beside it instead.
    document.addEventListener('beforeinput', event => {
      if (!gap || !gap.isConnected || !/^delete/.test(event.inputType || '')) return;
      const selection = getSelection();
      if (!selection.isCollapsed || !caretInside(gap) || !isUnusedGap(gap)) return;
      event.preventDefault();
      const direction = /Backward$/.test(event.inputType) ? -1 : /Forward$/.test(event.inputType) ? 1 : 0;
      const image = direction && editable() ? gapPicture(direction) : null;
      if (!image) return;
      dropUnusedGap();
      deletePicture(image, selection);
    }, true);

    // The same for every way to delete across a line end, also with Shift or Ctrl held.
    document.addEventListener('beforeinput', event => {
      const way = /^delete\w*(Backward|Forward)$/.exec(event.inputType)?.[1];
      if (!way || event.defaultPrevented || event.isComposing || !event.cancelable || !editor.contains(event.target) || !editable()) return;
      const image = drawingAcross(getSelection(), way === 'Backward' ? -1 : 1);
      if (!image) return;
      deleteDrawingAcross(image);
      event.preventDefault();
      event.stopPropagation();
    }, true);

    // The picture a deletion from the open gap takes: the one the gap sits beside in that direction.
    function gapPicture(direction) {
      if (gapJoin) return direction < 0 ? gapJoin.previous : gapJoin.next;
      return edgePicture(neighbour(gap, direction), direction);
    }

    // The picture of an image block that faces a caret arriving from `direction` (-1: the block is before the caret).
    function edgePicture(block, direction) {
      if (!isImageBlock(block) || block.matches(GRAPHIC)) return null;
      const pictures = picturesIn(block);
      return (direction < 0 ? pictures[pictures.length - 1] : pictures[0]) || null;
    }

    // The picture directly before (direction < 0) or after the collapsed caret, with nothing but the block edge between.
    function pictureBesideCaret(selection, direction) {
      if (!selection.rangeCount || !selection.isCollapsed) return null;
      const caret = selection.getRangeAt(0);
      if (!editor.contains(caret.startContainer)) return null;
      if (caret.startContainer === editor) {
        let at = caret.startOffset + (direction < 0 ? -1 : 0);
        while (editor.childNodes[at] && editor.childNodes[at].nodeType === 3 && !/\S/.test(editor.childNodes[at].data)) at += direction;
        return edgePicture(editor.childNodes[at], direction);
      }
      const block = topLevel(caret.startContainer);
      if (!block || block.nodeType !== 1 || block === gap) return null;
      const side = document.createRange();
      if (direction < 0) { side.setStart(block, 0); side.setEnd(caret.startContainer, caret.startOffset); }
      else { side.setStart(caret.startContainer, caret.startOffset); side.setEnd(block, block.childNodes.length); }
      const passed = side.cloneContents();
      // The app's own buttons in a code block are no text of it.
      passed.querySelectorAll('[data-editor-control^="code-"]').forEach(node => node.remove());
      if (isImageBlock(block)) {
        if (passed.textContent.replace(/[\s\u200b]/g, '')) return null;
        const pictures = Array.from(passed.querySelectorAll('img[data-asset]'));
        if (!pictures.length) return null;
        const inside = picturesIn(block);
        return direction < 0 ? inside[pictures.length - 1] : inside[inside.length - pictures.length];
      }
      if (passed.textContent.replace(/[\s\u200b]/g, '') || passed.querySelector('img,table,hr,input,button')) return null;
      return edgePicture(neighbour(block, direction), direction);
    }

    // A drawing in a quote or a list item, or at the end of a line of text, has no caret position beside it, so Backspace from the line below (Delete
    // from the line above) meets it across the line end. The browser then takes the drawing and joins the lines on both sides of it in one press.
    // Returns that drawing when nothing else stands between it and the caret: the press takes the drawing only, as for one on a line of its own.
    function drawingAcross(selection, direction) {
      if (!selection.rangeCount || !selection.isCollapsed) return null;
      const { startContainer: node, startOffset: offset } = selection.getRangeAt(0), back = direction < 0, seen = text => /[^\s\u200b]/.test(text);
      // A table cell keeps what is outside it.
      if (!editor.contains(node) || (node.nodeType === 1 ? node : node.parentElement).closest('td,th')) return null;
      if (node.nodeType === 3 && seen(back ? node.data.slice(0, offset) : node.data.slice(offset))) return null;
      const beside = from => {
        for (let at = from; at && at !== editor; at = at.parentNode) if (back ? at.previousSibling : at.nextSibling) return back ? at.previousSibling : at.nextSibling;
        return null;
      };
      let at = node.nodeType === 1 && node.childNodes[back ? offset - 1 : offset] || beside(node);
      while (at && !(at.nodeType === 1 && at.matches('.graphics-pane'))) {
        // The name of a callout and the box of a task stand before their line and are no text of it; the app's own buttons are none either.
        const label = at.nodeType === 1 && (at.matches('[data-editor-control]') || !back && at.matches('.notemind-callout-label,input[type="checkbox"]'));
        if (!label && (at.nodeType === 3 ? seen(at.data) : at.nodeType === 1 && at.matches('img,br,hr,input,table,button,[contenteditable="false"]'))) return null;
        at = !label && at.nodeType === 1 && (back ? at.lastChild : at.firstChild) || beside(at);
      }
      // One in a folded section is not seen, so no key takes it (notes-typing.js opens the section).
      return at && !at.closest('.heading-folded') && at.closest(LINE) && editor.contains(at.closest(LINE)) ? at.querySelector('img[data-asset]') : null;
    }

    function deleteDrawingAcross(image) {
      const pane = pictureNode(image), line = pane.closest(LINE), box = line.parentNode;
      root.NoteMindHistory.transaction(() => {
        root.NoteMindPicture.clear();
        // A link or a mark that held only the drawing goes with it.
        for (let node = pane; node !== line;) {
          const parent = node.parentNode;
          node.remove();
          if (parent.textContent || parent.childElementCount) break;
          node = parent;
        }
        // An empty line goes with its drawing. The only line of a quote or an item stays, and so does the one that names a callout.
        const label = line.querySelector('.notemind-callout-label'), rest = line.cloneNode(true);
        rest.querySelectorAll('.notemind-callout-label,ul,ol,input[type="checkbox"],[data-editor-control]').forEach(node => node.remove());
        if (!/[^\s\u200b]/.test(rest.textContent) && !rest.querySelector('img,br,[contenteditable="false"]')) {
          const others = Array.from(box.children).some(node => node !== line && !node.matches('ul,ol,input,[data-editor-control]'));
          if (line.tagName === 'LI' || label || !others) line.insertBefore(document.createElement('br'), Array.from(line.children).find(node => node.matches('ul,ol')) || null);
          else line.remove();
        }
        richChanged = true;
        forgetAssets(new Set([image.dataset.asset]));
        markDirty();
      });
    }

    function picturesInRange(range) {
      return Array.from(editor.querySelectorAll('img[data-asset]')).filter(image => !image.closest('.attachment-card') && range.intersectsNode(image));
    }

    // Removes the selected text and every picture it touches, as one undo step.
    function deleteRange(range) {
      const pictures = picturesInRange(range);
      if (!pictures.length) return false;
      root.NoteMindHistory.transaction(() => {
        root.NoteMindPicture?.clear();
        if (!root.NoteMindCode?.removeAcross()) document.execCommand('delete');
        for (const image of pictures) {
          if (!image.isConnected) continue;
          const picture = pictureNode(image);
          const block = topLevel(picture);
          (block && isImageBlock(block) && block.querySelectorAll(PICTURE).length <= 1 ? block : picture).remove();
        }
        richChanged = true;
        forgetAssets(new Set(pictures.map(image => image.dataset.asset)));
        markDirty();
      });
      return true;
    }

    function forgetAssets(names) {
      for (const name of names) {
        const kept = root.NoteMindPruneReplacedAssets(NoteMindDocument.md, { ...doc, text: currentText() }, name);
        for (const asset of kept.removed) delete doc.assets[asset];
        doc.meta = kept.meta;
      }
    }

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
        forgetAssets(new Set([name]));
        markDirty();
      });
      return true;
    }

    // Shift+Home and Shift+End from a picture reach only the edge of its own block, never past other blocks.
    function extendFromPicture(event, picture, selection) {
      const node = pictureNode(picture), block = topLevel(node);
      if (!block) return false;
      const start = document.createRange(), end = document.createRange();
      start.selectNode(node);
      end.selectNode(node);
      event.preventDefault();
      if (event.key === 'Home') selection.setBaseAndExtent(end.endContainer, end.endOffset, block, 0);
      else selection.setBaseAndExtent(start.startContainer, start.startOffset, block, block.childNodes.length);
      return true;
    }

    // The one picture a selection consists of, if it is exactly that: the shape that keyboard and click selection give.
    function onlyPicture(selection) {
      const picture = root.NoteMindPicture?.selected?.();
      if (picture) return picture;
      if (!selection.rangeCount || selection.isCollapsed) return null;
      const pictures = picturesInRange(selection.getRangeAt(0));
      if (pictures.length !== 1) return null;
      const range = document.createRange();
      range.selectNode(pictureNode(pictures[0]));
      const chosen = selection.getRangeAt(0);
      return !chosen.compareBoundaryPoints(Range.START_TO_START, range) && !chosen.compareBoundaryPoints(Range.END_TO_END, range) ? pictures[0] : null;
    }

    editor.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.ctrlKey || event.metaKey || event.altKey || !editable()) return;
      if (event.shiftKey) {
        if (event.key !== 'Home' && event.key !== 'End') return;
        const selection = getSelection();
        const only = onlyPicture(selection);
        if (only) extendFromPicture(event, only, selection);
        return;
      }
      const selection = getSelection();
      const picture = root.NoteMindPicture?.selected?.();
      if (event.key === 'Backspace' || event.key === 'Delete') {
        if (picture && deletePicture(picture, selection)) { event.preventDefault(); return; }
        if (selection.rangeCount && !selection.isCollapsed) {
          if (deleteRange(selection.getRangeAt(0))) event.preventDefault();
          return;
        }
        const beside = pictureBesideCaret(selection, event.key === 'Backspace' ? -1 : 1);
        if (beside && deletePicture(beside, selection)) event.preventDefault();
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
      const graphic = vertical && root.NoteMindGraphicBlocks?.selected?.();
      if (graphic && (selection.isCollapsed || !selection.toString())) {
        event.preventDefault();
        open(blockSide(graphic, direction), true);
        return;
      }
      if (vertical && gapJoin && caretInside(gap) && isUnusedGap(gap)) {
        event.preventDefault();
        open(pictureSide(direction < 0 ? gapJoin.previous : gapJoin.next, direction), true);
        return;
      }
      if (horizontal && gap && !gapJoin && caretInside(gap) && isUnusedGap(gap)) {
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
          const range = document.createRange();
          range.selectNode(pictureNode(image));
          selection.removeAllRanges();
          selection.addRange(range);
          dropUnusedGap();
          root.NoteMindPicture.select(image);
          return;
        }
      }
      if (picture && !event.key.startsWith('Shift')) root.NoteMindPicture.clear();
      if (!horizontal && !vertical) return;
      if (!selection.rangeCount || !selection.isCollapsed) return;
      const current = topLevel(selection.anchorNode);
      if (!current) {
        if (!vertical || selection.anchorNode !== editor) return;
        let offset = selection.anchorOffset + (direction < 0 ? -1 : 0);
        while (editor.childNodes[offset] && !isBlockNode(editor.childNodes[offset])) offset += direction;
        const next = editor.childNodes[offset];
        if (!isImageBlock(next)) return;
        event.preventDefault();
        open(blockSide(next, -direction), true);
        return;
      }
      if (vertical && !isBlockNode(current)) {
        const above = neighbour(current, -1), below = neighbour(current, 1);
        if (!isImageBlock(above) && !isImageBlock(below)) return;
        event.preventDefault();
        open(boundaryPlace(above, below), true);
        return;
      }
      if (isStandalonePicture(current)) {
        event.preventDefault();
        open(blockSide(current, direction), true);
        return;
      }
      if (!vertical) return;
      if (isImageBlock(current)) {
        event.preventDefault();
        open(crossPictureBlock(current, direction, selection.getRangeAt(0)), true);
        return;
      }
      const { nodes, tail, atStart, atEnd } = span(current, current, 2, current);
      const blocks = nodes.map(node => measure(node));
      const at = nodes.indexOf(current);
      if (at < 0) return;
      blocks[at].blank = !isHard(blocks[at]) && isBlank(current);
      if (!blocks[at].blank && !caretOnEdgeLine(blocks[at], caretRect(selection), direction)) return;
      const adjacent = nodes[at + direction];
      if (blocks[at].blank && isImage(blocks[at + direction])) {
        event.preventDefault();
        open(crossPictureBlock(adjacent, direction), true);
        return;
      }
      const index = findArrowGap(blocks, at, direction, { atStart, atEnd });
      if (index < 0) return;
      event.preventDefault();
      open(boundaryPlace(nodes[index - 1], nodes[index] || tail), true);
    });

    // Cut removes the selected picture, or the pictures inside the selected text, once the clipboard has them. False for other text, which the
    // browser removes, unless its way would lose what is left of the last line (notes-code.js).
    return () => {
      if (!editable()) return false;
      const selection = getSelection();
      const picture = root.NoteMindPicture?.selected?.();
      if (picture && deletePicture(picture, selection)) return true;
      return !!selection.rangeCount && !selection.isCollapsed && (deleteRange(selection.getRangeAt(0)) || !!root.NoteMindCode?.removeAcross());
    };
  }

  const api = { REACH, findGap, findArrowGap, caretOnEdgeLine, isImageBlock, isSolidBlock, createGapParagraph, isUnusedGap };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteMindImageGaps = api;
  if (typeof document !== 'undefined' && typeof rich !== 'undefined') api.removeSelection = install(rich);
})(typeof window === 'undefined' ? globalThis : window);
