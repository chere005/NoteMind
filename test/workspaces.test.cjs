const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {store,encode,decode}=require('../src/main/workspaces.cjs');
test('workspace registry queues updates and saved workspace preserves links',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-workspaces-'));
 try{const s=store(root),a={id:'a',name:'First',folders:['C:/Notes'],files:['C:/Draft.wm'],excluded:['C:/Notes/Hidden']},b={id:'b',name:'Second',folders:[]};await Promise.all([s.put(a),s.put(b)]);assert.equal((await s.list()).length,2);assert.deepEqual(decode(encode(a)),a);await s.put(a,true);assert.deepEqual(await s.list(),[b]);}finally{await fs.rm(root,{recursive:true,force:true});}
});
test('saved workspaces update atomically and imported metadata cannot choose its own destination',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-workspace-save-'));
 try{const file=path.join(root,'Project.wm'),s=store(path.join(root,'registry')),w={id:'saved',name:'Saved',folders:[],file};await s.put(w);w.folders.push(root);await s.put(w);const loaded=decode(await fs.readFile(file));assert.deepEqual(loaded.folders,[root]);assert.equal(loaded.file,undefined);}finally{await fs.rm(root,{recursive:true,force:true});}
});

test('queued edits can follow the same window but never cross a competing disk revision',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'notemind-workspace-lineage-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const service=require('../src/main/projects.cjs')(root,path.join(root,'Workspaces')),file=path.join(root,'Project.nmpr');
 // The lineage rules belong to a linking (JSON) project; a new project is a container, which the registry never writes.
 const workspaces=require('../src/main/workspaces.cjs'),original={id:workspaces.idFor(file),name:'Project',folders:[],files:[],excluded:[],file},own={owner:1},competing={owner:2};
 await workspaces.save(file,original,{expectedRevision:null});await service.registry.put(original);
 const first=path.join(root,'First'),second=path.join(root,'Second');
 await Promise.all([
  service.registry.put({...original,folders:[first]},false,own),
  service.registry.put({...original,folders:[first,second]},false,own),
 ]);
 const saved=await service.open(file);
 assert.deepEqual(saved.folders,[first,second]);
 await service.registry.put({...saved},false,competing);
 await service.registry.put({...original,folders:[second,first]},false,own);
 const reordered=await service.open(file);
 await assert.rejects(service.registry.put({...original,folders:[]},false,competing),/changed outside/);
 assert.deepEqual((await service.open(file)).folders,[second,first]);

 const external='{"version":2,"folders":["Externally updated"]}\n';
 await fs.writeFile(file,external);
 await assert.rejects(service.registry.put({...reordered,folders:[]},false,own),/changed outside/);
 assert.equal(await fs.readFile(file,'utf8'),external);
 const reopened=await service.reload(saved);
 await service.registry.put({...reopened,folders:[...reopened.folders,first]},false,own);
 await assert.rejects(service.registry.put({...original,folders:[]},false,own),/changed outside/);
 assert.deepEqual((await service.open(file)).folders,[path.join(root,'Externally updated'),first]);
});

test('a link another window adds to the Default Workspace is kept by its open window, while an outside edit still conflicts',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'notemind-workspace-added-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const registry=path.join(root,'Workspaces'),defaultFile=path.join(root,'Default Workspace.nmpr'),{linkDefault}=require('../src/main/project-folder.cjs'),{sameFile}=require('../src/main/workspaces.cjs');
 // Two window processes: each has its own store over the same registry and Default Workspace file.
 const workspaceWindow=store(registry,defaultFile),otherWindow=store(registry,defaultFile),me={owner:1};
 const file=name=>path.join(root,'NoteMind',name),clone=value=>JSON.parse(JSON.stringify(value));
 let state={id:'default',name:'Default Workspace',folders:[],files:[file('A.nm')],excluded:[]};
 const save=async next=>{const items=await workspaceWindow.put(clone(next),false,me),saved=items.find(item=>item.id==='default');state={...next,fileRevision:saved.fileRevision};return saved;};
 await save(state);await save({...state,files:[file('A.nm'),file('B.nm')]});
 const onDisk=async()=>JSON.parse(await fs.readFile(defaultFile,'utf8'));
 // The other window links the Welcome note (Help > Welcome Note there).
 await linkDefault({registry:otherWindow,file:file('Welcome.nm'),same:sameFile,covered:()=>false});
 assert.deepEqual((await onDisk()).files.map(item=>path.basename(item)),['A.nm','B.nm','Welcome.nm']);
 // The workspace window saves its own next change from the revision it knew: no conflict, the link is kept and reported back.
 const saved=await save({...state,files:[...state.files,file('C.nm')]});
 assert.deepEqual((await onDisk()).files.map(item=>path.basename(item)),['A.nm','B.nm','C.nm','Welcome.nm']);
 assert.deepEqual(saved.adoptedLinks,{files:[file('Welcome.nm')],folders:[]});
 assert.equal((await workspaceWindow.list()).find(item=>item.id==='default').adoptedLinks,undefined,'the report is not stored in the registry');
 // Two links from other windows in a row, and a link the workspace window has hidden on purpose.
 state={...state,files:[...state.files,file('Welcome.nm')],excluded:[file('Hidden.nm')]};await save(state);
 await linkDefault({registry:otherWindow,file:file('Second.nm'),same:sameFile,covered:()=>false});
 await linkDefault({registry:otherWindow,file:file('Third.nm'),same:sameFile,covered:()=>false});
 const both=await save({...state,files:[...state.files,file('D.nm')]});
 assert.deepEqual(both.adoptedLinks.files.map(item=>path.basename(item)),['Second.nm','Third.nm']);
 assert.deepEqual((await onDisk()).files.map(item=>path.basename(item)),['A.nm','B.nm','C.nm','Welcome.nm','D.nm','Second.nm','Third.nm']);
 // A real outside edit still conflicts and is left as it is.
 const outside='{"version":2,"folders":[],"files":["Edited elsewhere.nm"]}\n';
 await fs.writeFile(defaultFile,outside);
 await assert.rejects(save({...state,files:[file('A.nm')]}),/changed outside/);
 assert.equal(await fs.readFile(defaultFile,'utf8'),outside);
});
