const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {createWindow}=require('@mixmark-io/domino');
const NoteMindDocument=require('../src/document/document-renderer.cjs');

function view(source,options={}){
 const html=NoteMindDocument.render(source,{}, {},undefined,undefined,options);
 const window=createWindow('<div id="root">'+html+'</div>');
 return {window,root:window.document.getElementById('root'),html};
}
function modernizeDom(document){
 for(const tag of ['div','label','span','textarea','input','small','section','h2','ol','li','a','sup']){const proto=Object.getPrototypeOf(document.createElement(tag));proto.append ||= function(...nodes){for(const node of nodes)this.appendChild(typeof node==='string'?document.createTextNode(node):node);};proto.replaceChildren ||= function(...nodes){while(this.firstChild)this.removeChild(this.firstChild);this.append(...nodes);};}
}

test('inline highlights preserve nested formatting without positional overlays',()=>{
 const {root,html}=view('Keep ==this **bold** phrase== highlighted.');
 assert.match(html,/<mark>this <strong>bold<\/strong> phrase<\/mark>/);
 assert.match(NoteMindDocument.toMarkdown(root.innerHTML),/==this \*\*bold\*\* phrase==/);
 assert.equal(root.querySelectorAll('[data-overlay],.annotation-overlay').length,0);
});

test('footnotes render numbered endnotes and round-trip as inline Markdown',()=>{
 const source='A source ^[First source.] and another ^[Second source.]';
 const {root,html}=view(source);
 assert.equal((html.match(/class="notemind-footnote-ref"/g)||[]).length,2);
 assert.deepEqual([...root.querySelectorAll('.notemind-footnotes li')].map(item=>item.textContent.trim().replace('↩','').trim()),['First source.','Second source.']);
 const saved=NoteMindDocument.toMarkdown(root.innerHTML);
 assert.match(saved,/\^\[First source\.\]/);
 assert.match(saved,/\^\[Second source\.\]/);
 assert.doesNotMatch(saved,/Footnotes|doc-endnote/);
});

test('legacy standalone footnotes rejoin the sentence they split',()=>{
 const {root}=view('The seedlings\n\n^[Planted last April.]\n\n\u00a0need *plenty* of sunlight.\n\nA separate paragraph.');
 const paragraphs=root.querySelectorAll('p');
 assert.equal(paragraphs.length,2);
 assert.equal(paragraphs[0].querySelector('sup').previousSibling.textContent,'The seedlings');
 assert.equal(paragraphs[0].textContent,'The seedlings1 need plenty of sunlight.');
 assert.equal(NoteMindDocument.toMarkdown(root.innerHTML),'The seedlings^[Planted last April.] need *plenty* of sunlight.\n\nA separate paragraph.');
});

test('handwritten standalone references preserve their paragraphs',()=>{
 const source='A lowercase poem\n\n^[A note.]\n\ncontinues in a new stanza';
 const {root}=view(source);
 assert.equal(root.querySelectorAll('p').length,3);
 assert.equal(NoteMindDocument.toMarkdown(root.innerHTML),source);
});

test('a citation inserted directly after a footnote round-trips as a sibling span',()=>{
 const source='^[First note][(Nguyen, 2026)](<https://example.org/source>) ^[Nguyen, P. (2026). Source.]';
 const {root}=view(source);
 const first=root.querySelector('sup.notemind-footnote-ref');
 assert.equal(first.getAttribute('contenteditable'),'false');
 const saved=NoteMindDocument.toMarkdown(root.innerHTML);
 assert.match(saved,/^\^\[First note\]\[\(Nguyen, 2026\)\]\(https:\/\/example\.org\/source\) \^\[Nguyen, P\. \(2026\)\. Source\.\]$/);
});

test('callouts have a visible type and preserve quote Markdown while plain quotes remain plain',()=>{
 const source='> [!TIP]\n> **Start** with a short example.\n\n> A regular quotation.';
 const {root}=view(source);
 const callout=root.querySelector('blockquote[data-callout="TIP"]');
 assert.ok(callout);
 assert.equal(callout.querySelector('.notemind-callout-label')?.textContent,'Tip');
 assert.equal(root.querySelectorAll('blockquote').length,2);
 assert.equal(root.querySelectorAll('blockquote:not([data-callout])').length,1);
 const saved=NoteMindDocument.toMarkdown(root.innerHTML);
 assert.match(saved,/> \[!TIP\]/);
 assert.match(saved,/> \*\*Start\*\* with a short example\./);
 assert.match(saved,/> A regular quotation\./);
});

test('reference actions insert citations, inline footnotes, anchored annotations and callouts',()=>{
 const document=createWindow('<div id="rich"></div>').document;
 modernizeDom(document);
 const tab={};let target={tab,text:'**blue**',start:0,end:8,range:null},dialog=null;
 const inserted=[];
 const window={NoteMindNotes:{
  captureInsertion:()=>target,
  insertMarkdownFor:(where,text,options)=>{inserted.push({where,text,options});return true;},
  dialog:(title,body,buttons)=>{dialog={title,body,buttons,closed:false,close(){this.closed=true;}};return dialog;}
 }};
 const source={value:'**blue**',selectionStart:0,selectionEnd:8};
 const context={window,document,source,rich:document.getElementById('rich'),visual:false,activeTab:tab,NoteMindDocument,NoteMindWriting:{decorate(){}},markDirty(){},richChanged:false,URL,encodeURIComponent,decodeURIComponent};
 vm.runInNewContext(fs.readFileSync('src/renderer/notes-references.js','utf8'),context);
 const refs=window.NoteMindReferences;
 refs.citation();
 const fields=dialog.body.querySelectorAll('textarea');
 fields[0].value='(Smith, 2026)';
 fields[1].value='Smith, J. (2026). Source.';
 dialog.body.querySelector('input').value='https://doi.org/10.1000/example';
 dialog.buttons[0].run();
 assert.match(inserted.at(-1).text,/\[\(Smith, 2026\)\]\(<https:\/\/doi\.org\/10\.1000\/example>\) \^\[Smith, J\. \(2026\)\. Source\.\]/);
 assert.equal(inserted.at(-1).options.inline,true);
 refs.footnote();
 dialog.body.querySelector('textarea').value='An inline note.';
 dialog.buttons[0].run();
 assert.equal(inserted.at(-1).text,'^[An inline note.]');
 assert.equal(inserted.at(-1).options.inline,true);
 assert.equal(inserted.at(-1).where.start,8);
 assert.equal(inserted.at(-1).where.end,8);
 refs.annotate();
 dialog.body.querySelector('textarea').value='Context for the passage.';
 dialog.buttons[0].run();
 assert.equal(inserted.at(-1).text,'==**blue**== ^[Annotation: Context for the passage.]');
 assert.equal(inserted.at(-1).options.inline,true);
 refs.callout('WARNING');
 assert.equal(inserted.at(-1).text,'\n\n> [!WARNING]\n> **blue**\n\n');
 assert.equal(inserted.at(-1).options.inline,false);
});

test('annotations reuse an existing inline highlight instead of nesting its delimiters',()=>{
 const document=createWindow('<div id="rich"></div>').document;modernizeDom(document);
 const tab={},text='Keep ==selected== phrase';let target={tab,text,start:7,end:15},dialog=null;const inserted=[];
 const window={NoteMindNotes:{captureInsertion:()=>target,insertMarkdownFor:(where,value,options)=>{inserted.push({where:{...where},text:value,options});return true;},dialog:(_title,body,buttons)=>{dialog={body,buttons,close(){}};return dialog;}}};
 const context={window,document,source:{value:text,selectionStart:7,selectionEnd:15},rich:document.getElementById('rich'),visual:false,activeTab:tab,NoteMindDocument,NoteMindWriting:{decorate(){}},markDirty(){},URL,encodeURIComponent,decodeURIComponent};
 vm.runInNewContext(fs.readFileSync('src/renderer/notes-references.js','utf8'),context);
 window.NoteMindReferences.annotate();dialog.body.querySelector('textarea').value='Keep this phrase highlighted.';dialog.buttons[0].run();
 assert.equal(inserted[0].where.start,5);assert.equal(inserted[0].where.end,17);
 assert.equal(inserted[0].text,'==selected== ^[Annotation: Keep this phrase highlighted.]');
});

test('an annotation on a rendered highlight adds its footnote after the mark in text flow',()=>{
 const document=createWindow('<div id="rich"><p>Keep <mark>selected phrase</mark> here.</p></div>').document;modernizeDom(document);
 const rich=document.getElementById('rich'),mark=rich.querySelector('mark'),textNode=mark.firstChild;
 function selectionRange(){return{startContainer:textNode,endContainer:textNode,startOffset:0,endOffset:textNode.textContent.length,collapsed:false,cloneContents(){const selected=document.createElement('span');selected.textContent=textNode.textContent;return selected;},cloneRange(){return selectionRange();},toString(){return textNode.textContent;},setStartAfter(node){this.startContainer=node.parentNode;this.startOffset=[...node.parentNode.childNodes].indexOf(node)+1;},collapse(value){if(value){this.endContainer=this.startContainer;this.endOffset=this.startOffset;this.collapsed=true;}}};}
 const range=selectionRange();
 const tab={},target={tab,text:'Keep ==selected phrase== here.',start:null,end:null,range},inserted=[];let dialog=null;
 const window={NoteMindNotes:{captureInsertion:()=>target,insertMarkdownFor:(where,value,options)=>{inserted.push({where:{...where},text:value,options});return true;},dialog:(_title,body,buttons)=>{dialog={body,buttons,close(){}};return dialog;}}};
 const context={window,document,rich,source:{},visual:true,activeTab:{},NoteMindDocument,NoteMindWriting:{decorate(){}},markDirty(){},URL,encodeURIComponent,decodeURIComponent};
 vm.runInNewContext(fs.readFileSync('src/renderer/notes-references.js','utf8'),context);
 window.NoteMindReferences.annotate();dialog.body.querySelector('textarea').value='Add context.';dialog.buttons[0].run();
 assert.equal(inserted[0].text,' ^[Annotation: Add context.]');assert.equal(inserted[0].options.inline,true);assert.equal(inserted[0].where.range.collapsed,true);
 assert.equal(inserted[0].where.range.startContainer,mark.parentNode);assert.equal(inserted[0].where.range.startOffset,[...mark.parentNode.childNodes].indexOf(mark)+1);
 const inlineHtml=NoteMindDocument.md.renderInline(inserted[0].text,{notemindFootnotes:[]});assert.doesNotMatch(inlineHtml,/<p(?:\s|>)/);
 assert.equal(NoteMindDocument.toMarkdown('<p><mark>selected phrase</mark>'+inlineHtml+' here.</p>'),'==selected phrase== ^[Annotation: Add context.] here.');
});

test('new inline notes immediately rebuild and renumber the endnote list',()=>{
 const document=createWindow('<div id="rich"></div>').document,rich=document.getElementById('rich');
 modernizeDom(document);
 rich.innerHTML=NoteMindDocument.render('First ^[one]');
 const second=document.createElement('sup');second.className='notemind-footnote-ref';second.setAttribute('data-notemind-footnote','two');second.setAttribute('data-notemind-footnote-index','1');second.innerHTML='<a href="#notemind-footnote-1">1</a>';
 rich.querySelector('p').appendChild(document.createTextNode(' and second '));rich.querySelector('p').appendChild(second);
 const window={NoteMindNotes:{}};
 const context={window,document,rich,visual:true,activeTab:{},NoteMindDocument,source:{},URL,encodeURIComponent,decodeURIComponent,markDirty(){}};
 vm.runInNewContext(fs.readFileSync('src/renderer/notes-references.js','utf8'),context);
 window.NoteMindReferences.refreshFootnotes();
 assert.deepEqual([...rich.querySelectorAll('sup[data-notemind-footnote]')].map(ref=>ref.getAttribute('data-notemind-footnote-index')),['1','2']);
 assert.deepEqual([...rich.querySelectorAll('.notemind-footnotes li')].map(item=>item.textContent.trim().replace('↩','').trim()),['one','two']);
 const saved=NoteMindDocument.toMarkdown(rich.innerHTML);
 assert.match(saved,/\^\[one\]/);
 assert.match(saved,/\^\[two\]/);
});

test('rendered reference insertion commits its Markdown before switching modes',()=>{
 const document=createWindow('<div id="rich"></div>').document,rich=document.getElementById('rich');modernizeDom(document);
 const initial='Existing passage continues here.';rich.innerHTML=NoteMindDocument.render(initial);
 const tab={},doc={text:initial};let dialog=null;
 const target={tab,text:initial,start:null,end:null,range:null};
 const window={NoteMindNotes:{captureInsertion:()=>target,insertMarkdownFor:(_target,text,{inline})=>{
  assert.equal(inline,true);
  rich.querySelector('p').innerHTML='Existing passage'+NoteMindDocument.md.renderInline(text,{notemindFootnotes:[]})+' continues here.';
  return true;
 },dialog:(_title,body,buttons)=>{dialog={body,buttons,close(){}};return dialog;}}};
 const context={window,document,rich,source:{},visual:true,activeTab:tab,doc,richChanged:false,NoteMindDocument,NoteMindWriting:{decorate(){}},markDirty(){},URL,encodeURIComponent,decodeURIComponent};
 vm.runInNewContext(fs.readFileSync('src/renderer/notes-references.js','utf8'),context);
 window.NoteMindReferences.footnote();dialog.body.querySelector('textarea').value='Round-trip note';dialog.buttons[0].run();
 assert.equal(doc.text,'Existing passage^[Round-trip note] continues here.');
 assert.equal(rich.querySelectorAll('p').length,1);
 assert.equal(context.richChanged,true);
});
