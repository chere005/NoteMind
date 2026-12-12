const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const projects=require('../src/main/projects.cjs'),workspaces=require('../src/main/workspaces.cjs');
// `.wmpr` is the older project extension: opening one renames it to `.nmpr`. Every fixture lives in a disposable folder.
const fixture=async(t,migrationDir)=>{
 const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'notemind-upgrade-'))),home=path.join(dir,'home');await fs.mkdir(home);
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 return {dir,home,service:projects(home,path.join(home,'workspaces'),migrationDir&&path.join(dir,'migrated'))};
};
const text=notes=>JSON.stringify({version:2,folders:[notes],files:[],excluded:[]},null,2)+'\n';

test('a synced replacement never treats earlier project links as stranded folders',async t=>{
 const {dir,service:s}=await fixture(t),file=path.join(dir,'Book.nmpr'),folder=path.join(dir,'Notes');
 const archive=require('../src/archive/nm-project.cjs');
 await fs.mkdir(folder);
 await fs.writeFile(file,text('Notes'));
 const old=await s.open(file);
 await fs.rename(file,path.join(dir,'Old.nmpr'));
 await archive.writeNew(file);
 const next=await s.windowState(old);
 assert.equal(next.container,true);
 assert.equal(next.strandedFolders,undefined);
 await s.registry.put({...next,folders:[folder]});
 assert.deepEqual((await s.windowState(next)).strandedFolders,[folder],'same-container recovery still works');
 await s.registry.put({...next,folders:[folder]});
 await fs.rename(file,path.join(dir,'Previous.nmpr'));
 await archive.writeNew(file);
 assert.equal((await s.windowState(next)).strandedFolders,undefined);
});

test('opening a .wmpr renames it to .nmpr, keeping its id and order and updating the recents',async t=>{
 const {dir,service:s}=await fixture(t),old=path.join(dir,'Book.wmpr'),next=path.join(dir,'Book.nmpr'),notes=path.join(dir,'Notes');
 await fs.writeFile(old,text(notes));
 await s.registry.put({id:'book',name:'Book',folders:[notes],files:[],excluded:[],file:old,order:{[notes]:['b.md','a.md']}});
 await s.recents.remember(old,'project');
 const opened=await s.open(old);
 assert.equal(opened.file,next);assert.equal(opened.id,'book');assert.deepEqual(opened.order,{[notes]:['b.md','a.md']});
 await assert.rejects(()=>fs.access(old));await fs.access(next);
 assert.deepEqual((await s.recents.read()).projects.map(x=>x.path),[next]);
 const entry=(await s.registry.list()).find(x=>x.id==='book');assert.equal(entry.file,next);
 assert.equal((await s.windowState({id:'book',file:old})).file,next);assert.equal((await s.reload({id:'book',file:old})).file,next);
});

test('a .wmpr named only by a registry entry is upgraded when its window starts',async t=>{
 const {dir,service:s}=await fixture(t),old=path.join(dir,'Entry.wmpr'),notes=path.join(dir,'Notes');
 await fs.writeFile(old,text(notes));
 await s.registry.put({id:'entry',name:'Entry',folders:[notes],files:[],excluded:[],file:old});
 const state=await s.windowState({id:'entry'});
 assert.equal(state.file,path.join(dir,'Entry.nmpr'));assert.equal(state.id,'entry');await fs.access(state.file);
});

test('an identical .nmpr beside the .wmpr is used and nothing is deleted',async t=>{
 const {dir,service:s}=await fixture(t),old=path.join(dir,'Same.wmpr'),next=path.join(dir,'Same.nmpr');
 await fs.writeFile(old,text(dir));await fs.writeFile(next,text(dir));
 const opened=await s.open(old);
 assert.equal(opened.file,next);await fs.access(old);await fs.access(next);
});

test('a differing .nmpr leaves the .wmpr in place, and the .wmpr still saves as JSON',async t=>{
 const {dir,service:s}=await fixture(t),old=path.join(dir,'Diff.wmpr'),next=path.join(dir,'Diff.nmpr'),notes=path.join(dir,'Notes');
 await fs.writeFile(old,text(dir));await fs.writeFile(next,text(notes));
 const opened=await s.open(old);
 assert.equal(opened.file,old);
 await s.registry.put({...opened,files:[path.join(dir,'a.md')]});
 assert.deepEqual(JSON.parse(await fs.readFile(old,'utf8')).files,['a.md']);assert.equal(await fs.readFile(next,'utf8'),text(notes));
});

test('a failed rename keeps working on the .wmpr',async t=>{
 const {dir,service:s}=await fixture(t),old=path.join(dir,'Locked.wmpr');
 await fs.writeFile(old,text(dir));
 const real=fs.rename,rename=t.mock.method(fs,'rename',async(from,to)=>{if(/\.wmpr$/.test(from))throw Object.assign(Error('denied'),{code:'EACCES'});return real(from,to);});
 const opened=await s.open(old);
 assert.equal(opened.file,old);assert.ok(rename.mock.callCount()>0);
 rename.mock.restore();
 await s.registry.put({...opened,files:[path.join(dir,'b.md')]});
 assert.deepEqual(JSON.parse(await fs.readFile(old,'utf8')).files,['b.md']);
 await assert.rejects(()=>fs.access(path.join(dir,'Locked.nmpr')));
});

test('the Default Workspace.wmpr in the app folder is upgraded at startup',async t=>{
 const {dir,home,service:s}=await fixture(t),old=path.join(home,'Default Workspace.wmpr'),next=path.join(home,'Default Workspace.nmpr');
 await fs.writeFile(old,text(path.join(dir,'Kept')));
 const state=await s.windowState({id:'default'});
 assert.equal(state.id,'default');assert.deepEqual(state.folders,[path.join(dir,'Kept')]);
 await assert.rejects(()=>fs.access(old));await fs.access(next);
});

test('saving the default project first does not hide an older Default Workspace.wmpr',async t=>{
 const {dir,home,service:s}=await fixture(t);
 await fs.writeFile(path.join(home,'Default Workspace.wmpr'),text(path.join(dir,'Kept')));
 await s.registry.put({id:'default',name:'Default Workspace',folders:[path.join(dir,'Kept')],files:[path.join(dir,'x.md')]});
 await assert.rejects(()=>fs.access(path.join(home,'Default Workspace.wmpr')));
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(home,'Default Workspace.nmpr'),'utf8')).files,[path.join(dir,'x.md')]);
});

test('new, renamed and converted projects are .nmpr',async t=>{
 const {dir,service:s}=await fixture(t);
 const made=await s.create(path.join(dir,'Fresh'));assert.equal(made.file,path.join(dir,'Fresh.nmpr'));await fs.access(made.file);
 const renamed=await s.rename(made,'Other');assert.equal(renamed.file,path.join(dir,'Other.nmpr'));
 const wm=path.join(dir,'Old.wm');
 await fs.writeFile(wm,workspaces.encode({id:'legacy',name:'Old',folders:[path.join(dir,'Notes')],files:[]}));
 const converted=await s.open(wm);assert.equal(converted.file,path.join(dir,'Old.nmpr'));assert.equal(converted.id,'legacy');
});

test('registry-only projects migrate to .nmpr, and an older .wmpr conversion is reused',async t=>{
 const {dir,home,service:s}=await fixture(t,true);
 await fs.mkdir(path.join(home,'workspaces'));
 await fs.writeFile(path.join(home,'workspaces','index.json'),JSON.stringify([{id:'regonly',name:'Reg only',folders:[],files:[]}]));
 const list=await s.registry.migrate();assert.match(list.find(x=>x.id==='regonly').file,/Reg only\.nmpr$/);
 await fs.writeFile(path.join(dir,'Old.wm'),workspaces.encode({id:'legacy',name:'Old',folders:[path.join(dir,'Notes')],files:[]}));
 const first=await s.open(path.join(dir,'Old.wm'));
 // An earlier release converted Old.wm to Old.wmpr; opening Old.wm again finds that file and upgrades it instead of duplicating it.
 await fs.rename(first.file,path.join(dir,'Old.wmpr'));
 const again=await s.open(path.join(dir,'Old.wm'));
 assert.equal(again.file,path.join(dir,'Old.nmpr'));assert.equal(again.id,'legacy');await assert.rejects(()=>fs.access(path.join(dir,'Old 2.nmpr')));
});

test('listing the projects upgrades every registered .wmpr, without opening its window',async t=>{
 const {dir,service:s}=await fixture(t,true),old=path.join(dir,'Listed.wmpr'),next=path.join(dir,'Listed.nmpr'),notes=path.join(dir,'Notes');
 await fs.writeFile(old,text(notes));
 await s.registry.put({id:'listed',name:'Listed',folders:[notes],files:[],excluded:[],file:old});
 const listed=await s.registry.migrate();
 assert.equal(listed.find(x=>x.id==='listed').file,next);
 await assert.rejects(()=>fs.access(old));await fs.access(next);
 assert.equal((await s.registry.list()).find(x=>x.id==='listed').file,next);
});
