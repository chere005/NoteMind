const {app,BrowserWindow,ipcMain,dialog,shell}=require('electron');
const path=require('node:path'),fs=require('node:fs/promises'),crypto=require('node:crypto');
const {TextReader,available}=require('../ocr/ocr.cjs');
const {importWord,printHtml}=require('../main/documents.cjs');
const {mime,render,toMarkdown,imageDimensions}=require('./document-renderer.cjs');
const {executeBytes,withInput,base64}=require('./document-worker-bytes.cjs');
const {isRawAsset}=require('./document-asset-sessions.cjs');
const codec=require('../archive/archive-codec.cjs');
const printLeases=new(require('../print/print-file-leases.cjs').PrintFileLeases)();
const reader=new TextReader();let helper=null,pendingHelper=null,disposed=false;const conversions=new Map(),exportsActive=new Set(),exportsPending=new Set();let helperQueue=Promise.resolve(),withForeground=run=>run();
let hostRaster=null,publicOCR=null;
const requireOpen=()=>{if(disposed)throw Error('Document tools are closing.');};
const beginExport=()=>{let finish;const ticket=new Promise(resolve=>finish=resolve);exportsPending.add(ticket);return()=>{exportsPending.delete(ticket);finish();};};
const publicReader=()=>{requireOpen();return publicOCR ||=new(require('../ocr/ocr-public.cjs').PublicOCR)({reader,storage:codec,withForeground:run=>withForeground(run)});};
const abortError=()=>Object.assign(Error('Conversion cancelled.'),{name:'AbortError'});
const checkAbort=signal=>{if(signal?.aborted)throw abortError();};
const expression=(name,args)=>'window.documentTools['+JSON.stringify(name)+']('+args.map(value=>JSON.stringify(value)??'undefined').join(',')+')';
async function createWorker(signal,{imageOnly=false}={}){
 requireOpen();checkAbort(signal);const w=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'notemind-document-'+crypto.randomUUID()}}),abort=()=>{if(!w.isDestroyed())w.destroy();};signal?.addEventListener('abort',abort,{once:true});
 try{await w.loadFile(path.join(__dirname,imageOnly?'image-conversion-worker.html':'document-worker.html'));await w.webContents.executeJavaScript('new Promise((resolve,reject)=>{if(window.documentTools)return resolve();let n=0;const t=setInterval(()=>{if(window.documentTools){clearInterval(t);resolve()}else if(++n>100){clearInterval(t);reject(Error("Converter could not load"))}},50)})');checkAbort(signal);requireOpen();return w;}catch(error){if(!w.isDestroyed())w.destroy();if(signal?.aborted)throw abortError();throw error;}finally{signal?.removeEventListener('abort',abort);}
}
async function worker(){if(disposed)throw Error('Document tools are closing.');if(helper&&!helper.isDestroyed())return helper;if(pendingHelper)return pendingHelper;pendingHelper=(async()=>{try{const w=await createWorker();if(disposed){w.destroy();throw Error('Document tools are closing.');}helper=w;return w;}finally{pendingHelper=null;}})();return pendingHelper;}
async function invokeWorker(w,name,args,signal){return withInput(args[0],data=>{const values=[data,...args.slice(1)];if(name==='image'&&ArrayBuffer.isView(data)&&values[4]===undefined)values[4]=imageDimensions(Buffer.from(data.buffer,data.byteOffset,Math.min(data.byteLength,65536)));return executeBytes(code=>w.webContents.executeJavaScript(code),name,values,{signal})})}
function queueCall(name,args,signal){
 const next=helperQueue.then(async()=>{checkAbort(signal);return invokeWorker(await worker(),name,args,signal);});
 helperQueue=next.then(()=>{},()=>{});
 return next;
}
function call(name,...args){return queueCall(name,args);}
async function callCancelable(name,args,signal,{maxRSSBytes,timeoutMs}={}){
 if(!signal&&!maxRSSBytes&&!timeoutMs)return call(name,...args);checkAbort(signal);await require('./document-helper-lifetime.cjs').beforeConverter();checkAbort(signal);const w=await createWorker(signal,{imageOnly:name==='image'||name==='dimensions'}),converterPID=w.webContents.getOSProcessId(),abort=()=>{if(!w.isDestroyed())w.destroy();};let failure,timer,monitor;const stop=message=>{failure ||= Error(message);abort()};
 try{checkAbort(signal);signal?.addEventListener('abort',abort,{once:true});if(timeoutMs)timer=setTimeout(()=>stop('Image conversion timed out.'),timeoutMs);if(maxRSSBytes){if(typeof app.getAppMetrics!=='function'||typeof w.webContents.getOSProcessId!=='function')throw Error('Image conversion could not be supervised.');const started=Date.now(),inspect=()=>{if(w.isDestroyed())return;try{const pid=w.webContents.getOSProcessId();if(!Number.isSafeInteger(pid)||pid<=0)throw Error('Invalid renderer PID.');const rows=app.getAppMetrics();if(!Array.isArray(rows))throw Error('Invalid process metrics.');const row=rows.find(item=>item.pid===pid);if(!row){if(Date.now()-started<250)return;throw Error('Missing renderer metrics.');}const rss=row.memory?.workingSetSize;if(!Number.isFinite(rss)||rss<0)throw Error('Invalid renderer memory.');if(rss*1024>maxRSSBytes)stop('Image conversion exceeded its memory limit.');}catch{stop('Image conversion could not be supervised.');}};inspect();if(failure)throw failure;monitor=setInterval(inspect,50);}return await invokeWorker(w,name,args,signal);}catch(error){if(signal?.aborted)throw abortError();if(failure)throw failure;throw error;}finally{clearTimeout(timer);clearInterval(monitor);signal?.removeEventListener('abort',abort);await require('./document-helper-lifetime.cjs').stopConverter(w,{pid:converterPID});}
}
async function convertImage(bytes,type,{signal,clean=false,dimensions,maxDimension=4096,maxRSSBytes=384*1024*1024,timeoutMs=30000}={}){requireOpen();if(!Number.isSafeInteger(maxRSSBytes)||maxRSSBytes<=0||!Number.isSafeInteger(timeoutMs)||timeoutMs<=0)throw Error('Invalid image conversion limits.');const image=await callCancelable('image',[bytes,type,!!clean,maxDimension,dimensions],signal,{maxRSSBytes,timeoutMs}),data=Buffer.isBuffer(image.data)?image.data:Buffer.from(image.data,'base64');return{data,bytes:data,width:image.width,height:image.height}}
async function convertImageFile(file,type,options={},imageHost){requireOpen();const{withVerifiedFileInput}=require('./document-file-input.cjs');if(imageHost&&!options.clean){hostRaster ||=require('../ocr/image-index-raster-client.cjs').createHostImageConverter();const value=await withVerifiedFileInput(file,options,input=>hostRaster.convert(imageHost,input,type,options));if(value){const data=value.data;return{data,bytes:data,width:value.width,height:value.height};}}return withVerifiedFileInput(file,options,input=>convertImage(input,type,options))}
async function convertIndexImageFile(file,type,options={},imageHost){
 requireOpen();let candidate;
 try{if(imageHost&&!options.clean){hostRaster ||=require('../ocr/image-index-raster-client.cjs').createHostImageConverter();
  const value=await require('./document-file-input.cjs').withVerifiedFileInput(file,options,async input=>candidate=await hostRaster.convertPixels(imageHost,input,type,options));
  if(value){checkAbort(options.signal);if(value.pixels!==true)throw Error('Private image pixels were not confirmed.');const pixels=require('../ocr/ocr-pixels.cjs').validatePixels({width:value.width,height:value.height,data:value.data},{owned:true});return{pixels,width:pixels.width,height:pixels.height};}
 }}catch(error){const data=candidate?.data;if(ArrayBuffer.isView(data)&&!data.byteOffset&&data.byteLength===data.buffer.byteLength)try{data.buffer.transfer?.(0)}catch{}throw error;}
 return convertImageFile(file,type,options,imageHost);
}
// A page's text is text, not Markdown: its characters stay characters and each line keeps its end, as when single pages are added.
const pageText=text=>String(text).replace(/\r/g,'').split(/\n\s*\n/).map(part=>toMarkdown('<p>'+part.split('\n').map(line=>line.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c])).join('<br>')+'</p>').trim()).filter(Boolean).join('\n\n');
// What an import of a PDF does not take in: the pictures of the pages show marks and filled fields, the text alone does not.
function pdfLeftOut(extras,mode){
 if(!extras)return[];if(extras.error)return['The PDF could not be checked for comments and embedded files. '+extras.error];
 const count=(number,one)=>number===1?'1 '+one:number+' '+one+'s',lines=[];
 if(extras.files.length)lines.push('Files in the PDF: '+require('../word/word-file.cjs').shortList([...new Set(extras.files)]));
 if(mode==='text'&&extras.marks)lines.push(count(extras.marks,'mark')+' on the pages, with '+(extras.comments?count(extras.comments,'comment'):'no comments'));
 else if(extras.comments)lines.push('The text of '+count(extras.comments,'comment'));
 if(mode==='text'&&extras.fields)lines.push(count(extras.fields,'filled form field'));
 const ways=[...(extras.links?[count(extras.links,'link')]:[]),...(extras.outline?['the outline']:[])];if(ways.length)lines.push('Links and outline: '+ways.join(' and '));
 return lines;
}
async function pdfFileLeftOut(file,{password,mode='both',pages}={}){
 requireOpen();if(!['both','text','images'].includes(mode)||pages!==undefined&&(!Array.isArray(pages)||pages.some(page=>!Number.isInteger(page))))throw Error('Invalid PDF request.');
 const bytes=await require('../main/read-limited.cjs').readLimited(file,150*1024*1024,'Import PDFs up to 150 MB.');return pdfLeftOut(await call('pdfExtras',bytes,password,pages),mode);
}
async function importPDF(bytes,{mode='both',password,language='auto',signal,onProgress=()=>{}}={}){
 requireOpen();checkAbort(signal);onProgress('Reading PDF pages');const pages=await callCancelable('pdf',[bytes,password],signal),assets={},parts=[];
 for(const page of pages){checkAbort(signal);onProgress('Reading page '+page.page+' of '+pages.length);let text=page.text;if(mode!=='images'&&text.replace(/\s/g,'').length<15){const result=await reader.read(Buffer.isBuffer(page.image)?page.image:Buffer.from(page.image,'base64'),{language,signal});text=result.text;}
  const name='assets/page-'+page.page+'.png';if(mode!=='text')assets[name]=Buffer.isBuffer(page.image)?base64(page.image):page.image;parts.push('## Page '+page.page+'\n\n'+(mode!=='text'?'![Page '+page.page+']('+name+')\n\n':'')+(mode!=='images'?pageText(text):''));
 }return {path:null,text:parts.join('\n\n---\n\n'),assets,warnings:pdfLeftOut(pages[0]?.extras,mode)};
}
async function importWordPath(file,{signal,admitDocument,expectedRevision}={}){
 checkAbort(signal);if(codec.hasRawAssetScope())return codec.importWordFile(file,{signal,admitDocument,expectedRevision});
 // Standalone byte-oriented callers retain their string-asset contract. UI
 // requests already have a scoped owner and return descriptors without copies.
 const owner=crypto.randomUUID(),lease=await codec.preflightRawAssets([],{owner});
 try{return await lease.run(async()=>{const doc=await codec.importWordFile(file,{signal,admitDocument,expectedRevision}),assets={};for(const[name,value]of Object.entries(doc.assets)){checkAbort(signal);assets[name]=await codec.withRawAssetBytes(value,bytes=>bytes.toString('base64'));}checkAbort(signal);return{...doc,assets};});}finally{try{await lease.release();}finally{await codec.releaseRawAssets(owner);}}
}
async function importFile(file,options={}){requireOpen();checkAbort(options.signal);const ext=path.extname(file).toLowerCase(),metadata=result=>({...result,title:path.basename(file,ext),manualTitle:true,imported:true,sourcePath:file});let result;if(ext==='.docx')result=await importWordPath(file,{...options,admitDocument:options.admitDocument?doc=>options.admitDocument(metadata(doc)):undefined});else if(ext==='.pdf'){const bytes=await require('../main/read-limited.cjs').readLimited(file,150*1024*1024,'Import PDFs up to 150 MB.',{signal:options.signal});checkAbort(options.signal);result=await importPDF(bytes,options);await options.admitDocument?.(metadata(result));}else throw Error('Choose a Word .docx or PDF document.');checkAbort(options.signal);return metadata(result);}
async function exportFile(doc,file,options={}){
 requireOpen();checkAbort(options.signal);const finish=beginExport();try{const ext=path.extname(file).toLowerCase();let bytes;
 if(ext==='.docx'){const receipt=await require('../word/word-export-media.cjs').exportWordWithMedia(doc,file,options,{storage:codec,convertImageFile,tempRoot:app.getPath?.('temp')||require('node:os').tmpdir()});if(!receipt)return null;if(options.confirm&&receipt.warnings)receipt.warnings=receipt.warnings.filter(text=>!require('./left-out.cjs').alreadyNamed(text));if(receipt.warnings?.length&&typeof options.onWarning==='function')try{await options.onWarning(receipt);}catch(error){if(!receipt.committed)throw error;receipt.warnings.push('The Word document was saved, but its warning could not be shown: '+(error?.message||String(error)));}return receipt.file;}
 if(ext!=='.pdf')throw Error('Choose .docx or .pdf.');const target=require('../main/path-key.cjs').physicalPath(file),guard=require('../main/guarded-write.cjs'),expected=await guard.fingerprintFile(target);checkAbort(options.signal);requireOpen();
 const damaged=[];bytes=await renderPDF(doc,options,damaged);
 // With `confirm` what the PDF leaves out is asked about first; without it the damaged pictures are reported.
 if(options.confirm){
  const lines=require('./left-out.cjs').pdfLeavesOut(doc,damaged);
  if(lines.length&&!await options.confirm(lines))return null;
  checkAbort(options.signal);requireOpen();
 }
 const warnings=damaged.length&&!options.confirm?['Damaged pictures, which the PDF cannot show: '+require('../word/word-file.cjs').shortList(damaged)+'.']:[];
 try{await guard.replaceIfUnchanged(target,bytes,expected,{beforeCommit:()=>checkAbort(options.signal)});}catch(error){if(!error.notemindFileCommitted||typeof options.onWarning!=='function')throw error;warnings.unshift(error.message);}
 if(warnings.length&&typeof options.onWarning==='function'){const receipt={file,committed:true,warnings};try{await options.onWarning(receipt);}catch(observerError){receipt.warnings.push('The PDF was saved, but its warning could not be shown: '+(observerError?.message||String(observerError)));}}return file;}finally{finish();}
}
async function previewFile(file,password){
 requireOpen();const bytes=await require('../main/read-limited.cjs').readLimited(file,150*1024*1024,'Open files up to 150 MB.');const ext=path.extname(file).toLowerCase();
 if(ext==='.pdf')return {kind:'pdf',pages:publicPages(await call('pdf',bytes,password))};
 if(ext==='.docx')return require('../word/word-preview.cjs').previewWord(bytes,{importWord,render});
 const type=mime(file);if(!type)throw Error('Choose a PDF, Word document, or image.');const image=await call('image',bytes,type);if(Buffer.isBuffer(image.data))image.data=base64(image.data);return {kind:'image',pages:[{...image,image:image.data,page:1,text:'',blocks:[]}]};
}
const publicPages=pages=>pages.map(({extras,...page})=>({...page,image:Buffer.isBuffer(page.image)?base64(page.image):page.image}));
// `damaged` receives the pictures the page could not read, each as its description and name.
async function renderPDF(doc,options,damaged=[]){
 const {geometry,printOptions,pictureCompression}=require('../pdf/pdf-options.cjs');
 const layout=require('../print/page-layout.js');
 // A picture that cannot be converted goes in as it is: one damaged picture must not cost the whole document.
 const convert=args=>queueCall('image',args,options.signal).catch(()=>{checkAbort(options.signal);requireOpen();return null;});
 const cleanImage=options.clean?(input,type,dimensions)=>convert([input,type,true,undefined,dimensions]):undefined;
 const compression=pictureCompression(options);
 const compressImage=compression?async(input,type,dimensions,name)=>{
  const resized=!doc.meta?.graphicsPanes?.[name]&&!doc.assets?.[name+'.json'];
  const length=typeof input==='string'?Buffer.byteLength(input,'base64'):input.byteLength??input.bytes;
  const image=await convert([input,type,!!options.clean,compression.pixels(doc.meta?.imageWidths?.[name],resized),dimensions,compression.quality]);
  if(!image)return null;
  const data=Buffer.isBuffer(image.data)?image.data:Buffer.from(image.data,'base64');
  // A JPEG already saved smaller than this goes in untouched rather than losing quality twice.
  return type==='image/jpeg'&&!options.clean&&data.length>=length?null:{data};
 }:undefined;
 return require('../print/print-asset-files.cjs').withPrintFiles(doc,async files=>{
  const {signal}=options;
  await fs.writeFile(files.file,files.markup,{flag:'wx',signal});
  checkAbort(signal);requireOpen();
  const w=new BrowserWindow({show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true}});
  // A stuck renderer may never settle its IPC promise. Let cancellation reach
  // the window cleanup before the caller releases the staged files.
  let abort;
  const cancelled=new Promise((_,reject)=>{abort=()=>reject(abortError());});
  const wait=work=>signal?Promise.race([work,cancelled]):work;
  try{
   signal?.addEventListener('abort',abort,{once:true});
   checkAbort(signal);
   await wait(w.loadFile(files.file));
   // Export HTML requests every original from the outset. Promoting lazy
   // images after load can leave Chromium waiting for its print timeout.
   checkAbort(signal);
   const unread=await wait(w.webContents.executeJavaScript(`(async()=>{
    const unread=new Set();
    await Promise.all(Array.from(document.images,image=>image.decode().catch(()=>unread.add((image.alt.trim()||'Image')+' ('+image.getAttribute('data-asset')+')'))));
    await document.fonts.ready;
    (${layout})(document,${JSON.stringify(geometry(options))},false);
    return [...unread];
   })()`));
   if(Array.isArray(unread))damaged.push(...unread);
   checkAbort(signal);
   return await wait(w.webContents.printToPDF(printOptions(options)));
  }finally{
   signal?.removeEventListener('abort',abort);
   if(!w.isDestroyed())w.destroy();
  }
 },{render:imageUrl=>printHtml(doc,{files:true,eagerImages:true,imageUrl}),signal:options.signal,cleanImage,compressImage});
}
let documentWindow=()=>null,wordPreviews=null,disposal=null,quitWaiting=null,quitReady=false;
async function printDocument(doc,options={},owner){requireOpen();if(!doc||typeof doc.text!=='string')throw Error('Invalid document');if(options.preview)return require('../print/print-preview.cjs').layout(doc,{storage:codec,measure:(data,type)=>call('dimensions',data,type)});const prepared=await require('../print/print-images.cjs').preparePrint({...doc,assets:doc.assets||{},meta:doc.meta||{}},options.clean,(...args)=>call('image',...args));requireOpen();if(!Object.values(prepared.assets).some(value=>isRawAsset(value)||ArrayBuffer.isView(value)))return printHtml(prepared);const lease=await printLeases.open(owner,prepared);try{return printHtml(prepared,{files:true,imageUrl:lease.url}).replace('<meta charset=', '<meta name="notemind-print-assets" content="'+lease.token+'"><meta charset=')}catch(error){await printLeases.release(owner,lease.token);throw error}}
// A title as a file name: Windows refuses these characters, and a slash would name a folder.
const fileName=title=>String(title||'').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').trim()||'Untitled';
// Where an export's Save panel starts: beside the document, named like it. A note of a project has no file: it starts in the project file's folder, named after the note.
async function exportDefault(snapshot,format){
 const project=typeof snapshot.path==='string'?require('../archive/nm-project.cjs').parseNotePath(snapshot.path):null;
 if(project){const held=require('../archive/nm-open-files.cjs').projectSessions().get(project.file),listed=held?await require('../main/project-note.cjs').noteName(held,project.id):null,stem=fileName(listed||snapshot.projectNote?.name||snapshot.title);return path.join(path.dirname(project.file),stem+'.'+format);}
 return (snapshot.path?snapshot.path.replace(/\.[^.]+$/, ''):fileName(snapshot.title))+'.'+format;
}
async function exportDocument(doc,format,options={},owner){requireOpen();if(!['docx','pdf'].includes(format))throw Error('Unsupported export');const snapshot={...structuredClone({...doc,assets:undefined}),assets:{...doc.assets}},controller=new AbortController(),stop=()=>controller.abort(),finish=beginExport();exportsActive.add(controller);owner?.once?.('destroyed',stop);options.signal?.addEventListener('abort',stop,{once:true});try{if(owner?.isDestroyed?.()||options.signal?.aborted)stop();checkAbort(controller.signal);const choice=await dialog.showSaveDialog(documentWindow(),{title:format==='docx'?'Export Word document':'Export PDF',defaultPath:await exportDefault(snapshot,format),filters:[{name:format==='docx'?'Word document':'PDF document',extensions:[format]}]});checkAbort(controller.signal);requireOpen();if(choice.canceled)return null;
 // Native Save dialogs can accept a typed extension outside the selected filter.
 if(path.extname(choice.filePath).toLowerCase()!=='.'+format)throw Error('Choose a filename ending in .'+format+'.');
 const exported=await exportFile(snapshot,choice.filePath,{...options,signal:controller.signal,confirm:lines=>require('./left-out.cjs').confirmLeftOut(dialog,documentWindow(),format,lines),onWarning:async receipt=>{if(!controller.signal.aborted)await dialog.showMessageBox?.(documentWindow(),{type:'warning',message:format==='docx'?'The Word document was saved':'The PDF was saved',detail:receipt.warnings.join('\n')})}});if(!exported)return null;if(options.open&&!controller.signal.aborted)shell.openPath(exported).catch(()=>{});return exported;}finally{exportsActive.delete(controller);owner?.removeListener?.('destroyed',stop);options.signal?.removeEventListener('abort',stop);finish();}}
function register(getWin,getPad=()=>null,seedDocument=(_,doc)=>doc,loadDocument=(event,run)=>Promise.resolve().then(run).then(doc=>seedDocument(event,doc))){
 documentWindow=getWin;
 wordPreviews=require('../word/word-preview-ipc.cjs').registerWordPreviewIPC({ipcMain,tempRoot:app.getPath?.('temp')||require('node:os').tmpdir(),withForeground:run=>withForeground(run),allowedOwner:owner=>owner===getWin()?.webContents||owner===getPad()});
 ipcMain.handle('document-preview-capture',async(e,rect,fromPad=false)=>{const r={};for(const key of ['x','y','width','height']){if(!Number.isFinite(rect[key]))throw Error('Invalid selection');r[key]=Math.max(0,Math.round(rect[key]));}if(!r.width||!r.height)throw Error('Select a visible part of the page.');if(fromPad&&e.sender!==getWin()?.webContents)throw Error('Invalid display request');const target=fromPad?getPad():e.sender;if(!target||target.isDestroyed())throw Error('The display is no longer available.');return (await target.capturePage(r)).toPNG().toString('base64')});
 ipcMain.handle('document-preview',(_,file,password)=>previewFile(file,password));
 ipcMain.handle('document-convert-path',async(event,file,options={})=>{requireOpen();const id=typeof options.id==='string'?options.id.slice(0,128):crypto.randomUUID(),key=String(event.sender?.id||0)+':'+id,controller=new AbortController(),destroyed=()=>controller.abort();if(conversions.has(key))throw Error('This conversion is already running.');conversions.set(key,controller);event.sender?.once?.('destroyed',destroyed);try{return await loadDocument(event,admitDocument=>importFile(file,{password:options.password,expectedRevision:options.expectedRevision,signal:controller.signal,admitDocument}),{signal:controller.signal});}finally{conversions.delete(key);event.sender?.removeListener?.('destroyed',destroyed);}});
 ipcMain.handle('document-pdf-left-out',(_,file,options)=>pdfFileLeftOut(file,options));
 ipcMain.handle('document-convert-cancel',(event,id)=>{const key=String(event.sender?.id||0)+':'+String(id);conversions.get(key)?.abort();});
 ipcMain.handle('document-open-default',async(_,file)=>{const error=await shell.openPath(file);if(error)throw Error(error)});
 ipcMain.handle('ocr-available',()=>available());
 ipcMain.handle('ocr-begin',(e,request)=>publicReader().begin(e.sender,request));
 ipcMain.handle('ocr-ready',(e,request)=>publicReader().ready(e.sender,request));
 ipcMain.handle('ocr-transport-settled',(e,request)=>publicOCR?.transportSettled(e.sender,request));
 ipcMain.handle('ocr-read',(e,request)=>{if(disposed){if(publicOCR)return publicOCR.read(e.sender,request);if(request&&typeof request==='object')request.data=null;requireOpen();}return publicReader().read(e.sender,request);});
 ipcMain.handle('ocr-cancel',(event,id)=>publicOCR?.cancel(event.sender,id));
 ipcMain.handle('document-import',async(e,options={})=>{requireOpen();const choice=await dialog.showOpenDialog(getWin(),{title:'Import document',properties:['openFile'],filters:[{name:'Word and PDF',extensions:['docx','pdf']}]});requireOpen();if(choice.canceled)return null;const file=choice.filePaths[0],pdf=await require('./document-import-route.cjs').pdfImportRequest(file,options);requireOpen();if(pdf)return pdf;const id=typeof options.id==='string'?options.id.slice(0,128):crypto.randomUUID(),key=String(e.sender?.id||0)+':'+id,controller=new AbortController(),destroyed=()=>controller.abort();if(conversions.has(key))throw Error('This import is already running.');conversions.set(key,controller);e.sender?.once?.('destroyed',destroyed);try{return await loadDocument(e,admitDocument=>importFile(file,{...options,signal:controller.signal,admitDocument,onProgress:phase=>{if(!e.sender.isDestroyed?.())e.sender.send('document-progress',{phase});}}),{signal:controller.signal});}finally{conversions.delete(key);e.sender?.removeListener?.('destroyed',destroyed);}});
 ipcMain.handle('document-print-html',(event,doc,options)=>printDocument(doc,options,event.sender));
 ipcMain.handle('document-print-release',(event,token)=>printLeases.release(event.sender,token));
 ipcMain.handle('pdf-geometry',(_,options)=>require('../pdf/pdf-options.cjs').geometry(options));
 ipcMain.handle('document-export',(event,doc,format,options)=>exportDocument(doc,format,options,event.sender));
 require('../word/word-export-jobs.cjs').installWordShutdown(app);
 app.on('will-quit',event=>{if(quitReady)return;const pending=dispose();event?.preventDefault?.();if(!quitWaiting)quitWaiting=pending.then(()=>{quitReady=true;app.quit();}).catch(error=>{quitWaiting=null;console.error('Document cleanup could not finish:',error);app.emit('notemind-quit-failed','Document cleanup',error);});});
}
function dispose(){if(disposal){reader.dispose();return disposal;}disposed=true;const previewClosing=wordPreviews?.dispose(),printClosing=printLeases.dispose(),hostClosing=hostRaster?.dispose(),publicClosing=publicOCR?.dispose();for(const controller of conversions.values())controller.abort();conversions.clear();for(const controller of exportsActive)controller.abort();exportsActive.clear();const exportClosing=Promise.all([...exportsPending]),readerClosing=reader.dispose();if(helper&&!helper.isDestroyed())helper.destroy();helper=null;pendingHelper?.then(w=>{if(!w.isDestroyed())w.destroy();}).catch(()=>{});return disposal=Promise.all([previewClosing,printClosing,hostClosing,publicClosing,readerClosing,exportClosing]).then(()=>{}).catch(error=>{disposal=null;throw error;});}
module.exports={setForeground:run=>{withForeground=run},register,printDocument,previewImages:(doc,options)=>{requireOpen();return require('../print/print-preview.cjs').images(doc,options,(...args)=>call('image',...args));},exportDocument,previewFile,importFile,importPDF,exportFile,reader,call,convertImage,convertImageFile,convertIndexImageFile,imageConversionStats:()=>hostRaster?.stats()||Promise.resolve({fixedContextOwner:null,active:false}),dispose};

