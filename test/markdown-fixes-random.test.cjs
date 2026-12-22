'use strict';
// Random pages and random hand-written Markdown, the same on every run: saving keeps what the page says, and a second save changes nothing.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {render,toMarkdown}=require('../src/document/document-renderer.cjs'),{shape,random,pageHtml,markdown,page}=require('./markdown-fixes-shape.cjs');
const read=text=>render(text,{},{});
// The editor's empty line is white space in the file, gone once the file is read.
const filled=html=>{const root=page.createElement('div');root.innerHTML=html;for(const p of Array.from(root.querySelectorAll('p')))if(!p.hasAttribute('data-written-break')&&!p.closest('li')&&!/[^\s\u200b]/.test(p.textContent)&&!p.querySelector('img,input')&&p.querySelectorAll('br').length<2)p.parentNode.removeChild(p);return root.innerHTML;};
function check(html,name){
 const once=toMarkdown(html),back=read(once),twice=toMarkdown(back);
 assert.equal(shape(back),shape(html),name+' reads back differently\n'+html+'\n->\n'+once);
 assert.equal(twice,toMarkdown(filled(html)),name+' changes on the second save\n'+html);
 assert.doesNotMatch(once,/\uE000/,name);
}
test('4000 random pages, as commands, typing and pasting make them',()=>{for(let seed=1;seed<=4000;seed++)check(pageHtml(random(seed)),'page '+seed);});
test('6000 random Markdown texts, as people write them',()=>{for(let seed=1;seed<=6000;seed++)check(read(markdown(random(seed))),'text '+seed);});
