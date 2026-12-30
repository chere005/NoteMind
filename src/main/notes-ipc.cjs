const {app,ipcMain:mainIPC,dialog,BrowserWindow} = require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {keyPath,pathText}=require('./path-key.cjs');
const {digest,atomic}=require('./notes-store.cjs');
const {mime}=require('../document/document-renderer.cjs');
const appState=require('./app-state.cjs');
const seal=require('../archive/nm-seal.cjs');
const {scanAssetPdf,legacyScanPdf}=require('../camera/scan-asset-pdf.cjs');
const {ScanPdfRequests}=require('../camera/scan-pdf-requests.cjs');
module.exports=function registerNotes({store,getWin,openPath,saveDocument,behind=async()=>null,documentIO,pdfReferences,onLibraryChange,resolveProjectNote=null,isOpenFile=()=>false,onForgotten=null,clearDeleted=id=>store.clearDeleted(id),place=doc=>doc}) {
 let closed=false,stopping=null,disposing=null;const pending=new Set(),cleanupChannels=new Set(['document-asset-upload-cancel','document-asset-ack','document-asset-release','document-asset-hold-release','document-asset-reference-finish','document-asset-reference-cancel','notes-attachment-release','notes-ocr-asset-cancel','overview-thumbnail-cancel','notes-index-cancel','notes-import-preflight-cancel','notes-scan-pdf-cancel']),track=run=>{const result=run();if(!result||typeof result.then!=='function')return result;const work=Promise.resolve(result);pending.add(work);void work.finally(()=>pending.delete(work)).catch(()=>{});return work},ipcMain={handle:(name,run)=>mainIPC.handle(name,(...args)=>closed&&!cleanupChannels.has(name)?Promise.reject(Error('The Notepad is closing.')):track(()=>run(...args))),on:(name,run)=>mainIPC.on?.(name,(...args)=>{if(!closed||cleanupChannels.has(name))run(...args)})};
 const settle=async runs=>{const results=await Promise.allSettled(runs.map(run=>Promise.resolve().then(run))),errors=results.filter(value=>value.status==='rejected').map(value=>value.reason);if(errors.length)throw new AggregateError(errors,'Notepad cleanup could not finish.');},drain=async()=>{while(pending.size)await Promise.allSettled([...pending]);};
 function stop(){closed=true;assets.stop?.();if(stopping)return stopping;return stopping=settle([()=>ocrAssetRequests.dispose(),()=>scanRequests.dispose(),()=>thumbnailRequests.dispose(),()=>importPreflights.dispose(),()=>indexRequests.dispose(),()=>indexDocument.dispose?.(),()=>attachments.dispose()]).then(drain).catch(error=>{stopping=null;throw error});}
 function dispose(){if(disposing)return disposing;return disposing=Promise.resolve().then(async()=>{await stop();await drain();await assets.dispose();await assetSourceFiles.dispose();await referenceFiles?.dispose();}).catch(error=>{disposing=null;throw error});}

 const assetSourceFiles=require('../document/document-asset-source-files.cjs').createAssetSourceFiles({tempRoot:require('./app-state.cjs').workFolder(app.getPath('userData'),'Asset Sources')}),codec=require('../archive/archive-codec.cjs'),assets=new(require('../document/document-asset-sessions.cjs').DocumentAssetSessions)({raw:typeof codec.preflightRawAssets==='function'?codec:null,referenceFiles:assetSourceFiles}),seed=(event,doc)=>event?.sender?track(()=>assets.seed(event.sender,doc)):doc,scope=(event,run,options)=>track(()=>event?.sender&&assets.raw?assets.load(event.sender,run,options):Promise.resolve().then(run).then(doc=>seed(event,doc)));
 const ocrAssetRequests=new ScanPdfRequests({maxPerOwner:1,maxRequests:1}),scanRequests=new ScanPdfRequests(),thumbnailRequests=new ScanPdfRequests(),importPreflights=new ScanPdfRequests(),indexRequests=new ScanPdfRequests({maxPerOwner:16,maxRequests:16});
 require('../document/document-asset-ipc.cjs')(ipcMain,assets);
 const send=()=>{for(const w of BrowserWindow.getAllWindows())if(!w.isDestroyed())w.webContents.send('library:changed');try{onLibraryChange?.();}catch{}};
 // An autosave of a .nm goes into its working copy; that the file does not get it, since another program changed it, is said here.
 const autosave=async doc=>{const saved=await saveDocument(doc,false,true);if(saved?.path&&/[.](nm|wm)$/i.test(saved.path)&&await behind(saved.path).catch(()=>null)==='changed')saved.fileChanged=true;return saved;};
 // The words are kept although a picture could not be read: no failure for the window, which says what is not in the copy (notes-core.js tab.unread).
 const draft=async doc=>{let next;try{next=await store.draft(await place(doc));}catch(error){if(!error.kept)throw error;next={...error.kept,notRead:error.notRead};}send();return next;};
 ipcMain.handle('notes-draft',(_,doc)=>draft(doc));
 ipcMain.handle('notes-session',async(_,state)=>store.session(Array.isArray(state?.tabs)?{...state,tabs:await Promise.all(state.tabs.map(tab=>place(tab)))}:state));
 ipcMain.handle('notes-recover',(_,options)=>store.recover({compact:!!options?.compact}));
 ipcMain.handle('notes-draft-open',async(event,id)=>scope(event,()=>store.loadDraft(id)));
 ipcMain.handle('notes-autosave',(_,doc)=>autosave(doc));
 ipcMain.handle('notes-list',(_,filter)=>require('../archive/busy-retry.cjs').retryBusy(()=>store.list(filter)));
 ipcMain.handle('notes-settings',async(_,patch)=>{const next=await store.settings(patch);if(patch)send();return next;});
 ipcMain.handle('notes-meta',async(_,id,meta)=>{const entry=await store.patch(id,meta);send();return entry;});
 ipcMain.handle('notes-resolve',(event,id)=>scope(event,async()=>{const inProject=await resolveProjectNote?.(id);if(inProject)return openPath(inProject);const r=await store.record(id);if(await store.openInRunningWindow?.(id))throw Error('This Notepad is open in another NoteMind window. Close it there first.');if(typeof store.recoveryState==='function'){const state=await store.recoveryState(id);if(!state?.dirty&&!state?.unknown&&r.path)return openPath(r.path);const draft=await store.loadDraft(id);return state?.unknown&&!draft.dirty&&r.path?openPath(r.path):{...draft,path:r.path}}const draft=await store.loadDraft(id).catch(()=>null);return draft?.dirty?{...draft,path:r.path}:r.path?openPath(r.path):store.loadDraft(id)}));
 ipcMain.handle('notes-delete-draft',async(_,id)=>{const deleted=await store.deleteDraft(id);send();return deleted;});
 ipcMain.handle('notes-purge-draft',async(_,id)=>{const deleted=await store.purgeDraft(id);send();return deleted;});
 ipcMain.handle('notes-close-draft-choice',async(event,title)=>{
  const parent=BrowserWindow.fromWebContents(event.sender)||getWin(),name=String(title||'Untitled').slice(0,160);
  const {response}=await dialog.showMessageBox(parent,{type:'question',message:'Close “'+name+'”?',
   detail:'You can save this Notepad as a file, keep it as a draft, or permanently delete it.',
   buttons:['Save As…','Keep Draft','Delete Permanently','Cancel'],defaultId:1,cancelId:3,noLink:true});
  return ['save','keep','delete','cancel'][response]||'cancel';
 });
 // A picture that could not be read just now is not in what stays of a Notepad that is deleted or read again: `detail` says so (notes-core.js goAhead).
 ipcMain.handle('notes-go-ahead',async(event,action,detail)=>{
  const parent=BrowserWindow.fromWebContents(event.sender)||getWin(),word=action==='reload'?'Reload':'Delete';
  const {response}=await dialog.showMessageBox(parent,{type:'warning',message:word+' anyway?',detail:String(detail||'').slice(0,8192),buttons:[word+' Anyway','Cancel'],defaultId:1,cancelId:1,noLink:true});
  return response===0;
 });
 ipcMain.handle('notes-versions',(_,id)=>store.versions(id));
 ipcMain.handle('notes-version',async(event,id,version)=>scope(event,()=>store.versionDoc(id,version)));
 ipcMain.handle('notes-snapshot',(_,doc,label)=>store.version(doc,label));
 ipcMain.handle('notes-deleted',()=>store.deleted());
 ipcMain.handle('notes-deleted-paths',()=>store.deletedPaths());
 ipcMain.handle('notes-clear-deleted',async(_,id)=>{try{return (await clearDeleted(id)).length;}finally{send();}});
 // The dialog has no file type (the item can be a folder), so a file keeps its ending here: without it NoteMind would neither list nor open it.
 // One text file may become another kind of text file; a .nm is no text, so it and what becomes one keep theirs.
 const restoredName=async(item,chosen)=>{
  const ending=item.path?path.extname(item.path):'',text=/\.(md|markdown|txt|py|c|h|cc|cpp|cxx|hpp|hh|rs)$/i;
  if(!ending||chosen.toLowerCase().endsWith(ending.toLowerCase())||text.test(ending)&&text.test(chosen))return chosen;
  return await fs.stat(path.join(store.root,'deleted',item.id)).then(stat=>stat.isFile(),()=>false)?chosen+ending:chosen;
 };
 ipcMain.handle('notes-restore-deleted',async(_,id,choose)=>{let alternate;if(choose){const item=(await store.deleted()).find(x=>x.id===id);if(!item)throw Error('Deleted item unavailable.');const result=await dialog.showSaveDialog(getWin(),{title:'Restore to…',defaultPath:item.path});if(result.canceled)return null;alternate=await restoredName(item,result.filePath);try{await fs.access(alternate);throw Error('Choose a new name. Restoring never overwrites an existing item.');}catch(e){if(e.code!=='ENOENT')throw e;}}const restored=await store.restoreDeleted(id,alternate);send();return restored;});
 const filesPresence=files=>require('./file-presence.cjs').presence(files,{documents:store.documentsFolder?.()});
 // A file that is gone leaves the library quietly: its record is dropped, the sidebar refreshes, nothing pops up.
 ipcMain.handle('notes-forget-missing',async(_,file)=>{
  if(typeof file!=='string'||!path.isAbsolute(file)||require('../archive/nm-project.cjs').parseNotePath(file))return false;   // a project note is never a missing file
  if(!(await filesPresence([file])).gone.includes(file))return false;
  const removed=await store.pruneStale({only:file}).catch(()=>[]);
  try{await onForgotten?.(file);}catch{}
  send();return true;
 });
 ipcMain.handle('notes-files-presence',(_,files)=>filesPresence(files));
 // A .nm too large to be opened for a scan is listed from its manifest, text and entry names; nothing else in it is read.
 const SCAN_BYTES=200*1024*1024;
 async function listLarge(file){
  const zip=require('../archive/nm-zip.cjs'),archive=await zip.openArchive(file,{legacy:false});
  try{
   const read=async name=>(await zip.readEntry(archive,archive.byName.get(name))).toString('utf8'),{version,id,created}=JSON.parse(await read('manifest.json'));if(version!==2)throw Error('This is not a version 2 NoteMind file.');
   const {text,meta,names}=require('../archive/nm-compat.cjs').readV2({text:await read('document.md'),entryNames:archive.entries.map(entry=>entry.name).filter(name=>/^(?:img|assets)\//.test(name)),getDatabase:()=>null,readEntry:()=>null});
   return await store.register({path:file,id,created,text,meta,assets:Object.fromEntries([...names.values()].map(name=>[name,'']))});
  }finally{await archive.close();}
 }
 let scanning=null;
 ipcMain.handle('notes-scan',async(_,roots,{includeAliases=false,skip=[]}={})=>{
  while(scanning)await scanning.catch(()=>{});
  scanning=(async()=>{
   await store.pruneStale({keep:file=>closed||isOpenFile(file)}).catch(()=>{});
   // What the library knows of each file, read once: a file that has not changed since costs no more than a look at its date. When it cannot
   // be read just now, only that file is passed over and the next one tries again.
   let listed=null;
   const known=async()=>{const found=new Map();for(const record of await store.list({projectNotes:true}))if(record.path&&!found.has(pathText(record.path)))found.set(pathText(record.path),record.fileMtime);return found;};
   let seen=0;
   const pending=[...new Set(roots)],excluded=new Set(skip),result=[],aliases=[];
   while(pending.length&&seen<5000&&!closed){   // quitting waits for the file being read, not for the rest
    const p=pending.pop();
    if(excluded.has(p))continue;
    let stat;
    try{stat=await fs.lstat(p);}catch{continue;}
    if(stat.isSymbolicLink())continue;
    if(stat.isDirectory()){
     let entries;try{entries=await fs.readdir(p,{withFileTypes:true});}catch{continue;}   // one unreadable folder never aborts the scan
     for(const entry of entries)if(!entry.name.startsWith('.')&&!(entry.isDirectory()&&appState.hiddenFolder(p,entry.name))&&!appState.strayTemp(entry.name))pending.push(path.join(p,entry.name));
     continue;
    }
    const large=stat.size>SCAN_BYTES;if(!appState.indexable(p)||large&&!/\.(nm|wm)$/i.test(p))continue;
    seen++;
    try{
     const actual=await fs.realpath(p),key=keyPath(actual);
     if(includeAliases&&actual!==p)aliases.push([p,actual]);
     listed||=await known();if(listed.get(key)===stat.mtimeMs)continue;
     const existing=await store.at(actual);
     if(existing?.fileMtime===stat.mtimeMs)continue;
     // A password protected file is listed by name; scanning never asks for passwords or reads inside.
     const doc=/\.(nm|wm)$/i.test(actual)&&await seal.sealedId(actual)?await store.register({path:actual,text:'',assets:{}}):large?await listLarge(actual):await openPath(actual,false,true);
     if(doc.id){
      await store.transaction(index=>{index.records[doc.id].fileMtime=stat.mtimeMs;index.records[doc.id].modified=stat.mtime.toISOString();});
      result.push(doc.id);
      if(!large&&Object.keys(doc.assets||{}).some(name=>mime(name)))void indexDocument(null,doc).catch(()=>{});
     }
    }catch{}
   }
   if(closed)throw Error('The Notepad is closing.');   // a list cut short is not the library
   return includeAliases?{ids:result,aliases}:result;
  })();
  try{return await scanning;}finally{scanning=null;send();}
 });
 let referenceFiles,references;const getReferences=()=>{if(references)return references;const root=require('./app-state.cjs').workFolder(app.getPath('userData'),'PDF Markup'),files={call:(...args)=>(referenceFiles ||= new(require('../pdf/pdf-reference-jobs.cjs').PDFReferenceJobs)(root)).call(...args)};return references=new(require('../pdf/pdf-reference-document.cjs').PDFDocumentReferences)({files,storage:codec,root});};
// Pictures of a protected note are not read for search: nothing read from them may be kept.
 const searchable=run=>(event,doc,options)=>seal.isProtected(doc?.path)?Promise.resolve({count:0,errors:[]}):run(event,doc,options);
 const indexDocument=require('../ocr/index-images.cjs').createIndexer({store,documentIO,send,tempRoot:()=>require('./app-state.cjs').workFolder(app.getPath('userData'),'Image Search Work')});
 assets.withForeground=(run,options)=>indexDocument.foreground(run,options);
 ipcMain.handle('notes-index-images',(event,doc,options={})=>indexRequests.run(event.sender,options.requestId,({signal})=>searchable(indexDocument)(event,doc,{...options,signal})));
 ipcMain.on?.('notes-index-activity',event=>{if(event.sender&&!event.sender.isDestroyed()&&(event.sender===getWin()?.webContents||assets.sessions.has(event.sender)))indexDocument.activity()});
 ipcMain.handle('notes-index-cancel',(event,requestId)=>indexRequests.cancel(event.sender,requestId));
 const attachments=new(require('../archive/attachment-io.cjs').AttachmentIO)({storage:codec,documentIO,getWin,dialog,tempRoot:app.getPath?.('temp')||require('node:os').tmpdir()});
 const operations={ocrAsset:(event,doc,options)=>require('../ocr/ocr-asset.cjs').readAsset(event,doc,options,{storage:codec,documentIO,directory:require('./app-state.cjs').workFolder(app.getPath('userData'),'OCR Work')}),validateImport:(_,doc,options)=>store.preflightDraft(doc,{signal:options?.signal}),overviewThumbnail:(_,doc,options)=>require('../ink/overview-thumbnail-file.cjs').thumbnail(doc,{storage:codec,convertImageFile:documentIO.convertImageFile,directory:require('./app-state.cjs').workFolder(app.getPath('userData'),'Thumbnail Work'),signal:options?.signal}),pdfInk:(event,doc,options)=>{if(!pdfReferences?.get)throw Error('PDF references are unavailable.');return pdfReferences.get().inkDocument(event.sender,doc,options,codec);},pdfMatch:(_,doc,name,sourceHash)=>getReferences().match(doc,name,sourceHash),pdfReconcile:(_,doc)=>getReferences().reconcile(doc),scanPDF:(_,doc,options)=>scanAssetPdf(doc,options),draft:(_,doc)=>draft(doc),autosave:(_,doc)=>autosave(doc),save:(_,doc,saveAs)=>saveDocument(doc,saveAs),snapshot:(_,doc,label)=>store.version(doc,label),indexImages:(event,doc,options)=>searchable(indexDocument)(event,doc,options),printHtml:(event,doc,options)=>documentIO.printDocument(doc,options,event.sender),previewImages:(_,doc,options)=>documentIO.previewImages(doc,options),exportDocument:(event,doc,format,options)=>documentIO.exportDocument(doc,format,options,event.sender),exportAttachment:(_,doc)=>attachments.save(doc),annotateAttachment:(_,doc)=>require('../pdf/annotated-attachment.cjs').annotatedAttachment(doc,{storage:codec}),previewAttachment:(event,doc)=>attachments.preview(event.sender,doc)};
 ipcMain.handle('document-call',(event,packet)=>{const operation=operations[packet?.operation];if(typeof operation!=='function'||!Object.hasOwn(operations,packet.operation)||!Array.isArray(packet.args)||packet.args.length>3)throw Error('Invalid document operation.');if(packet.operation==='ocrAsset')return ocrAssetRequests.run(event.sender,packet.args[0]?.requestId,({signal})=>assets.run(event.sender,packet,doc=>operation(event,doc,{...packet.args[0],signal})));if(packet.operation==='validateImport')return importPreflights.run(event.sender,packet.args[0]?.requestId,async({signal})=>{const value=await assets.run(event.sender,packet,doc=>operation(event,doc,{signal}));if(signal.aborted)throw Object.assign(Error('Import validation cancelled.'),{name:'AbortError'});return value;});if(packet.operation==='overviewThumbnail')return thumbnailRequests.run(event.sender,packet.args[0]?.requestId,async({signal})=>{const value=await assets.run(event.sender,packet,doc=>operation(event,doc,{...packet.args[0],signal}));if(signal.aborted){await assets.releaseOutput(event.sender,value);throw Object.assign(Error('Page preview cancelled.'),{name:'AbortError'});}return value;});if(packet.operation==='scanPDF')return scanRequests.run(event.sender,packet.args[0]?.requestId,async({signal})=>{const value=await assets.run(event.sender,packet,doc=>operation(event,doc,{...packet.args[0],signal}));if(signal.aborted){await assets.releaseOutput(event.sender,value);throw Object.assign(Error('Scan preparation cancelled.'),{name:'AbortError'});}return value;});if(packet.operation==='indexImages')return indexRequests.run(event.sender,packet.args[0]?.requestId,({signal})=>assets.run(event.sender,packet,doc=>operation(event,doc,{...packet.args[0],signal})));return assets.run(event.sender,packet,doc=>operation(event,doc,...packet.args));});
 ipcMain.handle('notes-ocr-asset-cancel',(event,id)=>ocrAssetRequests.cancel(event.sender,id));
 ipcMain.handle('overview-thumbnail-cancel',(event,id)=>thumbnailRequests.cancel(event.sender,id));
 ipcMain.handle('document-retain',(event,tokens)=>assets.retain(event.sender,tokens));
 ipcMain.handle('notes-attach',async(event,options)=>{const result=await dialog.showOpenDialog(getWin(),{title:'Attach files',properties:['openFile','multiSelections']});if(result.canceled)return [];if(result.filePaths.length>9998)throw Error('Choose fewer attachments.');if(options?.pathsOnly)return result.filePaths;const resultFiles=[];let total=0;for(const file of result.filePaths){const item=await attachments.import(file);for(const value of Object.values(item.assets)){total+=typeof value==='string'?value.length*.75:value.bytes;if(total>199*1024*1024)throw Error('These attachments exceed the Notepad size limit.');}resultFiles.push(item)}return resultFiles;});
 ipcMain.handle('notes-attach-path',(event,file,options)=>options?.raw?scope(event,()=>attachments.import(file)):attachments.import(file));
 const attachmentDoc=(name,data)=>({text:'',assets:{'assets/attachment':data},meta:{attachment:{asset:'assets/attachment',name}}});
 ipcMain.handle('notes-attachment-export',(_,name,data)=>attachments.save(attachmentDoc(name,data)));
 ipcMain.handle('notes-attachment-preview',(event,name,data)=>attachments.preview(event.sender,attachmentDoc(name,data)));
 ipcMain.handle('notes-attachment-release',(event,token)=>attachments.release(event.sender,token));
 ipcMain.handle('notes-scan-pdf',(event,pages,options)=>scanRequests.run(event.sender,options?.requestId,({signal})=>legacyScanPdf(pages,{signal})));
 ipcMain.handle('notes-import-preflight-cancel',(event,requestId)=>importPreflights.cancel(event.sender,requestId));
 ipcMain.handle('notes-scan-pdf-cancel',(event,requestId)=>scanRequests.cancel(event.sender,requestId));
 return {send,seed,scope,assets,stop,dispose,foreground:run=>indexDocument.foreground(run),activity:owner=>{if(owner&&!owner.isDestroyed()&&(owner===getWin()?.webContents||assets.sessions.has(owner)))indexDocument.activity()}};
};
