require('./disable-native-pen.cjs');
const {app,BrowserWindow,dialog,Menu,nativeTheme,shell}=require('electron'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),{readNote}=require('./helpers/read-note.cjs');
const format=require('../src/archive/notepad-format.cjs'),zip=require('../src/archive/nm-zip.cjs');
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
 const contents=async file=>{const archive=await zip.openArchive(file);try{const out=new Map();for(const entry of archive.entries)out.set(entry.name,await zip.readEntry(archive,entry));return out;}finally{await archive.close();}};
 const menuLabels=async()=>js(()=>[...document.querySelectorAll('[role=menu] button,[role=menuitem]')].map(b=>b.getAttribute('data-menu-label')||b.textContent.replace(/\s*[▸›]\s*$/,'').trim()));
 const closeMenu=async()=>{await js(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));await pause(60);};
 const rowNames=()=>js(()=>[...document.querySelectorAll('#tree .tree-row,#tree [data-path],#tree button')].map(x=>x.textContent.trim()));
 try{
  await pause(1100);
  const projects=Menu.getApplicationMenu().items.find(i=>i.label==='Projects');
  check(!!projects&&!Menu.getApplicationMenu().items.some(i=>i.label==='Workspaces'),'The menu bar has Projects in place of Workspaces');
  check(projects.submenu.items.find(i=>i.label==='New Project…').accelerator==='CmdOrCtrl+Shift+N'&&projects.submenu.items.find(i=>i.label==='Add Folder…').accelerator==='CmdOrCtrl+Shift+A','New Project and Add Folder have their shortcuts');

  // New Project is NoteMind's own window: a name, a folder and an optional password.
  dialog.showSaveDialog=async()=>{throw Error('the system save dialog is not used');};
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root]});
  const creating=js(()=>window.notemind.workspaceNew());let ask;creating.catch(()=>{});
  await wait(async()=>(ask=BrowserWindow.getAllWindows().find(b=>!b.isDestroyed()&&/password\.html/.test(b.webContents.getURL())&&!b.webContents.isLoading()))&&ask.webContents.executeJavaScript("!!document.getElementById('title').textContent"));
  await ask.webContents.executeJavaScript("(()=>{const name=document.getElementById('name');name.value='Made';name.dispatchEvent(new Event('input'));document.getElementById('choose').click();return true})()");
  await wait(()=>ask.webContents.executeJavaScript(`document.getElementById('folder').title===${JSON.stringify(root)}`));
  void ask.webContents.executeJavaScript("document.getElementById('ok').click();true").catch(()=>{});
  const project=await creating;
  check(project.file===made&&project.name==='Made'&&fs.existsSync(made),'New Project writes an empty .nmpr named by its file');
  const inside=await contents(made);
  check(JSON.parse(inside.get('project.json')).version===3&&JSON.parse(inside.get('project.json')).items.length===0&&![...inside.keys()].some(name=>name.startsWith('notes/')),'A new project file is a version 3 container with no notes');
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

  // A project of an older NoteMind lists links until its first save here. Its window is where the dragged Notepad comes from.
  const earlier=path.join(root,'Earlier.nmpr'),attached=path.join(root,'With picture.nm'),home=path.join(root,'NoteMind'),taken=path.join(home,'With picture.nm');
  fs.writeFileSync(attached,format.encode({...original,id:'linked-note'}));
  fs.mkdirSync(home,{recursive:true});fs.writeFileSync(taken,format.encode({id:'existing-file',text:'Another note of that name',assets:{}}));
  fs.writeFileSync(earlier,JSON.stringify({version:2,folders:[],files:[attached],excluded:[]}));
  const linking=await js(file=>window.notemind.workspaceOpenPath(file),earlier);
  check(!linking.container&&linking.files.length===1,'A project file of an older version opens as the links it holds');
  fs.writeFileSync(path.join(root,'workspace.json'),JSON.stringify(linking));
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
  const payload=await drag(there,attached),copied=path.join(home,'With picture (2).nm');
  check(await drop(js,payload),'the receiving sidebar offers a copy target');
  await wait(async()=>fs.existsSync(copied)&&await hasRow(js,copied));
  const decoded=await readNote(copied);
  check(decoded.id!=='linked-note'&&decoded.text===original.text&&decoded.assets[picture]===embedded&&(await readNote(attached)).id==='linked-note'&&(await readNote(taken)).id==='existing-file','an individually linked Notepad drops into the Default Workspace as an independent copy with its embedded image, leaving both originals intact');
  const fileCommand=(to,detail)=>to(detail=>window.dispatchEvent(new CustomEvent('notemind-command',{detail})),detail);
  await fileCommand(js,'undoFile');
  await wait(async()=>!fs.existsSync(copied)&&!await hasRow(js,copied));
  await fileCommand(js,'redoFile');
  await wait(async()=>fs.existsSync(copied)&&await hasRow(js,copied));
  check((await readNote(copied)).id===decoded.id,'one file Undo removes the copy and its row, and Redo restores both');

  const newSection=async(to,name)=>{
   await to(()=>document.querySelector('[data-bar=sidebar-new-menu]').click());
   check(await to(()=>{const item=document.querySelector('.float-menu [data-menu-label="New Section…"]');if(!item||item.disabled)return false;item.click();return true;}),'New Section is enabled');
   await wait(()=>to(()=>!!document.querySelector('dialog.modal form input')));
   await to(name=>{const form=document.querySelector('dialog.modal form');form.querySelector('input').value=name;form.requestSubmit();},name);
  };
  await newSection(js,'Research');
  const section=path.join(home,'Research');
  await wait(async()=>await hasRow(js,section)&&read(defaultFile).includes(JSON.stringify(section)));
  check(fs.statSync(section).isDirectory(),'the new section appears in the sidebar and persists in the project file');
  await fileCommand(js,'undoFile');
  await wait(async()=>!fs.existsSync(section)&&!await hasRow(js,section)&&!read(defaultFile).includes(JSON.stringify(section)));
  await fileCommand(js,'redoFile');
  await wait(async()=>await hasRow(js,section)&&read(defaultFile).includes(JSON.stringify(section)));
  check(fs.statSync(section).isDirectory(),'one file Undo removes the empty section and project link, and Redo restores both');
  check(await drop(js,payload,section),'a section row offers a copy target');
  await wait(()=>hasRow(js,path.join(section,path.basename(attached))));
  check((await readNote(path.join(section,path.basename(attached)))).assets[picture]===embedded,'dropping on a section puts the copied Notepad inside it');
  check(JSON.parse(read(earlier)).files.length===1,'dragging out of the older project leaves its file as it was');

  // The project made above holds its notes itself: a drop is taken in, and a section is a group in the file, not a folder beside it.
  fs.writeFileSync(path.join(root,'workspace.json'),JSON.stringify(reopened));
  await other.loadFile(path.join(appSource,'renderer', 'index.html'));
  await wait(()=>there(()=>!!document.querySelector('#sidebarTree .sidebar-empty')));
  check(await drop(there,await drag(js,notepad)),'a self-contained project offers a copy target');
  await wait(()=>there(()=>[...document.querySelectorAll('#sidebarTree .project-row')].some(row=>row.textContent.includes('With picture'))));
  const held=await contents(reopened.file),documentName=[...held.keys()].find(name=>/^notes\/[^/]+\/document\.md$/.test(name)),part=documentName.slice(0,-'document.md'.length);
  check(JSON.parse(held.get(part+'manifest.json')).id!==original.id&&held.get(documentName).toString().startsWith('# With picture')&&[...held].some(([name,bytes])=>name.startsWith(part)&&name.endsWith('/diagram.svg')&&bytes.toString('base64')===embedded)&&(await readNote(notepad)).id===original.id,'the dropped Notepad is an independent copy inside the project file, with its embedded image');
  const beside=fs.readdirSync(root).sort().join();
  await newSection(there,'Research');
  await wait(async()=>(await there(file=>window.notemind.project.tree(file),reopened.file)).rows.some(row=>row.type==='group'&&row.name==='Research'));
  check(fs.readdirSync(root).sort().join()===beside,'a section of a self-contained project makes no folder beside it');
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
