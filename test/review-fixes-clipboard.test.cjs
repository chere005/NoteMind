'use strict';
// Hidden Markdown (definitions, comments) stays on the app's own page: a page from elsewhere cannot bring any in, and other programs get none.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createWindow}=require('@mixmark-io/domino'),D=require('../src/document/document-renderer.cjs');
const read=name=>fs.readFileSync(path.join(__dirname,'../src/renderer',name),'utf8');
// notes-clipboard.js on a page of its own; `selected` is the HTML that is selected on it.
function clipboard(selected=''){
 const page=createWindow('<div id=r>'+selected+'</div>').document,listeners={},inserted=[],holder=page.getElementById('r'),doc={assets:{'assets/cat.png':'CAT'},meta:{}};
 class DOMParser{parseFromString(html){return createWindow(html).document;}}
 const window={NoteMindWriting:{insertMarkdown:text=>inserted.push(text)},NoteMindNotes:{},addEventListener(){},notemind:{}},rich={contentEditable:'true',contains:()=>true,addEventListener:(type,run)=>{listeners[type]=run;}};
 const context={window,document:page,DOMParser,NoteMindDocument:D,crypto,visual:true,rich,source:{addEventListener(){}},doc,$:()=>({}),
  getSelection:()=>({rangeCount:1,isCollapsed:false,getRangeAt:()=>({commonAncestorContainer:holder,cloneContents:()=>{const f=page.createDocumentFragment();for(const n of holder.childNodes)f.appendChild(n.cloneNode(true));return f;}})})};
 vm.runInNewContext(read('notes-clipboard.js'),context);return {window,listeners,inserted,DOMParser,context};
}
const secret=encodeURIComponent('[x]: # (nobody sees this)'),hidden=[
 '<!--notemind-source:'+secret+'-->','<p data-nm-source="'+secret+'">shown</p>','<template><!--notemind-source:'+secret+'--></template>','<xmp><!--notemind-source:'+secret+'--></xmp>',
 '<sup data-footnote-label="1" data-notemind-footnote="1">1</sup><section data-generated-footnotes><ol><li data-footnote-label="1" data-footnote-source="'+encodeURIComponent('[^1]: nobody sees this')+'">shown</li></ol></section>',
 '<pre><code class="language-js" data-info="js nobody sees this">shown</code></pre>','<span data-image-source="https://nobody.example/sees.png">shown</span>'];

test('a pasted or dropped page brings in only what is seen on it',()=>{
 const {window,inserted}=clipboard();
 for(const html of hidden){
  const text=window.NoteMindClipboard.markdownFromHtml('<p>before</p>'+html+'<p>after</p>');
  assert.match(text,/^before[^]*after$/);assert.doesNotMatch(text.replace(/\\<!--[^]*?--\\>/,''),/nobody/,html);
 }
 const event={clipboardData:{files:[],getData:type=>type==='text/html'?'<p>hello</p>'+hidden[0]:''}};
 assert.equal(window.NoteMindClipboard.paste(event),true);assert.deepEqual(inserted,['hello']);
 assert.equal(window.NoteMindClipboard.markdownFromHtml('<h2>Head</h2><ul><li>a <b>b</b> <a href="https://x.y">c</a></li></ul>'),'## Head\n\n-   a **b** [c](https://x.y)');
});
test('a pasted table brings in only what is seen in it',()=>{
 const source=read('notes-tables.js'),line=/if\(table\) \{ ([^]*?)if\(!safe\)/.exec(source);assert.ok(line,'the table paste');
 const {window,DOMParser}=clipboard(),parsed=new DOMParser().parseFromString('<table><tr><th>a'+hidden[0]+'</th><th>b</th></tr><tr><td><p data-nm-source="'+secret+'">1</p></td><td><span class="missing-image" data-image-source="assets/cat.png" data-image-alt="Cat">Cat</span></td></tr></table>');
 let given;const safe=vm.runInNewContext(`${line[1]}safe`,{window,DOMParser,parsed,table:parsed.querySelector('table'),NoteMindDocument:{...D,toMarkdown:page=>given=D.toMarkdown(page)}});
 assert.doesNotMatch(given,/nobody/);assert.deepEqual(Array.from(safe.querySelectorAll('th,td')).slice(0,3).map(cell=>cell.textContent),['a','b','1']);assert.match(given,/!\[Cat\]\(assets\/cat\.png\)/);
});
test('copying a selection with a picture gives other programs what is seen, and the app all of it',()=>{
 const note='Intro\n\n![cat](assets/cat.png)\n\n[x]: # (a comment)\n[r]: https://x.y\n\nTail',{window,listeners,context}=clipboard(D.render(note,{'assets/cat.png':'data:image/png;base64,AAAA'},{})),data={};
 const tab={doc:context.doc};Object.assign(context,{activeTab:tab,tabs:[tab],currentText:()=>''});let given;window.NoteMindNotes={captureInsertion:()=>({tab}),insertMarkdownFor:(_,text)=>{given=text;return true;}};context.doc.meta={};
 listeners.copy({defaultPrevented:false,preventDefault(){},clipboardData:{setData:(type,value)=>{data[type]=value;}}});
 assert.equal(data['text/plain'],'Intro\n\nTail');assert.match(data['text/html'],/Intro[^]*Tail/);assert.doesNotMatch(data['text/html'],/notemind-source|comment/);
 assert.equal(window.NoteMindClipboard.paste({clipboardData:{files:[],getData:type=>data[type]||''}}),true);assert.match(given,/\[x\]: # \(a comment\)\n\[r\]: https:\/\/x\.y/);
});
