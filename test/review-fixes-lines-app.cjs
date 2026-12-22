// Found in the second review of the editor fixes: items that hold only a picture, hidden lines of a note, the place before a checkbox, and
// what is left of code blocks and callouts after a deletion. Run: electron test/hidden-runner.cjs review-fixes-lines-app
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
require('electron').app.commandLine.appendSwitch('disable-frame-rate-limit');
require('./helpers/editor-page.cjs')('review-fixes-lines-app', async (page, test) => {
  const open = async text => {
    await page.js(`addTab({path:null,text:${JSON.stringify(text)},assets:${JSON.stringify({'img/a.png': PNG})},meta:{}});switchMode(true);rich.focus();void 0`);
    await page.pause(100);
  };
  // From one place in the text to another, in either direction; one place alone puts the caret there.
  const select = async (from, edge, to = from, end = edge) => {
    await page.js(`(()=>{const find=(text,edge)=>{const walk=document.createTreeWalker(rich,NodeFilter.SHOW_TEXT);for(let n=walk.nextNode();n;n=walk.nextNode()){const at=n.data.indexOf(text);if(at>=0&&!n.parentElement.closest('[data-editor-control]'))return [n,at+(edge==='end'?text.length:0)];}throw Error('no text '+text);};
      rich.focus();getSelection().setBaseAndExtent(...find(${JSON.stringify(from)},'${edge}'),...find(${JSON.stringify(to)},'${end}'));})()`);
    await page.pause(30);
  };
  const paste = text => page.js(`(()=>{const d=new DataTransfer();d.setData('text/plain',${JSON.stringify(text)});rich.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));})()`).then(() => page.pause(60));
  const style = id => page.js(`NoteMindStyles.apply('${id}');void 0`).then(() => page.pause(40));
  const table = () => page.js('NoteMindTables.add();void 0').then(() => page.pause(40));
  const count = what => page.js(`rich.querySelectorAll(${JSON.stringify(what)}).length`);
  // Spaces that only line up the text of an item do not matter here; the first saved text and the one after drawing it again are the same.
  const saves = async (expected, what) => {
    const plain = text => text.replace(/^((?:[> ] ?)*)([-*+]|\d+\.) +(?:(\[[ x]\]) *)?/gm, (all, lead, sign, box) => lead + sign + ' ' + (box ? box + ' ' : '')).replace(/[^\S\n]+$/gm, '');
    page.equal(plain(await page.saved()), expected, what);
    page.equal(plain(await page.redrawn()), expected, what + ', drawn again');
  };
  const undone = async (before, what) => { await page.key('z', null, ['control']); await page.pause(80); page.equal(await page.saved(), before, 'after one Undo, ' + what); };

  // part: pictures
  await test('a list item or checkbox that holds only a picture keeps it when something else is edited', async () => {
    const note = 'Top\n\n- one\n- ![P](img/a.png)\n\nMid\n\n- [ ] ![P](img/a.png)\n- [x] two\n\nMid\n\n1. ![P](img/a.png)\n2. two';
    await open(note); await select('Top', 'end'); await page.type('x'); await saves(note.replace('Top', 'Topx'));
    await open('Top\n\n![P](img/a.png)\n\nEnd\n'); await select('Top', 'start', 'End', 'end'); await style('task');
    await saves('- [ ] Top\n- [ ] ![P](img/a.png)\n- [ ] End', 'made a checklist');
  });
});
