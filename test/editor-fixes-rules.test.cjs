// The typing rules on lists and callouts drawn from saved text, without the app: test/editor-fixes-*-app.cjs drive the same in the real editor.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createWindow} = require('@mixmark-io/domino');
const D = require('../src/document/document-renderer.cjs');
const rules = require('../src/renderer/notes-input-rules.js');

function page(markdown) {
  const document = createWindow('<div id="rich">' + D.render(markdown, {}, {}) + '</div>').document, root = document.getElementById('rich');
  const find = (text, node = root) => { for (const n of Array.from(node.childNodes)) { if (n.nodeType === 3 && n.data.includes(text)) return n; const found = n.nodeType === 1 && find(text, n); if (found) return found; } return null; };
  return {document, root, at: (text, end = false) => { const node = find(text); return {node, offset: node.data.indexOf(text) + (end ? text.length : 0)}; }, saved: () => D.toMarkdown(root.innerHTML).trim()};
}
const typed = text => { const document = createWindow('<div id="rich"><p></p></div>').document, root = document.getElementById('rich'), node = document.createTextNode(text); root.firstChild.appendChild(node); return {root, point: rules.inlineRule(root, {node, offset: text.length})}; };

test('an item that becomes a paragraph keeps its nested lists', () => {
  for (const [markdown, words] of [['- alpha\n- beta\n    - one\n    - two\n- gamma\n', 'alpha beta one two gamma'], ['- [ ] alpha\n- [x] beta\n    - [ ] one\n        - two\n', 'alpha beta one two'], ['1. beta\n    1. one\n2. gamma\n', 'beta one gamma']]) {
    const p = page(markdown);
    assert.ok(rules.backspaceAtStart(p.root, p.at('beta')));
    assert.equal(p.root.textContent.trim().split(/\s+/).join(' '), words);
    assert.equal(p.saved().replace(/\[[ x]\]/g, '').match(/[a-z]+/g).join(' '), words);
  }
});

test('Backspace at the start of a callout takes its first line out and leaves the label', () => {
  const p = page('> [!NOTE]\n> First\n>\n> Second\n');
  assert.ok(rules.backspaceAtStart(p.root, p.at('First')));
  assert.equal(p.saved(), 'First\n\n> [!NOTE]\n> Second');
  assert.equal(p.root.querySelector('blockquote').textContent.trim().replace(/\s+/g, ' '), 'NoteSecond');
  const one = page('> [!TIP]\n> Only\n');
  assert.ok(rules.backspaceAtStart(one.root, one.at('Only')));
  assert.equal(one.saved(), 'Only');
  const list = page('> [!TIP]\n> Only\n>\n> - item\n');
  assert.ok(rules.backspaceAtStart(list.root, list.at('Only')));
  assert.equal(list.saved(), 'Only\n\n> [!TIP]\n> -   item');
});

test('formatted text is followed by a control that is never saved, not by a hidden character', () => {
  for (const [text, saved] of [['a `x`', 'a `x`'], ['a **x**', 'a **x**'], ['a ==x==', 'a ==x==']]) {
    const {root, point} = typed(text);
    assert.ok(point);
    assert.equal(D.toMarkdown(root.innerHTML).trim(), saved);
    assert.equal(point.node.childNodes[point.offset - 1].getAttribute('data-editor-control'), 'caret');
  }
});

test('== in code written without spaces marks nothing', () => {
  for (const text of ['a==b and c==', 'f(x)==1 or g(x)==', 'a[0]=="p" and b==', 'x ===y==']) assert.equal(typed(text).point, null, text);
  for (const text of ['==x==', 'see ==x y==', '(==x==', '\u65e5\u672c==\u8a9e==']) assert.ok(typed(text).point, text);
});

test('Backspace below a picture takes the line break Return made there, and leaves the callout, quote or heading', () => {
  const back = (text, breaks, drawn = false) => {
    const p = page(text), gone = p.root.querySelector('.missing-image'), line = gone.parentNode, image = p.document.createElement('img'); line.replaceChild(image, gone);
    let last = image; for (let n = 0; n < breaks; n++) { const br = p.document.createElement('br'); line.insertBefore(br, last.nextSibling); last = br; }
    if (drawn) { const box = p.document.createElement('span'); box.className = 'graphics-pane'; line.replaceChild(box, image); box.appendChild(image); if (last === image) last = box; }
    const was = p.root.innerHTML, point = rules.backspaceAtStart(p.root, {node: line, offset: Array.from(line.childNodes).indexOf(last) + 1});
    return point ? 'left' : p.root.innerHTML === was ? 'browser' : 'changed';
  };
  const picture = '![p](https://x.y/a.png)';
  for (const text of ['> [!NOTE]\n> @\n', '> [!NOTE]\n> @\n>\n> more\n', '> @\n', '> > @\n', '## @\n']) for (const drawn of [false, true]) assert.equal(back(text.replace('@', picture), 1, drawn), 'browser', text + (drawn ? ' drawing' : ''));
  // Right behind the picture nothing changes for a quote or heading; in a callout Backspace takes the picture.
  assert.equal(back('> [!NOTE]\n> ' + picture + '\n', 0), 'browser'); assert.equal(back('> [!NOTE]\n> ' + picture + '\n', 0, true), 'left');
  assert.equal(back('> ' + picture + '\n', 0), 'left'); assert.equal(back('## ' + picture + '\n', 0), 'left');
  // An empty line of a quote or heading still leaves it.
  for (const text of ['> x\n', '> [!NOTE]\n> x\n', '## x\n']) { const p = page(text), line = p.at('x').node.parentNode; line.replaceChild(p.document.createElement('br'), p.at('x').node); assert.ok(rules.backspaceAtStart(p.root, {node: line, offset: line.childNodes.length}), text); }
});

test('Delete behind a drawing takes the checkbox of the item below, and no letter with it', () => {
  for (const drawn of [true, false]) {
    const p = page('- [ ] one\n- [ ] bravo\n'), li = p.root.querySelector('li');
    // As the editor shows a drawing: a locked box in place of the picture.
    if (drawn) { const box = p.document.createElement('span'); box.className = 'graphics-pane'; box.setAttribute('contenteditable', 'false'); box.appendChild(p.document.createElement('img')); li.replaceChild(box, p.at('one').node); }
    const result = rules.deleteForward(p.root, {node: li, offset: li.childNodes.length});
    assert.equal(p.root.querySelectorAll('li')[1].textContent.trim(), 'bravo'); assert.equal(p.root.querySelectorAll('input').length, 1);
    assert.equal(!!result.caret, drawn, 'only then the key ends here; elsewhere the browser joins the lines');
  }
});

test('Delete finds the checklist item below, and only that', () => {
  const p = page('Top\n\n- [ ] one\n- [x] two\n    - [ ] sub\n\nEnd\n');
  assert.equal(rules.itemBelow(p.root, p.at('Top', true)).li.textContent.trim(), 'one');
  assert.ok(rules.itemBelow(p.root, p.at('one', true)).li.textContent.includes('two'));
  assert.equal(rules.itemBelow(p.root, p.at('two', true)).li.textContent.trim(), 'sub');
  assert.equal(rules.itemBelow(p.root, p.at('sub', true)), null);
  assert.equal(rules.itemBelow(p.root, p.at('one')), null);
});

test('hidden lines between two blocks go behind the later one before Backspace or Delete joins them', () => {
  const hidden = '[x]: # (comment)\n[r]: https://x.y';
  for (const [text, at, back, saved] of [
    ['One\n\n' + hidden + '\n\nTwo\n\nEnd', 'Two', true, 'One\n\nTwo\n\n' + hidden + '\n\nEnd'],
    ['One\n\n' + hidden + '\n\nTwo\n\nEnd', 'One', false, 'One\n\nTwo\n\n' + hidden + '\n\nEnd'],
    ['One\n\n' + hidden + '\n\n- a\n- b\n\nEnd', 'One', false, 'One\n\n-   a\n-   b\n\n' + hidden + '\n\nEnd'],
    ['> One\n>\n> [x]: # (comment)\n\nTwo', 'Two', true, '> One\n\nTwo\n\n[x]: # (comment)'],
    ['One\n\n' + hidden, 'One', false, 'One\n\n' + hidden],
    ['One\n\n' + hidden + '\n\n| a |\n| --- |\n| b |', 'a', true, 'One\n\n' + hidden + '\n\n| a |\n| --- |\n| b |'],
  ]) {
    const p = page(text); rules.keepHidden(p.root, p.at(at, !back), back); assert.equal(p.saved(), saved, text + (back ? ' back' : ' on'));
  }
  const inside = page('One\n\n[x]: # (comment)\n\nTwo'); rules.keepHidden(inside.root, {...inside.at('Two'), offset: 1}, true);
  assert.equal(inside.saved(), 'One\n\n[x]: # (comment)\n\nTwo');
});

test('text that stands directly in the page gets a paragraph, with the marks beside it', () => {
  const document = createWindow('<div id="rich">one <b>two</b><p>next</p></div>').document, root = document.getElementById('rich');
  assert.ok(rules.looseLine(root, {node: root.firstChild, offset: 1}));
  assert.equal(root.innerHTML, '<p>one <b>two</b></p><p>next</p>');
  assert.equal(rules.looseLine(root, {node: root.lastChild.firstChild, offset: 1}), null);
});
