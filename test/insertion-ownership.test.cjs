const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const noop=()=>{},tick=()=>new Promise(setImmediate);
function fixture(){
 const tab=(id,text)=>({id,doc:{id,path:'/fixture/'+id+'.nm',text,assets:{},meta:{}},dirty:false,visual:false}),a=tab('A','leftRIGHT'),b=tab('B','Other note'),elements={status:{}},listeners={};
 const source={value:a.doc.text,selectionStart:4,selectionEnd:4,addEventListener:noop,setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end},setRangeText(text,start,end){this.value=this.value.slice(0,start)+text+this.value.slice(end);this.selectionStart=this.selectionEnd=start+text.length}};
 const api={onIndexProgress:noop,draft:async doc=>({...doc,created:'now'}),autosave:async doc=>({...doc,revision:'saved'}),session:async()=>{},indexImages:async()=>({count:0,errors:[]})};
 const c={NoteMindDocument:require('../src/document/document-renderer.cjs'),tabs:[a,b],activeTab:a,doc:a.doc,source,visual:false,rich:{addEventListener:noop,contains:()=>false},structuredClone,AbortController,setTimeout:()=>1,clearTimeout:noop,Date,crypto:require('node:crypto'),$:id=>elements[id]||{},updateTitle:noop,currentText:()=>source.value,rememberCurrent(){if(c.activeTab)c.activeTab.doc.text=source.value},Event:class{constructor(type){this.type=type}},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail}},document:{addEventListener:noop},window:{notemind:{notes:api,dirty:noop,ocrCancel:async()=>{}},addEventListener:(type,fn)=>(listeners[type]??=[]).push(fn),dispatchEvent:()=>true},action:fn=>fn()};
 c.activateTab=target=>{c.rememberCurrent();c.activeTab=target;c.doc=target.doc;source.value=target.doc.text};c.window.NoteMindWriting={insertMarkdown(text){source.setRangeText(text,source.selectionStart,source.selectionEnd);c.doc.text=source.value;c.activeTab.dirty=true}};
 c.window.NoteMindNoteTitle=require('../src/renderer/notes-title.js'); vm.createContext(c);require('./helpers/editor-publication.cjs').install(c);vm.runInContext(fs.readFileSync('src/renderer/notes-core.js','utf8'),c);return {c,a,b,api,source,notes:c.window.NoteMindNotes};
}
test('deferred image pastes stay ordered in their initiating inactive Notepad',async()=>{
 const h=fixture(),readers=[];h.c.FileReader=class{readAsDataURL(){readers.push(this)}};vm.runInContext(fs.readFileSync('src/renderer/notes-clipboard.js','utf8'),h.c);
 h.c.window.NoteMindClipboard.paste({clipboardData:{getData:()=>'',files:[{name:'first.png',type:'image/png'},{name:'second.png',type:'image/png'}]}});h.c.activateTab(h.b);
 readers[0].result='data:image/png;base64,FIRST';readers[0].onload();await tick();readers[1].result='data:image/png;base64,SECOND';readers[1].onload();await tick();
 assert.equal(h.c.activeTab,h.b);assert.equal(h.source.value,'Other note');assert.equal(Object.keys(h.b.doc.assets).length,0);assert.equal(Object.keys(h.a.doc.assets).length,2);assert.ok(h.a.doc.text.indexOf('first.png')<h.a.doc.text.indexOf('second.png'));assert.ok(h.a.doc.text.startsWith('left\n\n!['));assert.ok(h.a.doc.text.endsWith('RIGHT'));
});
test('closing the original Notepad rejects a late insertion without touching another file',()=>{
 const h=fixture(),target=h.notes.captureInsertion();h.c.activateTab(h.b);h.c.tabs=[h.b];assert.throws(()=>h.notes.insertAssetFor(target,'assets/paste.png','AAAA'),/no longer open/);assert.equal(h.b.doc.text,'Other note');assert.equal(Object.keys(h.b.doc.assets).length,0);
});
test('dense drawing sidecars insert into their initiating inactive Notepad without geometry decoding or re-encoding',()=>{
 const h=fixture(),target=h.notes.captureInsertion(),sidecar=Buffer.from(require('../src/shared/graphics-pane.js').encodeBytes({name:'Dense drawing',aspect:1,strokes:[]})).toString('base64');
 h.c.activateTab(h.b);assert.equal(h.notes.insertAssetFor(target,'assets/dense.svg','PREVIEW',null,sidecar),true);
 assert.equal(h.a.doc.assets['assets/dense.svg.json'],sidecar);assert.ok(h.a.doc.text.includes('![Drawing](assets/dense.svg)'));assert.equal(h.c.activeTab,h.b);assert.equal(h.b.doc.text,'Other note');assert.equal(Object.keys(h.b.doc.assets).length,0);
});
test('active drawing insertion forwards its encoded sidecar unchanged',()=>{
 const h=fixture(),target=h.notes.captureInsertion(),calls=[];h.c.insertAsset=(...args)=>{calls.push(args);return true;};
 h.notes.insertAssetFor(target,'assets/dense.svg','PREVIEW',null,'ENCODED');assert.deepEqual(calls,[['assets/dense.svg','PREVIEW',null,'ENCODED']]);
});
test('sequential recognized pages preserve the original insertion position before the suffix across tab changes',()=>{
 const h=fixture(),target=h.notes.captureInsertion();h.c.activateTab(h.b);h.notes.insertTextFor(target,'one\n');h.notes.insertTextFor(target,'two\n');assert.equal(h.a.doc.text,'leftone\ntwo\nRIGHT');assert.equal(h.b.doc.text,'Other note');
 h.c.activateTab(h.a);h.c.insertText=text=>{h.source.setRangeText(text,h.source.selectionStart,h.source.selectionEnd);h.a.doc.text=h.source.value;};h.notes.insertTextFor(target,'three\n');assert.equal(h.source.value,'leftone\ntwo\nthree\nRIGHT');h.c.activateTab(h.b);h.notes.insertTextFor(target,'four\n');assert.equal(h.a.doc.text,'leftone\ntwo\nthree\nfour\nRIGHT');assert.equal(target.start,23);
});
test('recognized text can return to an inactive plain-text file without changing the current tab',()=>{
 const h=fixture();h.a.doc.path='/fixture/A.txt';const target=h.notes.captureInsertion();h.c.activateTab(h.b);h.notes.insertTextFor(target,'recognized');assert.equal(h.a.doc.text,'leftrecognizedRIGHT');assert.equal(h.c.activeTab,h.b);assert.equal(h.b.doc.text,'Other note');assert.equal(Object.keys(h.a.doc.assets).length,0);
 h.c.tabs=[h.b];assert.throws(()=>h.notes.insertTextFor(target,'late'),/no longer open/);assert.equal(h.b.doc.text,'Other note');
});
function loadAttachments(h){vm.runInContext(fs.readFileSync('src/renderer/notes-attachments.js','utf8'),h.c);return h.c.window.NoteMindAttachments;}
test('attachments returning from an asynchronous import go into their original Notepad',async()=>{
 const h=fixture();let finish;h.api.attach=()=>new Promise(resolve=>finish=resolve);const attachments=loadAttachments(h),pending=attachments.attach();h.c.activateTab(h.b);finish([{name:'assets/a.pdf',assets:{'assets/a.pdf':'AAAA'},info:{title:'A.pdf'}}]);await pending;
 assert.equal(h.c.activeTab,h.b);assert.ok(h.a.doc.text.includes('[A.pdf](assets/a.pdf)'));assert.equal(h.a.doc.assets['assets/a.pdf'],'AAAA');assert.equal(h.b.doc.text,'Other note');
});
function scanFixture(){
 const h=fixture(),cancelled=[],reads=[],element=()=>({children:[],setAttribute:noop,append(...children){this.children.push(...children)},replaceChildren(){this.children=[]}});h.c.document.createElement=element;h.c.window.NoteMindScanLimits=require('../src/camera/scan-limits.js');h.c.window.notemindScanPages=async()=>[{name:'Page 1',data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='}];
 h.c.window.notemind.ocrRead=({id})=>new Promise((resolve,reject)=>reads.push({id,resolve,reject}));h.c.window.notemind.ocrCancel=async id=>{cancelled.push(id);reads.find(read=>read.id===id)?.reject(Error('cancelled'))};h.api.scanPDF=async()=>({name:'assets/scan.pdf',assets:{'assets/scan.pdf':'AAAA'},info:{title:'Scan.pdf'}});
 let dialog;h.notes.dialog=(_title,_body,actions)=>{const events={},box=element(),message={},buttons=actions.map(action=>({textContent:action.label})).concat({textContent:'Close'});dialog={actions,box,buttons,querySelector:key=>key==='.scan-pages'?box:message,querySelectorAll:()=>buttons,addEventListener:(name,fn)=>events[name]=fn,close(){events.close?.()}};return dialog};
 return {...h,cancelled,reads,attachments:loadAttachments(h),get dialog(){return dialog}};
}
test('closing a scan cancels its pending OCR and prevents a late PDF insertion',async()=>{
 const h=scanFixture();await h.attachments.scan();const pending=h.dialog.actions.find(action=>action.label==='Insert Scan').run();await tick();assert.equal(h.reads.length,1);h.dialog.close();await pending;
 assert.deepEqual(h.cancelled,[h.reads[0].id]);assert.equal(Object.keys(h.a.doc.assets).length,0);assert.equal(Object.keys(h.b.doc.assets).length,0);
});
test('scan completion keeps its initiating Notepad while another one is active',async()=>{
 const h=scanFixture();await h.attachments.scan();const pending=h.dialog.actions.find(action=>action.label==='Insert Scan').run();await tick();h.c.activateTab(h.b);h.reads[0].resolve({text:'Recognized'});await pending;
 assert.equal(h.a.doc.assets['assets/scan.pdf'],'AAAA');assert.ok(h.a.doc.text.includes('assets/scan.pdf'));assert.equal(h.c.activeTab,h.b);assert.equal(h.b.doc.text,'Other note');
});
test('closing a scan during PDF generation also prevents a late insertion',async()=>{
 const h=scanFixture();let finish;h.api.scanPDF=()=>new Promise(resolve=>finish=resolve);await h.attachments.scan();const pending=h.dialog.actions.find(action=>action.label==='Insert Scan').run();await tick();h.reads[0].resolve({text:'Recognized'});await tick();h.dialog.close();finish({name:'assets/scan.pdf',assets:{'assets/scan.pdf':'AAAA'},info:{title:'Scan.pdf'}});await pending;assert.equal(Object.keys(h.a.doc.assets).length,0);
});
test('attachment insertion checks final target capacity before changing text, metadata, assets or history',()=>{const h=fixture(),admission=require('../src/shared/asset-admission.js'),assets={'assets/old.pdf':'AQIDBAUG'},meta={tags:['original']};h.a.doc.assets=assets;h.a.doc.meta=meta;const target=h.notes.captureInsertion();h.c.activateTab(h.b);let history=0;h.c.window.NoteMindHistory={initialize:()=>history++,record:noop};h.c.window.NoteMindAssetAdmission={admit:(current,options)=>admission.admit(current,{...options,totalLimit:9})};assert.throws(()=>h.notes.insertMarkdownFor(target,'[New](assets/new.pdf)',{assets:{'assets/new.pdf':'AQIDBA=='},attachment:{name:'assets/new.pdf',info:{title:'New'}}}),/199 MB/);assert.equal(h.a.doc.assets,assets);assert.equal(h.a.doc.meta,meta);assert.equal(h.a.doc.text,'leftRIGHT');assert.equal(history,0);assert.equal(h.a.dirty,false);assert.equal(h.b.doc.text,'Other note');assert.equal(h.notes.insertMarkdownFor(target,'[New](assets/new.pdf)',{assets:{'assets/new.pdf':'AQID'}}),true);assert.equal(h.a.doc.assets['assets/new.pdf'],'AQID');assert.equal(history,1)});
test('prototype-named asset and attachment keys remain own values in an inactive Notepad',()=>{const h=fixture(),target=h.notes.captureInsertion();h.c.activateTab(h.b);const assets=Object.fromEntries([['__proto__','AQID'],['constructor','BAUG']]);h.c.window.NoteMindAssetAdmission=require('../src/shared/asset-admission.js');assert.equal(h.notes.insertMarkdownFor(target,'[Source](__proto__)',{assets,attachment:{name:'__proto__',info:{title:'Source'}}}),true);assert.equal(Object.hasOwn(h.a.doc.assets,'__proto__'),true);assert.equal(h.a.doc.assets.__proto__,'AQID');assert.equal(h.a.doc.assets.constructor,'BAUG');assert.equal(Object.hasOwn(h.a.doc.meta.attachments,'__proto__'),true);assert.equal(h.a.doc.meta.attachments.__proto__.title,'Source')});
test('chosen image chunks remain owned when insertion returns to an inactive Notepad',()=>{const h=fixture(),sync=require('../src/document/document-bridge.js').create({uuid:require('node:crypto').randomUUID,invoke:()=>assert.fail()}),target=h.notes.captureInsertion(),chunks=Array(8).fill('A'.repeat(262144));let data='';for(const chunk of chunks)data+=chunk;h.c.window.NoteMindDocumentSync=sync;h.c.window.NoteMindAssetAdmission=require('../src/shared/asset-admission.js');h.c.activateTab(h.b);assert.equal(h.notes.insertAssetFor(target,'assets/chosen.png',data,null,null,null,chunks),true);assert.equal(h.a.doc.assets['assets/chosen.png'],data);assert.deepEqual(sync.assetChunks(h.a.doc.assets,'assets/chosen.png'),chunks);assert.equal(h.b.doc.assets['assets/chosen.png'],undefined)});
test('capture and lightweight insertion state never clone the document metadata',()=>{const h=fixture();h.c.structuredClone=()=>assert.fail('insertion capture cloned metadata');const target=h.notes.captureInsertion(),state=h.notes.insertionState(target);assert.equal(state.text,'leftRIGHT');assert.equal(state.assets,h.a.doc.assets);assert.equal(state.meta,h.a.doc.meta);assert.equal(state.document,h.a.doc)});
test('an awaited page returning after typing uses the same append fallback while active or inactive and keeps the new cursor',()=>{
 for(const inactive of [false,true]){const h=fixture(),target=h.notes.captureInsertion();h.source.value='leftUSER-RIGHT';h.source.setSelectionRange(5,9);h.a.doc.text=h.source.value;const calls=[];h.c.insertText=(text,options)=>{calls.push(options);h.source.setRangeText(text,h.source.selectionStart,h.source.selectionEnd);h.a.doc.text=h.source.value;};if(inactive)h.c.activateTab(h.b);h.notes.insertTextFor(target,'PAGE1',{focus:false});h.notes.insertTextFor(target,'PAGE2',{focus:false});assert.equal(h.a.doc.text,'leftUSER-RIGHTPAGE1PAGE2');assert.equal(target.start,h.a.doc.text.length);if(!inactive)assert.ok(calls.every(options=>options.focus===false));else assert.equal(h.b.doc.text,'Other note');}
});
test('source insertText can preserve focus while default calls retain keyboard insertion behavior',()=>{const source=fs.readFileSync('src/renderer/renderer.js','utf8'),body=source.slice(source.indexOf('function insertText('),source.indexOf('\nasync function readImage')),h=fixture();let focuses=0,changes=0;h.source.focus=()=>focuses++;h.c.markDirty=()=>changes++;vm.runInContext(body,h.c);h.c.insertText('A',{focus:false});assert.equal(focuses,0);assert.equal(changes,1);h.c.insertText('B');assert.equal(focuses,1);assert.equal(h.source.value,'leftABRIGHT');});
test('actual Notes import bridge joins incremental admission and owned history without repeated metadata cloning',async()=>{
 const h=fixture(),{createWindow}=require('@mixmark-io/domino'),{createPageImport}=require('../src/pdf/pdf-import-text.cjs'),{createImportBudget}=require('../src/pdf/pdf-import-budget.cjs');h.c.document=createWindow('<body></body>').document;h.c.WeakRef=WeakRef;h.c.render=text=>h.c.NoteMindDocument.render(text,h.a.doc.assets,h.a.doc.meta);h.c.markDirty=()=>h.notes.changed(h.c.activeTab);h.c.window.NoteMindWriting.decorate=noop;h.c.window.NoteMindFind={refresh:noop};h.a.doc.title='Exact';h.a.doc.created='2026-01-01T00:00:00.000Z';h.a.doc.meta={large:'X'.repeat(1024*1024),graphicsPanes:{}};vm.runInContext(fs.readFileSync('src/renderer/notes-history.js','utf8'),h.c);const history=h.c.window.NoteMindHistory,target=h.notes.captureInsertion(),adapter=h.notes.createPageImport(target,{createPageImport}),budget=createImportBudget({...adapter,yieldTask:()=>Promise.resolve()}),initial=history.stats();
 for(let page=0;page<20;page++){const name='assets/pdf-'+page+'.png';await budget.commit({text:'Page '+page+' *literal*',imageName:name,assets:{[name]:'AQIDBA=='}});}assert.equal(history.stats().metadataScans,initial.metadataScans);assert.equal(history.stats().metadataClones,initial.metadataClones);assert.ok(h.a.doc.text.indexOf('Page 19')<h.a.doc.text.indexOf('RIGHT'));history.step();assert.equal(h.a.doc.assets['assets/pdf-19.png'],undefined);assert.equal(h.a.doc.meta.graphicsPanes['assets/pdf-19.png'],undefined);history.step(true);assert.equal(h.a.doc.assets['assets/pdf-19.png'],'AQIDBA==');assert.ok(history.stats().retainedBytes<=history.stats().maxBytes);budget.dispose();adapter.dispose();
});
test('owned imports into a large untitled source note reuse the proven automatic title prefix',async()=>{
 const h=fixture(),{createWindow}=require('@mixmark-io/domino'),{createPageImport}=require('../src/pdf/pdf-import-text.cjs'),{createImportBudget}=require('../src/pdf/pdf-import-budget.cjs');h.c.document=createWindow('<body></body>').document;h.a.doc.path=null;h.a.doc.created='2026-01-01T00:00:00.000Z';h.a.doc.title='Before';h.source.value=h.a.doc.text='A'.repeat(2*1024*1024);h.source.setSelectionRange(h.source.value.length,h.source.value.length);const adapter=h.notes.createPageImport(h.notes.captureInsertion(),{createPageImport}),budget=createImportBudget({...adapter,yieldTask:()=>Promise.resolve()});await budget.commit({text:'page one'});assert.equal(h.a.doc.title,'A'.repeat(100));h.c.assertTitleWindow=value=>assert.ok(value.length<1024*1024,'owned import rescanned a full title line');vm.runInContext('const savedReplace=String.prototype.replace;String.prototype.replace=function(...args){assertTitleWindow(this);return savedReplace.apply(this,args)};',h.c);for(let i=0;i<20;i++)await budget.commit({text:'page '+i});assert.equal(h.a.doc.title,'A'.repeat(100));budget.dispose();adapter.dispose();
});
test('automatic title parsing remains exact for headings, images, blank lines and literal Untitled text',()=>{const h=fixture(),old=text=>text.split(/\r?\n/).map(s=>s.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ x]\]\s*)?)/i,'').replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/[*_`=]/g,'').trim()).find(Boolean)?.slice(0,100)||'Untitled';for(const text of ['','\r\n  \n# Heading **bold**','![Image](assets/x.png)\n\nNext','- [X] task','Untitled\nmore','A'.repeat(1000),'#####\n## \nnext','***\n![a](b)'])assert.equal(h.notes.automaticTitle(text),old(text));});

test('programmatic content changes retire prior source caret text for active and inactive owners while metadata-only edits preserve it',()=>{for(const inactive of[false,true]){const h=fixture(),tab=h.a;if(inactive)h.c.activateTab(h.b);const receipt=()=>({document:new WeakRef(tab.doc),text:tab.doc.text,start:2,end:4,direction:'backward'});h.c.sourceCarets.set(tab,receipt());tab.doc.meta.tags=['same text'];h.notes.changed(tab,{history:false,scheduleSave:false});assert.equal(h.c.sourceCarets.has(tab),true);tab.doc.text='programmatic replacement';if(!inactive)h.source.value=tab.doc.text;h.notes.changed(tab,{history:false,scheduleSave:false});assert.equal(h.c.sourceCarets.has(tab),false);h.c.sourceCarets.set(tab,receipt());tab.doc={...tab.doc};if(!inactive)h.c.doc=tab.doc;h.notes.changed(tab,{history:false,scheduleSave:false});assert.equal(h.c.sourceCarets.has(tab),false);if(inactive)assert.equal(h.c.activeTab,h.b);}});
function pasteFixture(){
 const h=fixture(),readers=[];h.c.FileReader=class{readAsDataURL(blob){this.blob=blob;readers.push(this)}};vm.runInContext(fs.readFileSync('src/renderer/notes-clipboard.js','utf8'),h.c);
 const finish=async(reader,text)=>{reader.result='data:image/png;base64,'+text;reader.onload();await tick();};
 const event=files=>({clipboardData:{getData:()=>'',files}});
 return {h,readers,finish,event};
}
test('overlapping image pastes continue where the earlier one stopped and keep their order',async()=>{
 const {h,readers,finish,event}=pasteFixture();
 h.c.window.NoteMindClipboard.paste(event([{name:'a.png',type:'image/png'},{name:'b.png',type:'image/png'}]));
 h.c.window.NoteMindClipboard.paste(event([{name:'c.png',type:'image/png'}]));
 h.c.activateTab(h.b);assert.equal(readers.length,1);
 await finish(readers[0],'A');await finish(readers[1],'B');await finish(readers[2],'C');
 const text=h.a.doc.text,order=['a.png','b.png','c.png'].map(name=>text.indexOf(name.replace('.png','')+'.png'));
 assert.ok(order[0]>0&&order[0]<order[1]&&order[1]<order[2],text);assert.equal(Object.keys(h.a.doc.assets).length,3);assert.ok(text.startsWith('left\n\n![')&&text.endsWith('RIGHT'));
});
test('the same paste event is never handled twice',async()=>{
 const {h,readers,finish,event}=pasteFixture(),e=event([{name:'one.png',type:'image/png'}]);
 assert.equal(h.c.window.NoteMindClipboard.paste(e),true);assert.equal(h.c.window.NoteMindClipboard.paste(e),true);h.c.activateTab(h.b);
 await finish(readers[0],'ONE');assert.equal(readers.length,1);assert.equal(Object.keys(h.a.doc.assets).length,1);
});
test('large pasted pictures are stored through the compact encoder and take its type',async()=>{
 const {h,readers,finish,event}=pasteFixture(),seen=[],out={type:'image/jpeg',size:5};
 h.c.window.NoteMindPasteImage={KEEP_BELOW:100,prepare:async file=>{seen.push(file.name);return out;}};
 h.c.window.NoteMindClipboard.paste(event([{name:'shot.png',type:'image/png',size:5e6},{name:'icon.png',type:'image/png',size:10}]));h.c.activateTab(h.b);
 await tick();assert.equal(readers[0].blob,out);await finish(readers[0],'JPG');await finish(readers[1],'PNG');
 const names=Object.keys(h.a.doc.assets);assert.deepEqual(seen,['shot.png']);assert.match(names[0],/-shot\.jpg$/);assert.match(names[1],/-icon\.png$/);
});
test('copying a selection with pictures carries them, and pasting copies the assets into the other Notepad',()=>{
 const h=fixture(),{createWindow}=require('@mixmark-io/domino'),page=createWindow('<div id=r><p>Intro <span class="graphics-pane" contenteditable="false"><img data-asset="assets/word 1.png" alt="Image"><button data-editor-control="graphics">Edit</button></span></p><p>Tail</p></div>').document;
 const listeners={},clipboard={},holder=page.getElementById('r');
 Object.assign(h.c,{document:page,DOMParser:page.defaultView.DOMParser,visual:true,rich:{contentEditable:'true',contains:()=>true,addEventListener:(type,fn)=>{listeners[type]=fn}},
  getSelection:()=>({rangeCount:1,isCollapsed:false,getRangeAt:()=>({commonAncestorContainer:holder,cloneContents:()=>{const f=page.createDocumentFragment();for(const n of holder.childNodes)f.appendChild(n.cloneNode(true));return f}})})});
 h.a.doc.assets['assets/word 1.png']='WORDBYTES';h.a.doc.meta={graphicsPanes:{'assets/word 1.png':{version:1}},imageWidths:{'assets/word 1.png':300}};
 vm.runInContext(fs.readFileSync('src/renderer/notes-clipboard.js','utf8'),h.c);
 let prevented=false;listeners.copy({defaultPrevented:false,preventDefault(){prevented=true},clipboardData:{setData:(type,value)=>{clipboard[type]=value}}});
 assert.equal(prevented,true);assert.ok(!/Image/.test(clipboard['text/plain']),clipboard['text/plain']);assert.match(clipboard['text/plain'],/^Intro\s+Tail$/);
 assert.match(clipboard['text/html'],/data-notemind-clip="[\w-]+"/);assert.ok(!/Edit/.test(clipboard['text/html']));
 h.c.visual=false;h.c.activateTab(h.b);const target={tab:h.b,text:h.b.doc.text,start:0,end:0,range:null};h.c.window.NoteMindNotes.captureInsertion=()=>target;
 const event={clipboardData:{getData:type=>clipboard[type]||'',files:[]}};
 assert.equal(h.c.window.NoteMindClipboard.paste(event),true);
 const names=Object.keys(h.b.doc.assets);assert.equal(names.length,1);assert.notEqual(names[0],'assets/word 1.png');assert.match(names[0],/^assets\/\d+-\d+-word-1\.png$/);
 assert.equal(h.b.doc.assets[names[0]],'WORDBYTES');assert.ok(h.b.doc.text.includes('('+names[0]+')'),h.b.doc.text);assert.ok(!h.b.doc.text.includes('Image\n'));
 assert.equal(JSON.stringify(h.b.doc.meta.graphicsPanes[names[0]]),'{"version":1}');assert.equal(h.b.doc.meta.imageWidths[names[0]],300);
 assert.equal(h.a.doc.assets['assets/word 1.png'],'WORDBYTES');
});

function spellingMenu(){
 const {c}=fixture(),listeners={};
 let context,reply,entries,replacement;
 c.window.addEventListener=(name,fn)=>{listeners[name]=fn;};
 const range={startContainer:{},toString:()=>'speling',cloneRange:()=>range};
 const selection={rangeCount:1,toString:range.toString,getRangeAt:()=>range,removeAllRanges:noop,addRange:r=>assert.equal(r,range)};
 c.visual=true;c.getSelection=()=>selection;c.markDirty=noop;
 c.document.execCommand=(command,_,text)=>{assert.equal(command,'insertText');replacement=text;};
 Object.assign(c.rich,{isContentEditable:true,isConnected:true,closest:()=>null,contains:()=>true,focus:noop,
  addEventListener(type,fn){if(type==='contextmenu')context=fn;}});
 Object.assign(c.window.notemind,{onEditorSpelling:fn=>{reply=fn;},spell:{misspelled:()=>false,suggest:()=>[]}});
 Object.assign(c.window,{NoteMindFormat:{linkItems:()=>[]},NoteMindPicture:{cleanupSelection:()=>[]},notemindMenu:items=>{entries=items;}});
 vm.runInContext(fs.readFileSync('src/renderer/notes-clipboard.js','utf8'),c);
 const open=(x=25,target=c.rich)=>context({isTrusted:true,target,currentTarget:c.rich,clientX:x,clientY:10});
 const respond=(x=25)=>reply({word:'speling',suggestions:['spelling'],x,y:10});
 return {open,respond,listeners,get entries(){return entries;},get replacement(){return replacement;}};
}
test('native right-click spelling works when the synchronous dictionary returns nothing',()=>{
 const menu=spellingMenu();
 menu.open();menu.respond();
 const {entries}=menu;
 assert.equal(entries[0].label,'spelling');
 for(const label of ['Add to Dictionary','Paste'])assert.ok(entries.some(entry=>entry.label===label));
 entries[0].run();
 assert.equal(menu.replacement,'spelling');
});
test('late spelling results cannot reopen a dismissed menu or replace a picture menu',()=>{
 for(const event of ['pointerdown','keydown','blur','picture']){
  const menu=spellingMenu();
  menu.open();
  if(event==='picture')menu.open(45,{closest:()=>true});
  else menu.listeners[event]?.({key:'Escape'});
  menu.respond();
  assert.equal(menu.entries,undefined,event);
 }
});
test('a late spelling reply for a different point leaves the current menu waiting',()=>{
 const menu=spellingMenu();
 menu.open(25);menu.open(80);
 menu.respond(25);
 assert.equal(menu.entries,undefined);
 menu.respond(80);
 assert.equal(menu.entries[0].label,'spelling');
});
