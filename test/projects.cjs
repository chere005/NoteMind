require('./disable-native-pen.cjs');
const {app,BrowserWindow,dialog,Menu,nativeTheme,shell}=require('electron'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const format=require('../src/archive/notepad-format.cjs');
const appSource=process.env.NOTEMIND_TEST_APP||path.resolve('src');
if(process.platform==='darwin')app.dock.hide();
const load=Module._load;
Module._load=function(request,parent,isMain){
 const loaded=load.call(this,request,parent,isMain);
 if(request!=='electron')return loaded;
 return {...loaded,BrowserWindow:class extends BrowserWindow{constructor(options){super({...options,show:false,focusable:false});this.show=()=>{};this.focus=()=>{};}}};
};
const root=require('./helpers/fixture-root.cjs').fixtureRoot('projects');fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=root;app.disableHardwareAcceleration();for(const flag of ['disable-renderer-backgrounding','disable-background-timer-throttling','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
const trash=path.join(root,'Trash');fs.mkdirSync(trash);shell.trashItem=async file=>fs.renameSync(file,path.join(trash,path.basename(file)));
const report={root,checks:[]},pause=ms=>new Promise(r=>setTimeout(r,ms));let tested=false;
const notes=path.join(root,'My Notes'),made=path.join(root,'Made.nmpr');fs.mkdirSync(notes);fs.writeFileSync(path.join(notes,'One.md'),'# One\n');
const notepad=path.join(notes,'With picture.nm'),picture='assets/diagram.svg',embedded=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');
const original={id:'original-project-note',text:'# With picture\n\n![Diagram]('+picture+')',assets:{[picture]:embedded}};
fs.writeFileSync(notepad,format.encode(original));
app.on('browser-window-created',(_,w)=>{w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{if(tested)return;tested=true;
 const js=(fn,...args)=>w.webContents.executeJavaScript('('+fn.toString()+')('+args.map(x=>JSON.stringify(x)).join(',')+')');
 const check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name);};
 const wait=async fn=>{for(let i=0;i<100;i++){if(await fn())return;await pause(50);}throw Error('Timed out waiting for project sidebar');};
 const defaultFile=path.join(root,'Default Workspace.nmpr'),read=file=>fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';
 const menuLabels=async()=>js(()=>[...document.querySelectorAll('[role=menu] button,[role=menuitem]')].map(b=>b.getAttribute('data-menu-label')||b.textContent.replace(/\s*[▸›]\s*$/,'').trim()));
 const closeMenu=async()=>{await js(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));await pause(60);};
 const rowNames=()=>js(()=>[...document.querySelectorAll('#tree .tree-row,#tree [data-path],#tree button')].map(x=>x.textContent.trim()));
 try{
  await pause(1100);
  const projects=Menu.getApplicationMenu().items.find(i=>i.label==='Projects');
  check(!!projects&&!Menu.getApplicationMenu().items.some(i=>i.label==='Workspaces'),'The menu bar has Projects in place of Workspaces');
  check(projects.submenu.items.find(i=>i.label==='New Project…').accelerator==='CmdOrCtrl+Shift+N'&&projects.submenu.items.find(i=>i.label==='Add Folder…').accelerator==='CmdOrCtrl+Shift+A','New Project and Add Folder have their shortcuts');

  dialog.showSaveDialog=async()=>({canceled:false,filePath:made});
  const project=await js(()=>window.notemind.workspaceNew());
  check(project.file===made&&project.name==='Made'&&fs.existsSync(made),'New Project writes an empty .nmpr named by its file');
  check(JSON.parse(read(made)).version===2&&JSON.parse(read(made)).files.length===0,'A new project file is version 2 with no files');
  const renamed=await js(project=>window.notemind.workspaceRename(project,'Renamed'),project);
  check(renamed.file===path.join(root,'Renamed.nmpr')&&fs.existsSync(renamed.file)&&!fs.existsSync(made)&&renamed.id===project.id,'Renaming a project renames its file and keeps its identity');
  const recent=await js(()=>window.notemind.workspaceRecent());
  check(recent.length===1&&recent[0].name==='Renamed'&&recent[0].exists,'Open Recent lists the project under its new name');
  const reopened=await js(file=>window.notemind.workspaceOpenPath(file),renamed.file);
  check(reopened.id===project.id&&reopened.name==='Renamed','Opening the file again finds the same project');

  await js(()=>document.getElementById('projectMenu').click());await pause(250);
  const labels=await menuLabels();
  for(const label of ['New Project…','Open Project…','Open Recent','Save Project As…','Rename Project…','Add to Project'])check(labels.includes(label),'Project menu offers '+label);
  check(!labels.some(l=>/Workspace/.test(l)&&l!=='Open Default Workspace'),'The project menu no longer says Workspace');
  await closeMenu();

  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[notes]});
  await js(()=>document.getElementById('chooseFolder').click());await pause(500);
  check(read(defaultFile).includes(JSON.stringify(notes)),'Adding a folder saves the Default Workspace file at once');
  check(await js(()=>document.body.innerText.includes('My Notes')&&document.body.innerText.includes('One.md')),'The added folder and its notes show in the sidebar');
  await js(()=>window.dispatchEvent(new CustomEvent('notemind-command',{detail:'undoFile'})));await pause(500);
  check(!read(defaultFile).includes(JSON.stringify(notes)),'Undo takes the folder out of the project file again');
  await js(()=>window.dispatchEvent(new CustomEvent('notemind-command',{detail:'redoFile'})));await pause(500);
  check(read(defaultFile).includes(JSON.stringify(notes)),'Redo puts the folder back');

  const attached=path.join(root,'With picture.nm');
  fs.writeFileSync(attached,format.encode({id:'existing-file',text:'Other project’s note',assets:{}}));
  const [seed]=await js(async(project,attached)=>(await window.notemind.workspacePut({...project,files:[attached]})).filter(item=>item.id===project.id),reopened,attached);
  fs.writeFileSync(path.join(root,'workspace.json'),JSON.stringify(seed));
  const other=new BrowserWindow({show:false,focusable:false,width:1440,height:920,webPreferences:{preload:path.join(appSource,'preload', 'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,partition:'project-sidebar-fixture'}});
  other.webContents.setBackgroundThrottling(false);
  await other.loadFile(path.join(appSource,'renderer', 'index.html'));
  const there=(fn,...args)=>other.webContents.executeJavaScript('('+fn.toString()+')('+args.map(x=>JSON.stringify(x)).join(',')+')');
  const hasRow=(page,file)=>page(file=>[...document.querySelectorAll('#sidebarTree [data-path]')].some(row=>row.dataset.path===file),file);
  await wait(()=>hasRow(there,attached));
  const drag=async (from,file)=>{
   await wait(()=>hasRow(from,file));
   return from(file=>{
    const row=[...document.querySelectorAll('#sidebarTree [data-path]')].find(item=>item.dataset.path===file);
    if(!row?.draggable)throw Error('Notepad row is not draggable');
    const dataTransfer=new DataTransfer();
    row.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer}));
    const items=dataTransfer.types.map(type=>[type,dataTransfer.getData(type)]);
    row.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer}));
    return items;
   },file);
  };
  const drop=(to,items,directory=null)=>to((items,directory)=>{
   const target=directory?[...document.querySelectorAll('#sidebarTree .section-row')].find(row=>row.dataset.path===directory):document.getElementById('sidebarTree');
   const dataTransfer=new DataTransfer();
   for(const [type,value] of items)dataTransfer.setData(type,value);
   const over=new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer});
   target.dispatchEvent(over);
   const marked=directory?target.classList.contains('drop-target'):target.closest('#sidebar').classList.contains('drop-target');
   target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
   return over.defaultPrevented&&marked;
  },items,directory);
  const payload=await drag(js,notepad),copied=path.join(root,'With picture (2).nm');
  check(await drop(there,payload),'the receiving sidebar offers a copy target');
  await wait(async()=>await hasRow(there,copied)&&read(reopened.file).includes('With picture (2).nm'));
  const decoded=format.decode(fs.readFileSync(copied));
  check(decoded.id!==original.id&&decoded.text===original.text&&decoded.assets[picture]===embedded&&format.decode(fs.readFileSync(notepad)).id===original.id&&format.decode(fs.readFileSync(attached)).id==='existing-file','the destination project links an independent copy with its embedded image, leaving both originals intact');
  const fileCommand=(to,detail)=>to(detail=>window.dispatchEvent(new CustomEvent('notemind-command',{detail})),detail);
  await fileCommand(there,'undoFile');
  await wait(async()=>!fs.existsSync(copied)&&!await hasRow(there,copied)&&!read(reopened.file).includes('With picture (2).nm'));
  await fileCommand(there,'redoFile');
  await wait(async()=>await hasRow(there,copied)&&read(reopened.file).includes('With picture (2).nm'));
  check(format.decode(fs.readFileSync(copied)).id===decoded.id,'one file Undo removes the copy and link, and Redo restores both');

  await there(()=>document.querySelector('[data-bar=sidebar-new-menu]').click());
  check(await there(()=>{const item=document.querySelector('.float-menu [data-menu-label="New Section…"]');if(!item||item.disabled)return false;item.click();return true;}),'New Section is enabled in a project with individual file links and no folders');
  await wait(()=>there(()=>!!document.querySelector('dialog.modal form input')));
  await there(()=>{const form=document.querySelector('dialog.modal form');form.querySelector('input').value='Research';form.requestSubmit();});
  const section=path.join(root,'Research');
  await wait(async()=>await hasRow(there,section)&&read(reopened.file).includes('"Research"'));
  check(fs.statSync(section).isDirectory(),'the new section appears in the sidebar and persists in the project file');
  await fileCommand(there,'undoFile');
  await wait(async()=>!fs.existsSync(section)&&!await hasRow(there,section)&&!read(reopened.file).includes('"Research"'));
  await fileCommand(there,'redoFile');
  await wait(async()=>await hasRow(there,section)&&read(reopened.file).includes('"Research"'));
  check(fs.statSync(section).isDirectory(),'one file Undo removes the empty section and project link, and Redo restores both');
  check(await drop(there,payload,section),'a section row offers a copy target');
  await wait(()=>hasRow(there,path.join(section,path.basename(notepad))));
  check(format.decode(fs.readFileSync(path.join(section,path.basename(notepad)))).assets[picture]===embedded,'dropping on a section puts the copied Notepad inside it');
  check(await drop(js,await drag(there,attached),notes),'an individually linked Notepad can start a drag into another project');
  await wait(()=>hasRow(js,path.join(notes,path.basename(copied))));
  for(const theme of ['light','dark']){
   nativeTheme.themeSource=theme;
   await wait(()=>there(theme=>matchMedia('(prefers-color-scheme: '+theme+')').matches,theme));
   fs.writeFileSync(path.join(root,'project-sidebar-'+theme+'.png'),(await other.webContents.capturePage()).toPNG());
  }
  other.destroy();
  fs.writeFileSync(path.join(root,'projects.png'),(await w.webContents.capturePage()).toPNG());
  report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;report.state=await js(()=>document.body.innerText.slice(0,600)).catch(()=>null);}
 fs.writeFileSync('test-results/projects.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
});});require(path.join(appSource,'main', 'main.cjs'));setTimeout(()=>app.exit(1),60000).unref();
