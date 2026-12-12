const {dialog, app, ipcMain} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {pack, unpack} = require('../archive/zip.cjs');
const {keyPath}=require('./path-key.cjs');
module.exports = function installFeatures(window, projectService, projectIpc = null) {
 const win = () => window();
 const drawingSaves=require('../ink/drawing-save-transport.cjs').installDrawingSaveTransport(ipcMain),outputWrites=new Set();let outputClosed=false,outputDisposal=null,outputQuitReady=false,outputQuitWaiting=null;
 function outputWrite(run){if(outputClosed)return Promise.reject(Error('NoteMind file writes are closing.'));const pending=Promise.resolve().then(run).finally(()=>outputWrites.delete(pending));outputWrites.add(pending);return pending;}
 function dispose(){outputClosed=true;if(outputDisposal)return outputDisposal;return outputDisposal=Promise.resolve().then(async()=>{while(outputWrites.size)await Promise.allSettled([...outputWrites]);await drawingSaves.dispose();}).catch(error=>{outputDisposal=null;throw error;});}
 app.on('will-quit',event=>{if(outputQuitReady)return;event?.preventDefault?.();const pending=dispose();if(!outputQuitWaiting)outputQuitWaiting=pending.then(()=>{outputQuitReady=true;app.quit();}).catch(error=>{outputQuitWaiting=null;console.error('Feature output cleanup could not finish:',error);app.emit('notemind-quit-failed','Feature output cleanup',error);});});
 ipcMain.on('window-close',()=>win()?.close());
 const {home,root,registry,recents}=projectService;
 const preferenceKeys=['orientation','pen','view','padChromeOrientation','toolPresets'];
 let folderWatches=[],folderKey='',folderTimer;
 ipcMain.handle('watch-folders',(_,folders,shallow=[])=>{const valid=list=>Array.isArray(list)&&list.every(f=>typeof f==='string');if(!valid(folders)||!valid(shallow))throw Error('Invalid folders');const key=folders.join('\n')+'\u0000'+shallow.join('\n');if(key===folderKey)return;folderKey=key;folderWatches.forEach(w=>w.close());folderWatches=[];for(const [list,recursive] of [[folders,true],[shallow,false]])for(const folder of list){try{const watcher=require('node:fs').watch(folder,{recursive},()=>{clearTimeout(folderTimer);folderTimer=setTimeout(()=>{const w=win();if(w&&!w.isDestroyed())w.webContents.send('folders-changed');},150);});watcher.on('error',()=>{});folderWatches.push(watcher);}catch{}}});
 app.on('will-quit',()=>{folderWatches.forEach(w=>w.close());clearTimeout(folderTimer);});
 // Electron keeps its own 'Preferences' file in userData; on case-insensitive disks a 'preferences' folder collides with it (EEXIST).
 const preferenceDir=path.join(home,'notemind-preferences'),legacyPreferenceDir=path.join(home,'preferences');
 const preferenceFile=key=>path.join(preferenceDir,key+'.json');
 async function migratePreferences(){let names;try{if(!(await fs.lstat(legacyPreferenceDir)).isDirectory())return;names=await fs.readdir(legacyPreferenceDir);}catch{return;}await fs.mkdir(preferenceDir,{recursive:true});for(const name of names){if(!name.endsWith('.json'))continue;await fs.copyFile(path.join(legacyPreferenceDir,name),path.join(preferenceDir,name),require('node:fs').constants.COPYFILE_EXCL).catch(()=>{});}}
 // Reads and writes wait for the one-time copy, so the first launch never shows defaults over the old settings.
 const preferencesReady=migratePreferences().catch(()=>{});
 const readPreference=async key=>{if(!preferenceKeys.includes(key))throw Error('Invalid preference');await preferencesReady;try{return JSON.parse(await fs.readFile(preferenceFile(key),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
 ipcMain.handle('preference-get',(_,key)=>readPreference(key));
 const preferenceWrites=new Map();
 ipcMain.handle('preference-set',(_,key,value)=>outputWrite(async()=>{
  if(!preferenceKeys.includes(key))throw Error('Invalid preference');
  if(key==='toolPresets'&&(typeof value!=='string'||Buffer.byteLength(value)>32768))throw Error('Invalid tool presets.');
  const next=(preferenceWrites.get(key)||Promise.resolve()).catch(()=>{}).then(async()=>{await preferencesReady;await fs.mkdir(path.dirname(preferenceFile(key)),{recursive:true});const temp=preferenceFile(key)+'.'+require('node:crypto').randomUUID()+'.tmp';try{await fs.writeFile(temp,JSON.stringify(value));await fs.rename(temp,preferenceFile(key));}finally{await fs.unlink(temp).catch(()=>{});}});
  preferenceWrites.set(key,next);try{await next;}finally{if(preferenceWrites.get(key)===next)preferenceWrites.delete(key);}
 }));
 app.whenReady().then(async()=>{await preferencesReady;await fs.mkdir(preferenceDir,{recursive:true});const watcher=require('node:fs').watch(preferenceDir,(_,file)=>{const key=String(file).replace(/\.json$/,'');if(!preferenceKeys.includes(key))return;readPreference(key).then(value=>{const w=win();if(w&&!w.isDestroyed())w.webContents.send('preference-changed',{key,value});}).catch(()=>{});});app.on('will-quit',()=>watcher.close());});
 ipcMain.handle('workspace-list',()=>outputWrite(()=>registry.migrate()));
 ipcMain.handle('workspace-put',(event,workspace,remove)=>outputWrite(async()=>{
  // The first save of a linking project writes the section 8.2 container instead (one full rewrite).
  const owner={owner:event?.sender?.id},held=!remove&&projectIpc?await projectIpc.asContainer(workspace):null;
  if(held)return registry.put(held,false,owner);
  const items=await registry.put(workspace,remove,owner);
  if(remove||!projectIpc)return items;
  const registered=items.find(item=>item.id===workspace.id),converted=registered?.file?await projectIpc.convert({id:registered.id,file:registered.file,readOnly:registered.readOnly,container:registered.container}):null;
  if(!converted)return items;
  // The conversion's list of taken-in notes goes to the window with the converted item only; it is not stored.
  const {convertedNotes,...stored}=converted,saved=await registry.put(stored,false,owner);
  return convertedNotes?.length?saved.map(item=>item.id===stored.id?{...item,convertedNotes}:item):saved;
 }));
 ipcMain.handle('workspace-save',(_,workspace)=>outputWrite(async()=>{const result=await dialog.showSaveDialog(win(),{defaultPath:(workspace.id==='default'?'Project':workspace.name)+'.nmpr',filters:[{name:'Project',extensions:['nmpr']}]});if(result.canceled)return null;const file=result.filePath.toLowerCase().endsWith('.nmpr')?result.filePath:result.filePath+'.nmpr';const saved={...workspace,id:require('./workspaces.cjs').idFor(file),name:path.basename(file,'.nmpr'),file,readOnly:false};await registry.put(saved);await recents.remember(file,'project');return saved;}));
 ipcMain.handle('workspace-new',()=>outputWrite(async()=>{const result=await dialog.showSaveDialog(win(),{defaultPath:'Project.nmpr',filters:[{name:'Project',extensions:['nmpr']}]});return result.canceled?null:projectService.create(result.filePath);}));
 ipcMain.handle('workspace-rename',(event,workspace,name)=>outputWrite(()=>projectService.rename(workspace,name,{owner:event?.sender?.id})));
 ipcMain.handle('workspace-open-path',(_,file)=>outputWrite(()=>projectService.open(file)));
 ipcMain.handle('workspace-reload',(_,workspace)=>outputWrite(()=>projectService.reload(workspace)));
 ipcMain.handle('workspace-recent',async()=>{const all=await recents.read();return Promise.all(all.projects.map(async x=>({path:x.path,name:path.basename(x.path,path.extname(x.path)),exists:await fs.access(x.path).then(()=>true,()=>false)})));});
 ipcMain.handle('workspace-open',()=>outputWrite(async()=>{const result=await dialog.showOpenDialog(win(),{properties:['openFile'],filters:[{name:'Project',extensions:['nmpr','wmpr','wm']}]});return result.canceled?null:projectService.open(result.filePaths[0]);}));
 ipcMain.handle('choose-files',async()=>{const result=await dialog.showOpenDialog(win(),{properties:['openFile','multiSelections'],filters:[{name:'Notepads and text files',extensions:['nm','wm','md','txt','py','c','h','cc','cpp','cxx','hpp','hh','rs']}]});return result.canceled?[]:result.filePaths;});
 ipcMain.handle('workspace-seed', () => outputWrite(async()=>{
  const profile=app.getPath('userData');let seed;
  try{seed=JSON.parse(await fs.readFile(path.join(profile,'workspace.json'),'utf8'));}catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
  return seed||keyPath(profile)===keyPath(home)?projectService.windowState(seed):null;
 }));
 async function launchWorkspace(workspace, registered=false){
  if (!workspace || !/^[a-zA-Z0-9-]+$/.test(workspace.id) || !Array.isArray(workspace.folders)) throw Error('Invalid workspace');
  if(!registered)workspace=await projectService.windowState(workspace);
  const profile=workspace.id==='default'?home:path.join(root,workspace.id),current=win();
  if(current&&!current.isDestroyed()&&keyPath(profile)===keyPath(app.getPath('userData'))){
   if(current.isMinimized())current.restore();
   current.show();current.focus();
   return process.pid;
  }
  if(!registered&&workspace.file)await recents.remember(workspace.file,'project');
  await fs.mkdir(profile,{recursive:true});
  const seed=path.join(profile,'workspace.json'),temp=seed+'.'+require('node:crypto').randomUUID()+'.tmp';
  try{await fs.writeFile(temp,JSON.stringify(workspace),{flag:'wx'});await fs.rename(temp,seed);}finally{await fs.unlink(temp).catch(()=>{});}
  const args = app.isPackaged ? [] : [app.getAppPath()];
  const child = spawn(process.execPath,args,{detached:true,stdio:'ignore',windowsHide:true,env:{...process.env,NOTEMIND_DATA:profile,NOTEMIND_HOME:home,NOTEMIND_WORKSPACE_STARTED:String(process.hrtime.bigint()),NOTEMIND_WORKSPACES:root,NOTEMIND_ORIGIN:require('./welcome-handoff.cjs').originFor(process.env)}});
  await new Promise((resolve,reject)=>{child.on('error',reject);child.once('spawn',()=>{if(!Number.isSafeInteger(child.pid)||child.pid<=0)reject(Error('The project window could not start.'));else resolve();});});
  child.unref();
  return child.pid;
 }
 const openWorkspaceWindow=workspace=>outputWrite(()=>launchWorkspace(workspace));
 const openProjectWindow=file=>outputWrite(async()=>{
  const project=await projectService.open(file);
  // An explicitly opened Default Workspace belongs to this startup process.
  if(project.id==='default'&&!win()&&keyPath(home)===keyPath(app.getPath('userData')))return null;
  return launchWorkspace(project,true);
 });
 ipcMain.handle('workspace-window',(_,workspace)=>openWorkspaceWindow(workspace));
 ipcMain.handle('export-image', (_, data, extension='png', name) => outputWrite(async()=>{
  if(!['png','svg'].includes(extension)) throw Error('Unsupported image type');
  const result=await dialog.showSaveDialog(win(),{defaultPath:`${(typeof name==='string'&&name.replace(/[\\/:*?"<>|\u0000-\u001f]/g,' ').trim().slice(0,80))||'Drawing'}.${extension}`,filters:[{name:'Image',extensions:[extension]}]});
  if(result.canceled)return null;
  const dest=require('./path-key.cjs').physicalPath(result.filePath),guard=require('./guarded-write.cjs'),expected=await guard.fingerprintFile(dest);
  try{await guard.replaceIfUnchanged(dest,Buffer.from(data,'base64'),expected);}catch(error){if(!error.notemindFileCommitted)throw error;try{await dialog.showMessageBox?.(win(),{type:'warning',message:'The image was saved',detail:error.message});}catch{}}
  return result.filePath;
 }));
 ipcMain.handle('save-pane',(event,sheet,svg,file,options)=>outputWrite(async()=>{
  const graphics=require('../shared/graphics-pane.js'),token=sheet&&Object.hasOwn(sheet,'drawingUpload')?sheet.drawingUpload:null;let lease,sidecar,encoded;
  try{
   if(token!==null){if(Object.keys(sheet).length!==1||typeof token!=='string'||svg!==null)throw Error('Invalid uploaded drawing sheet.');lease=drawingSaves.consume(event?.sender,token);lease.check();}
   else if(sheet&&Object.hasOwn(sheet,'encodedGraphics')){const value=sheet.encodedGraphics;if(Object.keys(sheet).length!==1||typeof value!=='string'||!value.length||value.length%4!==0||value.length>Math.ceil(graphics.MAX_BINARY_BYTES/3)*4||Buffer.from(value.slice(0,12),'base64').subarray(0,8).toString('ascii')!==graphics.BINARY_MAGIC||!/^[a-z0-9+/]*={0,2}$/i.test(value.slice(-4)))throw Error('Invalid encoded drawing sheet.');sidecar=value;}else sidecar=graphics.encodeBase64(sheet);
   const result=file?{filePath:file,canceled:false}:await dialog.showSaveDialog(win(),{defaultPath:'Drawing.nm',filters:[{name:'Notepad',extensions:['nm','wm']}]});if(result.canceled)return null;lease?.check();
   const dest=require('./path-key.cjs').physicalPath(result.filePath),guard=require('./guarded-write.cjs'),versioned=options?.versioned===true,expected=file&&versioned&&options.expected?options.expected:await guard.fingerprintFile(dest),codec=require('../archive/archive-codec.cjs');
   encoded=lease?await codec.encodeDrawingOwned(lease.payload):await codec.encodeWithDigest({text:'![Drawing](assets/drawing.svg)\n',assets:{'assets/drawing.svg':svg,'assets/drawing.svg.json':sidecar},meta:{graphicsPanes:{'assets/drawing.svg':{version:1}}}},{kind:'drawing',extra:{'drawing.json':{sheet:'assets/drawing.svg.json',image:'assets/drawing.svg'}}});lease?.check();
   const data=encoded.bytes;try{await guard.replaceIfUnchanged(dest,data,expected,{beforeCommit:()=>lease?.check()});}catch(error){if(!error.notemindFileCommitted)throw error;try{await dialog.showMessageBox?.(win(),{type:'warning',message:'The drawing was saved',detail:error.message});}catch{}}return versioned?{file:dest,revision:{sha256:encoded.revision,bytes:data.length}}:dest;
  }finally{require('../archive/archive-input-ownership.cjs').discardPrivateArchiveBytes(encoded?.bytes);if(lease)lease.release();else if(token!==null){try{drawingSaves.cancel(event?.sender,token)}catch{}}}
 }));
 ipcMain.handle('open-pane',async(event,options)=>{
  const result=await dialog.showOpenDialog(win(),{properties:['openFile'],filters:[{name:'Notepad',extensions:['nm','wm']}]});if(result.canceled)return null;
  const file=require('./path-key.cjs').physicalPath(result.filePaths[0]),bytes=await require('./read-limited.cjs').readLimited(file,require('../archive/archive-limits.cjs').TOTAL_BYTES,'This Notepad is too large.'),owned=bytes.byteOffset===0&&bytes.byteLength===bytes.buffer.byteLength?new Uint8Array(bytes.buffer):Uint8Array.from(bytes),drawing=await require('../archive/archive-codec.cjs').inspectDrawingOwned(owned);
  if(!options?.compact&&drawing.encodedSheet.byteLength<=1024*1024)return {file,fileRevision:drawing.fileRevision,sheet:require('../shared/graphics-pane.js').decode(drawing.encodedSheet)};
  const transfer=require('../ink/sheet-load-transport.cjs').shared.beginFor(event.sender,{encodedSheets:[{metadata:{},bytes:drawing.encodedSheet}]},{scope:'drawing',maxBytes:150*1024*1024});return {file,fileRevision:drawing.fileRevision,transfer};
 });
 ipcMain.handle('python-select',()=>outputWrite(async()=>{const r=await dialog.showOpenDialog(win(),{title:'Select Python interpreter',properties:['openFile']});if(r.canceled)return null;await fs.writeFile(path.join(app.getPath('userData'),'python.json'),JSON.stringify({executable:r.filePaths[0]}));return r.filePaths[0];}));
 return {dispose,openWorkspaceWindow,openProjectWindow};
};

