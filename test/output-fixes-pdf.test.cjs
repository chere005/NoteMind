// A PDF's text in the Notepad made of it, a copy of a protected PDF, and the file name an export starts with.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),{createRequire}=require('node:module'),{EventEmitter}=require('node:events');
const file=require.resolve('../src/document/document-io.cjs'),relative=createRequire(file),{render}=require('../src/document/document-renderer.cjs');
// document-io with a converter that answers with the given pages.
function io(t,pages,dialog={}){
 const app=new EventEmitter();app.getAppMetrics=()=>[];app.quit=()=>{};
 class Reader{async read(){return{text:'# read from\nthe *picture*'};}dispose(){}cancel(){}}
 class Window{constructor(options){assert.equal(options.show,false);const tools=relative('./document-byte-tools.js')({uuid:require('node:crypto').randomUUID,decode:text=>Uint8Array.from(Buffer.from(text,'base64')),encode:bytes=>Buffer.from(bytes).toString('base64')});this.webContents={getOSProcessId:()=>1,executeJavaScript:async code=>{if(code.startsWith('new Promise'))return;if(code.startsWith('window.NoteMindDocumentBytes'))return vm.runInNewContext(code,{window:{NoteMindDocumentBytes:tools}});if(code.includes('["pdf"]'))return pages;throw Error('Unexpected converter call');}};}async loadFile(){}isDestroyed(){return!!this.gone;}destroy(){this.gone=true;}}
 const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{module,exports:module.exports,__dirname:path.dirname(file),Buffer,structuredClone,AbortController,setTimeout,clearTimeout,setInterval,clearInterval,require:name=>name==='electron'?{app,BrowserWindow:Window,ipcMain:{handle(){}},dialog,shell:{}}:name==='../ocr/ocr.cjs'?{TextReader:Reader,available:()=>true}:relative(name)});
 t.after(()=>{app.emit('before-quit',{preventDefault(){}});app.emit('will-quit',{preventDefault(){}});});
 return module.exports;
}
const page=(number,text)=>({page:number,text,image:'iVBORw0KGgo=',blocks:[],width:1,height:1});
test('the text of a PDF stays text, line by line, in the Notepad made of it',async t=>{
 const lines=['Order list for Tuesday','# 12 bolts and nuts','+ delivery 5 EUR','2*3*4 = 24','call vector<int> first & last','1. only item','---','> quoted','[1]: see page 4','![x](y) ==z== ^[n]','\\newpage'];
 const doc=await io(t,[page(1,lines.join('\n')+'\n\nA second paragraph\r\nof two lines'),page(2,'short')]).importPDF(Buffer.from('%PDF'),{mode:'text'});
 const [first,second]=doc.text.split('\n\n---\n\n'),shown=text=>Array.from(render(text,{},{}).matchAll(/<(p|h2)\b[^>]*>([^]*?)<\/\1>/g),match=>match[2].split(/<br>\n?/).map(line=>line.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&')));
 // One heading, then the page's paragraphs with every line as the PDF has it: no heading, list, emphasis or page break of its own.
 assert.deepEqual(shown(first),[['Page 1'],lines,['A second paragraph','of two lines']]);
 assert.doesNotMatch(render(first,{},{}),/<(?:h1|ul|ol|li|em|hr|blockquote|img|mark|sup)\b|notemind-page-break/);
 // A page with almost no text is read as a picture; what the reader finds is text as well.
 assert.deepEqual(shown(second),[['Page 2'],['# read from','the *picture*']]);
});
test('a PDF page with picture and text keeps its picture line',async t=>{
 const doc=await io(t,[page(1,'Enough text on this page\n* to skip reading it')]).importPDF(Buffer.from('%PDF'),{mode:'both'});
 assert.equal(doc.text,'## Page 1\n\n![Page 1](assets/page-1.png)\n\nEnough text on this page  \n\\* to skip reading it');assert.deepEqual(Object.keys(doc.assets),['assets/page-1.png']);
});
test('an export of a note that was never saved starts with a file name every system takes',async t=>{
 const offered=[],tools=io(t,[],{showSaveDialog:async(_,options)=>{offered.push(options.defaultPath);return{canceled:true};}});
 for(const title of ['Meeting 12/12: "plan"?','  Plain ',' / ','',null])await tools.exportDocument({path:null,title,text:'x',assets:{},meta:{}},'pdf');
 await tools.exportDocument({path:path.join('Notes','A.b.nm'),title:'Other',text:'x',assets:{},meta:{}},'docx');
 assert.deepEqual(offered,['Meeting 12-12- -plan--.pdf','Plain.pdf','-.pdf','Untitled.pdf','Untitled.pdf',path.join('Notes','A.b.docx')]);
});
test('a PDF protected against changes says so when an annotated copy is asked for',async()=>{
 const lib=require('pdf-lib'),{annotatePDF}=require('../src/pdf/pdf-reference-export.cjs'),{MarkupBook}=require('../src/pdf/pdf-reference-markup.cjs'),pdf=await lib.PDFDocument.create();pdf.addPage();
 pdf.context.trailerInfo.Encrypt=pdf.context.register(pdf.context.obj({Filter:'Standard',V:1,R:2,P:-44}));
 const bytes=await pdf.save({useObjectStreams:false}),book=new MarkupBook({sourceHash:require('node:crypto').createHash('sha256').update(bytes).digest('hex'),pageCount:1});book.commit(1,[{colorHex:'#ff0000',width:5,points:[{x:.1,y:.2},{x:.8,y:.7}]}]);
 await assert.rejects(annotatePDF(bytes,book.snapshot()),{message:'This PDF is protected against changes, so an annotated copy cannot be made. Your marks stay with the PDF in NoteMind.'});
 await assert.rejects(annotatePDF(Buffer.from('no PDF'),book.snapshot()),error=>!/protected/.test(error.message));
});
test('the pages of a PDF export are shown although one picture is damaged',async()=>{
 const {layout,images}=require('../src/print/print-preview.cjs'),raw=()=>({rawAssetToken:require('node:crypto').randomUUID(),bytes:900,chars:1200,epoch:1}),good=raw(),torn=raw();
 const doc={text:'![Good](assets/good.png)\n\n![Torn](assets/torn.png)',assets:{'assets/good.png':good,'assets/torn.png':torn},meta:{}},damaged=async data=>{if(data===torn)throw Error('The source image cannot be decoded.');return{width:50,height:40,data:'R09PRA=='};};
 const markup=await layout(doc,{storage:{readRawAsset:async()=>Buffer.from('no header')},measure:damaged});
 assert.match(markup,/width="50" height="40"[^>]*data-asset="assets\/good\.png"/);assert.match(markup,/data-asset="assets\/torn\.png"/);
 assert.deepEqual((await images(doc,{},damaged)).assets,{'assets/good.png':'R09PRA=='});
});
// The marks of a note's PDF, with the store of this computer as the app has it: one page of marks in the note, by the name `id`.
async function marked(t,{pages=[2],before}={}){
 const os=require('node:os'),fsp=require('node:fs/promises'),{createHash}=require('node:crypto'),{create}=require('../src/pdf/pdf-reference-notes.js'),codec=require('../src/pdf/pdf-ink-codec.cjs'),{PDFReferenceJobs}=require('../src/pdf/pdf-reference-jobs.cjs'),{PDFDocument}=require('pdf-lib');
 const root=await fsp.mkdtemp(path.join(os.tmpdir(),'notemind-marks-')),jobs=new PDFReferenceJobs(path.join(root,'PDF Markup')),sha=bytes=>createHash('sha256').update(bytes).digest('hex');t.after(async()=>{await jobs.dispose();await fsp.rm(root,{recursive:true,force:true});});
 const book=await PDFDocument.create();for(let n=0;n<3;n++)book.addPage([300,400]);const bytes=Buffer.from(await book.save()),source=path.join(root,'offer.pdf'),sourceHash=sha(bytes);await fsp.writeFile(source,bytes);
 const line=(page,x,lines=1)=>Buffer.from(codec.encode({sourceHash,page,aspect:.75,strokes:Array.from({length:lines},(_,n)=>({colorHex:'#aa00bb',width:2,points:[{x,y:.2+n/10},{x:.9,y:.3}]}))}));
 const assets={'assets/offer.pdf':bytes.toString('base64')},reference={version:1,id:'pasted',sourceHash,pages:{}};for(const page of pages){const ink=line(page,.1);assets['assets/ink-'+page+'.json']=ink.toString('base64');reference.pages[page]={asset:'assets/ink-'+page+'.json',revision:sha(ink)};}
 const tab={doc:{id:'note',revision:'r7',text:'',assets,meta:{attachments:{'assets/offer.pdf':{title:'Offer',reference}}}}},identity='attachment:note:pasted',put=(page,ink,expectedRevision=null)=>jobs.call('save',{identity,sourceHash,pageCount:3,page,bytes:new Uint8Array(ink),expectedRevision,noteRevision:null,baseline:null,sourcePath:source});
 if(before)await before(put,line);const writes=[],index=(await jobs.call('state',{identity,sourceHash})).index;
 const refs=create({getTabs:()=>[tab],uuid:()=>'binding',stored:(_,page)=>jobs.call('page',{identity,sourceHash,page}),readBytes:async(all,name,run)=>run(new Uint8Array(Buffer.from(all[name],'base64'))),serialize:async ink=>({data:Buffer.from(ink).toString('base64'),revision:sha(ink)}),encode:async value=>codec.encode(value),save:async(binding,value,ink)=>{writes.push(value.page);return jobs.call('save',{identity,sourceHash,pageCount:3,page:value.page,bytes:new Uint8Array(ink),expectedRevision:value.fresh?null:binding.revisions.get(value.page)||null,noteRevision:value.noteRevision,baseline:value.baseline,sourcePath:source});}});
 const {bindingId:id}=refs.captureAttachment(tab,'assets/offer.pdf');refs.register(id,{id:'service',sourceHash,pageCount:3,index});
 const copy=async()=>{const lease=await jobs.call('captureExport',{identity,sourceHash}),file=path.join(root,'copy.pdf'),saved=await jobs.call('export',{identity,sourceHash,file,pageCount:3,lease,sourceBytes:lease?undefined:new Uint8Array(bytes),expectedRevision:await jobs.call('targetRevision',{file})});if(lease)await jobs.call('releaseExport',{id:lease.id});return{strokes:saved.strokesWritten,plain:(await fsp.readFile(file)).equals(bytes)};};
 return{tab,refs,id,copy,writes,line,put,jobs,identity,sourceHash,root};
}
test('marks that only the note holds are in the annotated copy, and what this computer has is kept',async t=>{
 const f=await marked(t,{pages:[1,2]});assert.deepEqual(await f.copy(),{strokes:0,plain:true},'the store alone');
 await f.refs.fillStore(f.id);assert.deepEqual(await f.copy(),{strokes:2,plain:false});assert.deepEqual(f.writes,[1,2]);
 // Again there is nothing to do, also after the pane was put away and knows no more than when the PDF was opened.
 await f.refs.fillStore(f.id);await f.refs.suspend(f.id);await f.refs.resume(f.id,{id:'service',sourceHash:f.sourceHash,pageCount:3,index:(await f.jobs.call('state',{identity:f.identity,sourceHash:f.sourceHash})).index});await f.refs.fillStore(f.id);assert.deepEqual(f.writes,[1,2]);
 // What is written next goes on from there.
 f.refs.edited(f.id,2,[],.75);await f.refs.flush(f.id);assert.deepEqual(await f.copy(),{strokes:1,plain:false});
 // Page 2 has two newer lines on this computer; page 3 is only in the note.
 const g=await marked(t,{pages:[2,3],before:(put,line)=>put(2,line(2,.5,2))});await g.refs.fillStore(g.id);assert.deepEqual(g.writes,[3]);assert.deepEqual(await g.copy(),{strokes:3,plain:false});
 assert.deepEqual(Buffer.from((await g.jobs.call('page',{identity:g.identity,sourceHash:g.sourceHash,page:2})).data,'base64'),g.line(2,.5,2));assert.equal(fs.existsSync(path.join(g.root,'PDF Markup','Recovery')),false,'nothing was in the way');
 // Marks that cannot be read stop the export with their reason.
 const h=await marked(t);h.tab.doc.assets['assets/ink-2.json']=h.line(1,.1).toString('base64');await assert.rejects(h.refs.fillStore(h.id),/another PDF page or is damaged/);
});
test('a PDF that a step of Undo takes away and brings back has its marks again',async t=>{
 const {tab,refs}=await marked(t),pdf='assets/offer.pdf',full=refs.historyView(tab),whole=structuredClone(tab.doc),step=next=>{Object.assign(tab.doc,refs.preserveHistory(tab,{text:'',assets:{...next.assets},meta:structuredClone(next.meta)}));refs.historyView(tab);};
 assert.deepEqual(Object.keys(full.assets),[pdf]);
 for(const time of [1,2]){step({assets:{},meta:{}});assert.deepEqual([tab.doc.assets,tab.doc.meta],[{},{}],'away '+time);step(full);assert.deepEqual(tab.doc.assets,whole.assets);const {id,pages}=tab.doc.meta.attachments[pdf].reference;assert.deepEqual([id,pages[2].revision],['pasted',whole.meta.attachments[pdf].reference.pages[2].revision],'back '+time);}
 // Another file under the same name gets none of them, and marks that were removed from a PDF in the note do not come back.
 step({assets:{},meta:{}});step({assets:{[pdf]:'other'},meta:{}});assert.deepEqual([tab.doc.assets,tab.doc.meta],[{[pdf]:'other'},{}]);
 step(full);delete tab.doc.meta.attachments[pdf].reference;step(full);assert.equal(tab.doc.meta.attachments[pdf].reference,undefined);
});
