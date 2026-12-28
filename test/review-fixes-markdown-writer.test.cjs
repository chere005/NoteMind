'use strict';
// The Markdown writer: nothing on a page makes saving hang, and touching marks, addresses and empty items read back as they were.
const {test}=require('node:test'),assert=require('node:assert/strict');
const M=require('../src/document/document-renderer.cjs'),{shape}=require('./markdown-fixes-shape.cjs'),{quietTest}=require('./helpers/quiet-time.cjs'),{timed}=require('./helpers/timed.cjs');
const draw=text=>M.render(text,{},{});
const same=html=>{const text=M.toMarkdown(html);assert.equal(shape(draw(text)),shape(html),JSON.stringify(text));return text;};
const time=html=>{const start=performance.now();M.toMarkdown(html);return performance.now()-start;};

test('a drawing made of spaced signs is saved at once',()=>{
 for(const [sign,gap] of [['+','     '],['-','   '],['*','   '],['1.','   '],['-','\t\t\t'],['+ -','    ']]){
  const row=Array(sign.length>1?7:14).fill(sign).join(gap);
  for(const html of [`<p><strong>Grid</strong></p><pre><code>${row}|\n</code></pre>`,`<p><strong>Grid</strong></p><p>${row}|</p>`]){const took=time(html);assert.ok(took<1500,JSON.stringify(sign)+' '+Math.round(took)+' ms');}
 }
 same('<p>+ + + x</p>');same('<p>1. - * x</p>');
});
test('a line with very many addresses does not hold up saving',async t=>{
 const line=n=>'<p>'+Array.from({length:n},(_,i)=>`<a href="mailto:person${i}@example.com" data-bare-link="linkify">person${i}@example.com</a>`).join(', ')+'</p>';
 const quickest=n=>Math.min(...[1,2,3].map(()=>time(line(n))));const measure=()=>{quickest(200);return {small:quickest(500),large:quickest(2000)};};
 // four times the addresses: a good four times as long, sixteen times when every address reads the whole line again
 const {skip}=await timed(t.name,measure,({small,large})=>assert.ok(large<250||large<small*10,`${Math.round(small)} ms, then ${Math.round(large)} ms`));
 same('<p>person@example.com, https://example.com/a_b and s://x</p>');
 if(skip)t.skip(skip);
});
test('a paragraph with very many bold words does not hold up saving',t=>quietTest(t,()=>{
 const words=n=>'<p>'+Array.from({length:n},(_,i)=>`<strong>w${i}</strong>`).join(' and ')+'</p>',quickest=n=>Math.min(...[1,2,3].map(()=>time(words(n))));
 quickest(200);const small=quickest(1000),large=quickest(4000);
 // four times the words: some five times as long, almost thirty times when every mark costs more than the one before
 assert.ok(large<120||large<small*12,`${Math.round(small)} ms, then ${Math.round(large)} ms`);
}));
test('an item that looks empty stays an empty item',()=>{
 for(const inside of ['&nbsp;','<p>&nbsp;</p>','<span><br></span>','<b><br></b>',' <br>','\u200b'])for(const list of ['ul','ol']){
  const read=draw(M.toMarkdown(`<ul><li>one<${list}><li>${inside}</li><li>x</li></${list}></li></ul>`));
  assert.equal(shape(read),shape(`<ul><li>one<${list}><li><br></li><li>x</li></${list}></li></ul>`),inside+' in '+list);
 }
});
test('touching bold and italic is kept however many come before it',()=>{
 const word='<strong>w</strong> ',pair='<strong>a.</strong><em><strong>a.</strong>x</em>';
 for(const before of [0,1,6,7,20])same('<p>'+word.repeat(before)+pair+'</p>');
 same('<p>'+Array(9).fill(pair).join(' and ')+'</p>');same('<p>'+Array(9).fill(pair).join('これは')+'</p>');
});
test('code in a link keeps its characters',()=>{
 assert.equal(same('<p><a href="https://q.r"><code>s://</code>]</a></p>'),'[`s://`\\]](https://q.r)');
 same('<p><a href="https://q.r"><code>`s://`</code>]</a></p>');same('<p><a href="https://q.r">s:// ] x</a></p>');same('<p><a href="https://q.r">`s://`]</a></p>');
});
test('two highlights that touch stay two highlights',()=>{
 same('<p><mark>é</mark><span style><mark>x</mark></span></p>');same('<p><mark>é</mark><span><mark>x</mark></span>==<mark>z</mark></p>');
 for(const html of ['<p><mark>é</mark>=<mark>x</mark></p>','<p>a=<mark>x</mark></p>','<p><mark>a</mark>==b</p>'])same(html);
});
test('an item that holds only a picture keeps it',()=>{
 const assets={'img/a.png':'iVBORw0KGgo='},shown=text=>M.render(text,assets,{});
 for(const item of ['- ','1. ','- [ ] ','- [x] ','- one\n  - ','1. one\n   1. ','> - ','- one\n\n  '])for(const picture of ['![pic](img/a.png)','![](img/a.png)','**![pic](img/a.png)**','[![pic](img/a.png)](https://q.r)'])for(const next of ['','\n','\n\nend']){
  const html=shown(item+picture+next),saved=M.toMarkdown(html);
  assert.ok(saved.includes('](img/a.png)'),JSON.stringify(item+picture)+' -> '+JSON.stringify(saved));assert.equal(shape(shown(saved)),shape(html),saved);
 }
 const image='<img src="x" data-asset="img/a.png" alt="p">';
 for(const [html,text] of [[`<ul><li>one</li><li>${image}</li></ul>`,'-   one\n-   ![p](img/a.png)'],[`<ol><li>${image}</li><li>two</li></ol>`,'1.  ![p](img/a.png)\n2.  two'],
  [`<ul><li class="task-item"><input type="checkbox"> ${image}</li></ul>`,'-   [ ]  ![p](img/a.png)'],[`<ul><li>${image}${image}<ul><li>${image}</li></ul></li></ul>`,'-   ![p](img/a.png)![p](img/a.png)\n    -   ![p](img/a.png)'],
  [`<blockquote><ul><li><p>${image}</p><p>more</p></li></ul></blockquote>`,'> -   ![p](img/a.png)\n>     \n>     more']])assert.equal(M.toMarkdown(html).trim(),text);
});
