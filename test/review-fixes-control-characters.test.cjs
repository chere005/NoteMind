'use strict';
// A control character beside bold or italic text (old web pages and mails hold them where quotes were meant) stays what it is.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {render,toMarkdown}=require('../src/document/document-renderer.cjs'),draw=text=>render(text,{},{});

test('a control character beside bold or italic is still the same character when the note is opened again',()=>{
 // No number code stands for these: `&#146;` reads as the replacement character, and the next save would keep that one.
 for(const sign of ['\u0092','\u0093','\u0001','\u007f','\ufdd0','\uffff'])for(const html of [`<p><b>Note:</b>${sign}s here</p>`,`<p>it${sign}<b>(s)</b></p>`,`<p>${sign}<i>.x</i>${sign} y</p>`,`<p>a <b>b</b> <b>Note:</b>${sign}s <i>c</i></p>`]){
  let text=toMarkdown(html);for(let i=0;i<3;i++){assert.ok(text.includes(sign),JSON.stringify(text));assert.doesNotMatch(text+draw(text),/&#|\ufffd/);text=toMarkdown(draw(text));}
 }
 // An invisible character that has a code keeps the marks.
 assert.equal(toMarkdown('<p><b>Note:</b>\u00ads here</p>'),'**Note:**&#173;s here');assert.match(draw('**Note:**&#173;s here'),/<strong>Note:<\/strong>\u00ads here/);
});
