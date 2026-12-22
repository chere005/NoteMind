'use strict';
// A standalone Markdown file: moving a section, or deleting what stood between two blocks, leaves every block what it was.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {markdownMode:M}=require('../src/document/document-renderer.cjs'),{shape,random,markdown,page}=require('./markdown-fixes-shape.cjs');
const show=text=>{const {html,model}=M.render(text,{}),root=page.createElement('div');page.body.appendChild(root);root.innerHTML=html;M.baseline(root,model);return {root,save:()=>M.serialize(root,model)};};
const both=run=>{run(text=>text);run(text=>text.replace(/\n/g,'\r\n'));};
const same=(view,out,note)=>assert.equal(shape(M.render(out,{}).html),shape(view.root.innerHTML),note||JSON.stringify(out));

test('the first section can be moved down, and a later one to the top',()=>both(eol=>{
 const text=eol('# Title A\n\nText a.\n\n# Title B\n\nText b.\n'),wanted=eol('# Title B\n\nText b.\n\n# Title A\n\nText a.\n');
 const down=show(text),[head,body]=Array.from(down.root.children);down.root.appendChild(head);down.root.appendChild(body);assert.equal(down.save(),wanted);
 const up=show(text),blocks=Array.from(up.root.children);up.root.insertBefore(blocks[2],blocks[0]);up.root.insertBefore(blocks[3],blocks[0]);assert.equal(up.save(),wanted);
}));
test('text between two rules does not become front matter when what stands above it goes',()=>both(eol=>{
 for(const [above,gap] of [['# Title\n\n','\n'],['Intro\n\n','\n'],['---\na: 1\n---\n\n','\n']]){
  const below='---\nAuthor: me\n---\n\nText\n',view=show(eol(above+below));view.root.removeChild(view.root.firstElementChild);
  const out=view.save();assert.equal(out,eol(gap+below));assert.equal(M.layout(out).front,null);same(view,out);
  const again=show(out);assert.equal(again.save(),out);
 }
 const plain=show(eol('# Title\n\n---\n\nText\n\n---\n\nMore\n'));plain.root.removeChild(plain.root.firstElementChild);assert.equal(plain.save(),eol('---\n\nText\n\n---\n\nMore\n'));
 // A file that begins with a rule: the text below it typed over, or deleted.
 const rules=eol('---\n\nText\n\n---\n\nMore\n'),typed=show(rules);assert.equal(typed.save(),rules);typed.root.querySelector('p').textContent='Author: me';assert.equal(typed.save(),eol('\n---\n\nAuthor: me\n\n---\n\nMore\n'));same(typed,typed.save());
 const gone=show(rules);gone.root.removeChild(gone.root.querySelector('p'));assert.equal(M.layout(gone.save()).front,null);same(gone,gone.save());
}));
test('a heading joined to the front matter leaves its fold button out of the file',()=>both(eol=>{
 const view=show(eol('---\na: 1\n---\n\n# Title\n\nEnd\n')),front=view.root.querySelector('[data-md-front]'),fold=page.createElement('button');fold.setAttribute('data-editor-control','fold');fold.textContent='\u25be';
 front.textContent='Title';front.appendChild(fold);view.root.removeChild(view.root.querySelector('h1'));assert.equal(view.save(),eol('Title\n\nEnd\n'));assert.equal(front.lastChild,fold,'the page itself is not changed');
}));
test('definitions around a moved section still define',()=>both(eol=>{
 const view=show(eol('See [it][r].\n\n# A\n[r]: https://x.y\n')),blocks=Array.from(view.root.children);
 view.root.insertBefore(blocks[1],blocks[0]);const out=view.save();same(view,out);assert.equal(out,eol('# A\n\nSee [it][r].\n\n[r]: https://x.y\n'));
}));
test('two lists that become neighbours stay two lists, and the second keeps its own words and spacing',()=>both(eol=>{
 const view=show(eol('- one\n- two\n\nBetween\n\n- three   spaced\n    - deeper\n- four\n\nEnd\n'));
 view.root.removeChild(view.root.querySelector('p'));const out=view.save();same(view,out);
 assert.equal(out,eol('- one\n- two\n\n+ three   spaced\n    - deeper\n+ four\n\nEnd\n'));
 const numbers=show(eol('1. one\n\nBetween\n\n1. two\n2. three\n'));numbers.root.removeChild(numbers.root.querySelector('p'));assert.equal(numbers.save(),eol('1. one\n\n1) two\n2) three\n'));
}));
test('blocks moved, swapped and deleted in random files read back as the page showed them',()=>{
 let done=0;const wrong=[];
 for(let seed=1;seed<=900;seed++){
  const next=random(seed);let text=markdown(next)+(next()<.5?'\n':'');if(next()<.3)text=text.replace(/\n/g,'\r\n');
  const view=show(text),{root}=view,blocks=Array.from(root.children).filter(el=>el.hasAttribute('data-md-block'));
  const i=Math.floor(next()*blocks.length),j=Math.floor(next()*blocks.length),op=Math.floor(next()*3);
  if(blocks.length>1&&(op===2||i!==j)){
   if(op===0)root.insertBefore(blocks[i],blocks[j]);else if(op===1){const mark=page.createElement('i');root.insertBefore(mark,blocks[i]);root.insertBefore(blocks[i],blocks[j]);root.insertBefore(blocks[j],mark);root.removeChild(mark);}else root.removeChild(blocks[i]);
   done++;const out=view.save();if(shape(M.render(out,{}).html)!==shape(root.innerHTML))wrong.push([['move','swap','delete'][op],i,j,text,out]);
  }
  page.body.removeChild(root);
 }
 assert.ok(done>500);assert.ok(wrong.length<=1,JSON.stringify(wrong.slice(0,3),null,1));
});
test('what is added below a code block without a closing fence stays out of the code',()=>both(eol=>{
 for(const fence of ['```','~~~~'])for(const end of ['','\n','\n\n','\n\n\n','\n\n\n\n','\n  \n\n']){
  const view=show(eol('Intro\n\n'+fence+'js\ncode();'+end));
  for(const [tag,text] of [['p','My new paragraph'],['h2','Next']]){const el=page.createElement(tag);el.textContent=text;view.root.appendChild(el);}
  const out=view.save();same(view,out);assert.ok(out.includes(eol('\n'+fence+'\n\nMy new paragraph\n\n## Next')),JSON.stringify(out));
  // The same when the code itself moves up.
  const moved=show(eol('Intro\n\nText\n\n'+fence+'js\ncode();'+end));moved.root.insertBefore(moved.root.lastElementChild,moved.root.firstElementChild);same(moved,moved.save());
 }
}));
test('comments with the same label at the top of a file stay apart from a section that moves above them',()=>both(eol=>{
 const view=show(eol('[//]: # (Made by hand)\n\n[//]: # (Keep the order)\n\n# Title\n\nText\n\n# Second\n'));view.root.insertBefore(view.root.lastElementChild,view.root.firstElementChild);
 const out=view.save();same(view,out);assert.equal(out,eol('# Second\n\n[//]: # (Made by hand)\n\n[//]: # (Keep the order)\n\n# Title\n\nText\n'));
}));
test('a line break typed in the front matter is a new line of the file',()=>both(eol=>{
 const text=eol('---\ntitle: A\ntags: [x]\n---\n\n# Head\n'),view=show(text),front=view.root.querySelector('[data-md-front]'),[first,second]=front.textContent.split('\ntags');
 assert.equal(view.save(),text);front.textContent=first;front.appendChild(page.createElement('br'));front.appendChild(page.createTextNode('draft: true\ntags'+second));
 assert.equal(view.save(),eol('---\ntitle: A\ndraft: true\ntags: [x]\n---\n\n# Head\n'));assert.equal(front.querySelectorAll('br').length,1,'the page itself is not changed');
}));
// The caret can stand beside a table in the box the editor puts it in: arrow keys, Ctrl+End, Backspace at the start of the line below it.
test('text beside a table is saved in a paragraph of its own, and the table keeps its bytes',()=>both(eol=>{
 const table='| Left | Right |\n|:-----|------:|\n| a    | b     |\n',text=eol('Intro\n\n'+table+'\nBelow\n'),boxed=()=>{const view=show(text),el=view.root.querySelector('table'),box=page.createElement('div');box.className='notepad-table-scroll';el.parentNode.insertBefore(box,el);box.appendChild(el);return {...view,box,el};};
 assert.equal(boxed().save(),text);
 const after=boxed();after.box.appendChild(page.createTextNode('typed '));after.box.appendChild(page.createElement('strong')).textContent='behind';assert.equal(after.save(),eol('Intro\n\n'+table+'\ntyped **behind**\n\nBelow\n'));
 const before=boxed();before.box.insertBefore(page.createTextNode('typed'),before.el);assert.equal(before.save(),eol('Intro\n\ntyped\n\n'+table+'\nBelow\n'));
 const joined=boxed(),below=joined.root.lastElementChild;joined.box.appendChild(below.firstChild);joined.root.removeChild(below);assert.equal(joined.save(),eol('Intro\n\n'+table+'\nBelow\n'));
 const empty=boxed();empty.box.appendChild(page.createElement('br'));assert.equal(empty.save(),text);
}));
