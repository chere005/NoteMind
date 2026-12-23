// The real sidebar page (shell.js with sidebar-order.js, sidebar-drag.js and note-names.js) in a vm on a small stand-in for the page, over the real
// main process code of test/library-fixes-main.cjs plus notes-ipc.cjs, features.cjs and project-ipc.cjs with Electron stubbed.
// Dialog answers come from h.pick (folder, files, name), h.dialog.picked and h.answer.file (Restore To).
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),Module=require('node:module'),{EventEmitter}=require('node:events');
const {library}=require('../library-fixes-main.cjs'),source=file=>require.resolve('../../src/main/'+file);
// Loads a main process module with `electron` replaced.
const withElectron=(electron,file,run)=>{const load=Module._load,at=source(file);Module._load=function(request,...rest){return request==='electron'?electron:load.call(this,request,...rest);};try{delete require.cache[at];return run(require(at));}finally{Module._load=load;}};
async function setup(t){
 const h=await library(t),notesHandlers=new Map(),handlers=new Map(),data=path.join(h.root,'data');h.answer={};h.pick={};
 const notes=withElectron({app:Object.assign(new EventEmitter(),{getPath:()=>data}),ipcMain:{handle:(name,run)=>notesHandlers.set(name,run),on(){}},dialog:{showSaveDialog:async(_,options)=>{h.asked=options;return {canceled:false,filePath:h.answer.file};}},BrowserWindow:{getAllWindows:()=>[]}},
  'notes-ipc.cjs',install=>install({store:h.store,getWin:()=>null,documentIO:{},openPath:h.open,saveDocument:h.save,isOpenFile:file=>!!h.nmFiles.sessions().get(file)}));
 t.after(()=>notes.dispose?.().catch(()=>{}));
 h.ipc=(name,...args)=>notesHandlers.get(name)({},...args);
 const app=Object.assign(new EventEmitter(),{getPath:()=>data,whenReady:()=>new Promise(()=>{})});
 const projectIpc=require(source('project-ipc.cjs'))({ipcMain:{handle(){}},dialog:h.dialog,getWin:()=>null,nmFiles:h.nmFiles,projectService:h.projectService,notesStore:h.store});
 const features=(service,into)=>withElectron({app,dialog:{},ipcMain:{handle:(name,run)=>into.set(name,run),on(){}}},'features.cjs',install=>install(()=>null,service,projectIpc));
 features(h.projectService,handlers);h.features=(name,...args)=>handlers.get(name)({sender:{id:1}},...args);
 // Another window is another process: its own project service (and accepted save lineage) on the same files.
 h.other=()=>{const mine=new Map(),service=require(source('projects.cjs'))(data,path.join(data,'workspaces'));features(service,mine);return {...h,projectService:service,features:(name,...args)=>mine.get(name)({sender:{id:2}},...args),pick:{}};};
 return h;
}
const S=path.join(__dirname,'../../src/renderer/'),main=file=>require(source(file));
// The stand-in for an element: what shell.js reads and sets of one.
class El{
 constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.style={setProperty(){},removeProperty(){}};this.attrs={};this.handlers={};this._class='';this.hidden=false;this._text='';this.parentNode=null;this.value='';}
 get className(){return this._class;}set className(v){this._class=v;}
 get classList(){const me=this,set=()=>new Set(me._class.split(/\s+/).filter(Boolean)),put=s=>{me._class=[...s].join(' ');};return {add:(...n)=>{const s=set();n.forEach(x=>s.add(x));put(s);},remove:(...n)=>{const s=set();n.forEach(x=>s.delete(x));put(s);},toggle:(n,on)=>{const s=set();(on??!s.has(n))?s.add(n):s.delete(n);put(s);},contains:n=>set().has(n)};}
 get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}set textContent(v){this._text=String(v);this.children=[];}
 set innerHTML(v){this.children=[];this._text='';for(const m of String(v).matchAll(/<(\w+)[^>]*?(?:class="([^"]*)")?[^>]*>/g)){const c=new El(m[1]);c._class=m[2]||'';this.append(c);}}
 get firstElementChild(){return this.children[0]||null;}get firstChild(){return this.children[0]||null;}get lastChild(){return this.children.at(-1)||null;}get nextSibling(){return null;}
 get isConnected(){return true;}get parentElement(){return this.parentNode||new El();}
 append(...n){for(const x of n){if(x instanceof El){x.parentNode=this;if(x.tagName==='FRAGMENT'){this.append(...x.children);continue;}this.children.push(x);}else this._text+=String(x);}}
 prepend(...n){for(const x of n){x.parentNode=this;this.children.unshift(x);}}after(){}before(){}
 replaceChildren(...n){this.children=[];this._text='';this.append(...n);}replaceWith(){}remove(){}
 setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return this.attrs[k]??null;}removeAttribute(k){delete this.attrs[k];}
 addEventListener(t,f){(this.handlers[t]||=[]).push(f);}removeEventListener(){}dispatchEvent(e){this['on'+e.type]?.(e);(this.handlers[e.type]||[]).forEach(f=>f(e));return !e.defaultPrevented;}
 click(){this.onclick?.({stopPropagation(){},preventDefault(){},target:this});}focus(){}select(){}contains(){return false;}closest(){return null;}matches(){return false;}scrollIntoView(){}setPointerCapture(){}
 all(){return this.children.flatMap(c=>[c,...c.all()]);}
 querySelectorAll(q){const parts=q.split(',').map(s=>s.trim());return this.all().filter(e=>parts.some(p=>/^\.[\w.-]+$/.test(p)&&p.slice(1).split('.').every(c=>e.classList.contains(c))));}
 querySelector(q){return this.querySelectorAll(q)[0]||(/^\./.test(q)&&!/\s/.test(q)?null:new El());}
 getBoundingClientRect(){return {left:0,top:0,right:0,bottom:0,width:200,height:20};}
}
// One window showing the project `id`. command(id) is a menu bar command, projectMenu() the entries of the project's menu, rows() the sidebar's file rows.
async function page(h,{id='default',tabs=[],storage={}}={}){
 const nodes=new Map(),byId=i=>{if(!nodes.has(i))nodes.set(i,Object.assign(new El(),{id:i}));return nodes.get(i);};
 const win=new El(),doc=new El();win.innerWidth=1400;win.innerHeight=900;
 Object.assign(doc,{getElementById:byId,createElement:t=>new El(t),createDocumentFragment:()=>new El('fragment'),body:new El('body'),activeElement:null});
 const said=[],status=byId('status');Object.defineProperty(status,'textContent',{get:()=>said.at(-1)||'',set:v=>{said.push(v);}});
 const store=new Map(Object.entries(storage)),features=h.features,{listing,directoryTree}=main('project-folder.cjs');
 const api={platform:process.platform,workspaceList:async()=>structuredClone(await features('workspace-list')),workspaceForgotten:()=>features('workspace-forgotten'),workspacePut:(w,r,added)=>features('workspace-put',structuredClone(w),r,added),workspaceSeed:async()=>structuredClone(await h.projectService.windowState(id==='default'?null:{id})),workspaceRecent:()=>features('workspace-recent'),
  watchFolders:async()=>{},projectFolder:async()=>listing(h.notes),listFolder:async f=>(await directoryTree(f)).sections,searchFolder:async()=>[],chooseFolder:async()=>h.pick.folder,chooseFiles:async()=>h.pick.files,projectHistory:async()=>{},onFoldersChanged(){},
  renameEntry:(p,n)=>h.run('rename-entry',p,n),moveEntry:(p,f)=>h.run('move-entry',p,f),trashEntry:p=>h.run('trash-entry',p),duplicateEntry:p=>h.run('duplicate-entry',p),createFolder:(p,n)=>h.run('create-folder',p,n),copyProjectNotepad:(...a)=>h.run('copy-project-notepad',...a),
  notes:{deletedPaths:()=>h.store.deletedPaths(),scan:async()=>({aliases:[]}),list:f=>h.store.list(f),settings:p=>h.store.settings(p),filesPresence:f=>main('file-presence.cjs').presence(f,{documents:h.notes})},
  project:{tree:(f,q)=>h.run('project-tree',f,q),importPaths:(f,p,a)=>h.run('project-import-paths',f,p,a),importDialog:(f,p,folders)=>h.run('project-import',f,p,folders),newGroup:(f,n,p)=>h.run('project-new-group',f,n,p)}};
 class CustomEvent{constructor(type,o){this.type=type;this.detail=o?.detail;}preventDefault(){this.defaultPrevented=true;}stopPropagation(){}}
 class Event extends CustomEvent{}
 Object.assign(win,{notemind:api,notemindMenu(){},notemindFloatingMenu:(items)=>{h.menu=items;},NoteMindErrors:{prefixed:(a,e)=>a+': '+e.message,report(){}},NoteMindNotes:{flush:async()=>{},trash:async()=>{}},NoteMindProjectTree:{render:({project})=>{h.treeOf=project;},installDrop(){}},notemindPrompt:async()=>h.pick.name,document:doc,matchMedia:()=>({matches:false,addEventListener(){}}),navigator:{platform:process.platform==='win32'?'Win32':'MacIntel',userAgent:''}});
 const g={window:win,document:doc,localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},CustomEvent,Event,console,setTimeout,clearTimeout,queueMicrotask,structuredClone,confirm:()=>true,alert(){},innerWidth:1400,innerHeight:900,tabs,crypto:globalThis.crypto,getComputedStyle:()=>({width:'240px'}),navigator:win.navigator};
 g.globalThis=g;vm.createContext(g);
 g.notePathKey=f=>String(f).replace(/\\/g,'/').replace(/\/$/,'').toLowerCase();win.notePathKey=g.notePathKey;
 for(const file of ['sidebar-order.js','sidebar-drag.js','note-names.js'])vm.runInContext(fs.readFileSync(S+file,'utf8'),g,{filename:file});
 for(const k of ['sidebarOrder','sidebarDrag'])win[k]||=g[k];for(const k of ['NoteMindNames','NoteMindSidebar'])if(win[k])g[k]=win[k];
 vm.runInContext(fs.readFileSync(S+'shell.js','utf8'),g,{filename:'shell.js'});
 const settle=async(ms=250)=>{for(let i=0;i<4;i++)await new Promise(r=>setTimeout(r,ms/4));};await settle(500);
 const command=async detail=>{win.dispatchEvent(new CustomEvent('notemind-command',{detail}));const b=nodes.get(detail);b?.onclick?.({});await settle(400);};
 const rows=()=>byId('sidebarTree').children.filter(c=>c.classList.contains('tree-row')).map(c=>c.dataset.path?path.basename(c.dataset.path):'draft '+c.dataset.noteId);
 return {win,doc,byId,said,command,settle,rows,store,fire:(type,detail)=>win.dispatchEvent(new CustomEvent(type,{detail})),open:async p=>{win.dispatchEvent(new CustomEvent('notemind-document',{detail:{path:p,drafts:h.drafts||[]}}));await settle();},projectMenu:async()=>{byId('projectMenu').onclick();await settle(400);return h.menu;}};
}
module.exports={setup,page};
