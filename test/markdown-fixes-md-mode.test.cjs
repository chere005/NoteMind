'use strict';
// A standalone Markdown file: an edit changes its own block, nothing after it is pulled in, and every other byte stays.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {markdownMode:M}=require('../src/document/document-renderer.cjs'),{shape,random,markdown,page}=require('./markdown-fixes-shape.cjs');
const show=text=>{const {html,model}=M.render(text,{}),root=page.createElement('div');page.body.appendChild(root);root.innerHTML=html;M.baseline(root,model);return {root,model,save:()=>M.serialize(root,model)};};
const both=run=>{run(text=>text);run(text=>text.replace(/\n/g,'\r\n'));};
const append=(el,text)=>{const walk=n=>{for(let i=n.childNodes.length-1;i>=0;i--){const c=n.childNodes[i];if(c.nodeType===3&&c.nodeValue.trim())return c;const found=c.nodeType===1&&walk(c);if(found)return found;}};const node=walk(el);node.nodeValue=node.nodeValue.trimEnd()+text;};

test('editing a list leaves what follows it a block of its own',()=>both(eol=>{
 for(const after of ['Paragraph below','| a | b |\n|---|---|\n| 1 | 2 |','## Heading','> quote','```\ncode\n```','***','![p](https://a.b/c.png)']){
  const text=eol('Intro\n\n- one\n- two\n\n'+after+'\n\nEnd  \n'),view=show(text);
  append(view.root.querySelector('ul'),' more');
  const out=view.save();
  assert.equal(out,text.replace(/- one\r?\n- two/,eol('-   one\n-   two more')),after);
  assert.equal(shape(M.render(out,{}).html),shape(view.root.innerHTML));
 }
}));
test('ticking a checkbox above a paragraph changes the list and nothing else',()=>both(eol=>{
 const text=eol('- [ ] task\n- [x] done\n\nText   with  odd spacing\n'),view=show(text);
 view.root.querySelector('input').setAttribute('checked','');
 assert.equal(view.save(),text.replace(/- \[ \] task\r?\n- \[x\] done/,eol('-   [x]  task\n-   [x]  done')));
}));
test('a definition behind an edited list still defines its link or footnote',()=>both(eol=>{
 for(const line of ['[r]: https://x.y/a_b "T"','[^1]: note text','[x]: # (comment)']){
  const text=eol('See [it][r] and [^1].\n\n- one\n- two\n\n'+line+'\n'),view=show(text);
  append(view.root.querySelector('ul'),'!');
  const out=view.save();
  assert.equal(out,text.replace(/- one\r?\n- two/,eol('-   one\n-   two!')));
  assert.equal(shape(M.render(out,{}).html),shape(view.root.innerHTML),line);
 }
}));
test('a table in the box the editor puts around it stays as it is when something else is edited',()=>{
 const text='Text\n\n[r]: https://x.y\n\n|a|b|\n|:-|-:|\n|1|2|\n\nEnd\n';
 for(const late of [false,true]){
  const {html,model}=M.render(text,{}),root=page.createElement('div');page.body.appendChild(root);root.innerHTML=html;
  if(late)M.baseline(root,model);
  const table=root.querySelector('table'),box=page.createElement('div');box.className='notepad-table-scroll';root.insertBefore(box,table);box.appendChild(table);
  if(!late)M.baseline(root,model);
  append(root.querySelector('p'),'!');assert.equal(M.serialize(root,model),text.replace('Text','Text!'));
  append(table,'0');assert.equal(M.serialize(root,model),text.replace('Text','Text!').replace('|a|b|\n|:-|-:|\n|1|2|','| a | b |\n| :--- | ---: |\n| 1 | 20 |'));
 }
});
test('new blocks and neighbours of a deleted block do not run together',()=>{
 const text='- a\n\nmiddle\n\n    code\n\nEnd\n',view=show(text);
 const middle=view.root.querySelector('p');middle.parentNode.removeChild(middle);
 let out=view.save();assert.equal(shape(M.render(out,{}).html),shape(view.root.innerHTML));assert.ok(out.endsWith('\n\nEnd\n'));
 const lists=show('- a\n- b\n\nEnd\n'),added=page.createElement('ul');added.innerHTML='<li>new</li>';lists.root.insertBefore(added,lists.root.querySelector('p'));
 out=lists.save();assert.ok(out.startsWith('- a\n- b\n'),out);assert.equal(shape(M.render(out,{}).html),shape(lists.root.innerHTML));
 const open=show('Text\n\n```\ncode'),last=page.createElement('p');last.textContent='after';open.root.appendChild(last);
 out=open.save();assert.equal(shape(M.render(out,{}).html),shape(open.root.innerHTML));
});
test('random edits in random files: the page is saved as it is and the other blocks keep their bytes',()=>{
 const box=page.createElement('div');page.body.appendChild(box);let edited=0;
 for(let seed=1;seed<=2500;seed++){
  const next=random(seed);let text=markdown(next)+(next()<.5?'\n':'');if(next()<.3)text=text.replace(/\n/g,'\r\n');
  const {html,model}=M.render(text,{});box.innerHTML=html;M.baseline(box,model);
  assert.equal(M.serialize(box,model),text,'untouched, seed '+seed);
  const els=Array.from(box.childNodes).filter(e=>e.nodeType===1&&e.hasAttribute('data-md-block')),el=els[Math.floor(next()*els.length)];
  const texts=[];(function walk(n){for(const c of n.childNodes)if(c.nodeType===3){if(/\S/.test(c.nodeValue))texts.push(c);}else if(c.nodeType===1&&!/^(?:SUP|A)$/.test(c.nodeName)&&!/missing-image|callout-label/.test(c.className))walk(c);})(el||page.createElement('i'));
  if(!texts.length)continue;edited++;
  const node=texts[Math.floor(next()*texts.length)];node.nodeValue=node.nodeValue.replace(/\s*$/,' zz');
  const block=model.blocks[Number(el.getAttribute('data-md-block'))],out=M.serialize(box,model);
  assert.equal(shape(M.render(out,{}).html),shape(box.innerHTML),'seed '+seed+'\n'+text+'\n->\n'+out);
  assert.ok(out.startsWith(text.slice(0,block.start).trimEnd())&&out.endsWith(text.slice(block.end).trimStart()),'other bytes, seed '+seed+'\n'+text+'\n->\n'+out);
  if(/\r\n/.test(text))assert.doesNotMatch(out,/[^\r]\n/);
 }
 assert.ok(edited>2000);
});
