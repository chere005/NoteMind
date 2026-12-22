const {test}=require('node:test'),assert=require('node:assert/strict'),domino=require('@mixmark-io/domino'),R=require('../src/renderer/notes-input-rules.js');
const page=html=>{const d=domino.createDocument('<div id="r">'+html+'</div>');return {d,root:d.getElementById('r')};};
const endOf=el=>{const t=el.lastChild;return t&&t.nodeType===3?{node:t,offset:t.data.length}:{node:el,offset:el.childNodes.length};};
const typed=(html,sel)=>{const p=page(html),el=p.root.querySelector(sel);return {...p,el,at:endOf(el)};};
test('block markers at the start of a plain paragraph',()=>{
 for(const [text,out] of [['- ','<ul><li><br></li></ul>'],['* ','<ul><li><br></li></ul>'],['+ ','<ul><li><br></li></ul>'],['1. ','<ol><li><br></li></ol>'],['1) ','<ol><li><br></li></ol>'],['4. ','<ol start="4"><li><br></li></ol>'],['# ','<h1><br></h1>'],['###### ','<h6><br></h6>'],['> ','<blockquote><p><br></p></blockquote>'],['```','<pre><code><br></code></pre>']]){
  const t=typed('<p>'+text+'</p>','p');assert.ok(R.blockRule(t.root,t.at),text);assert.equal(t.root.innerHTML,out,text);
 }
 const task=typed('<p>- [ ] </p>','p');
 assert.ok(R.blockRule(task.root,task.at));assert.ok(task.root.querySelector('ul > li.task-item input'));
 const first=typed('<p>- </p>','p');R.blockRule(first.root,first.at);const li=first.root.querySelector('li');li.firstChild.remove();li.appendChild(first.d.createTextNode('[x] '));
 assert.ok(R.blockRule(first.root,endOf(li)));assert.ok(li.classList.contains('task-item'));assert.ok(li.querySelector('input[checked]'));
 const bare=typed('<p>[ ] </p>','p');assert.ok(R.blockRule(bare.root,bare.at));assert.ok(bare.root.querySelector('li.task-item input'));
});
test('block markers never fire in code, headings, or after other text',()=>{
 for(const [html,sel] of [['<pre><code>- </code></pre>','code'],['<h2># </h2>','h2'],['<p>word - </p>','p'],['<p><code>- </code></p>','code'],['<table><tbody><tr><td>- </td></tr></tbody></table>','td']]){
  const p=page(html),leaf=p.root.querySelector(sel);assert.equal(R.blockRule(p.root,endOf(leaf)),null,html);
 }
});
test('fence with a language, and rules, on Enter',()=>{
 let t=typed('<p>```js</p>','p');assert.ok(R.enterRule(t.root,t.at));assert.equal(t.root.innerHTML,'<pre><code class="language-js"><br></code></pre>');
 t=typed('<p>```</p>','p');assert.ok(R.enterRule(t.root,t.at));assert.ok(t.root.querySelector('pre'));
 for(const m of ['---','***','___']){t=typed('<p>'+m+'</p>','p');assert.ok(R.enterRule(t.root,t.at),m);assert.equal(t.root.innerHTML,'<hr><p><br></p>');}
 t=typed('<p>text ---</p>','p');assert.equal(R.enterRule(t.root,t.at),null);
 t=typed('<pre><code>---</code></pre>','code');assert.equal(R.enterRule(t.root,t.at),null);
});
test('inline markers convert on the closing character',()=>{
 const cases=[['`code`','code'],['**bold**','strong'],['__bold__','strong'],['*it*','em'],['_it_','em'],['~~gone~~','del'],['==hi==','mark']];
 for(const [text,tag] of cases){const t=typed('<p>say '+text+'</p>','p'),at=R.inlineRule(t.root,t.at);assert.ok(at,text);assert.equal(t.root.querySelectorAll(tag).length,1,text);assert.equal(t.root.querySelector(tag).textContent,text.replace(/^[`*_~=]+|[`*_~=]+$/g,''));}
 let t=typed('<p>snake_case_name</p>','p');assert.equal(R.inlineRule(t.root,t.at),null);
 t=typed('<p>a * b *</p>','p');assert.equal(R.inlineRule(t.root,t.at),null);
 t=typed('<p>**bold**</p>','p');R.inlineRule(t.root,t.at);assert.equal(t.root.querySelectorAll('em').length,0);
 t=typed('<pre><code>**x**</code></pre>','code');assert.equal(R.inlineRule(t.root,t.at),null);
 t=typed('<p><code>a *b*</code></p>','code');assert.equal(R.inlineRule(t.root,t.at),null);
 t=typed('<p>==hi==</p>','p');assert.equal(R.inlineRule(t.root,t.at,{markdown:true}),null);assert.equal(t.root.querySelectorAll('mark').length,0);
});
test('empty list items exit the list, outdenting first',()=>{
 let t=typed('<ul><li>a</li><li><br></li></ul>','li:last-child');assert.ok(R.enterOnEmptyItem(t.root,{node:t.el,offset:0}));assert.equal(t.root.innerHTML,'<ul><li>a</li></ul><p><br></p>');
 t=typed('<ul><li>a<ul><li><br></li></ul></li></ul>','ul ul li');assert.ok(R.enterOnEmptyItem(t.root,{node:t.el,offset:0}));assert.equal(t.root.innerHTML,'<ul><li>a</li><li><br></li></ul>');
 t=typed('<ul><li>a</li><li>b</li></ul>','li');assert.equal(R.enterOnEmptyItem(t.root,{node:t.el.firstChild,offset:1}),null);
});
test('backspace at the start of an item, quote or heading gives a plain paragraph',()=>{
 let t=typed('<ul><li>a</li><li>b</li></ul>','li:last-child');assert.ok(R.backspaceAtStart(t.root,{node:t.el.firstChild,offset:0}));assert.equal(t.root.innerHTML,'<ul><li>a</li></ul><p>b</p>');
 t=typed('<h2>Title</h2>','h2');assert.ok(R.backspaceAtStart(t.root,{node:t.el.firstChild,offset:0}));assert.equal(t.root.innerHTML,'<p>Title</p>');
 t=typed('<blockquote><p>q</p></blockquote>','p');assert.ok(R.backspaceAtStart(t.root,{node:t.el.firstChild,offset:0}));assert.equal(t.root.innerHTML,'<p>q</p>');
 t=typed('<p>plain</p>','p');assert.equal(R.backspaceAtStart(t.root,{node:t.el.firstChild,offset:0}),null);
 t=typed('<h2>Title</h2>','h2');assert.equal(R.backspaceAtStart(t.root,{node:t.el.firstChild,offset:2}),null);
});
test('ArrowDown twice at the end of a code block leaves it',()=>{
 let t=typed('<pre><code>a\nb</code></pre><p>next</p>','code');
 assert.deepEqual(R.codeArrow(t.root,t.at,'ArrowDown',1),{wait:true});
 let r=R.codeArrow(t.root,t.at,'ArrowDown',2);assert.equal(r.caret.node.nodeName,'P');assert.equal(t.root.querySelectorAll('p').length,1);
 t=typed('<pre><code>a\nb</code></pre>','code');r=R.codeArrow(t.root,t.at,'ArrowDown',2);assert.equal(t.root.innerHTML,'<pre><code>a\nb</code></pre><p><br></p>');assert.equal(r.caret.node.nodeName,'P');
 t=typed('<pre><code>a\nb</code></pre>','code');assert.ok(R.codeArrow(t.root,t.at,'ArrowDown',1).caret,'at the end of the last block, once');
 t=typed('<pre><code>a\nb</code></pre><p>x</p>','code');assert.equal(R.codeArrow(t.root,{node:t.el.firstChild,offset:0},'ArrowDown',1),null,'inside the block the browser moves');
});
test('ArrowUp at the top of a first code block leaves it',()=>{
 let t=typed('<pre><code>a\nb</code></pre>','code');const top={node:t.el.firstChild,offset:0};
 const r=R.codeArrow(t.root,top,'ArrowUp',1);assert.equal(r.caret.node.nodeName,'P');assert.equal(t.root.firstChild.nodeName,'P');
 t=typed('<p>x</p><pre><code>a</code></pre>','code');assert.equal(R.codeArrow(t.root,{node:t.el.firstChild,offset:0},'ArrowUp',1),null);
});
test('Enter at the end of a code block with two empty lines exits and trims them',()=>{
 let t=typed('<pre><code>a\n\n</code></pre>','code');
 const r=R.codeEnter(t.root,t.at);assert.ok(r);assert.equal(t.root.innerHTML,'<pre><code>a</code></pre><p><br></p>');
 t=typed('<pre><code>a\n</code></pre>','code');assert.equal(R.codeEnter(t.root,t.at),null);
});
test('a click below the last non-paragraph block makes a paragraph after it',()=>{
 for(const html of ['<pre><code>x</code></pre>','<table><tbody><tr><td>x</td></tr></tbody></table>','<blockquote><p>q</p></blockquote>','<img src="a">']){
  const p=page(html);const at=R.afterLastBlock(p.root);assert.equal(p.root.lastElementChild.nodeName,'P');assert.equal(at.node,p.root.lastElementChild);
 }
 const p=page('<p>x</p>');R.afterLastBlock(p.root);assert.equal(p.root.children.length,1);
});
test('``` and Enter after ```js or --- leave a line alone that holds more than the marker',()=>{
 const rest=['Alpha beta','<img src="a.png">','<a class="attachment-card" contenteditable="false">Spec</a>','one<br>two','<b>bold</b>'];
 for(const [open,close] of [['<p>','</p>'],['<blockquote><p>','</p></blockquote>'],['<blockquote class="note-callout"><p><span class="notemind-callout-label" contenteditable="false">Note</span>','</p></blockquote>']])for(const more of rest){
  const html=open+'```'+more+close,t=page(html),p=t.root.querySelector('p'),text=Array.from(p.childNodes).find(n=>n.nodeType===3),before=t.root.innerHTML;
  assert.equal(R.blockRule(t.root,{node:text,offset:3}),null,html);assert.equal(t.root.innerHTML,before,html);
 }
 for(const marker of ['```','```js','---','***'])for(const more of rest){
  const t=page('<p>'+marker+more+'</p>'),before=t.root.innerHTML;assert.equal(R.enterRule(t.root,{node:t.root.querySelector('p').firstChild,offset:marker.length}),null,marker+more);assert.equal(t.root.innerHTML,before);
 }
 // An empty line, also the first one of a callout, still becomes code.
 for(const html of ['<p>```<br></p>','<p>``` </p>','<p><b>```</b></p>','<blockquote class="note-callout"><p><span class="notemind-callout-label" contenteditable="false">Note</span>```</p><p>two</p></blockquote>']){
  const t=page(html),walk=n=>n.nodeType===3&&n.data.startsWith('```')?n:Array.from(n.childNodes).map(walk).find(Boolean);assert.ok(R.blockRule(t.root,{node:walk(t.root),offset:3}),html);assert.equal(t.root.querySelectorAll('pre > code').length,1,html);
 }
});
