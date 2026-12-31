const { app, BrowserWindow, ipcMain, dialog, screen, powerMonitor, session, shell, clipboard, ClipboardItem, nativeImage, Menu, globalShortcut, nativeTheme } = require('electron');

const fs = require('node:fs/promises');

const path = require('node:path');
const {keyPath,physicalPath}=require('./path-key.cjs');

const { runPython, stopPython } = require('./python.cjs');


if (process.env.NOTEMIND_DATA) app.setPath('userData', path.resolve(process.env.NOTEMIND_DATA));
const startupLog=require('./startup-log.cjs'),logLine=message=>{void startupLog.write(app.getPath('userData'),message);};
// What a dialog about an open file is shown on: the password window when one is open, else it would wait behind it.
const dialogParent=()=>require('./protect.cjs').dialogParent(win&&!win.isDestroyed()&&win.isVisible()?win:null);

const {NotesStore,digest,resolveTitleOf}=require('./notes-store.cjs');
const notesStore=new NotesStore(path.join(process.env.NOTEMIND_HOME||app.getPath('userData'),'notes-library'),path.join(app.getPath('userData'),'note-recovery'),()=>defaultProjectFolder());
/** Delete a Notepad the way NoteMind does: kept in Recently Deleted, moved to the Recycle Bin / Trash. */
const trashNotepad=async file=>{
 const item=await notesStore.captureDeleted(file);
 // A file the Recycle Bin refuses stays where it is, and the copy just made of it would never be listed or cleared.
 try{await shell.trashItem(file);}catch(error){if(!await goneFile(file))for(const copy of [item.saved,item.saved+'.notemind'])await fs.rm(copy,{recursive:true,force:true}).catch(()=>{});throw error;}
 await notesStore.finishDeleted(item);return item.id;
};
const fileActions=require('./file-actions.cjs')(path.join(app.getPath('userData'),'file-history'),trashNotepad,{
 // A copy never takes the name of a note in Recently Deleted: that note and its versions stay.
 recoverable:async file=>(await notesStore.deleted()).some(item=>item.path&&keyPath(item.path)===keyPath(file)),
 deleted:()=>notesStore.deletedMarkdown(),
 replaceDeletedAtPath:(target,onRetired)=>notesStore.replaceDeletedAtPath(target,onRetired),
 clearDeleted:(id,onRetired)=>notesStore.clearDeleted(id,onRetired),
 restoreDeleted:id=>notesStore.restoreDeleted(id)
});
const fileOperationRequests=new(require('./file-operation-requests.cjs').FileOperationRequests)();
// Open .nm files are working copies held for the whole session (docs/NM-FORMAT-v2.md section 7).
const nmFiles=require('../archive/nm-open-files.cjs');
{
 const originalSettings=notesStore.settings.bind(notesStore);
 notesStore.settings=async patch=>{const value=await originalSettings(patch);if(value?.packMinutes)nmFiles.setPackMinutes(value.packMinutes);return value;};
 void notesStore.settings().catch(()=>{});
 nmFiles.configure({
  dialog,getWindow:()=>dialogParent(),log:logLine,
  sessions:{
   onReport:({kind,file,error})=>{logLine('NoteMind file '+kind+': '+(file||'')+' '+(error?.message||error));if(kind==='quit-kept')console.error(error?.message||error);},
   // A target that changed behind the working copy's back: overwrite, save the working copy as another file, or discard it.
   resolveConflict:async(session,error)=>{
    const parent=dialogParent(),name=path.basename(session.file),missing=error.reason==='missing';
    const options={type:'warning',title:'File Changed Outside NoteMind',message:'"'+name+'" '+(missing?'is no longer at this location.':'was changed outside NoteMind.'),detail:'Overwrite replaces the file with your version. Save As Another File keeps both. Discard Mine drops the unsaved changes.',buttons:['Overwrite','Save As Another File…','Discard Mine','Decide Later'],defaultId:1,cancelId:3,noLink:true};
    const choice=parent?await dialog.showMessageBox(parent,options):await dialog.showMessageBox(options);
    if(choice.response===0)return {action:'overwrite'};
    if(choice.response===2)return {action:'discard'};
    if(choice.response===1){const ext=path.extname(session.file)||'.nm',picked=await dialog.showSaveDialog(parent,{title:'Save Working Copy',defaultPath:path.join(path.dirname(session.file),path.basename(session.file,ext)+' (my version)'+ext),filters:[{name:'NoteMind',extensions:['nm']}]});if(!picked.canceled&&picked.filePath)return {action:'saveAs',file:picked.filePath};}
    return {action:'wait'};
   },
  },
 });
 const sessions=nmFiles.sessions();
 sessions.onPacked=session=>{void require('./file-stamp.cjs').readFileStamp(session.file).then(stamp=>{const revision=session.revision;if(stamp&&revision&&session.ownsStamp(stamp))require('./file-revision-cache.cjs').shared.remember(session.file,revision,stamp);}).catch(()=>{});};
 require('./file-revision-cache.cjs').shared.setResolver((file,expected)=>sessions.revisionCheck(file,expected));
}
let win, padController;
const projectHome=process.env.NOTEMIND_HOME||app.getPath('userData'),projectService=require('./projects.cjs')(projectHome,process.env.NOTEMIND_WORKSPACES||path.join(projectHome,'workspaces'),path.join(process.env.NOTEMIND_DATA&&!process.env.NOTEMIND_HOME?projectHome:app.getPath('documents'),'NoteMind Projects'));
const quitNotice=process.platform==='darwin'?require('./workspace-quit.cjs').workspaceQuit({root:projectService.root,home:projectHome,launchedAt:process.env.NOTEMIND_WORKSPACE_STARTED,onQuit:()=>{quitHeard=true;app.quit();},onError:()=>console.error('Could not check for a project quit request.')}):null;
// Quit from the Dock, AppleScript or logout reaches only this process: tell the other project windows too, unless they told us.
let quitHeard=false,quitSent=false;
app.on('before-quit',()=>{if(quitHeard||quitSent||!quitNotice)return;quitSent=true;void quitNotice.publish().catch(()=>console.error('Could not send Quit to other project windows.'));});
function requestWorkspaceQuit(){
 quitSent=true;void (quitNotice?.publish()||Promise.resolve()).catch(()=>console.error('Could not send Quit to other project windows.')).then(()=>app.quit());
}
// Which other NoteMind processes have a window open: closing a window ends only that window, and the last one anywhere returns to Welcome.
const presence=require('./window-presence.cjs').windowPresence({dir:path.join(projectHome,'open-windows'),kind:process.env.NOTEMIND_WORKSPACE_STARTED?'project':'main'});
const syncPresence=()=>presence.set(BrowserWindow.getAllWindows().some(w=>!w.isDestroyed()&&(w.isVisible()||w.isMinimized())));
app.on('browser-window-created',(_,w)=>{for(const name of['show','hide','minimize','restore'])w.on(name,syncPresence);w.once('closed',()=>setImmediate(syncPresence));setImmediate(syncPresence);});
setInterval(syncPresence,1500).unref();
app.on('will-quit',()=>presence.set(false));
// Its last save is done: only now may an update replace NoteMind.
app.on('quit',()=>presence.end());
// A window closing is not a Quit: end this process without telling the other windows, and bring back Welcome only if none is left anywhere.
function endWindowProcess(){
 if(!quitting&&!quitSent){
  quitSent=true;presence.set(false);
  // With an update waiting on Windows the installer starts NoteMind after this process, and would end a Welcome screen started now.
  if(!presence.others()&&!updater.installsAtQuit?.()){app.releaseSingleInstanceLock();try{require('./welcome-handoff.cjs').startWelcome({app});}catch(error){console.error('Could not start the Welcome screen:',error.message);}}
 }
 app.quit();
}
const welcome=require('./welcome.cjs')(()=>win,openPath,projectService,file=>features.openProjectWindow(file),project=>features.openWorkspaceWindow(project),readDocumentProjects);
const pdfReferences=require('../pdf/pdf-reference-service.cjs').register();
const documentIO=require('../document/document-io.cjs');documentIO.register(()=>win,()=>padController?.contents(),(event,doc)=>notesIPC.seed(event,doc),(event,run,{signal}={})=>notesIPC.scope(event,()=>run(async doc=>{signal?.throwIfAborted();await notesStore.preflightDraft({...doc,visual:true,dirty:true,manualTitle:true},{signal});signal?.throwIfAborted();}),{signal}));
const notepadFormat=require('../archive/notepad-format.cjs');
// Password protection: the password window, opening, setting and the eight-hour lock (protect.cjs).
const protect=require('./protect.cjs').installProtect({app,BrowserWindow,ipcMain,nativeTheme,dialog,powerMonitor:()=>require('electron').powerMonitor,nmFiles,notesStore,moved:(from,to)=>projectService.moved(from,to),relocate:(...args)=>projectService.relocate(...args),workFolders:()=>projectService.workFolders(),getWindow:()=>win,companion:(focused,window)=>window===win&&!!padController?.contents()&&focused.webContents===padController.contents(),settle:file=>settleDocumentWrites(file),run:job=>fileOperationRequests.run(job),log:logLine,
 // Text that left the library after the password window had closed. The message names a Notepad by its words, so it is not written to the log.
 late:message=>{notesIPC.send();if(message&&win&&!win.isDestroyed())win.webContents.send('status:say',message);}});
const notesIPC=require('./notes-ipc.cjs')({store:notesStore,getWin:()=>win,openPath,resolveProjectNote:id=>projectIpc.resolveNote(id),saveDocument:(...args)=>saveDocument(...args),behind:file=>nmFiles.behind(file),place:doc=>placed(doc),isOpenFile:file=>{try{return nmFiles.sessions().list().some(item=>item.file&&keyPath(item.file)===keyPath(file));}catch{return false;}},onForgotten:file=>projectService.recents.forget(file),clearDeleted:id=>fileOperationRequests.run(()=>fileActions.clearDeleted(id)),documentIO,pdfReferences});
// The library records of a project's notes follow its file (virtual paths under it).
projectService.onMoved((from,to,{late}={})=>notesStore.rename(from,to,{late}));
notesStore.placed=doc=>placedNow(doc);
notesStore.leaving=()=>projectService.leaving();
notesStore.recoveryFolders=()=>projectService.recoveryFolders();
notesStore.onUnreadable=message=>{if(!win||win.isDestroyed())return false;notice(message);return true;};
documentIO.setForeground?.(run=>notesIPC.foreground(run));

// Container projects (docs/NM-FORMAT-v2.md section 8.2): tree, edits, import and export, and the first-save conversion.
const projectIpc=require('./project-ipc.cjs')({ipcMain,dialog,getWin:()=>win,nmFiles,projectService,notesStore,protect,run:job=>fileOperationRequests.run(job)});
const features=require('./features.cjs')(() => win, projectService, projectIpc);

let pen;
const inputMonitoring=require('./input-monitoring.cjs').createInputMonitoring({shell,helper:process.platform==='darwin'?path.join(__dirname,'..','helpers','wm-pen-display'):null,onError:error=>console.error('Input Monitoring:',error.message)});
// One setting and one check for all of NoteMind: a project window is a process with a data folder of its own, and often the
// only NoteMind running (the main process ends with its window while a project is open), so it checks then (presence.first).
const updater=require('./updater.cjs').createUpdater({app,autoUpdater:require('electron').autoUpdater,dialog,getWindow:()=>win,env:process.env,prefsFile:path.join(projectHome,'updates.json'),mayCheck:()=>presence.first(),othersRunning:()=>presence.running()>0||features.windowStarted()||openAfterQuit.length>0,log:message=>{try{require('node:fs').appendFileSync(path.join(app.getPath('userData'),'updates.log'),new Date().toISOString()+' '+message+'\n');}catch{}}});   // at once: some of it is said as NoteMind ends

app.on('will-quit',()=>updater.dispose());
const notesFolder=process.env.NOTEMIND_HOME||path.join(app.getPath('documents'),'NoteMind');
require('./app-state.cjs').configure({roots:[notesFolder,path.join(app.getPath('documents'),'NoteMind')]});

const inputMonitoringCheck=require('./input-monitoring-check.cjs').createInputMonitoringCheck({inputMonitoring,dialog,shell,getWindow:()=>win,hasPenDisplay:()=>screen.getAllDisplays().some(display=>/wacom/i.test(display.label)),settingsUrl:require('./input-monitoring.cjs').SETTINGS,onGranted:()=>pen?.buttonsRestart?.(),env:process.env,log:logLine});
let sheetWrite = Promise.resolve();
let sheetPersistenceService=null;const sheetPersistence=()=>sheetPersistenceService ||= new(require('../ink/sheet-persistence.cjs').SheetPersistence)(path.join(app.getPath('userData'),'sheets.json'));
let cameraPersistenceService=null;const cameraPersistence=()=>cameraPersistenceService ||= new(require('../ink/sheet-persistence.cjs').SheetPersistence)(path.join(app.getPath('userData'),'camera-pages.json'),{legacyKind:'camera'});
const sheetLoads=require('../ink/sheet-load-transport.cjs').shared;
const sheetReads=new(require('../ink/sheet-read-requests.cjs').SheetReadRequests)({loads:sheetLoads});
let coreQuitReady=false,coreQuitWaiting=null,coreQuitRetry=null,coreQuitRequestedAgain=false;const quitPending=new Set();
// Quit goes on in a turn of its own. Right after a start there is nothing to wait for, so the steps below end while Electron is still inside the 'will-quit'
// they held back. It ignores a quit() from there, and NoteMind stayed on without a window.
const quitAgain=()=>setImmediate(()=>app.quit());
app.on('will-quit',event=>{
 if(coreQuitReady)return;event?.preventDefault?.();if(coreQuitWaiting){coreQuitRequestedAgain=true;coreQuitRetry?.();return;}
 const invoke=run=>{const label=String(run).replace(/^\(\)=>/,'').slice(0,80);quitPending.add(label);return Promise.resolve().then(run).finally(()=>quitPending.delete(label));},settle=async runs=>{const results=await Promise.allSettled(runs.map(invoke)),errors=results.filter(result=>result.status==='rejected').map(result=>result.reason);if(errors.length)throw new AggregateError(errors,'Core cleanup could not finish.');},retry=runs=>{void Promise.allSettled(runs.map(invoke));};
 coreQuitWaiting=Promise.resolve().then(async()=>{
  const producers=[()=>fileOperationRequests.dispose(),()=>features.dispose(),()=>notesIPC.stop(),()=>sheetReads.dispose(),()=>sheetLoads.dispose(),()=>imagePickerIPC.dispose(),()=>sheetUploads.dispose(),()=>cameraUploads.dispose(),()=>documentIO.dispose(),()=>pdfReferences.dispose()];coreQuitRetry=()=>retry(producers);await settle(producers);
  const noteAssets=[()=>notesIPC.dispose(),()=>protect.stop()];coreQuitRetry=()=>retry(noteAssets);await settle(noteAssets);
  coreQuitRetry=null;
  await settle([()=>sheetWrite,()=>cameraWrite]);
  const persistence=[()=>sheetPersistenceService?.dispose(),()=>cameraPersistenceService?.dispose()];coreQuitRetry=()=>retry(persistence);await settle(persistence);
  const archive=[()=>require('../archive/archive-codec.cjs').dispose()];coreQuitRetry=()=>retry(archive);await settle(archive);
  coreQuitRetry=null;coreQuitReady=true;quitAgain();
 }).catch(error=>{
  const retryRequested=coreQuitRequestedAgain;coreQuitRequestedAgain=false;
  coreQuitWaiting=null;coreQuitRetry=null;console.error('Core cleanup could not finish:',error);app.emit('notemind-quit-failed','Core cleanup',error);
  if(retryRequested)app.quit();
 });
});


let cameraWrite = Promise.resolve();
// A cleanup step that fails during Quit used to leave NoteMind running with no window and nothing to retry from.
// Once no window is on screen, ask: Try Again runs Quit again, Quit Anyway ends now (files already saved are kept).
// A cleanup step that never settles would hold Quit forever: after a minute it is reported like a failure.
let quitSlowTimer=null;
app.on('will-quit',()=>{if(coreQuitReady||quitSlowTimer)return;quitSlowTimer=setTimeout(()=>{quitSlowTimer=null;if(!coreQuitReady)app.emit('notemind-quit-failed','Quit',Error('Saving and closing has taken more than a minute.'+(quitPending.size?' Still waiting for: '+[...quitPending].join(', ')+'.':'')));},60000);});
let quitFailurePrompt=false;
app.on('notemind-quit-failed',(label,error)=>{
 const detail=`${label}: ${String(error?.message||error).slice(0,2000)}`;
 // Written synchronously: the prompt below blocks the event loop, so an async write would never land.
 startupLog.writeSync(app.getPath('userData'),'quit cleanup failed: '+detail);
 if(quitFailurePrompt||BrowserWindow.getAllWindows().some(window=>!window.isDestroyed()&&window.isVisible()))return;
 quitFailurePrompt=true;
 setImmediate(()=>{
  const choice=dialog.showMessageBoxSync({type:'warning',buttons:['Try Again','Quit Anyway'],defaultId:0,cancelId:0,message:'NoteMind could not finish closing.',detail:`${detail}\nQuit Anyway ends NoteMind now. Files that were already saved are kept.`});
  quitFailurePrompt=false;
  if(choice===1)app.exit(0);else app.quit();
 });
});

const closeFlush=new(require('./close-flush-watchdog.cjs').CloseFlushWatchdog)({onTimeout:()=>sheetSaveFailed('Not everything could be saved.\nThe save request timed out.'),onCancel:({owner,requestId})=>{if(!owner.isDestroyed())owner.send('sheets:flush-cancel',{requestId});}});
app.on('will-quit',()=>closeFlush.dispose());
// Quit packs every open .nm (docs/NM-FORMAT-v2.md section 7.3). closeAll has its own deadline and never rejects: a document whose final
// pack cannot finish in time keeps its working folder (recovery picks it up at the next start) and is reported, so Quit cannot hang on it.
// One whose file cannot be written (read only) is offered as a new document before NoteMind ends.
let nmQuitReady=false,nmQuitWaiting=null;
app.on('will-quit',event=>{
 if(nmQuitReady)return;event?.preventDefault?.();if(nmQuitWaiting)return;
 nmQuitWaiting=Promise.resolve().then(()=>Promise.all([nmFiles.sessions().closeAll(),nmFiles.projectSessions().closeAll()])).then(reports=>nmFiles.offerKept(reports.flatMap(report=>report.kept).filter(item=>!closeFlush.named.has(keyPath(item.file))))).catch(error=>{console.error('Saving open documents could not finish:',error?.message||error);}).then(()=>{nmQuitReady=true;nmQuitWaiting=null;quitAgain();});
});
app.on('quit',()=>quitNotice?.stop());
// Files asked for while NoteMind is quitting. The NoteMind that brought one has ended already, so it is opened by a NoteMind
// started after this one, or here when the quit is given up. '' stands for NoteMind itself: a project opened again while its closed
// window still saves comes without a file, for the process and its data folder are the project's.
const openAfterQuit=[];let startsAfterQuit=false;
function openOnceQuit(file){
 openAfterQuit.push(file);if(startsAfterQuit)return;startsAfterQuit=true;
 // Asked for this late, it runs after the updater's own work at quit, which on Linux can rename the AppImage to start.
 app.once('quit',(_,code)=>{
  const args=!code&&openAfterQuit.length?require('./welcome-handoff.cjs').launchArgs(app):null;
  if(args)app.relaunch({execPath:require('./window-process.cjs').selfExecutable(),args:[...args,...openAfterQuit.filter(Boolean)]});
 });
}
// Keep editing: NoteMind stays, so nothing of this quit is left for the next one.
app.on('notemind-quit-given-up',()=>{quitHeard=quitSent=false;updater.quitGivenUp?.();for(const file of openAfterQuit.splice(0))receiveFile(file);});
// Command-Q asks Electron to close every window, including document workers.
// Start with the workspace so its save can still use those workers.
let quitting=false,hiddenWorkspaceIsDurable=false,hiddenQuitScheduled=false,lastRendererReload=0;
// A renderer reloading after a crash has not restored anything yet, so it has nothing to flush either.
let rendererRecovering=false;
const rendererAlive=contents=>!!contents&&!contents.isDestroyed()&&!contents.isCrashed()&&!rendererRecovering;
// Restart and Install on a Mac: Electron closes the windows first and only then asks to quit, so the last window took it for an
// ordinary close and went back to Welcome, and the update waited.
require('electron').autoUpdater?.on?.('before-quit-for-update',()=>{quitting=true;});
app.on('before-quit',event=>{
 quitting=true;
 if(!win||win.isDestroyed()||win.confirmedClose)return;
 event.preventDefault();
 // Close Window already flushed this workspace before hiding and reloading it for Welcome.
 // Close outside Chromium's navigation callback, without asking the hidden renderer to save again.
 if(hiddenWorkspaceIsDurable&&!win.isVisible()){
  if(!hiddenQuitScheduled){
   hiddenQuitScheduled=true;
   setImmediate(()=>{
    hiddenQuitScheduled=false;
    if(win&&!win.isDestroyed()&&hiddenWorkspaceIsDurable&&!win.isVisible())win.confirmedClose=true;
    app.quit();
   });
  }
  return;
 }
 if(!closeFlush.pending)win.close();
});

// NoteMind ends with this window; otherwise the last window goes back to Welcome and the open documents stay as they are.
const endsWithWindow=()=>quitting||!!process.env.NOTEMIND_WORKSPACE_STARTED||!!presence.others();
// What failed is the first line of the reason when that is a sentence about it (notes-core.js unsavedQuestion); anything else comes from the drawing sheets.
function sheetSaveFailed(reason) { const [,message='The drawing sheets could not be saved.',detail=reason] = /^((?:(?:Your notes|Not everything) could(?: not)? be saved|"[^\n]*" (?:does not have|is not saved|links to)[^\n]*|\d+ (?:files|Notepads) [^\n]*|(?:A file|Files) that [^\n]*|(?:Something|Pictures or files) in [^\n]* could not be read)\.)\n([^]*)$/.exec(reason) || []; closeFlush.cancel(); if (win && !win.isDestroyed() && !win.isVisible()) { win.show(); win.focus(); } const choice = dialog.showMessageBoxSync(win, { type: 'warning', buttons: ['Keep editing', 'Close without saving'], defaultId: 0, cancelId: 0, message, detail: /\nClosing without saving [^\n]+$/.test(detail) ? detail : `${detail}\nClosing without saving can lose recent changes.` }); if (choice === 1) { win.confirmedClose = true; win.close(); } else { quitting=false; closeFlush.named?.clear(); app.emit?.('notemind-quit-given-up'); } }

const instance = app.requestSingleInstanceLock();

const closeOnly=process.argv.includes('--close-window');
if (!instance||closeOnly) {quitSent=true;app.quit();}
else if(process.platform==='win32')presence.begin();   // it has no window yet, but an update must not end it either

const documentExtension = /\.(nm|wm|nmpr|wmpr|md|markdown|txt|py|c|h|cc|cpp|cxx|hpp|hh|rs|docx|pdf|png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const documentArgs = args => args.slice(1).filter(arg => !arg.startsWith('-') && documentExtension.test(arg));

// Explorer starts NoteMind once per selected file and the first process is handed the rest, so files wait in lists: one variable
// kept only the last of them.
const startupFiles=documentArgs(process.argv).map(file=>path.resolve(file)),pendingDocuments=[];
let guidePending=process.argv.includes('--tour'),welcomeRequested=process.argv.includes('--welcome');
let startingUp=true,openingFiles=0,showWelcomeAtStart=false;

const revealWorkspace=()=>{
  if(!win||win.isDestroyed())return;
  if(win.isMinimized())win.restore();
  win.show();win.focus();
};
// A background or non-actionable failure goes to the status line and startup.log; a dialog is for a decision or data at risk.
const notice=message=>{try{logLine(message);if(win&&!win.isDestroyed())win.webContents.send('status:say',message);}catch{}};
const projectOpenError=error=>{if(error?.code==='ENOENT'||/ENOENT|no such file|no longer there/i.test(error?.message||''))notice('That file is no longer there.');else dialog.showErrorBox('Open Project',error.message);};
async function openProjectRequest(file) {
  const opened=await features.openProjectWindow(file);
  welcome.dispose();
  return opened;
}
async function openFileRequest(file) {
  openingFiles++;
  try{
    if(await projectService.isProject(file)){await openProjectRequest(file);return;}
    if(win&&!win.isDestroyed()&&!win.webContents.isLoading()){
      revealWorkspace();welcome.dispose();win.webContents.send('file:open-request',file);
    } else pendingDocuments.push(file);
  }finally{openingFiles--;}
}
function receiveFile(file,directory=process.cwd()){
  if(!documentExtension.test(file))return;
  const requested=path.resolve(directory,file);
  if(quitting){openOnceQuit(requested);return;}
  if(startingUp)startupFiles.push(requested);
  else void openFileRequest(requested).catch(projectOpenError);
}
app.on('open-file',(event,file)=>{event.preventDefault();receiveFile(file);});
app.on('second-instance',(_,args,directory)=>{
  if(args.includes('--close-window')){win?.close();return;}
  // The last window anywhere closed: show the one Welcome screen (a visible workspace window is the screen to return to).
  if(args.includes('--welcome')){
   if(!win||win.isDestroyed()){welcomeRequested=true;return;}
   if(win.isVisible()||win.isMinimized())revealWorkspace();else welcome.show();
   return;
  }
  const files=documentArgs(args);
  if(files.length){for(const file of files)receiveFile(file,directory);return;}
  if(quitting){openOnceQuit(args.includes('--tour')?'--tour':'');return;}
  if(!win||win.isDestroyed())return;
  revealWorkspace();
  if(args.includes('--tour')){welcome.dispose();win.webContents.send('menu:command','welcomeNote');}
});

if (instance&&!closeOnly) app.whenReady().then(async () => {
  // App work and state live in userData; a copy an older version left in Documents/NoteMind moves there once.
  await require('./app-state.cjs').migrate({documentsFolder:notesFolder,userData:app.getPath('userData'),log:logLine}).catch(()=>{});
  // So is a save that a crash cut short between two steps.
  try{require('../archive/replace-file.cjs').settleLeft();}catch(error){logLine('replaced files: '+error.message);}
  // A project rename that a crash cut short is finished before any window reads its old path.
  await projectService.recover().catch(error=>logLine('project recovery failed: '+error.message));
  if(quitNotice)await quitNotice.start().catch(()=>console.error('Could not listen for project quit requests.'));
  if(quitting)return;
  // Finder may supply the project after argv. Keep receiving launch requests
  // while recognizing a legacy archive or handing an earlier project to its owner.
  let projectRequested=false;
  const receivedFiles=new Set();
  while(startupFiles.length){
    const file=startupFiles.shift(),key=keyPath(file);
    if(receivedFiles.has(key))continue;
    receivedFiles.add(key);
    if(!await projectService.isProject(file)){pendingDocuments.push(file);continue;}
    projectRequested=true;
    if(await openProjectRequest(file).catch(projectOpenError)===null)pendingDocuments.push(file);
  }
  startingUp=false;
  if(quitting)return;
  if(projectRequested&&!pendingDocuments.length){quitSent=true;app.quit();return;}
  showWelcomeAtStart=welcomeRequested||!process.env.NOTEMIND_DATA&&!process.env.NOTEMIND_WORKSPACE_STARTED&&!pendingDocuments.length&&!guidePending;

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => callback(webContents === win?.webContents && permission === 'media' && Array.isArray(details.mediaTypes) && details.mediaTypes.length > 0 && details.mediaTypes.every(type => type === 'video')));

  // window.json: the normal (restored) bounds plus `maximized`; both are ignored when the window could not be seen and held on a
  // screen attached now (window-state.cjs).
  let bounds={width:1440,height:920},startMaximized=false; try {const {maximized,...kept}=JSON.parse(require('node:fs').readFileSync(path.join(app.getPath('userData'),'window.json'),'utf8')); if(require('./window-state.cjs').reachable(kept,screen.getAllDisplays())){bounds=kept;startMaximized=maximized===true;}}catch{}

  let padEnabled=process.env.NOTEMIND_TEST_NO_PAD!=='1';if(padEnabled)try{padEnabled=JSON.parse(require('node:fs').readFileSync(path.join(projectHome,'pad.json'),'utf8')).enabled!==false;}catch{}
  if(padEnabled&&require('../pad/pad-display.cjs').findPenDisplay(screen.getAllDisplays(),screen.getPrimaryDisplay().id))showWelcomeAtStart=welcomeRequested;

  win = new BrowserWindow({ ...bounds, show:!showWelcomeAtStart, minWidth: 800, minHeight: 550, autoHideMenuBar: false, title: 'NoteMind', icon:path.join(__dirname,'..','assets',process.platform==='win32'?'icon.ico':'icon.png'), backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e20' : '#f4f3ef', webPreferences: { preload: path.join(__dirname, '..', 'preload', 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  hiddenWorkspaceIsDurable=showWelcomeAtStart;
  // Windows says a minimized window is not maximized, so what it was before it was minimized is remembered for window.json.
  const windowState=require('./window-state.cjs').trackMaximized(win);
  // maximize() also shows the window: a window kept hidden (behind Welcome) takes its saved state at its first show. A window
  // process started hidden for a test never maximizes (the hidden test runners count maximize() instead of calling it).
  if(startMaximized&&!require('./window-process.cjs').windowProcessHidden()){if(win.isVisible())win.maximize();else windowState.atFirstShow(()=>{if(!win.isDestroyed())win.maximize();});}
  win.on('show',()=>{hiddenWorkspaceIsDurable=false;});

  win.setAutoHideMenuBar(false);
  win.setMenuBarVisibility(true);

  const external=url=>{try{if(['https:','http:','mailto:'].includes(new URL(url).protocol))void shell.openExternal(url);}catch{}};
  // Windows supplies spelling results asynchronously with Chromium's context menu.
  win.webContents.on('context-menu',(event,{isEditable,misspelledWord,dictionarySuggestions,x,y})=>{
    if(!isEditable)return;
    event.preventDefault();
    win.webContents.send('editor-spelling',{word:misspelledWord,suggestions:dictionarySuggestions,x,y});
  });
  win.webContents.on('will-navigate',(event,url)=>{event.preventDefault();external(url);});
  let claimingPad=false;
  const padOwnerFile=process.env.NOTEMIND_PAD_OWNER||(process.env.NOTEMIND_DATA?path.join(projectHome,'pad-owner.json'):require('./app-state.cjs').padOwnerFile(app.getPath('userData')));
  const padOwnership=require('../pad/pad-ownership.cjs').createPadOwnership({file:padOwnerFile,onChange:owned=>padController?.setOwned(owned)});
  const claimPad=()=>{if(claimingPad||!padController?.state().available||!padController.state().enabled)return;claimingPad=true;padOwnership.claim().catch(error=>console.error('Pen display ownership:',error)).finally(()=>{claimingPad=false;});};
  padController=require('../pad/pad-controller.cjs').createPadController({screen,owner:win,enabled:padEnabled,owned:false,onFocus:claimPad,dark:()=>nativeTheme.shouldUseDarkColors,onFrame:data=>{if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.send('pad:frame',data);},onChange:state=>{if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed()){win.webContents.send('pad:state',state);if(state.available&&state.enabled&&!state.owned&&win.isFocused())claimPad();}}});
  padOwnership.start();win.on('focus',claimPad);win.once('closed',()=>padOwnership.stop());if(win.isFocused())claimPad();
  win.webContents.setWindowOpenHandler(details=>{const answer=padController.decision(details);if(answer.action==='allow')return answer;external(details.url);return {action:'deny'};});
  win.webContents.on('did-create-window',(child,details)=>{if(details.frameName==='notemind-pen-display')padController.attach(child);else child.close();});

  const {command,send,onScreen} = require('./menu-command.cjs').menuCommand({getWindow:()=>win,welcome,reveal:revealWorkspace});
  const paste = (_item, focused) => {
    if(focused?.webContents&&focused.webContents===padController.contents())command('pasteFromDrawingDisplay')();
    else if(!focused||focused===win)command('paste')();
    else focused.webContents.paste();
  };
  const selectAll = (_item, focused) => {
    if(!focused||focused===win)command('selectAll')();
    else focused.webContents.selectAll();
  };
  const textHistory=(id,method)=>(_item,focused)=>{
    if(!focused||focused===win||focused.webContents===padController.contents())command(id)();
    else focused.webContents[method]();
  };
  const formatMenu=require('./keys.cjs').menu(command);
  globalShortcut.register('CommandOrControl+Alt+N',()=>{if(win.isMinimized())win.restore();win.show();win.focus();win.webContents.send('menu:command','quickNote');});

  const recentFiles=[],recentProjects=[],recentSealed=new Set();
  // A recent item whose drive is away stays listed: say that, not that it is gone.
  const openRecent=async(file,open)=>{const {isAway,awayText}=require('./file-presence.cjs');if(await isAway(file))send('status:say',awayText(file));else await open(file);};
  // A password protected file has the lock of the sidebar (lock-menu-icon.cjs); refreshRecents learns which from sealed-files.cjs.
  const recentMenu=(list,open)=>{if(!list.length)return [{label:'No Recent Items',enabled:false}];const icons=require('./lock-menu-icon.cjs').recentIcons(list,file=>recentSealed.has(file),nativeImage);return [...list.map((file,i)=>({label:path.basename(file),sublabel:path.dirname(file),...icons[i],click:()=>open(file)})),{type:'separator'},{label:'Clear Menu',click:()=>projectService.recents.clear()}];};
  const commands=(items,prefix='')=>items.map(([id,label])=>({label,click:command(prefix+id)}));
  async function openLicense(file) {
    const error = await shell.openPath(file);
    if (error) notice('Could not open the license file: ' + error);
  }
  const licenseRoot = app.isPackaged
    ? (process.platform === 'darwin' ? process.resourcesPath : path.dirname(process.execPath))
    : path.join(app.getAppPath(), 'node_modules', 'electron', 'dist');
  const buildMenu=()=>Menu.setApplicationMenu(Menu.buildFromTemplate([

    ...(process.platform === 'darwin' ? [{role:'appMenu',submenu:[{role:'about'},{type:'separator'},{role:'services'},{type:'separator'},{role:'hide'},{role:'hideOthers'},{role:'unhide'},{type:'separator'},{id:'quit-notemind',label:'Quit NoteMind',accelerator:'Command+Q',click:requestWorkspaceQuit}]}] : []),

    {label:'File',submenu:[
      {label:'New Notepad',accelerator:'CmdOrCtrl+N',click:command('new')},
      {label:'Quick Note',accelerator:'CmdOrCtrl+Alt+N',click:command('quickNote')},
      {label:'Open…',accelerator:'CmdOrCtrl+O',click:command('open')},
      {label:'Open Recent',submenu:recentMenu(recentFiles,file=>openRecent(file,file=>send('file:open-request',file)))},
      {type:'separator'},
      {label:'Save',accelerator:'CmdOrCtrl+S',click:command('save')},
      {label:'Save As…',accelerator:'CmdOrCtrl+Shift+S',click:command('saveAs')},
      {label:'Notepad Password…',click:command('notePassword')},
      {id:'convert-note',label:'Convert to NoteMind Note…',visible:false,click:command('convertToNote')},
      {id:'delete-note',label:'Delete Notepad…',enabled:win.canDelete!==false,accelerator:'CmdOrCtrl+Backspace',click:command('deleteNote')},
      {type:'separator'},
      {label:'Import',submenu:[{label:'Markdown as Notepad…',click:command('importMarkdown')},{label:'Word or PDF…',click:command('importDocument')},{label:'Read Text from Image…',click:command('readImage')}]},
      {label:'Export',submenu:[{label:'Export as PDF…',accelerator:'CmdOrCtrl+Shift+E',click:command('exportPDF')},{label:'Word…',click:command('exportWord')},{label:'Drawing…',click:command('exportDrawing')}]},
      {label:'Read Images for Search',click:command('indexImages')},
      {label:'Run',submenu:[
        {label:'Run File',accelerator:'F5',click:command('run')},
        {label:'Stop',click:()=>{stopPython();require('./code-runner.cjs').stopCode();}},
        {label:'Code Environments…',click:command('pythonSetup')},
      ]},
      {type:'separator'},
      {label:'Close Tab',accelerator:'CmdOrCtrl+W',click:command('closeTab')},
      {label:'Close Window',click:()=>onScreen()?.close()},
    ]},

    {label:'Projects',submenu:[{label:'New Project…',accelerator:'CmdOrCtrl+Shift+N',click:command('projectNew')},{label:'Open Project…',click:command('projectOpen')},{label:'Open Recent',submenu:recentMenu(recentProjects,file=>openRecent(file,openProjectRequest).catch(projectOpenError))},{label:'Open Default Workspace',click:command('projectDefault')},
      ...documentProjects.map(project=>({label:project.label,sublabel:project.folder,click:()=>openProjectRequest(project.path).catch(projectOpenError)})),
      {type:'separator'},{label:'Save Project As…',click:command('projectSaveAs')},{label:'Rename Project…',click:command('projectRename')},{label:'Project Password…',click:command('projectPassword')},{label:'Open Project in New Window',click:command('workspaceWindow')},{type:'separator'},{label:'Add Folder…',accelerator:'CmdOrCtrl+Shift+A',click:command('chooseFolder')},{label:'Add Files…',click:command('projectAddFiles')}]},

    { label: 'Edit', submenu: [{label:'Undo',accelerator:'CmdOrCtrl+Z',click:textHistory('undoText','undo')}, {label:'Redo',accelerator:process.platform==='darwin'?'CmdOrCtrl+Shift+Z':'Ctrl+Y',click:textHistory('redoText','redo')},{label:'Undo File Action',click:command('undoFile')},{label:'Redo File Action',click:command('redoFile')}, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { label: 'Paste', accelerator: 'CmdOrCtrl+V', click: paste }, { label:'Select All',accelerator:'CmdOrCtrl+A',click:selectAll },{type:'separator'},{label:'Find in Notepad',accelerator:'CmdOrCtrl+F',click:command('findNote')},{label:'Find and Replace…',accelerator:process.platform==='darwin'?'Alt+Cmd+F':'Ctrl+H',click:command('findReplace')},{label:'Find Next',accelerator:'F3',click:command('findNext')},{label:'Find Previous',accelerator:'Shift+F3',click:command('findPrevious')},{label:'Use Selection for Find',accelerator:'CmdOrCtrl+E',click:command('findSelection')},{label:'Search Notepads',accelerator:'CmdOrCtrl+Shift+F',click:command('searchNotepads')}] },

    { label: 'Format', submenu: formatMenu },
    {label:'View',submenu:[
      {label:'Toggle Notepads Sidebar',click:command('sidebarToggle')},
      {label:'Rendered Page',click:command('visual')},
      {label:'Markdown Source',click:command('markdown')},
      {label:'Toggle Capture Pane',accelerator:'CmdOrCtrl+Shift+Y',click:command('paneToggle')},
      {label:'Capture',submenu:[
        {label:'Turn Input Off',click:command('inputOff')},
        {label:'Refresh Cameras',accelerator:'CmdOrCtrl+Alt+R',click:command('cameraRefresh')},
        {label:'Camera Aspect Ratio',submenu:commands([['free','Free'],['1.3333333333333333','4:3'],['1.7777777777777777','16:9'],['1','Square']],'cameraAspect:')},
      ]},
      {type:'separator'},
      {label:'Actual Size',accelerator:'CmdOrCtrl+0',click:command('zoomReset')},
      {label:'Zoom In',accelerator:'CmdOrCtrl+=',click:command('zoomIn')},
      {label:'Zoom Out',accelerator:'CmdOrCtrl+-',click:command('zoomOut')},
      {label:'Toggle Editor Pane',click:command('toggleEditor')},
    ]},

    {label:'Drawing',submenu:[
      ...commands([['undo','Undo Drawing'],['redo','Redo Drawing']],'pen:'),
      {type:'separator'},
      {label:'Sheets',submenu:commands([['nextSheet','Next Sheet'],['prevSheet','Previous Sheet']],'pen:')},
      {label:'Insert',submenu:commands([['sendWriting','Writing'],['sendPage','Picture']],'pen:')},
      {type:'separator'},
      {label:'Tablet Settings…',click:command('penSettings')},
    ]},

    {label:'Help',submenu:[{label:'Welcome to NoteMind',click:command('welcomeNote')},{label:'Welcome Screen',click:command('welcome')},{label:'Quick Reference',click:command('quickReference')},{label:'Keyboard Shortcuts',accelerator:'F1',click:command('shortcuts')},{type:'separator'},{label:'Check for Updates…',click:()=>{void updater.check({manual:true});}},{id:'automaticUpdates',label:'Check for Updates Automatically',type:'checkbox',checked:updater.isAutomatic(),click:item=>updater.setAutomatic(item.checked)},{type:'separator'},{label:'About NoteMind',click:()=>dialog.showMessageBox(win,{message:'NoteMind',detail:'A private Markdown and drawing workspace. Version '+app.getVersion()})},
      {label:'Licenses…',click:()=>{void openLicense(path.join(app.getAppPath(), 'THIRD-PARTY-NOTICES.txt'));}},
      {label:'Chromium Licenses…',click:()=>{void openLicense(path.join(licenseRoot, 'LICENSES.chromium.html'));}},
    ]},

    {label:'Window',submenu:[{label:'Minimize',click:()=>onScreen()?.minimize()},{label:'Zoom Window',click:()=>{const window=onScreen();if(window?.isMaximized())window.unmaximize();else window?.maximize();}},{type:'separator'},{label:'Move Tab Left',click:command('moveTabLeft')},{label:'Move Tab Right',click:command('moveTabRight')}]},

  ]));
  rebuildMenu=()=>{buildMenu();applyMarkdownMenu();};
  // Another NoteMind window may have changed the setting since this menu was built.
  app.on('browser-window-focus',()=>{const item=Menu.getApplicationMenu()?.getMenuItemById('automaticUpdates');if(item)item.checked=updater.isAutomatic();});
  buildMenu();applyMarkdownMenu();updater.start();setTimeout(()=>{void inputMonitoringCheck.check().catch(()=>{});},4000).unref();
  const refreshRecents=async()=>{const all=await projectService.recents.read(),{isSealed}=require('./sealed-files.cjs'),files=all.files.map(x=>x.path),projects=all.projects.map(x=>x.path),sealed=await Promise.all([...files,...projects].map(async file=>await isSealed(file)?file:null));recentFiles.splice(0,recentFiles.length,...files);recentProjects.splice(0,recentProjects.length,...projects);recentSealed.clear();for(const file of sealed)if(file)recentSealed.add(file);rebuildMenu();};
  projectService.recents.onChange(refreshRecents);protect.onChange?.(()=>void refreshRecents().catch(()=>{}));refreshRecents();

  // Off the start-up path: forget library records and recent entries whose file is gone or lives in a copy or bundle.
  setTimeout(()=>{void (async()=>{
    const open=file=>{try{return nmFiles.sessions().list().some(item=>item.file&&keyPath(item.file)===keyPath(file));}catch{return false;}};
    const marked=await notesStore.markSavedOver(),removed=await notesStore.pruneStale({keep:open}),recent=await projectService.recents.pruneMissing();
    if(removed.length||recent)logLine('library: dropped '+removed.length+' stale records and '+recent+' recent entries');
    if(marked||removed.length)for(const w of BrowserWindow.getAllWindows())if(!w.isDestroyed())w.webContents.send('library:changed');
  })().catch(error=>logLine('library cleanup failed: '+error.message)).then(()=>protect.sealLeft());},2500).unref?.();

  win.webContents.on('console-message', (...args) => logLine(`renderer: ${JSON.stringify(args.slice(1).map(value=>typeof value==='string'?startupLog.scrub(value):value))}`));

  win.webContents.on('render-process-gone', (_, details) => {
    logLine(`renderer stopped: ${JSON.stringify(details)}`);
    if (closeFlush.pending || quitting) { closeFlush.cancel(); if (!win.isDestroyed()) { win.confirmedClose = true; win.close(); } return; }
    if (details?.reason === 'clean-exit' || win.isDestroyed()) return;
    const now = Date.now();
    if (now - lastRendererReload < 15000) return; // a renderer that dies again at once is left for the user, never reloaded in a loop
    lastRendererReload = now; rendererRecovering = true; win.webContents.reload();
  });

  win.webContents.on('did-fail-load', (_, code, description) => logLine(`load failed: ${code} ${description}`));

  win.webContents.on('did-finish-load', () => { rendererRecovering = false; if (pendingDocuments.length) { win.show();win.focus();welcome.dispose();for(const file of pendingDocuments.splice(0))win.webContents.send('file:open-request', path.resolve(file)); } else if(guidePending){guidePending=false;win.show();win.focus();win.webContents.send('menu:command','welcomeNote');} else if(showWelcomeAtStart)welcome.show(); });

  win.on('closed',()=>{padController?.dispose();padController=null;void Promise.resolve(documentIO.dispose()).catch(error=>{if(error?.name!=='AbortError')console.error('Document cleanup failed during close:',error);});void Promise.resolve(pdfReferences.dispose()).catch(error=>{if(error?.name!=='AbortError')console.error('PDF cleanup failed during close:',error);});welcome.dispose();endWindowProcess();});
  // Section 7.4: working copies left by a crash (or a quit that could not finish) are offered once the window is up.
  // A project window starts visible; still hidden once loaded means its process was started hidden (window-process.cjs).
  if(process.env.NOTEMIND_WORKSPACE_STARTED&&!require('./window-process.cjs').windowProcessHidden())win.webContents.once('did-finish-load',()=>{if(!win.isDestroyed()&&!win.isVisible()&&!win.isMinimized())logLine('[window] project window loaded but is not visible');});
  win.webContents.once('did-finish-load',()=>{void nmFiles.recoverer().startup().catch(error=>console.error('Recovery:',error.message));});
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  pen = require('../generated/pen-bundle.cjs').startPenSubsystem({ app, screen, ipc: ipcMain, powerMonitor, window: () => win, e2e: false, env: process.env, platform: process.platform, penHelper: process.platform === 'darwin' ? path.join(__dirname, '..', 'helpers', 'wm-pen') : null, displayHelper: process.platform === 'darwin' ? path.join(__dirname, '..', 'helpers', 'wm-pen-display') : null, onDisplayStatus:status=>{const request=inputMonitoring.onStatus(status);if(request)void request.then(result=>{if(result.access==='granted')pen?.displayRetry?.();});}, displayTarget:()=>{if(!padController?.captureEligible()||!win||win.isDestroyed())return null;const {bounds,rotation}=padController.state();return bounds?{id:win.id,rotation,bounds}:null;}, log: line => console.log(line) });

  pen.attachWindow();

  win.on('close', event => {

    if (win.confirmedClose) {try{require('node:fs').writeFileSync(path.join(app.getPath('userData'),'window.json'),JSON.stringify({...win.getNormalBounds(),maximized:windowState.maximized()}));}catch{}stopPython();
      // Closing the last window goes back to the Welcome screen (to switch project); only Quit ends NoteMind.
      // Only the last window anywhere returns to Welcome. A project window (its own process, NOTEMIND_WORKSPACE_STARTED) or a main
      // window with other NoteMind windows still open simply closes; its process ends and endWindowProcess() hands Welcome on if needed.
      if(!endsWithWindow()){event.preventDefault();win.confirmedClose=false;hiddenWorkspaceIsDurable=true;win.hide();syncPresence();showWelcomeAtStart=true;win.webContents.reload();}
      return;}

    // A renderer that has crashed or been killed holds no unsaved state and can never answer the flush.
    if (!rendererAlive(win.webContents)) { win.confirmedClose = true; win.close(); event.preventDefault(); return; }
    event.preventDefault(); if (closeFlush.pending) return;

    // Every open draft is flushed before the window closes.

    const request=closeFlush.start(win.webContents);win.webContents.send('sheets:flush-request',request);

  });

});


// The Dock icon brings back the Welcome screen while the workspace window is hidden.
app.on('activate',()=>{if(!startingUp&&!openingFiles&&win&&!win.isDestroyed()&&!win.isVisible())welcome.show();});
app.on('window-all-closed', () => { globalShortcut.unregisterAll();pen?.dispose(); endWindowProcess(); });

// Markdown mode (docs/NM-FORMAT-v2.md §8.1): menu entries for NoteMind-only features are hidden while a standalone .md is active.
let markdownMenu=false,rebuildMenu=()=>{};
const MARKDOWN_HIDDEN_LABELS=new Set(['Highlight','Text Colour','Underline','Toggle Capture Pane','Capture','Drawing…']);
function applyMarkdownMenu(){
 const menu=Menu.getApplicationMenu();if(!menu)return;
 const walk=(items,top)=>{for(const item of items){
  if(item.id==='convert-note')item.visible=markdownMenu;
  else if(top&&item.label==='Drawing')item.visible=!markdownMenu;
  else if(!top&&MARKDOWN_HIDDEN_LABELS.has(item.label))item.visible=!markdownMenu;
  if(item.submenu)walk(item.submenu.items,false);}};
 walk(menu.items,true);
}
ipcMain.handle('document-mode',(event,on)=>{const window=BrowserWindow.fromWebContents(event.sender);if(!window||window!==win)return;if(markdownMenu!==!!on){markdownMenu=!!on;applyMarkdownMenu();}});
ipcMain.handle('markdown-companion',(event,file)=>{if(typeof file!=='string'||!path.isAbsolute(file)||!/\.(md|markdown)$/i.test(file))return false;return require('../archive/markdown-files.cjs').legacyCompanion(file);});
// Convert to NoteMind note: a new .nm beside the .md, written by the version 2 writer; the .md and its folder stay as they are.
ipcMain.handle('convert-markdown',(event,file)=>fileOperationRequests.run(async()=>{
 if(typeof file!=='string'||!path.isAbsolute(file)||!/\.(md|markdown)$/i.test(file))throw Error('Choose a saved Markdown file.');
 const suggested=path.join(path.dirname(file),path.basename(file,path.extname(file))+'.nm'),picked=await dialog.showSaveDialog(win,{title:'Convert to NoteMind Note',defaultPath:suggested,filters:[{name:'NoteMind note',extensions:['nm']}]});
 if(picked.canceled||!picked.filePath)return null;
 const target=physicalPath(/\.nm$/i.test(picked.filePath)?picked.filePath:picked.filePath+'.nm');
 if(require('node:fs').existsSync(target))throw Error('A file named '+path.basename(target)+' already exists. Choose another name.');
 const doc=await takeMarkdown(file,'Convert',path.dirname(target));if(!doc)return null;
 await require('../archive/nm-seal.cjs').vacate(target);
 await require('../archive/nm-document.cjs').write(doc,target,{workRoot:require('../archive/nm-document.cjs').defaultWorkRoot()});
 return target;
}));
// A .md as a Notepad with every local file it links to. Those that cannot be taken in are named before anything is written; null is Cancel.
async function takeMarkdown(file,action,dir=null){
 const files=require('../archive/markdown-files.cjs'),left=[],doc=await files.noteFromMarkdown(file,{left,dir});
 if(left.length&&(await dialog.showMessageBox(win,files.leftQuestion(left,file,action))).response!==0)return null;
 return doc;
}
// Import › Markdown as Notepad: an unsaved Notepad of its own, read as Convert reads it. Resolves to its id.
ipcMain.handle('import-markdown',()=>fileOperationRequests.run(async()=>{
 const picked=await dialog.showOpenDialog(win,{title:'Import Markdown as Notepad',properties:['openFile'],filters:[{name:'Markdown',extensions:['md','markdown']}]});if(picked.canceled||!picked.filePaths[0])return null;
 const doc=await takeMarkdown(picked.filePaths[0],'Import');if(!doc)return null;
 const {path:_path,created:_created,revision:_revision,recoveryId:_recovery,...rest}=doc,id=require('node:crypto').randomUUID();
 await notesStore.draft({...rest,id,path:null,title:undefined,dirty:true});notesIPC.send();return id;
}));
ipcMain.handle('dirty', (event,value,canDelete) => {const window=BrowserWindow.fromWebContents(event.sender);if(!window)return;window.isDirty=value;if(typeof canDelete==='boolean'){window.canDelete=canDelete;if(window===win){const item=Menu.getApplicationMenu()?.getMenuItemById('delete-note');if(item)item.enabled=canDelete;}}});

const MISSING_FILE_REVISION='missing-file';
async function checkExternalFile(file,expected,ignoredRevision,parent){
 if(require('../archive/nm-project.cjs').parseNotePath(file))return {action:'same',revision:expected||null};   // a note inside a project is judged by the project's working copy
 if(typeof file!=='string'||!path.isAbsolute(file)||!/[.](nm|wm|md|markdown|txt|py|c|h|cc|cpp|cxx|hpp|hh|rs)$/i.test(file))throw Error('Choose a saved Notepad to check.');
 await settleDocumentWrites(file);
 const current=await require('./file-revision-cache.cjs').shared.current(file,expected);
 if(!current.changed)return {action:'same',revision:current.revision};
 if(current.revision===null&&ignoredRevision===MISSING_FILE_REVISION)return {action:'keep',revision:MISSING_FILE_REVISION,ignored:true};
 if(ignoredRevision&&current.revision===ignoredRevision)return {action:'keep',revision:current.revision,ignored:true};
 const missing=current.revision===null;
 // No draft and no earlier versions are kept of a file with a password (NotesStore), so nothing would hold the changes made here.
 const sealed=require('../archive/nm-seal.cjs').isProtected(file)||missing&&typeof notesStore!=='undefined'&&!!notesStore.keptSealed?.({path:file,sealed:true}),versionless=!missing&&sealed;
 let deletedItem=null;
 if(missing&&typeof notesStore!=='undefined'){try{const key=keyPath(file);deletedItem=(await notesStore.deleted()).find(item=>item.kind!=='draft'&&item.path&&(keyPath(item.path)===key||key.startsWith(keyPath(item.path).replace(/[\\/]+$/,'')+'/')||key.startsWith(keyPath(item.path).replace(/[\\/]+$/,'')+path.sep)))||null;}catch{}}
 if(deletedItem){
  const asked={type:'warning',title:'Notepad Deleted',message:'This Notepad is in Recently Deleted.',detail:'Restore it, keep your current text '+(sealed?'in this tab until you Save As to a new file':'as an unsaved draft you can Save As to a new file')+', or close this tab.',buttons:['Restore',sealed?'Keep This Version':'Keep as Draft','Close Tab'],defaultId:0,cancelId:1,noLink:true};
  const host=parent&&!parent.isDestroyed?.()?parent:null,picked=host?await dialog.showMessageBox(host,asked):await dialog.showMessageBox(asked);
  if(picked.response===0){await notesStore.restoreDeleted(deletedItem.id);try{notesIPC?.send();}catch{}return {action:'restored',revision:null};}
  if(picked.response!==2&&sealed)return {action:'keep',revision:MISSING_FILE_REVISION};
  return {action:picked.response===2?'close':'detach',revision:null};
 }
 const options={type:'warning',title:'File Changed Outside NoteMind',
  message:missing?'This file is no longer available at this location.':'This file changed outside NoteMind.',
  detail:missing?(sealed?'NoteMind keeps no draft of a file with a password, so your text is only in this tab. Use Save As to give it a new home.':'Your draft is safe. Use Save As to give it a new home, or keep it as an unsaved draft.')+' Saving to the old location stays blocked until you choose Save As.':'Reload the newer file? '+(versionless?'Changes made here that are not in it are lost, because NoteMind keeps no earlier versions of a file with a password.':'Reloading saves a snapshot of your current draft first.')+' If you keep editing this version, saving over the newer file is blocked; use Save As to keep both.',
  buttons:[missing?'Save As…':'Reload from Disk',missing&&!sealed?'Keep This Draft':'Keep This Version'],defaultId:versionless?1:0,cancelId:1,noLink:true};
 const window=parent&&!parent.isDestroyed?.()?parent:null;
 const choice=window?await dialog.showMessageBox(window,options):await dialog.showMessageBox(options);
 if(choice.response===0)return {action:missing?'saveas':'reload',revision:missing?MISSING_FILE_REVISION:current.revision};
 return {action:'keep',revision:missing?MISSING_FILE_REVISION:current.revision};
}

async function openPath(file, recover = true, library = false) {
  let inProject=require('../archive/nm-project.cjs').parseNotePath(file);if(inProject){const at=await require('./protect.cjs').idle(inProject.file);if(at!==inProject.file)inProject={...inProject,file:at};}
  if(inProject)await require('./protect.cjs').open(inProject.file);if(inProject)return require('./project-note.cjs').openNote(inProject,{notesStore,nmFiles:require('../archive/nm-open-files.cjs'),recover:recover&&!library});   // a note of a container project (section 8.2)
  try{file=await fs.realpath(file);}catch(error){if(error.code!=='ENOENT')throw error;file=path.resolve(file);}
  const ext = path.extname(file).toLowerCase();
  if(ext==='.nm'||ext==='.wm'){await require('./protect.cjs').idle(file);await require('./protect.cjs').open(file);}
  let recoveryToReload=null;
  if(recover&&['.nm','.wm','.md','.markdown','.txt','.py','.c','.h','.cc','.cpp','.cxx','.hpp','.hh','.rs'].includes(ext)){
    const known=await notesStore.at(file);
    if(known){
      // A recovery copy that is there but cannot be read right now may hold unsaved text, which opening the file would write over.
      let kept;for(let attempt=0;;attempt++)try{kept=await notesStore.loadDraft(known.id);break;}catch(error){if(!/^(EBUSY|EPERM|EACCES|EMFILE|ENFILE)$/.test(error?.code||''))break;if(attempt>1)throw error;await new Promise(resolve=>setTimeout(resolve,200));}
      if(kept?.dirty&&kept.path&&keyPath(kept.path)===keyPath(file)){
        const decision=await checkExternalFile(file,kept.revision,null,win);
        if(decision.action!=='reload'){
          kept.externalCheckHandled=true;kept.externalRevisionKept=decision.revision;
          return kept;
        }
        await notesStore.version(kept,'Before reloading newer file');
        recoveryToReload=kept;
      }
    }
  }


  if(ext==='.nmpr'||ext==='.wmpr')return {workspace:await projectService.open(file)};
  if(['.docx','.pdf','.png','.jpg','.jpeg','.webp','.gif','.bmp','.svg','.avif'].includes(ext))return {preview:{path:file,name:path.basename(file)}};
  if (!['.nm', '.wm', '.md', '.markdown', '.txt', '.py', '.c', '.h', '.cc', '.cpp', '.cxx', '.hpp', '.hh', '.rs'].includes(ext)) throw Error('Unsupported file type.');

  if(['.nm','.wm'].includes(ext)&&await require('../archive/nm-document.cjs').kind(file)==='v2'){
    // The library only reads a file. It takes no working copy, and never ends the one an open tab has: the newest words may be there alone.
    if(library){
      if(require('../archive/nm-open-files.cjs').sessions().get(file)?.hasUnpacked)throw Error('This Notepad has changes that are not in its file yet.');
      const {id,created,text,meta,assets}=await require('../archive/nm-document.cjs').read(file,{assets:'inline'});
      return notesStore.register({path:file,id,created,text,meta,assets});
    }
    // Section 7.4: whatever an earlier run left behind for this file is settled first. Section 7.1: only manifest.json and
    // document.md are unpacked; pictures and attachments are read from the .nm and handed over as raw descriptors.
    await require('../archive/nm-open-files.cjs').recoverer().beforeOpen(file);
    const codec=require('../archive/archive-codec.cjs'),scoped=typeof codec.hasRawAssetScope==='function'&&codec.hasRawAssetScope();
    const adopt=scoped?async({bytes,describe})=>bytes>0?describe():'':null;   // listed, not read: bytes come from the file when something needs them (lazy-assets.cjs)
    const {doc:parsed,revision}=await require('../archive/nm-open-files.cjs').sessions().openDocument(file,{fresh:!recover,adopt});
    const fileStamp=await require('./file-stamp.cjs').readFileStamp(file);
    const opened=await notesStore.register({path:file,text:parsed.text,assets:parsed.assets,id:parsed.id,meta:parsed.meta,created:parsed.created,revision});
    if(fileStamp)require('./file-revision-cache.cjs').shared.remember(file,revision,fileStamp);opened.externalRevisionChecked=revision;
    if(recoveryToReload){const clean=await notesStore.draft({...opened,dirty:false,visual:recoveryToReload.visual});opened.recoveryId=clean.recoveryId;opened.visual=recoveryToReload.visual;opened.externalRevisionReloaded=true;}
    return opened;
  }
  if(['.nm','.wm'].includes(ext)){
    const stamps=require('./file-stamp.cjs'),before=await stamps.readFileStamp(file);
    // A plain version 1 notepad opens like a version 2 one: text now, pictures listed and read from the file when shown.
    if(require('../archive/archive-codec.cjs').hasRawAssetScope?.()){
      const lazy=await require('../archive/nm-v1-lazy.cjs').openLazy(file,{sizes:require('./picture-sizes.cjs').shared()});
      if(lazy){
        const after=await stamps.readFileStamp(file);if(!stamps.sameFileStamp(before,after))throw Error('The file changed while it was being opened. Open it again to load the newer version.');
        const parsed=lazy.doc,opened=await notesStore.register({path:file,text:parsed.text,assets:parsed.assets,id:parsed.id,title:parsed.title,meta:parsed.meta,created:parsed.created,revision:lazy.revision});
        require('./file-revision-cache.cjs').shared.remember(file,lazy.revision,after);
        opened.externalRevisionChecked=lazy.revision;
        if(recoveryToReload){const clean=await notesStore.draft({...opened,dirty:false,visual:recoveryToReload.visual});opened.recoveryId=clean.recoveryId;opened.visual=recoveryToReload.visual;opened.externalRevisionReloaded=true;}
        return opened;
      }
    }
    const codec=require('../archive/archive-codec.cjs'),inspected=await codec.inspectFile(file,{files:false}),parsed=inspected.doc,issued=new Set(inspected.issuedRawTokens||[]),release=async()=>{if(codec.hasRawAssetScope?.()){const descriptors=[...new Map(Object.values(parsed.assets).filter(value=>issued.has(value?.rawAssetToken)).map(value=>[value.rawAssetToken,value])).values()];if(descriptors.length)await codec.releaseScopedRawAssets(descriptors);}};
    try{
      if(inspected.hasWorkspace){await release();return{workspace:await projectService.open(file)}}
      const after=await stamps.readFileStamp(file);if(!stamps.sameFileStamp(before,after))throw Error('The file changed while it was being opened. Open it again to load the newer version.');
      // A version 1 notepad's revision is its stamp (nm-revision.cjs), whichever reader opened it.
      const stamped=await require('../archive/nm-revision.cjs').nmRevision(file).catch(()=>null);if(stamped?.version===1)inspected.revision=stamped.sha256;
      const opened=await notesStore.register({path:file,text:parsed.text,assets:parsed.assets,id:parsed.id,title:parsed.title,meta:parsed.meta,created:parsed.created,revision:inspected.revision});
      require('./file-revision-cache.cjs').shared.remember(file,inspected.revision?.sha256??inspected.revision,after);
      opened.externalRevisionChecked=inspected.revision;
      if(recoveryToReload){
        const clean=await notesStore.draft({...opened,dirty:false,visual:recoveryToReload.visual});
        opened.recoveryId=clean.recoveryId;opened.visual=recoveryToReload.visual;opened.externalRevisionReloaded=true;
      }
      return opened;
    }catch(error){await release().catch(()=>{});throw error;}
  }
  const stamps=require('./file-stamp.cjs'),before=await stamps.readFileStamp(file);
  const bytes=await require('./read-limited.cjs').readLimited(file,200*1024*1024,'Open Notepads up to 200 MB.');
  const after=await stamps.readFileStamp(file);if(!stamps.sameFileStamp(before,after))throw Error('The file changed while it was being opened. Open it again to load the newer version.');
  const decoded=require('./read-limited.cjs').decodeUtf8(bytes),revision=digest(bytes),opened=ext==='.md'||ext==='.markdown'
    ?await notesStore.register({...await require('../archive/markdown-files.cjs').readMode(file,decoded.text),revision})
    :await notesStore.register({path:file,text:decoded.text,assets:{},revision});
  // Not UTF-8: shown with replacement characters; saveDocument refuses to write it back (only Save As to a new file).
  if(!decoded.exact){const host=win&&!win.isDestroyed()?win:null,box={type:'warning',title:'Not UTF-8 Text',message:require('./read-limited.cjs').notUtf8Message(file),buttons:['OK'],noLink:true};void (host?dialog.showMessageBox(host,box):dialog.showMessageBox(box)).catch(()=>{});}
  require('./file-revision-cache.cjs').shared.remember(file,revision,after);
  opened.externalRevisionChecked=revision;
  if(recoveryToReload){
    const clean=await notesStore.draft({...opened,dirty:false,visual:recoveryToReload.visual});
    opened.recoveryId=clean.recoveryId;opened.visual=recoveryToReload.visual;opened.externalRevisionReloaded=true;
  }
  return opened;

}

ipcMain.handle('open', async event => {

  const result = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Documents', extensions: ['nm','wm', 'md', 'markdown', 'txt', 'py','c','h','cc','cpp','cxx','hpp','hh','rs','docx','pdf','png','jpg','jpeg','webp','gif','bmp','svg','avif'] }] });

  if (result.canceled) return null;
  return notesIPC.scope(event,async()=>{const opened=await openPath(result.filePaths[0]);if(opened&&!opened.workspace)await projectService.recents.remember(result.filePaths[0],'file').catch(()=>{});return opened;});

});

ipcMain.handle('open-path', async(event, file) => notesIPC.scope(event,()=>openPath(file)));
// Display copies of pictures kept between sessions (picture-cache.cjs); notes are never written.
require('./picture-cache.cjs').registerPictureCache(ipcMain,require('./app-state.cjs').workFolder(app.getPath('userData'),'Picture Cache'));
ipcMain.handle('open-path-fresh',async(event,file)=>notesIPC.scope(event,()=>openPath(file,false)));
ipcMain.handle('open-file-change-check',async(event,file,expected,ignoredRevision)=>{
 const parent=BrowserWindow.fromWebContents(event.sender);
 if(!parent||parent.isDestroyed())throw Error('The Notepad window is closed.');
 return checkExternalFile(file,expected,ignoredRevision,parent);
});

ipcMain.handle('choose-folder', async () => { const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] }); return result.canceled ? null : physicalPath(result.filePaths[0]); });   // a linked folder is listed by its real path, as its notes' tabs and records are

ipcMain.handle('list-folder', async (_, folder, tree) => {
  if(virtualNote(folder))return [];
  if(tree){
    try{return (await require('./project-folder.cjs').directoryTree(folder)).sections;}
    catch(error){return [[folder,[{type:'unavailable',code:error.code}]]];}
  }
  // A folder that is gone or unreadable answers with one marker row instead of an error: the sidebar dims the folder and says so once.
  let entries;try{entries = await fs.readdir(folder, { withFileTypes: true });}catch(error){if(['ENOENT','ENOTDIR','EACCES','EPERM'].includes(error.code))return [{type:'unavailable',code:error.code,name:path.basename(folder),path:folder}];throw error;}

  return require('./project-folder.cjs').visibleEntries(folder, entries);

});

ipcMain.handle('search-folder', async (_, folder, query, skip = []) => {

  if(virtualNote(folder))return [];

  if (typeof query !== 'string' || !query.trim()) return [];

  const needle = query.trim().toLocaleLowerCase(), pending = [folder], results = [], excluded = new Set(skip); let seen = 0;

  while (pending.length && seen < 5000 && results.length < 100) {

    const directory = pending.pop(); let entries; try { entries = await fs.readdir(directory, { withFileTypes: true }); } catch { continue; }

    for (const entry of entries) {

      if (entry.name.startsWith('.') || require('./app-state.cjs').strayTemp(entry.name) || (entry.isDirectory() && require('./app-state.cjs').hiddenFolder(directory,entry.name))) continue;

      const file = path.join(directory, entry.name);

      if (entry.isDirectory()) { if (!excluded.has(file)) pending.push(file); continue; }

      if (!entry.isFile() || !/\.(nm|wm|md|markdown|txt|py|c|h|cc|cpp|cxx|hpp|hh|rs|docx|pdf|png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(entry.name)) continue;

      if (++seen > 5000) break;

      // A file is found by its name (its ending counts only when the query has one) as well as by its text.
      let excerpt = (needle.includes('.') ? entry.name : path.basename(entry.name, path.extname(entry.name))).toLocaleLowerCase().includes(needle) ? '' : null;

      // The bytes of a PDF, Word file or picture are not words, and a protected Notepad locked in place shows nothing of its text until its password is given again.
      if (!/\.(docx|pdf|png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(entry.name) && !protect.isAway(file)) try {

        const stat = await fs.stat(file);

        const raw = stat.size > 10 * 1024 * 1024 ? null : /\.(nm|wm)$/i.test(file) ? await require('../archive/nm-document.cjs').documentText(file) : (await fs.readFile(file)).toString('utf8'); const text = raw != null && /\.(nm|wm)$/i.test(file) ? require('../archive/markdown-metadata.cjs').body(raw) : raw;

        const lower = value => value.toLocaleLowerCase(), { text: shown, at: index } = text == null ? { at: -1 } : /\.(nm|wm|md|markdown)$/i.test(file) ? require('../renderer/notes-title.js').findText(text, needle, { lower }) : { text, at: lower(text).indexOf(needle) };

        if (index >= 0) excerpt = shown.slice(Math.max(0, index - 70), Math.min(shown.length, index + needle.length + 90)).replace(/\s+/g, ' ').trim();

      } catch { /* A single unreadable or invalid file does not stop search. */ }

      if (excerpt === null) continue;

      results.push({ path: file, name: entry.name, excerpt }); if (results.length >= 100) break;

    }

  }

  return results;

});

const withSheetForeground=handler=>(event,...args)=>{notesIPC.activity(event.sender);return notesIPC.foreground(()=>handler(event,...args));},sheetForegroundIPC={handle:(channel,handler)=>ipcMain.handle(channel,withSheetForeground(handler))};
ipcMain.handle('load-sheets',withSheetForeground( async () => {await sheetWrite;return sheetPersistence().load();}));
ipcMain.handle('list-sheets',withSheetForeground(async event=>{if(event.sender.isDestroyed())throw Error('Drawing recovery window closed.');await sheetWrite;const result=await sheetPersistence().listPages();if(event.sender.isDestroyed())throw Error('Drawing recovery window closed.');return result;}));
ipcMain.handle('load-sheet-page',withSheetForeground(async(event,pageId,options)=>{if(event.sender.isDestroyed())throw Error('Drawing recovery window closed.');if(typeof pageId!=='string'||!/^[a-f0-9-]{36}$/i.test(pageId))throw Error('Invalid drawing page identity.');return sheetReads.run(event.sender,options?.requestId,'sheet',async({signal,id,check})=>{await sheetWrite;check();const state=await sheetPersistence().loadPage(pageId,{signal});try{check();return options?.chunks?sheetLoads.beginFor(event.sender,state,{scope:'page:'+pageId,maxBytes:256*1024*1024,requestId:options?.requestId??null,requestScope:'sheet',consume:true}):state;}catch(error){sheetLoads.discardState(state);throw error;}});}));
ipcMain.handle('load-sheet-state',withSheetForeground(async(event,options)=>sheetReads.run(event.sender,options?.requestId,'sheet',async({signal,id,check})=>{await sheetWrite;check();const state=await sheetPersistence().loadStateCompact({signal});try{check();return options?.chunks?sheetLoads.beginFor(event.sender,state,{maxBytes:256*1024*1024,requestId:options?.requestId??null,requestScope:'sheet',consume:true}):state;}catch(error){sheetLoads.discardState(state);throw error;}})));
ipcMain.handle('cancel-sheet-page-load',(event,requestId)=>sheetReads.cancel(event.sender,requestId,'sheet'));
ipcMain.handle('load-sheet-chunk',withSheetForeground((event,session,key,offset,options)=>sheetLoads.read(event.sender.id,session,key,offset,options)));
ipcMain.handle('ack-sheet-chunk',withSheetForeground((event,session,token)=>sheetLoads.ack(event.sender.id,session,token)));
ipcMain.handle('finish-sheet-load',withSheetForeground((event,session)=>sheetLoads.release(event.sender.id,session)));
ipcMain.handle('save-sheets',withSheetForeground( async (_,data) => {const pending=sheetPersistence().save(data);sheetWrite=pending.catch(()=>{});await pending;}));
const sheetUploads=require('../ink/sheet-delta-ipc.cjs').registerSheetDeltaUploadHandlers(sheetForegroundIPC,{service:()=>sheetPersistence(),onWrite:pending=>{sheetWrite=pending.catch(()=>{});}});
ipcMain.handle('save-sheets-delta',withSheetForeground( async (_,delta) => {const pending=sheetPersistence().saveDelta(delta);sheetWrite=pending.catch(()=>{});return pending;}));

const cameraUploads=require('../ink/sheet-delta-ipc.cjs').registerSheetDeltaUploadHandlers(sheetForegroundIPC,{prefix:'camera-delta',service:()=>cameraPersistence(),onWrite:pending=>{cameraWrite=pending.catch(()=>{});}});

ipcMain.handle('list-camera-pages',withSheetForeground(async event=>{if(event.sender.isDestroyed())throw Error('Camera recovery window closed.');await cameraWrite;const state=await cameraPersistence().listPages();if(event.sender.isDestroyed())throw Error('Camera recovery window closed.');return state;}));
ipcMain.handle('load-camera-page',withSheetForeground(async(event,pageId,options)=>{if(event.sender.isDestroyed())throw Error('Camera recovery window closed.');if(typeof pageId!=='string'||!/^[a-f0-9-]{36}$/i.test(pageId))throw Error('Invalid camera page identity.');return sheetReads.run(event.sender,options?.requestId,'camera',async({signal,id,check})=>{await cameraWrite;check();const state=await cameraPersistence().loadPage(pageId,{signal});try{check();return options?.chunks?sheetLoads.beginFor(event.sender,state,{scope:'camera-page:'+pageId,maxBytes:256*1024*1024,requestId:options?.requestId??null,requestScope:'camera',consume:true}):state;}catch(error){sheetLoads.discardState(state);throw error;}});}));
ipcMain.handle('cancel-camera-page-load',(event,requestId)=>sheetReads.cancel(event.sender,requestId,'camera'));
ipcMain.handle('save-camera-pages-delta',withSheetForeground(async(_,delta)=>{const pending=cameraPersistence().saveDelta(delta);cameraWrite=pending.catch(()=>{});return pending;}));
// Legacy callers still use the worker and guarded index; user data is never JSON-parsed or rewritten on main.
ipcMain.handle('load-camera-pages',withSheetForeground(async()=>{await cameraWrite;const sheets=await cameraPersistence().load();return sheets?.map(require('../camera/camera-schema.cjs').cameraPage)||null;}));
ipcMain.handle('save-camera-pages',withSheetForeground(async(_,data)=>{if(!Array.isArray(data)||!data.length)throw Error('Invalid camera page data.');const {cameraMetadata}=require('../camera/camera-schema.cjs'),sheets=data.map(page=>({...cameraMetadata(page),strokes:page.strokes,backdrop:page.picture})),pending=cameraPersistence().save(sheets);cameraWrite=pending.catch(()=>{});return pending;}));

ipcMain.on('sheets:flush-progress',(event,packet)=>closeFlush.progress(event.sender,packet?.requestId,packet?.sequence));
ipcMain.on('sheets:flush-done',(event,packet)=>{if(!closeFlush.complete(event.sender,packet?.requestId))return;if(packet.error){sheetSaveFailed(String(packet.error).slice(0,8192));return;}win.confirmedClose=true;win.close();});

// A note of a container project is addressed by a virtual path that names no file: file operations never see one.
const virtualNote=file=>typeof file==='string'&&!!require('../archive/nm-project.cjs').parseNotePath(file);
const refuseNote=(file,remedy)=>{if(virtualNote(file))throw Error('This note belongs to a project. '+remedy);};
const validName = name => typeof name === 'string' && name.trim() === name && name.length > 0 && name !== '.' && name !== '..' && !/[\\/:*?"<>|\u0000-\u001f]/.test(name);
// A name for a new or renamed file or folder. NoteMind can make one that ends in a dot or is a device name of Windows, but Explorer and other
// programs there could not open it.
const checkName=(name,message)=>{
 if(!validName(name))throw Error(message);
 if(process.platform!=='win32')return;
 if(name.endsWith('.'))throw Error('Windows cannot open a name that ends in a dot. Choose another name.');
 if(/^(con|conin\$|conout\$|prn|aux|nul|(com|lpt)[1-9¹²³]) *(\.|$)/i.test(name))throw Error('Windows keeps the name "'+name.split('.')[0].trim()+'" for itself. Choose another name.');
};

ipcMain.handle('create-folder', (_, parent, name) => fileOperationRequests.run(async()=>{ checkName(name,'Choose a valid folder name.'); const target = path.join(parent, name); return fileActions.create(target); }));

const projectContainsPath=(file,folder)=>{
 const relative=path.relative(keyPath(folder),keyPath(file));
 return relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
};
const projectFilesAndFolders=project=>({folders:project.folders,files:project.files||[],excluded:project.excluded||[]});
const defaultProjectFolder=()=>require('./project-folder.cjs').defaultFolder({env:process.env,documents:app.getPath('documents'),projectHome});
// The document tree supplies the project list even on a machine with an empty registry and no recent files.
let documentProjects=[],listingRun=0;
async function readDocumentProjects(){
 const projectFolder=require('./project-folder.cjs'),folder=defaultProjectFolder(),run=++listingRun;
 if(!projectFolder.adoptable({folder,projectHome,userData:app.getPath('userData')}))return null;
 const found=await projectFolder.listing(folder);
 if(run===listingRun&&JSON.stringify(found.projects||[])!==JSON.stringify(documentProjects)){
  documentProjects=found.projects||[];
  rebuildMenu();
  welcome.projectsChanged();
 }
 return found;
}
ipcMain.handle('default-project-folder',readDocumentProjects);
async function projectContentFolder(project){
 if(project.readOnly)throw Error('This project uses a newer format and is read only.');
 // The Default Workspace's own file lives in userData; its notes live in its folder, spelled as adoption spells it.
 if(project.id==='default'){const folder=defaultProjectFolder();await fs.mkdir(folder,{recursive:true});return require('./path-key.cjs').physicalPath(folder);}
 if(project.file)return path.dirname(project.file);
 throw Error('Open the project before adding files to it.');
}
ipcMain.handle('create-project-section',(_,projectId,name)=>fileOperationRequests.run(async()=>{
 checkName(name,'Choose a valid folder name.');
 const project=(await projectService.registry.list()).find(item=>item.id===projectId);
 if(!project)throw Error('Open the project before adding a section to it.');
 return fileActions.create(path.join(await projectContentFolder(project),name),projectFilesAndFolders(project));
}));
ipcMain.handle('copy-project-notepad',(_,source,fromId,toId,folder)=>fileOperationRequests.run(async()=>{
 if(typeof source!=='string'||!path.isAbsolute(source)||!/\.nm$/i.test(source)||fromId===toId)throw Error('Choose a NoteMind file from another project.');
 const projects=await projectService.registry.list(),from=projects.find(item=>item.id===fromId),to=projects.find(item=>item.id===toId);
 const contains=(project,file)=>project.folders.some(root=>projectContainsPath(file,root))&&!(project.excluded||[]).some(root=>projectContainsPath(file,root));
 if(!from||!to||!contains(from,source)&&!(from.files||[]).some(file=>keyPath(file)===keyPath(source)))throw Error('The original Notepad no longer belongs to that project.');
 if(folder&&(typeof folder!=='string'||!path.isAbsolute(folder)||!contains(to,folder)))throw Error('The destination folder no longer belongs to this project.');
 const destination=folder||await projectContentFolder(to);
 await require('./protect.cjs').open(source);   // a protected note is copied with its password, which is asked for first
 await settleDocumentWrites(source);
 await nmFiles.sessions().get(source)?.pack({reason:'save',interactive:false});   // the copy holds the unpacked edits too
 const target=await fileActions.copyNotepad(source,destination,folder?null:projectFilesAndFolders(to));
 notesIPC.send();
 return target;
}));

ipcMain.handle('rename-entry', (_, source, name) => fileOperationRequests.run(async()=>{
 refuseNote(source,'Rename it in the project list.');
 checkName(name,'Choose a valid name.');
 const target = path.join(path.dirname(source), name);
 if (source === target) return target;
 // A case-only change names the same file: it is renamed through a temporary name instead of being refused as "already exists".
 const sameFile=path.basename(source).toLowerCase()===name.toLowerCase()&&await fileActions.sameEntry(source,target);
 if(!sameFile){try { await fs.access(target); throw Error('An item with that name already exists.'); } catch (error) { if (error.code !== 'ENOENT') throw error; }}
 await settleDocumentWrites(source);
 const settled=await nmFiles.settleOpenCopies(source,{reopen:true});   // the file holds everything typed, and no working copy stays at the old path
 try{await fileActions.rename(source,target);}catch(error){await nmFiles.reopenMoved(settled,source,source);throw error;}
 await notesStore.rename(source,target);await projectService.recents.moved(source,target).catch(()=>{});
 await nmFiles.reopenMoved(settled,source,target);
 notesIPC.send();return target;
}));

ipcMain.handle('duplicate-entry', (_, source) => fileOperationRequests.run(async()=>{
 refuseNote(source,'Duplicate it from the project list.');
 if(/\.(nm|wm)$/i.test(source))await require('./protect.cjs').open(source);   // asked for its password first (docs/NM-FORMAT-v2.md 11.2)
 await settleDocumentWrites(source);
 await require('../archive/nm-open-files.cjs').packOpenCopies(source);   // the unpacked edits of an open note or project, or of those in a folder, go into the files the copy is made from
 const ext=path.extname(source),stem=path.basename(source,ext);
 for(let i=1;i<10000;i++){
  const target=path.join(path.dirname(source),`${stem} copy${i===1?'':` ${i}`}${ext}`);
  if(await fileActions.recoverable(target))continue;
  try{const copied=await fileActions.duplicate(source,target);notesIPC.send();return copied;}
  catch(error){if(error.code!=='EEXIST')throw error;}
 }
 throw Error('Could not find an available name.');
}));

ipcMain.handle('move-entry', (_, source, folder) => fileOperationRequests.run(async()=>{
 refuseNote(source,'Move it in the project list.');refuseNote(folder,'Choose a folder on disk.');
 const src = path.resolve(source), dir = path.resolve(folder), target = path.join(dir, path.basename(src)); const key = p => process.platform === 'win32' ? p.toLowerCase() : p;
 if (key(src) === key(target)) return src;
 const stat = await fs.lstat(src); if (stat.isDirectory() && (key(dir) === key(src) || key(dir).startsWith(key(src) + path.sep))) throw Error('A folder cannot be moved inside itself.');
 try { await fs.access(target); throw Error('An item with that name already exists.'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
 await settleDocumentWrites(src);
 const settled=await nmFiles.settleOpenCopies(src,{reopen:true});
 try{await fileActions.rename(src,target);}catch(error){await nmFiles.reopenMoved(settled,src,src);throw error;}
 await notesStore.rename(src,target);await projectService.recents.moved(src,target).catch(()=>{});
 await nmFiles.reopenMoved(settled,src,target);
 notesIPC.send();return target;
}));

// A file that vanished before the click is already trashed as far as the user is concerned: its library record goes, nothing errors.
const goneFile=async source=>{try{await fs.lstat(source);return false;}catch(error){return error.code==='ENOENT'||error.code==='ENOTDIR';}};
ipcMain.handle('trash-entry', (_, source) => fileOperationRequests.run(async()=>{
 refuseNote(source,'Delete it from the project list.');
 // Already gone: nothing to save into; a working copy whose file is missing is left for recovery, never raised.
 const gone=async()=>{await nmFiles.settleOpenCopies(source,{leaveMissing:true}).catch(()=>{});await notesStore.pruneStale({only:source}).catch(()=>{});notesIPC.send();return {missing:true};};
 if(await goneFile(source))return gone();
 let settled=[];
 try{await settleDocumentWrites(source);settled=await nmFiles.settleOpenCopies(source);await fileActions.trash(source);}
 catch(error){if(await goneFile(source))return gone();await nmFiles.reopenMoved(settled,source,source);throw error;}
 notesIPC.send();return {missing:false};
}));
const ownsPadEvent=event=>!!win&&!win.isDestroyed()&&event.sender===win.webContents;
ipcMain.handle('pad:request-access',async event=>{if(!ownsPadEvent(event))return null;const result=await inputMonitoring.request();if(result.access==='granted')pen?.displayRetry?.();return result;});
ipcMain.handle('pad:retry',event=>{if(ownsPadEvent(event))pen?.displayRetry?.();});
ipcMain.handle('pad:state',event=>ownsPadEvent(event)?padController?.state():null);
ipcMain.handle('pad:close',event=>{if(!ownsPadEvent(event))return null;padController?.setEnabled(false);return padController?.state();});
ipcMain.handle('pad:set',(event,enabled)=>fileOperationRequests.run(async()=>{if(!ownsPadEvent(event)||typeof enabled!=='boolean')return null;padController?.setEnabled(enabled);const file=path.join(projectHome,'pad.json'),temp=file+'.'+require('node:crypto').randomUUID()+'.tmp';await fs.mkdir(projectHome,{recursive:true});try{await fs.writeFile(temp,JSON.stringify({enabled}));await fs.rename(temp,file);}finally{await fs.unlink(temp).catch(()=>{});}return padController?.state();}));
ipcMain.handle('pad:ready',event=>{if(ownsPadEvent(event))padController?.markReady();});
ipcMain.on('pad:input',(event,input)=>{if(ownsPadEvent(event)){notesIPC.activity(event.sender);padController?.input(input);}});
ipcMain.on('pad:activity',event=>{if(ownsPadEvent(event)){notesIPC.activity(event.sender);padController?.activity();}});
ipcMain.on('pad:pen-heartbeat',event=>{if(ownsPadEvent(event))pen?.displayHeartbeat?.();});
ipcMain.on('pad:pen-stop',event=>{if(ownsPadEvent(event))pen?.displayStop?.();});
ipcMain.handle('edit-native',(_,action,fromPad=false)=>{if(!['cut','copy','paste','selectAll'].includes(action))throw Error('Invalid edit action');const contents=fromPad===true?padController?.contents():win?.webContents;contents?.[action]();});
ipcMain.handle('spell-add',(_,word)=>{if(typeof word!=='string'||!word.trim()||word.length>100)throw Error('Invalid word');win?.webContents.session.addWordToSpellCheckerDictionary(word.trim());});
ipcMain.handle('recent-remember',(_,file)=>fileOperationRequests.run(async()=>{if(typeof file!=='string'||!file)throw Error('Invalid file');if(virtualNote(file))return null;return projectService.recents.remember(path.resolve(file),'file');}));
ipcMain.handle('shortcuts-list',()=>require('./shortcuts.cjs').list(Menu.getApplicationMenu()));
ipcMain.handle('welcome-note',(_,options)=>fileOperationRequests.run(async()=>{
  const file=require('./path-key.cjs').physicalPath(await require('./welcome-note.cjs').ensure({directory:path.join(app.getPath('documents'),'NoteMind'),stateFile:path.join(projectHome,'notemind-preferences','welcome-note.json'),legacyStateFile:path.join(projectHome,'preferences','welcome-note.json'),version:app.getVersion(),preserve:options?.preserve===true,blocked:(await notesStore.deletedForSync()).map(item=>item.path)}));
  const {sameFile}=require('./workspaces.cjs');
  await require('./project-folder.cjs').linkDefault({registry:projectService.registry,file,same:sameFile,covered:(current,note)=>current.folders.some(folder=>{const rel=path.relative(folder,note);return !rel||!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);})});
  return file;
}));
ipcMain.handle('quick-reference',()=>fileOperationRequests.run(async()=>{
  const file=path.join(projectHome,'NoteMind Quick Reference.nm'),version=app.getVersion();let current=null,own=false;
  // As written here the file is replaced by a newer version's. Once saved in the app it is the person's note: it stays while the version is
  // the same, it is open or it has a password, and goes to Recently Deleted before a newer one takes its place.
  if(await require('../archive/nm-seal.cjs').sealedId(file))return file;
  if(!await goneFile(file))try{current=(await require('../archive/archive-codec.cjs').decode(await fs.readFile(file),{files:false})).meta?.quickReference;}
  catch{own=true;try{current=(await require('../archive/nm-document.cjs').read(file)).meta?.quickReference;}catch(error){if(error.syscall)throw error;}}
  if(own&&nmFiles.sessions().get(file))return file;
  if(current!==version){
    if(own){
     await settleDocumentWrites(file);
     try{await trashNotepad(file);}catch(error){if(await goneFile(file))throw error;return file;}   // the Recycle Bin refuses it: the one that is there opens
     notesIPC.send();notice('Your earlier Quick Reference is in Recently Deleted.');
    }
    const shortcuts=require('./shortcuts.cjs'),text=require('./quick-reference.cjs').markdown(shortcuts.markdown(shortcuts.list(Menu.getApplicationMenu())));
    const bytes=await require('../archive/archive-codec.cjs').encode({text,assets:{},title:'NoteMind Quick Reference',meta:{quickReference:version}}),{writeReplacing}=require('../archive/nm-project-import.cjs');
    await writeReplacing(file,bytes);
  }
  return file;
}));
ipcMain.handle('project-history',(_,label,before,after)=>fileOperationRequests.run(()=>fileActions.project(String(label),before,after)));
ipcMain.handle('file-history',(_,which)=>fileOperationRequests.run(async()=>{if(!['undo','redo'].includes(which))throw Error('Invalid action');const settled=new Map();for(const file of fileActions.pending(which))settled.set(file,await nmFiles.settleOpenCopies(file,{leaveMissing:await goneFile(file),reopen:true}));let result=null;try{result=await fileActions.step(which);}finally{for(const [file,closed] of settled)if(file!==result?.change?.from)await nmFiles.reopenMoved(closed,file,file);}if(result?.change){await notesStore.rename(result.change.from,result.change.to);await projectService.recents.moved(result.change.from,result.change.to).catch(()=>{});await nmFiles.reopenMoved(settled.get(result.change.from),result.change.from,result.change.to);}await notesStore.reconcileDeleted(result?.restored);notesIPC.send();return result;}));

ipcMain.handle('reveal-path', (_, source) => {refuseNote(source,'It is not a file on disk.');return shell.showItemInFolder(source);});

ipcMain.handle('open-external',(_,url)=>{if(typeof url!=='string'||!['https:','http:','mailto:'].includes(new URL(url).protocol))throw Error('Unsupported link.');return shell.openExternal(url);});

const openLinkTarget=require('./link-target.cjs').createLinkOpener({fs,shell,confirm:async file=>(await dialog.showMessageBox(win&&!win.isDestroyed()?win:undefined,{type:'warning',buttons:['Cancel','Open'],defaultId:0,cancelId:0,message:'Open "'+path.basename(file)+'"?',detail:file+'\n\nThis can run a program. Only open it if you trust it.'})).response===1});
ipcMain.handle('open-link-path',(_,href,baseFile)=>{if(typeof href!=='string')throw Error('Unsupported link.');return openLinkTarget(href,typeof baseFile==='string'?baseFile:null);});

ipcMain.handle('copy-table', (_, data) => { if(typeof data?.text!=='string'||typeof data?.html!=='string'||data.html.length>5_000_000)throw Error('Invalid table clipboard data.'); return ClipboardItem ? clipboard.write([new ClipboardItem({'text/plain':data.text,'text/html':data.html})]) : clipboard.write({text:data.text,html:data.html}); });
const drawingClipboard = require('./drawing-clipboard-native.cjs').drawingClipboard({clipboard, ClipboardItem, nativeImage});
ipcMain.handle('copy-drawing', (_, value) => drawingClipboard.copy(value));
ipcMain.handle('read-drawing-clipboard', () => drawingClipboard.read());
ipcMain.handle('copy-png', (_, base64) => { const image = nativeImage.createFromBuffer(Buffer.from(base64, 'base64')); if (image.isEmpty()) throw Error('Could not copy image.'); return ClipboardItem ? clipboard.write([new ClipboardItem({'image/png':new Blob([image.toPNG()],{type:'image/png'})})]) : clipboard.writeImage(image); });

const documentWrites=new Map();
async function settleDocumentWrites(source){const key=keyPath(source);await Promise.allSettled([...documentWrites.entries()].filter(([file])=>file===key||file.startsWith(key+path.sep)).map(([,pending])=>pending));}
// A project note's document with its path where the project is now: a password change may move it, and is waited for.
async function placed(doc){
 const found=doc?.path?require('../archive/nm-project.cjs').parseNotePath(doc.path):null;if(!found)return doc;
 await require('./protect.cjs').idle(found.file);
 return placedNow(doc);
}
// The same without waiting, for a step that already holds the library (NotesStore.draft).
function placedNow(doc){
 const {parseNotePath,notePath}=require('../archive/nm-project.cjs'),found=doc?.path?parseNotePath(doc.path):null;if(!found)return doc;
 const at=require('./protect.cjs').where(found.file);
 return at===found.file?doc:{...doc,path:notePath(at,found.id)};
}
// Saving a note of a container project: the document goes into the note's part of the project's working copy; an explicit save packs.
// A file can get a password outside this window, or another one, while it is open. Nothing is saved into it unasked then: its working copy would
// keep the text under a password that nobody can enter later. Save asks for the new one.
async function samePassword(file,sealed){
 const seal=require('../archive/nm-seal.cjs');let lock,held;
 // A password change here writes the file and then its cover: what was read across that is read again.
 do{held=seal.coverOf(file);lock=await seal.sealedId(file);}while(held!==seal.coverOf(file));
 // Its password was taken off outside this window, and the working copy still has the key: after a crash nothing would ask for it, and the text
 // would wait unread. `true` tells the save to write the file now, as the timer does a little later.
 if(!lock){
  const files=require('../archive/nm-open-files.cjs'),open=(/\.nmpr$/i.test(file)?files.projectSessions():files.sessions()).get(file);
  return !!(held||open&&seal.coverOf(open.folder))&&await fs.access(file).then(()=>true,()=>false);
 }
 if(lock===held)return false;
 // Its password is known here and only not written down for this path: the file took another name, or is a copy of one that is open.
 if(seal.isUnlocked(lock)){seal.cover(file,lock);return false;}
 const name='"'+path.basename(file,path.extname(file))+'"';
 // Protected here and no key left: the eight hours ended on a tab that could not be saved (renderer/protect.js). Nothing new happened to the file.
 throw new seal.SealError(sealed&&!held?name+' is locked.':name+' got a new password outside this window. Use Save to enter it.','SEAL_LOCKED');
}
// The save that `true` asks for: done when the text is in the file.
async function packBare(session){const packed=await session.timedPack('debounce');if(!packed)throw session.lastError||Error('The changes are not in the file yet. Use Save to try again.');return packed;}
async function saveProjectNote(doc,{file,id},automatic){
 const notePath=require('../archive/nm-project.cjs').notePath,warnings=[];let virtual=notePath(file,id),key=keyPath(virtual);
 const write=async()=>{
  const project=await nmFiles.projectSessions().open(file),note=await project.openNote(id);
  if(note.readOnly)throw Error('This project is read only: it is open in another window or was written by a newer NoteMind. Use Save As to keep your version.');
  doc=await notesStore.register({...doc,path:virtual},{meta:doc.meta,adoptDraft:true});
  doc=await require('../archive/markdown-files.cjs').canonicalAsync(doc);
  const raw=require('../archive/archive-codec.cjs');
  await note.applyDocument(doc,{readRaw:(descriptor,range)=>raw.readRawAsset(descriptor,range)});
  const packed=!automatic?await note.pack({reason:'save',interactive:true}):await check?await packBare(project):null;
  if(packed?.discarded)throw Error('The project changed outside NoteMind, so your unsaved changes were discarded. Reload it to continue.');
  const revision=note.revision;doc={...doc,path:virtual,revision};delete doc.otherOpenPaths;
  try{await notesStore.version(doc,automatic?'Autosaved':'Saved');}catch(error){warnings.push('History: '+error.message);}
  let recoverySaved=false;try{const kept=await notesStore.draft({...doc,dirty:false});if(kept?.recoveryId)doc.recoveryId=kept.recoveryId;recoverySaved=true;}catch(error){warnings.push('Recovery: '+error.message);}
  try{notesIPC.send();}catch(error){warnings.push('Library: '+error.message);}
  return {...doc,saveWarnings:warnings,recoverySaved,fileReadOnly:automatic&&await project.fileReadOnly()};
 };
 // Before it counts as pending, since the password change waits for pending writes: its working copy would be thrown away.
 // Only when there is something to wait for or follow, so that saves keep their order.
 const protection=require('./protect.cjs');
 if(protection.changeOf(file)||protection.where(file)!==file){const at=await protection.idle(file);if(at!==file){file=at;virtual=notePath(file,id);key=keyPath(virtual);}}
 let check=null;
 if(automatic){
  check=samePassword(file,doc.sealed);check.catch(()=>{});
  // A protected note has no draft. While a slow drive is asked, its text is only on the screen, so after a moment it goes into the working copy,
  // which is encrypted. The answer is still waited for before the text counts as saved. A note without a password has its draft and waits.
  await(require('../archive/nm-seal.cjs').coverOf(file)?Promise.race([check,require('node:timers/promises').setTimeout(300)]):check);
 }else await protection.open(file,{held:true});
 const next=(documentWrites.get(key)||Promise.resolve()).catch(()=>{}).then(write);documentWrites.set(key,next);try{return await next}finally{if(documentWrites.get(key)===next)documentWrites.delete(key);}
}
// Where Save As starts. A note of a project has no file: it starts in the project file's folder, named after the note.
async function saveAsDefault(doc,suggested){
 const projectNote=doc.path?require('../archive/nm-project.cjs').parseNotePath(doc.path):null;
 if(projectNote){
  const held=nmFiles.projectSessions().get(projectNote.file),name=(held&&await require('./project-note.cjs').noteName(held,projectNote.id))||doc.projectNote?.name||doc.title||await resolveTitleOf(doc.text);
  return path.join(path.dirname(projectNote.file),(String(name||'').replace(/[\\/:*?"<>|]/g,'-').trim()||'Untitled')+'.nm');
 }
 return doc.path||(doc.initialFolder?path.join(doc.initialFolder,suggested):suggested);
}
// After a Save As out of a project note the note's own working copy is closed (its text is now in the new file).
async function closeProjectNote(virtual,file){
 const found=virtual?require('../archive/nm-project.cjs').parseNotePath(virtual):null,note=found&&nmFiles.projectSessions().get(found.file)?.notes?.get(found.id);
 if(!note)return;
 await note.enqueue(()=>note.keepRemoved()).catch(()=>{});await nmFiles.sessions().get(file)?.takeKept(note.folder);   // pictures Undo can bring back
 await note.close().catch(()=>{});
}
const WHOLE_VERSION=require('./notes-store.cjs').WHOLE_VERSION;
// Before `doc` is saved as a file that cannot hold all of it. True: its own file has it, with what was typed last. Else it is in the recovery copy and the
// version history, both checked. A protected note is only ever kept in its own file.
async function keepWhole(doc,{present,sealed}){
 const parse=require('../archive/nm-project.cjs').parseNotePath;let reason=null;
 if(present&&!(doc.unloadedAssets||[]).length&&require('../archive/keep-check.cjs').kindOf(parse(doc.path)?.file||doc.path)==='note')try{
  if(doc.dirty===false)return true;
  const kept=await saveDocument({...doc},false,true);if(!kept||kept.fileMissing)throw Error('The file is not there.');
  const at=parse(doc.path),session=at?nmFiles.projectSessions().get(at.file):nmFiles.sessions().get(doc.path);
  if(session?.readOnly)throw Error('The file is read only.');await session?.pack({reason:'save',interactive:false});return true;
 }catch(error){reason=error;}
 if(sealed)throw Error('The last changes could not be saved in "'+path.basename(doc.path)+'", so nothing was saved. '+(reason?.message||''));
 const kept=await notesStore.draft({...doc,dirty:true});await notesStore.version({...doc,id:kept.id},WHOLE_VERSION);
 if(!(await notesStore.versions(kept.id)).length)throw Error('A copy of the whole Notepad could not be kept, so nothing was saved.');
 return false;
}
// {file -> what this window wrote there last}, and whether `now` still has all of `old` around what was typed: the text a save replaces, when no copy of it can be kept.
const writtenHere=new Map(),stillHas=(old,now)=>{const most=Math.min(old.length,now.length);let a=0,b=0;while(a<most&&old[a]===now[a])a++;while(b<most-a&&old[old.length-1-b]===now[now.length-1-b])b++;return a+b>=old.length;};
async function saveDocument(doc,saveAs=false,automatic=false){
 if(Array.isArray(doc?.putBack)){
  if(typeof doc.path!=='string'||!path.isAbsolute(doc.path)||!/\.(md|markdown)$/i.test(doc.path))throw Error('Invalid file');
  return require('../archive/markdown-files.cjs').putBack(physicalPath(doc.path),Object.fromEntries(doc.putBack.filter(name=>Object.hasOwn(doc.assets||{},name)).map(name=>[name,doc.assets[name]])));
 }
 const inProject=!saveAs&&doc?.path?require('../archive/nm-project.cjs').parseNotePath(doc.path):null;if(inProject)return saveProjectNote(doc,inProject,automatic);
 doc={...doc};const previousPath=doc.path;
 let file=saveAs?null:doc.path;
 if(automatic&&!file)throw Error('Choose a file before saving.');
 if(!file&&saveAs&&typeof doc.saveInto==='string'&&path.isAbsolute(doc.saveInto)){const stem=(doc.title||await resolveTitleOf(doc.text)).replace(/[\\/:*?"<>|]/g,'-').trim()||'Untitled';for(let i=1;;i++){file=path.join(doc.saveInto,i===1?stem+'.nm':`${stem} (${i}).nm`);if(!await fs.access(file).then(()=>true,()=>false))break;if(i>9999)throw Error('Could not find an available name.');}}
 delete doc.saveInto;
 if(!file){const suggested=(doc.title||await resolveTitleOf(doc.text)).replace(/[\\/:*?"<>|]/g,'-')+'.nm';const result=await dialog.showSaveDialog(win,{defaultPath:await saveAsDefault(doc,suggested),filters:[{name:'Notepad',extensions:['nm','wm']},{name:'Markdown',extensions:['md','markdown']},{name:'Python',extensions:['py']},{name:'C',extensions:['c','h']},{name:'C++',extensions:['cpp','cc','cxx','hpp','hh']},{name:'Rust',extensions:['rs']},{name:'Text',extensions:['txt']}]});if(result.canceled)return null;file=result.filePath;}
 file=physicalPath(file);
 const key=keyPath(file);
 let relist=null,fresh=false;   // what the library said before, and whether the working copy is of this save, until the file that was picked is written
 const write=async()=>{
  const ext=path.extname(file).toLowerCase();if(!['.nm','.wm','.md','.markdown','.txt','.py','.c','.h','.cc','.cpp','.cxx','.hpp','.hh','.rs'].includes(ext))throw Error('Choose a .nm, .md, .txt or code (.py, .c, .cpp, .rs) file.');
  const bare=automatic&&['.nm','.wm'].includes(ext)&&await samePassword(file,doc.sealed);
  if(['.nm','.wm'].includes(ext))await require('./protect.cjs').open(file,{ask:!automatic,held:true});const isMd=ext==='.md'||ext==='.markdown',archive=['.nm','.wm'].includes(ext),markdownFiles=require('../archive/markdown-files.cjs'),wasMd=!!previousPath&&markdownFiles.markdown(previousPath);
  // `chosen`: the person picked this file just now, so what it cannot hold can be asked. An autosave and a plain Save never drop anything: they refuse.
  const chosen=saveAs||!previousPath,own=!!previousPath&&keyPath(previousPath)===key,original=doc;
  if(!saveAs&&(doc.otherOpenPaths||[]).some(other=>keyPath(other)===key))throw Error('That file is already open in another tab.');
  if(!['.nm','.wm','.md','.markdown'].includes(ext)&&Object.keys(doc.assets||{}).length)throw Error('Save as .nm to keep attachments.');
  const {diskTrouble,ownDisk}=require('./disk-trouble.cjs'),keep=require('../archive/keep-check.cjs'),known=archive?null:await markdownFiles.rolesOf(doc),lost=keep.cannotHold(doc,own?previousPath:file,{known}),refusing=chosen?[]:keep.refusing(lost);let agreed=!lost.length||!chosen;
  if(refusing.length)throw Error(keep.refusal(refusing,file));
  // A .md that becomes a Notepad: what of its links the Notepad will not hold is named as Convert names it.
  if(archive&&wasMd&&chosen){
   const left=[],taken=await markdownFiles.withLinkedFiles(doc,path.dirname(previousPath),{dir:path.dirname(file),left}),box=left.length&&markdownFiles.leftQuestion(left,previousPath,'Save'),host=win&&!win.isDestroyed()?win:null;
   if(box&&(await(host?dialog.showMessageBox(host,box):dialog.showMessageBox(box))).response!==0)return null;doc=taken;
  }
  // A protected note whose key is not known at its path (another password was set elsewhere, and its file took another name since): that password is
  // asked for. Without it the new file has none only when the person says so.
  const seal=require('../archive/nm-seal.cjs'),source=saveAs&&previousPath?seal.containerOf(previousPath):null,guarded=!!source&&(!!doc.sealed||seal.isProtected(previousPath));
  if(guarded&&!seal.coverOf(source))await require('./protect.cjs').open(source).catch(()=>{});
  // `freed`: a protected note becomes a file without a password. Until that file is written nothing of the note is on disk in the clear: the library
  // gets it afterwards, and a write that fails, or never ends, leaves the note protected and the library as it was.
  const sourceKey=source?seal.coverOf(source):null;let freed=null;
  const present=!!previousPath&&!own&&await notesStore.present(previousPath);
  if(guarded&&lost.length&&!present)throw Error('"'+path.basename(source)+'" is not there any more, so this Notepad would lose what "'+path.basename(file)+'" cannot keep. Save it as .nm first.');
  if(lost.length&&!agreed&&!(guarded&&(!archive||!sourceKey&&!await seal.sealedId(file)))){
   const what=isMd?'Markdown':archive?null:'Text',box={type:'warning',title:what?'Save as '+what:'Save Without Them',message:'"'+path.basename(file)+'" cannot keep everything in this Notepad.',detail:keep.describe(lost)+(archive?'':'\n\nA .nm keeps it all.'),buttons:[what?'Save as '+what:'Save Without Them','Cancel'],defaultId:1,cancelId:1,noLink:true},host=win&&!win.isDestroyed()?win:null;
   if((await(host?dialog.showMessageBox(host,box):dialog.showMessageBox(box))).response!==0)return null;agreed=true;
  }
  if(sourceKey||guarded){
   const own=archive;
   if(!own||!sourceKey&&!await seal.sealedId(file)){
    const box={type:'warning',title:'Save Without Password',message:'Save "'+path.basename(file)+'" without password protection?',detail:(own?'NoteMind does not have the password of "'+path.basename(source,path.extname(source))+'", so the new file cannot be protected with it.':'Only .nm files can be password protected.')+(lost.length?'\n\nIt also cannot keep:\n'+keep.describe(lost):''),buttons:['Save Unprotected','Cancel'],defaultId:1,cancelId:1,noLink:true},host=win&&!win.isDestroyed()?win:null;if((await(host?dialog.showMessageBox(host,box):dialog.showMessageBox(box))).response!==0)return null;
    agreed=true;doc={...doc,sealed:false};if(own)await seal.vacate(file);
    if(keyPath(previousPath)!==key){freed={made:[],folder:null,own:null,version:null};if(own&&nmFiles.sessions().get(file))await nmFiles.sessions().get(file).pack({reason:'save',interactive:false});}   // what its own tab typed is in the file first
   }else if(!await seal.sealedId(file))seal.cover(file,sourceKey);   // the copy keeps the password; a file that has one of its own keeps that, open in a tab or not
  }else if(archive&&!doc.sealed&&!(previousPath&&keyPath(previousPath)===key))await seal.vacate(file);
  // A Save As to another kind of file is written like that too: nothing of it is in the library, and nothing beside the file, unless it is done.
  if(!archive&&chosen)freed||={made:[],folder:null,own:null,version:null};
  // With PDFs whose marks have to be drawn in, this is where one that cannot be stops the save.
  const flat=isMd?await markdownFiles.flattenMarked(original,known):{};
  // What the new file cannot keep stays whole somewhere: in the Notepad's own file, with the last words typed, or, when it has none, in its recovery
  // copy and its version history. The new file is then a note of its own, so that nothing reduced is written over them. A save that does not ask
  // has nothing to lose but a size (keep-check.cjs refusing).
  const whole=lost.length&&chosen&&!archive?original:null;
  const inFile=whole?await keepWhole(whole,{present,sealed:guarded}).catch(error=>{throw diskTrouble(error)?Error('Not saved: NoteMind cannot keep a copy of what "'+path.basename(file)+'" would lose. '+ownDisk(error)+' Save it as .nm.'):error;}):true;if(!inFile&&!own)doc={...doc,id:require('node:crypto').randomUUID()};
  // `replacing`: why no copy of what the file has now could be kept.
  let previous=null,expected,held=null,replacing=null;const saveWarnings=[];
  // A .nm is judged by the section 7.2 stamp (size, time, central-directory hash), never by a hash of the whole file; a file this
  // process holds open is judged by its working copy, which packs only if the file is still what it last saw.
  if(archive){held=saveAs?null:require('../archive/nm-open-files.cjs').sessions().get(file);expected=await require('../archive/nm-revision.cjs').fileRevision(file);if(held&&expected&&!expected.nm)held=null;}
  else{previous=await require('./guarded-write.cjs').readExisting(file);expected=previous?{sha256:digest(previous),bytes:previous.length}:null;
   if(previous&&(!saveAs||previousPath&&keyPath(previousPath)===key)&&!require('./read-limited.cjs').decodeUtf8(previous).exact)throw Error(require('./read-limited.cjs').notUtf8Message(file));}
  // A version 1 note is judged by its stamp too (nm-revision.cjs); a revision kept from before (the digest of every byte, in a
  // recovered draft) is compared with that digest. The before-save copy of a version 1 file is checked against that digest.
  let full=null;const wholeFile=async()=>full||(full=await require('../archive/nm-revision.cjs').fullRevision(file));
  if(!saveAs&&!held&&doc.revision&&(!expected||expected.sha256!==doc.revision)&&!(expected?.version===1&&(await wholeFile())?.sha256===doc.revision))throw Error('The file changed outside this window. Your draft is safe. Reload it or use Save As to keep both.');
  if(saveAs&&!expected)await notesStore.takeName(file,record=>record.id===doc.id).catch(error=>{if(!diskTrouble(error))throw error;saveWarnings.push('Library: '+ownDisk(error));});
  const originalId=original.id,registered=async(run,from)=>{doc=await run({...doc,path:file},{meta:doc.meta,adoptDraft:true});if(from&&doc.id!==from){delete doc.recoveryId;doc=require('../pdf/pdf-reference-reconcile.cjs').remapOwner(doc,from);}};
  const left=freed||{made:[],folder:null,own:null,version:null},undo=async()=>{
   for(const made of left.made)await fs.rm(made,{force:true}).catch(()=>fs.rmdir(made)).catch(()=>{});   // the new files, and folders that are empty again
   if(left.folder)await fs.rmdir(left.folder).catch(()=>{});
   if(left.own)await notesStore.dropRecords([left.own]).catch(()=>{});else if(left.version)await notesStore.dropVersion(doc.id,left.version).catch(()=>{});
  };
  if(!freed){if(chosen)relist=await notesStore.listing?.(file,originalId);
   // Listed later when the library cannot be written: the file may be on a disk with room.
   await registered((...args)=>notesStore.register(...args).catch(async error=>{if(!diskTrouble(error)||!notesStore.preview)throw error;saveWarnings.push('Library: '+ownDisk(error));return (await notesStore.preview(...args)).doc;}),originalId);}
  else try{
   const given=doc,look=async(...args)=>{const {doc:shown,listed}=await notesStore.preview(...args);freed.listed=listed;return shown;};await registered(look,originalId);
   // The file that is replaced goes into its own history first, under its own name: one the library does not know yet is listed as it is.
   if(expected&&!expected.nm)try{
    if(!freed.listed&&(guarded||doc.id!==originalId||!await notesStore.record(doc.id).catch(()=>null))){freed.own=await notesStore.register({path:file,text:previous?previous.toString('utf8'):'',meta:{},assets:{}},{adoptDraft:true});doc=given;await registered(look,originalId);}
    const old={id:doc.id,title:(await notesStore.record(doc.id)).title};
    if(archive||isMd)try{freed.version=await notesStore.versionFromFile(file,old,expected.version===1?await require('../archive/nm-revision.cjs').fullRevision(file):expected,'Before save');}catch(error){if(!(archive&&await require('../archive/nm-document.cjs').kind(file)==='v2'))throw error;}
    else freed.version=await notesStore.version({...old,text:previous.toString('utf8'),assets:{}},'Before save');
   }catch(error){if(archive||!diskTrouble(error))throw error;replacing=error;}
  }catch(error){await undo();throw error;}
  if(!freed&&expected&&!expected.nm)try{if(archive||isMd){try{const version=await notesStore.versionFromFile(file,doc,expected.version===1?await wholeFile():expected,'Before save');if(isMd)left.version=version;}catch(error){if(!(archive&&await require('../archive/nm-document.cjs').kind(file)==='v2'))throw error;}}else await notesStore.version({text:previous.toString('utf8'),assets:{},id:doc.id,title:doc.title},'Before save');}catch(error){if(archive||!diskTrouble(error))throw error;replacing=error;}
  const old=replacing?previous:null;previous=null;
  const placed=[];
  if(isMd)try{
   if(!wasMd)doc={...doc,text:require('../archive/markdown-metadata.cjs').plainText(doc.text,doc.meta)};
   const folder=path.join(path.dirname(file),markdownFiles.modeFolder(file));if(!await fs.lstat(folder).catch(()=>null))left.folder=folder;
   doc=await markdownFiles.prepareMode(doc,file,{made:left.made,flat,known,placed,own,from:wasMd&&!own?path.dirname(previousPath):null});
  }catch(error){await undo();throw error;}
  if(archive)doc=await markdownFiles.canonicalAsync(doc);
  let bytes,revision,prepared,published=null,committed=false,failure,readOnly=false;
  // Pictures and attachments this window never got from the note's file (NotesStore.draft): only a version 2 file keeps them by itself.
  const unloaded=(doc.unloadedAssets||[]).filter(name=>!Object.hasOwn(doc.assets||{},name));
  if(unloaded.length&&expected&&previousPath&&keyPath(previousPath)===key){if(archive&&!expected.nm)throw Error('The pictures and attachments of this Notepad are not loaded, so it cannot be saved over its file. Close it and open it again.');}
  else delete doc.unloadedAssets;   // elsewhere the person was asked (keep-check.cjs)
  // The recovery copy learns of the write that is about to happen. It cannot on a full disk, and the draft below says so.
  const receipt=()=>notesStore.recordCommitIntent(doc,file,revision).catch(error=>{if(!diskTrouble(error))throw error;return null;});
  try{
   if(!archive)await markdownFiles.checkKept(original,placed,{known,agreed:lost});   // nothing is written over a file unless everything is accounted for
   const codec=require('../archive/archive-codec.cjs');if(archive&&freed){
    if(expected&&!expected.nm){const nmdoc=require('../archive/nm-document.cjs');await nmdoc.backupOriginal(file);}
    bytes=await nmFiles.unprotectedBytes(doc,{readRaw:(descriptor,range)=>codec.readRawAsset(descriptor,range)});
   }else if(archive){const nmdoc=require('../archive/nm-document.cjs'),stamps=require('../archive/nm-revision.cjs');let deferred=false;
    if(expected&&!expected.nm){await nmdoc.write(doc,file,{workRoot:nmdoc.defaultWorkRoot(),expected:expected.version===1?expected.sha256:null});relist=null;revision=(await stamps.fileRevision(file)).sha256;}   // a version 1 file: converted by one full rewrite
    else{
     const raw=require('../archive/archive-codec.cjs'),sessions=require('../archive/nm-open-files.cjs').sessions(),options={pack:!automatic,replaceAll:saveAs&&!!expected,readRaw:(descriptor,range)=>raw.readRawAsset(descriptor,range)};
     fresh=chosen&&!sessions.get(file);const saved=await sessions.save(doc,file,options).catch(async error=>{
      const beside=require('../archive/nm-save-beside.cjs');if(!diskTrouble(error)||await beside.hasRoom(sessions.workRoot))throw error;
      const done=await beside.saveBeside(doc,file,{...options,sessions});saveWarnings.push('Recovery: '+ownDisk(error));return done;
     });
     if(bare&&saved.session)Object.assign(saved,{packed:await packBare(saved.session),revision:saved.session.revision});
     if(saved.packed?.discarded)throw Error(saved.packed.file?'The file changed outside NoteMind, so your version was saved as "'+path.basename(saved.packed.file)+'" instead.':'The file changed outside NoteMind and your unsaved changes were discarded. Reload it to continue.');
     relist=null;revision=saved.revision||(await stamps.fileRevision(file))?.sha256||doc.revision;deferred=!!automatic&&!saved.packed;   // autosave leaves the pack to the timers
     readOnly=deferred&&!!await require('../archive/nm-open-files.cjs').sessions().get(file)?.fileReadOnly();
    }
    if(saveAs)await require('../archive/nm-open-files.cjs').releaseAfterSaveAs(previousPath,file);   // the document now belongs to the new file
    if(!deferred&&revision&&notesStore.recordCommitIntent){const intent=await receipt();if(intent?.recoveryId)doc.recoveryId=intent.recoveryId;}}else if(archive&&typeof codec.encodeFile==='function'){prepared=await require('../archive/prepared-archive-file.cjs').prepareArchiveFile(file,doc);revision=prepared.revision.sha256;}else if(archive)({bytes,revision}=await codec.encodeWithDigest(doc));else{bytes=isMd?require('../archive/markdown-files.cjs').modeBytes(doc):Buffer.from(doc.text);revision=digest(bytes);}
   if(replacing&&expected.sha256!==revision&&!(own&&writtenHere.get(key)===expected.sha256)&&!stillHas(old,bytes)){
    const said='NoteMind cannot keep a copy of what "'+path.basename(file)+'" has now.';if(automatic)throw Error('Not saved: '+said+' '+ownDisk(replacing)+' Use Save to replace it.');
    const box={type:'warning',title:'Save',message:said,detail:ownDisk(replacing)+'\n\nThe text that is in the file would be replaced and not be in its version history.',buttons:['Replace It','Cancel'],defaultId:1,cancelId:1,noLink:true},host=win&&!win.isDestroyed()?win:null;
    if((await(host?dialog.showMessageBox(host,box):dialog.showMessageBox(box))).response!==0)throw Object.assign(Error('Not saved.'),{declined:true});
   }
   if(!archive&&!freed&&notesStore.recordCommitIntent){const intent=await receipt();if(intent?.recoveryId)doc.recoveryId=intent.recoveryId;}
   try{if(archive&&!freed){}else if(prepared){const published=await require('../archive/prepared-archive-file.cjs').publishPreparedArchive(file,prepared,expected);saveWarnings.push(...published.warnings);}else if(isMd&&expected&&expected.sha256===revision&&expected.bytes===bytes.length){}else published=await require('./guarded-write.cjs').replaceIfUnchanged(file,bytes,archive&&expected?await wholeFile():expected);committed=true;}catch(error){if(!error.notemindFileCommitted)throw error;committed=true;saveWarnings.push(error.message);}
   relist=null;
   if(archive&&freed){
    // Its tab and the note go on with the new file: a working copy of what was there before is let go.
    try{await nmFiles.sessions().get(file)?.close({discard:true});await nmFiles.sessions().open(file);await nmFiles.releaseAfterSaveAs(previousPath,file);}catch(error){saveWarnings.push('Working copy: '+error.message);}
    revision=(await require('../archive/nm-revision.cjs').fileRevision(file).catch(()=>null))?.sha256;
   }
   if(!archive)writtenHere.set(key,revision);
   if(freed)try{await registered((...args)=>notesStore.register(...args),doc.id);}catch(error){saveWarnings.push('Library: '+ownDisk(error));}
   if(committed)try{const stamp=await require('./file-stamp.cjs').readFileStamp(file);
   // Only what was written here has this revision. Another program's version, there already, is read at the next look.
   if(stamp&&(published?stamp.size===String(published.bytes)&&stamp.mtimeNs===String(published.mtimeNs):archive&&(nmFiles.sessions().get(file)?.ownsStamp(stamp)??(await require('../archive/nm-revision.cjs').fileRevision(file))?.sha256===revision)))require('./file-revision-cache.cjs').shared.remember(file,revision,stamp);else require('./file-revision-cache.cjs').shared.forget(file);}catch{require('./file-revision-cache.cjs').shared.forget(file);}
  }catch(error){failure=error;if(!committed&&(freed||isMd))await undo();throw error;}finally{if(prepared){try{await prepared.cleanup();}catch(error){if(committed)saveWarnings.push('Cleanup: '+error.message);else if(failure)failure.archiveCleanupError=error.message;else throw error;}}else if(archive&&bytes)require('../archive/archive-input-ownership.cjs').discardPrivateArchiveBytes(bytes);}
  if(saveAs&&previousPath&&keyPath(previousPath)!==keyPath(file))await closeProjectNote(previousPath,file);
  doc={...doc,path:file,revision};delete doc.otherOpenPaths;
  if(originalId&&doc.id!==originalId&&!whole)try{
   if(saveAs&&seal.isProtected(previousPath))await notesStore.removeRecovery(originalId);   // the text it kept is in the new file
   await notesStore.draftSaved(originalId,file);
  }catch{}   // at worst the draft it was stays listed
  // The history of the new file starts with everything, where nothing else but a recovery copy has it.
  if(!inFile&&doc.id!==originalId)try{await notesStore.version({...whole,id:doc.id,path:null},WHOLE_VERSION);}catch(error){saveWarnings.push('History: '+ownDisk(error));}
  try{await notesStore.version(doc,automatic?'Autosaved':'Saved');}catch(error){saveWarnings.push('History: '+ownDisk(error));}
  let recoverySaved=false;try{const kept=await notesStore.draft({...doc,dirty:false});if(kept?.recoveryId)doc.recoveryId=kept.recoveryId;recoverySaved=true;}catch(error){saveWarnings.push('Recovery: '+ownDisk(error));}
  try{notesIPC.send();}catch(error){saveWarnings.push('Library: '+error.message);}return {...doc,saveWarnings:[...new Set(saveWarnings)],recoverySaved,...(isMd?{missingLinks:markdownFiles.goneOf(placed)}:{}),fileMissing:!!automatic&&!require("node:fs").existsSync(file),fileReadOnly:readOnly};
 };
 const change=require('./protect.cjs').changeOf(file);
 if(change){const {revision}=await change;if(revision&&!saveAs)doc={...doc,revision};}   // a file held open here is judged by its working copy
 const seal=require('../archive/nm-seal.cjs'),had=seal.coverOf(file),next=(documentWrites.get(key)||Promise.resolve()).catch(()=>{}).then(write);documentWrites.set(key,next);
 try{return await next}
 catch(error){
  // A picked file that could not be written is not listed, and no working copy of it is offered at the next start: the Notepad is what it was.
  if(relist){await relist().catch(()=>{});if(fresh)await nmFiles.sessions().get(file)?.close({discard:true}).catch(()=>{});}
  // A write that failed leaves no password cover of its own on a plain file. One that was there before stays: the password was taken off elsewhere,
  // and what is typed here is kept in the encrypted working copy, not in a draft in the clear, until it is saved or the file is read again.
  if(seal.coverOf(file)!==had||await seal.sealedId(file).catch(()=>null))await seal.adopt(file).catch(()=>{});
  // "Decide Later" (or a cancelled Save panel) in the file-changed dialog: the user already answered, so no error follows it.
  if(error?.declined)return null;
  if(error?.decidedLater&&!automatic){notice('Not saved. "'+path.basename(file)+'" changed on disk; your changes are kept. Use Save As to keep both.');return null;}
  if(!saveAs&&['EPERM','EACCES','EROFS'].includes(error?.code)&&await require('../archive/nm-working.cjs').readOnlyFile(file))throw require('../archive/nm-working.cjs').readOnlyError(file);
  throw error;
 }
 finally{if(documentWrites.get(key)===next)documentWrites.delete(key);}
}
ipcMain.handle('save',(_,doc,saveAs)=>fileOperationRequests.run(()=>saveDocument(doc,saveAs)));
// Which files that open .md files link to another program deleted (markdown-files.cjs): for the bar over the page and the questions at closing. A disk
// that does not answer within two seconds holds nothing up. null: not known.
ipcMain.handle('markdown-missing-links',(_,tabs)=>{
 if(!Array.isArray(tabs)||tabs.length>5000)throw Error('Invalid files.');
 let timer;const late=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2000);}),valid=tab=>typeof tab?.file==='string'&&path.isAbsolute(tab.file)&&/\.(md|markdown)$/i.test(tab.file)&&typeof tab.text==='string'&&Array.isArray(tab.names);
 return Promise.all(tabs.map(tab=>valid(tab)?Promise.race([require('../archive/markdown-files.cjs').missingLinks(tab).catch(()=>null),late]):null)).finally(()=>clearTimeout(timer));
});
// What the page asks before it names the files that are behind (notes-core.js toName): nm-open-files.cjs closingOffer for each of `files`, whose changes
// are in their working copies only, and of `clean`, .nm files the page takes for saved. `named`: the files it names in any case.
ipcMain.handle('closing-offers',async(_,{files,named=[],clean=[],tab=false}={})=>{
 const valid=list=>Array.isArray(list)&&list.length<=500&&list.every(file=>typeof file==='string'&&path.isAbsolute(file));if(![files,named,clean].every(valid))throw Error('Invalid files.');
 const ends=endsWithWindow(),all=[...files,...clean],answers=[];for(const [at,file] of all.entries())answers.push(await nmFiles.closingOffer(file,{tab,ends,clean:at>=files.length}).catch(()=>({why:null,offer:null})));
 if(!tab&&closeFlush.pending&&ends){
  const container=file=>keyPath(require('../archive/nm-project.cjs').parseNotePath(file)?.file||file),asks=new Set(all.filter((_,at)=>answers[at].offer==='asks').map(container));
  closeFlush.named.clear();for(const file of [...named,...all.filter((_,at)=>!answers[at].offer&&(at<files.length||answers[at].why))])if(!asks.has(container(file)))closeFlush.named.add(container(file));
 }
 return answers;
});
// The renderer closed a document: its working copy gets its final pack and is deleted (kept, and the error raised, if that fails).
ipcMain.handle('document-closed',(_,file)=>{if(typeof file!=='string'||!path.isAbsolute(file))throw Error('Invalid file');require('../archive/lazy-assets.cjs').cancelFill(file);const inProject=require('../archive/nm-project.cjs').parseNotePath(file);if(inProject)return fileOperationRequests.run(async()=>{await settleDocumentWrites(file).catch(()=>{});const project=nmFiles.projectSessions().get(inProject.file),note=project?.notes?.get(inProject.id);if(note)await note.close();return !!note;});const session=nmFiles.sessions().get(file);return session?fileOperationRequests.run(async()=>{await settleDocumentWrites(file).catch(()=>{});try{await session.close();}catch(error){if(error.code!=='FILE_READ_ONLY')throw error;await nmFiles.offerKept([{file,folder:session.folder,code:error.code,error:error.message,failed:true}]);}return true;}):false;});
// A picture or attachment of an open .nm by byte range, read from the file itself (never unpacked): name is the document's own asset name.
ipcMain.handle('nm-asset-read',async(_,file,name,offset=0,length=262144)=>{if(typeof file!=='string'||!path.isAbsolute(file)||typeof name!=='string'||!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<0||length>1048576)throw Error('Invalid asset read.');const inProject=require('../archive/nm-project.cjs').parseNotePath(file),session=inProject?nmFiles.projectSessions().get(inProject.file)?.notes?.get(inProject.id):nmFiles.sessions().get(file);if(!session)return null;const bytes=await session.readAssetRange(name,offset,length);return bytes&&new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength);});
ipcMain.handle('compact-file',async()=>{
 const picked=await dialog.showOpenDialog(win,{title:'Compact File',filters:[{name:'NoteMind files',extensions:['nm']}],properties:['openFile']});
 if(picked.canceled||!picked.filePaths[0])return null;
 const file=picked.filePaths[0];
 await require('./protect.cjs').open(file);
 return fileOperationRequests.run(async()=>{await settleDocumentWrites(file).catch(()=>{});return require('../archive/nm-document.cjs').compact(file);});
});

const imagePickerIPC=require('./image-picker-ipc.cjs').installImagePicker(ipcMain,{scope:(event,run)=>notesIPC.scope(event,run),services:{storage:require('../archive/archive-codec.cjs'),documentIO,dialog,getWin:()=>win,tempRoot:app.getPath('temp')}});


const codeRunner=require('./code-runner.cjs'),codeComplete=require('./code-complete.cjs');
ipcMain.handle('code-complete',(_event,language,text,offset)=>codeComplete.complete(language,text,offset,{userData:app.getPath('userData')}));
app.on('will-quit',()=>codeComplete.stopAll());
ipcMain.handle('code-hover',(_event,language,text,offset)=>codeComplete.hover(language,text,offset,{userData:app.getPath('userData')}));
ipcMain.handle('code-signature',(_event,language,text,offset)=>codeComplete.signature(language,text,offset,{userData:app.getPath('userData')}));
ipcMain.handle('code-completion-engines',()=>codeComplete.engines({userData:app.getPath('userData')}));
ipcMain.handle('code-completion-install',(_event,name)=>codeComplete.installEngine(name));
const runSaved=file=>codeRunner.runCode(file,{userData:app.getPath('userData'),onOutput:text=>{if(win&&!win.isDestroyed())win.webContents.send('python:output',text)}});
ipcMain.handle('run-python',(_,file)=>runSaved(file));
ipcMain.handle('run-code',(_,file)=>runSaved(file));
ipcMain.handle('run-code-block',(event,language,text,notePath)=>{const sender=event.sender,cwd=typeof notePath==='string'&&path.isAbsolute(notePath)?path.dirname(notePath.replace(/[\\/]notes[\\/][^\\/]+\.nm$/i,'').replace(/\.nmpr$/i,'.nmpr')):null;return codeRunner.runSnippet(language,text,{userData:app.getPath('userData'),cwd,onOutput:text=>{if(!sender.isDestroyed())sender.send('code-block:output',text)}});});
ipcMain.handle('python-stop',()=>{stopPython();codeRunner.stopCode();});
ipcMain.handle('code-environments',()=>codeRunner.detect(app.getPath('userData')));
ipcMain.handle('code-environment-choose',async(_,id)=>{const lang=codeRunner.LANGUAGES.find(l=>l.id===id);if(!lang)throw Error('Unknown language.');const r=await dialog.showOpenDialog(win,{title:'Choose the '+lang.label+(id==='python'?' interpreter':' compiler'),properties:['openFile','treatPackageAsDirectory'],defaultPath:process.platform==='win32'?undefined:'/usr/bin'});if(r.canceled||!r.filePaths[0])return null;await codeRunner.writeEnvironment(app.getPath('userData'),id,r.filePaths[0]);return r.filePaths[0];});
ipcMain.handle('code-environment-reset',(_,id)=>codeRunner.writeEnvironment(app.getPath('userData'),id,null).then(()=>true));
ipcMain.handle('code-environment-install',async(_,id)=>{const lang=codeRunner.LANGUAGES.find(l=>l.id===id);if(!lang)throw Error('Unknown language.');if(lang.install.xcode){require('node:child_process').spawn('xcode-select',['--install'],{stdio:'ignore',detached:true}).unref();return 'xcode';}await shell.openExternal(lang.install.url);return 'url';});

ipcMain.handle('close-sheet-choice',async(event,name,fromPad=false)=>{const pad=padController?.contents(),parent=(fromPad&&pad&&!pad.isDestroyed()?BrowserWindow.fromWebContents(pad):null)||BrowserWindow.fromWebContents(event.sender)||win;const r=await dialog.showMessageBox(parent,{type:'question',message:'Save changes to '+name+'?',buttons:['Save','Don’t Save','Cancel'],defaultId:0,cancelId:2});return ['save','discard','cancel'][r.response]});
