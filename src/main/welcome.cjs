const {app,BrowserWindow,ipcMain,dialog}=require('electron'),path=require('node:path'),fs=require('node:fs/promises');
module.exports=function install(getMain,openPath,projectService,openProjectWindow,openWorkspaceWindow,readDocumentProjects){
 const {recents}=projectService;let window=null;
 const remember=(file,kind='file')=>recents.remember(file,kind);
 const reveal=()=>{const main=getMain();if(main){if(main.isMinimized())main.restore();main.show();main.focus();}window?.close();};
 const open=async file=>{
  if(await projectService.isProject(file)){await openProjectWindow(file);window?.close();return;}
  const doc=await openPath(file);
  if(doc.workspace){await openWorkspaceWindow(doc.workspace);window?.close();return;}
  getMain().webContents.send('file:open-request',file);
  await remember(file,'file');reveal();
 };
 // A password protected file starts with NMSEAL (docs/NM-FORMAT-v2.md section 11.1): its first bytes are read, never the rest.
 const sealed=async file=>/\.(nm|wm|nmpr)$/i.test(file)&&!!await require('../archive/nm-seal.cjs').sealedId(file);
 const rows=(list,kind)=>Promise.all(list.map(async x=>{const exists=await fs.access(x.path).then(()=>true,()=>false);return {path:x.path,name:path.basename(x.path,path.extname(x.path)),folder:path.dirname(x.path),kind:kind||path.extname(x.path).slice(1),exists,...(exists&&await sealed(x.path)?{sealed:true}:{})};}));
 ipcMain.handle('start-info',async()=>{
  const [all,found]=await Promise.all([recents.read(),readDocumentProjects().catch(()=>null)]);
  const projects=await Promise.all((found?.projects||[]).map(async project=>({...project,kind:'project',exists:true,discovered:true,...(await sealed(project.path)?{sealed:true}:{})})));
  const {keyPath}=require('./path-key.cjs'),seen=new Set(projects.map(project=>keyPath(project.path)));
  const recent=all.projects.filter(project=>!seen.has(keyPath(project.path)));
  return {version:app.getVersion(),files:await rows(all.files),projects:[...projects,...await rows(recent,'project')]};
 });
 ipcMain.handle('start-workspace',reveal);
 ipcMain.handle('start-guide',()=>{getMain().webContents.send('menu:command','welcomeNote');reveal();});
 ipcMain.handle('start-open-path',(_,file)=>open(file));
 ipcMain.handle('start-forget',(_,file)=>recents.forget(file));
 ipcMain.handle('start-open',async()=>{const r=await dialog.showOpenDialog(window||getMain(),{properties:['openFile'],filters:[{name:'Documents and projects',extensions:['nm','wm','nmpr','wmpr','md','txt','py','c','h','cc','cpp','cxx','hpp','hh','rs','docx','pdf']}]});if(!r.canceled)await open(r.filePaths[0]);});
 ipcMain.handle('start-new-project',async()=>{const r=await dialog.showSaveDialog(window||getMain(),{defaultPath:require('./project-folder.cjs').newProjectPath(app,projectService.home),filters:[{name:'Project',extensions:['nmpr']}]});if(r.canceled)return;const project=await projectService.create(r.filePath);await openWorkspaceWindow(project);window?.close();});
 const show=()=>{if(window&&!window.isDestroyed()){window.show();window.focus();return;}window=new BrowserWindow({width:780,height:520,minWidth:660,minHeight:420,title:'Welcome to NoteMind',icon:path.join(__dirname,'..','assets','icon.png'),webPreferences:{preload:path.join(__dirname,'..','preload','preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false}});window.setMenuBarVisibility(false);window.on('closed',()=>{window=null;if(getMain()&&!getMain().isDestroyed()&&!getMain().isVisible()&&process.platform!=='darwin')app.quit();});window.loadFile(path.join(__dirname,'..','renderer','welcome.html'));};
 const projectsChanged=()=>{if(window&&!window.isDestroyed())window.webContents.send('folders-changed');};
 return {show,remember,projectsChanged,dispose:()=>{if(window&&!window.isDestroyed())window.destroy();}};
};
