'use strict';
// Before an export reads the note: strokes still on their way go into it, and its options say which properties are not printed.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),domino=require('@mixmark-io/domino');
const read=name=>fs.readFileSync(path.join(__dirname,'../src/renderer',name),'utf8'),tick=()=>new Promise(setImmediate);
// notes-pdf.js on a page of its own; `flush(detail)` is what an open drawing pane does with the request.
function page({doc={text:'Note',assets:{},meta:{}},flush=()=>{},pending=false,answer=true,marks=null}={}){
 const dom=domino.createWindow('<span id="status"></span>'),document=dom.document;dom.Element.prototype.append=function(...nodes){for(const node of nodes)this.appendChild(node)};Object.defineProperty(dom.Element.prototype,'dataset',{configurable:true,get(){return{k:this.getAttribute('data-k')}}});Object.getPrototypeOf(document.querySelectorAll('input'))[Symbol.iterator]=Array.prototype[Symbol.iterator];
 const create=document.createElement.bind(document),exports=[],asked=[],timers=new Map(),state={pending,prepared:0};let dialog;document.createElement=tag=>{const node=create(tag);if(tag==='dialog'){dialog=node;Object.defineProperties(node,{showModal:{value(){}},close:{value:()=>node.onclose()}});}return node;};
 const tab={id:'note',doc},c={AbortController,setTimeout:(run,limit)=>{const id=timers.size+1;timers.set(id,{run,limit});return id;},clearTimeout:id=>timers.delete(id),CustomEvent:class{constructor(type,{detail}){this.type=type;this.detail=detail;}},NoteMindImagePreviews:require('../src/renderer/image-previews.js').create(),NoteMindDocument:require('../src/document/document-renderer.cjs'),document,doc,activeTab:tab,tabs:[tab],confirm:text=>{asked.push(text);return answer;},currentText:()=>c.doc.text,structuredClone,localStorage:{getItem:()=>null,setItem(){}},$:id=>document.getElementById(id),
  window:{addEventListener(){},NoteMindAsk:async question=>{asked.push(question.message);assert.equal(question.go,'Export Without Them');return answer;},dispatchEvent:event=>{if(event.type==='notemind-flush-drawings')flush(event.detail,tab);},NoteMindPDFReferences:{hasPending:()=>state.pending,prepareImport:async()=>{state.prepared++;if(marks)return marks();state.pending=false;tab.doc.meta={marks:'new'};}},notemind:{pdfGeometry:async()=>({width:8.27,height:11.69,margins:{top:.75,bottom:.75,left:.75,right:.75}}),printHtml:async()=>'<p>Preview</p>',exportDocument:async snapshot=>(exports.push(structuredClone(snapshot)),'/fixture/export.pdf')}}};
 vm.runInNewContext(read('notes-pdf.js'),c);return{c,exports,asked,state,timers,get dialog(){return dialog;},async go(){for(let n=0;n<20&&!dialog;n++)await tick();await tick();dialog.querySelector('[data-go]').onclick();}};
}
test('the strokes of an open drawing sheet and of an open PDF are in the note before the PDF export reads it',async()=>{
 const p=page({pending:true,flush:({tabId,promises},tab)=>{assert.equal(tabId,'note');promises.push(tick().then(()=>{tab.doc.assets={'assets/drawing.svg':'NEW'};return'signature';}));}}),done=p.c.window.NoteMindPdf.exportPdf();
 await p.go();await done;assert.equal(p.exports.length,1);assert.deepEqual(p.exports[0].assets,{'assets/drawing.svg':'NEW'});assert.deepEqual(p.exports[0].meta,{marks:'new'});assert.deepEqual(p.asked,[]);
});
test('strokes that cannot be put into the note are named before the export, and Cancel stops it',async()=>{
 for(const failed of [()=>Promise.reject(Error('disk')),()=>Promise.resolve(undefined)]){
  const p=page({answer:false,flush:({promises})=>promises.push(failed())});const done=p.c.window.NoteMindPdf.exportPdf();for(let n=0;n<20&&!p.dialog;n++)await tick();
  p.dialog?.querySelector('[data-cancel]').onclick();await done;assert.equal(p.asked.length,1);assert.match(p.asked[0],/newest strokes of the open drawing/);assert.equal(p.dialog,undefined);assert.deepEqual(p.exports,[]);
 }
});
test('while the strokes are on their way the status says so, and a second Export opens nothing more',async()=>{
 let ready,flushes=0;const p=page({flush:({promises})=>{flushes++;promises.push(new Promise(resolve=>{ready=()=>resolve('signature');}));}}),pdf=p.c.window.NoteMindPdf,first=pdf.exportPdf(),status=()=>p.c.document.getElementById('status').textContent;
 await tick();assert.match(status(),/newest strokes/);await pdf.exportPdf();assert.equal(await pdf.prepare(),false,'nor a Word export');assert.equal(p.dialog,undefined);assert.equal(flushes,1);
 ready();await p.go();await first;assert.equal(p.exports.length,1);assert.equal(status(),'Exported /fixture/export.pdf');
 const again=pdf.exportPdf();for(let n=0;n<5;n++)await tick();ready();await tick();await tick();p.dialog.querySelector('[data-cancel]').onclick();await again;assert.equal(flushes,2,'the next export works as before');
});
test('a second Export during the wait says that it is still going on, and a wait without an end stops after 30 seconds',async()=>{
 const never=()=>new Promise(()=>{}),status=p=>p.c.document.getElementById('status').textContent;
 for(const [options,says]of [[{flush:({promises})=>promises.push(never())},/newest strokes of the open drawing could not/],[{pending:true,marks:never},/newest strokes of the open PDF could not/],[{pending:true,marks:()=>Promise.reject(Error('disk'))},/newest strokes of the open PDF could not/],[{pending:true,marks:never,flush:({promises})=>promises.push(never())},/of the open drawing and of the open PDF could not/]])for(const answer of [false,true]){
  const p=page({...options,answer}),pdf=p.c.window.NoteMindPdf,done=pdf.exportPdf();await tick();
  if(p.timers.size){await pdf.exportPdf();assert.match(status(p),/Still adding the newest strokes/);assert.equal([...p.timers.values()][0].limit>29000&&[...p.timers.values()][0].limit<=30000,true);}
  for(let n=0;n<4;n++){for(const [id,timer]of [...p.timers]){p.timers.delete(id);timer.run();}await tick();await tick();}
  assert.equal(p.asked.length,1);assert.match(p.asked[0],says);if(answer)await p.go();await done;assert.equal(p.exports.length,answer?1:0);assert.equal(p.timers.size,0);
  // The next export is not refused.
  const flushed=p.asked.length,again=pdf.exportPdf();await tick();assert.doesNotMatch(status(p),/Still/);for(let n=0;n<4;n++){for(const [id,timer]of [...p.timers]){p.timers.delete(id);timer.run();}await tick();await tick();}
  if(p.asked.length>flushed&&!answer)await again;else{p.dialog?.querySelector('[data-cancel]').onclick();await again;}
 }
});
test('the options of a PDF name the tags and properties that are not printed, and nothing when there are none',async()=>{
 const said=async doc=>{const p=page({doc}),done=p.c.window.NoteMindPdf.exportPdf();for(let n=0;n<20&&!p.dialog;n++)await tick();const text=p.dialog.textContent;await p.go();await done;return/Not in the PDF: [^.]*\./.exec(text)?.[0];};
 assert.equal(await said({text:'Note',assets:{},meta:{tags:['work','2026'],frontMatter:'status: open\n'}}),'Not in the PDF: tags (work, 2026) and properties at the top of the note.');
 assert.equal(await said({text:'Note',assets:{},meta:{}}),undefined);
});
test('the options of a Word document name them too',()=>{
 const source=read('renderer.js'),start=source.indexOf('function documentOptions('),line=source.slice(start,source.indexOf('\n',start)),added=[],note={textContent:'Not in the Word document: tags (work).'},nodes={};
 const node=name=>nodes[name]||={value:'',focus(){},before:value=>added.push(value)},d={querySelector:node,showModal(){},close(){},remove(){}};
 vm.runInNewContext(line+'\ndocumentOptions',{document:{createElement:()=>d,body:{append(){}}},NoteMindPdf:{propertiesNote:kind=>{assert.equal(kind,'Word document');return note;}}})('Word');assert.deepEqual(added,[note]);
});
