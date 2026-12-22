'use strict';
// Random pages and random hand-written Markdown, the same on every run: saving keeps what the page says, and a second save changes nothing.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {render,toMarkdown}=require('../src/document/document-renderer.cjs'),{shape,random,pageHtml,markdown,page}=require('./markdown-fixes-shape.cjs');
const read=text=>render(text,{},{});
// The same pages with a picture the note holds in place of one that is missing.
const missing=/<span class="missing-image"[^>]*>p<\/span>/g,held={'img/a_b.png':'iVBORw0KGgo='},drawn=text=>render(text,held,{}),picture=drawn('![p](img/a_b.png)').match(/<img[^>]*>/)[0];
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
// White space beside a picture at the edge of bold or coloured text may move to the other side of the mark.
const said=html=>shape(html).replace(/ *\|? *(<img\/a_b\.png\|>) *\|? */g,'$1');
test('random pages with pictures the note holds',()=>{let pages=0;for(let seed=1;seed<=12000&&pages<1500;seed++){const html=pageHtml(random(seed));if(html.search(missing)<0)continue;pages++;const own=html.replace(missing,picture),once=toMarkdown(own);assert.equal(said(drawn(once)),said(own),'page '+seed+' reads back differently\n'+own+'\n->\n'+once);}assert.equal(pages,1500);});
