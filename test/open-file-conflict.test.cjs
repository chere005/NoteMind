'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const {createHash}=require('node:crypto');
const {createRequire}=require('node:module');
const {keyPath}=require('../src/main/path-key.cjs');
const mainPath=require.resolve('../src/main/main.cjs');
const mainSource=require('node:fs').readFileSync(mainPath,'utf8');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

async function fixture(t,response){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-open-conflict-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'Shared.txt'),old=Buffer.from('old shared version'),newer=Buffer.from('new shared version');
 await fs.writeFile(file,newer);
 const recovery={id:'stable-note',path:file,text:'unsaved recovery draft',assets:{},revision:digest(old),dirty:true,visual:false};
 const events=[],store={
  list:async options=>{events.push({kind:'list',options,storedPath:file,requestedPath:options.paths?.[0]});return[{id:recovery.id,path:file}];},
  loadDraft:async()=>{events.push({kind:'load'});return{...recovery};},
  version:async(doc,label)=>events.push({kind:'version',doc,label}),
  register:async doc=>({...doc,id:recovery.id}),
  draft:async doc=>{events.push({kind:'draft',doc});return{...doc,recoveryId:'clean-recovery'};}
 };
 const context={fs,path,process,digest,keyPath,notesStore:store,
  dialog:{showMessageBox:async(...args)=>{events.push({kind:'prompt',args});return{response};}},
  win:{isDestroyed:()=>false},settleDocumentWrites:async()=>{},
  require:createRequire(mainPath)};
 vm.createContext(context);
 const checkStart=mainSource.indexOf('async function checkExternalFile('),openStart=mainSource.indexOf('async function openPath('),openEnd=mainSource.indexOf("ipcMain.handle('open',",openStart);
 vm.runInContext(mainSource.slice(checkStart,openStart),context);
 const open=vm.runInContext('('+mainSource.slice(openStart,openEnd).trim()+')',context);
 return{file,old,newer,events,store,open,check:(...args)=>context.checkExternalFile(...args)};
}

test('reopening a recovered file asks before keeping an older draft',async t=>{
 const f=await fixture(t,1);require('../src/main/file-revision-cache.cjs').shared.clear();
 const opened=await f.open(f.file);
 assert.equal(keyPath(f.events.find(event=>event.kind==='list').storedPath),keyPath(f.file));
 assert.equal(keyPath(f.events.find(event=>event.kind==='list').requestedPath),keyPath(f.file));
 assert.deepEqual(f.events.map(event=>event.kind),['list','load','prompt']);
 assert.equal(opened.text,'unsaved recovery draft');
 assert.equal(opened.externalRevisionKept,digest(f.newer));
 assert.equal(opened.externalCheckHandled,true);
 assert.equal(f.events.filter(event=>event.kind==='prompt').length,1);
 assert.equal(f.events.some(event=>event.kind==='version'),false);
});

test('choosing reload snapshots the recovery draft and adopts the current file',async t=>{
 const f=await fixture(t,0);require('../src/main/file-revision-cache.cjs').shared.clear();
 const opened=await f.open(f.file);
 assert.deepEqual(f.events.map(event=>event.kind),['list','load','prompt','version','draft']);
 assert.equal(opened.text,'new shared version');
 assert.equal(opened.revision,digest(f.newer));
 assert.equal(opened.recoveryId,'clean-recovery');
 assert.equal(opened.externalRevisionChecked,digest(f.newer));
 assert.equal(opened.externalRevisionReloaded,true);
 assert.deepEqual(f.events.filter(event=>event.kind!=='prompt').map(event=>event.kind),['list','load','version','draft']);
 assert.equal(f.events.filter(event=>event.kind==='prompt').length,1);
 assert.equal(f.events.find(event=>event.kind==='draft').doc.dirty,false);
});

test('reloading a file with a password says that the changes made here are lost, because no version of them is kept',async t=>{
 const f=await fixture(t,1),seal=require('../src/archive/nm-seal.cjs'),plain=path.join(path.dirname(f.file),'Plain.nm'),locked=path.join(path.dirname(f.file),'Locked.nm');
 await fs.writeFile(plain,'newer');await fs.writeFile(locked,Buffer.concat([seal.MAGIC,Buffer.alloc(200)]));
 for(const [file,detail,defaultId] of [[plain,/saves a snapshot of your current draft first/,0],[locked,/not in it are lost, because NoteMind keeps no earlier versions/,1]]){
  f.events.length=0;assert.equal((await f.check(file,digest('older'),null,null)).action,'keep');
  const options=f.events.find(event=>event.kind==='prompt').args.at(-1);assert.match(options.detail,detail);assert.equal(options.defaultId,defaultId);
 }
});
