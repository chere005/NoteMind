'use strict';
// Every letter typed writes the whole note as Markdown, so the time that takes has to grow with the note and not with its square.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {render,toMarkdown}=require('../src/document/document-renderer.cjs');
const line=n=>`Paragraph ${n} with **bold** words, a==b and a [link](https://example.com/${n}) and some more plain text to fill the line.`;
const note=(count,every=line)=>Array.from({length:count},(_,n)=>every(n)).join('\n\n');
test('a long note is written without copying the text so far for every block',()=>{
 const text=note(2000),html=render(text);
 // Turndown takes the line ends off the text so far with substring() before it adds the next block.
 const substring=String.prototype.substring;let copied=0,marked=0;
 String.prototype.substring=function(...ends){const text=String(this);copied+=text.length;if(text.length>40000&&text.includes('\uE000'))marked++;return substring.apply(this,ends);};
 let saved;try{saved=toMarkdown(html);}finally{String.prototype.substring=substring;}
 assert.equal(saved,text);
 assert.ok(copied>text.length,'nothing was measured');
 assert.ok(copied<text.length*200,'copied '+Math.round(copied/text.length)+' times the note');
 assert.equal(marked,0,'the marks reach the text of the whole note');
});
test('a long note is written as its blocks are written on their own',()=>{
 const kinds=[line,n=>'- one '+n+'\n- **two**: x\n\n  more',()=>'> [!NOTE]\n> text ==mark==',()=>'```js\na\n\n\nb\n```',()=>'1. one\n2. two',()=>'| a | b |\n| --- | --- |\n| c | **d** |',n=>'Text^[note '+n+'] and https://example.com/a_b',()=>'# Head ==x==',()=>'\\newpage'];
 for(const count of [20,24,25,60,300]){
  const blocks=Array.from({length:count},(_,n)=>toMarkdown(render(kinds[n%kinds.length](n))));
  assert.equal(toMarkdown(render(blocks.join('\n\n'))),blocks.join('\n\n'),count+' blocks');
 }
});
test('text that stands in the page without a paragraph is not cut',()=>{
 const run=Array.from({length:120},(_,n)=>n%3?'a'+n+' ':'<b>b'+n+'</b>, ').join('');
 assert.equal(toMarkdown(run+'<p>end</p>'),toMarkdown('<p>'+run+'</p><p>end</p>'));
});
