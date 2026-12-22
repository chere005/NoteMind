const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),raw=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const linking=require('./helpers/linking-project.cjs');
const source=raw.readFileSync(require.resolve('../src/main/features.cjs'),'utf8'),main=raw.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),tick=()=>new Promise(setImmediate),gate=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return{promise,resolve,reject}};
async function until(check){for(let n=0;n<200;n++){if(check())return;await new Promise(resolve=>setTimeout(resolve,1))}assert.fail('Expected accepted guarded write')}
async function fixture(t,{core=true,projects=false}={}){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'notemind-feature-quit-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));const app=new EventEmitter(),handlers=new Map(),quits=[],writes=gate(),archive=[],writeGates=[writes];let writing=false,transport,preferenceRenames=0;app.isPackaged=true;app.getPath=()=>root;app.whenReady=()=>new Promise(()=>{});app.quit=()=>{const event={prevented:false,preventDefault(){this.prevented=true}};app.emit('will-quit',event);quits.push(event.prevented)};
 const relative=require('node:module').createRequire(require.resolve('../src/main/features.cjs')),guard=relative('./guarded-write.cjs'),loaded={exports:{}},bytes=Buffer.from('encoded drawing receipt');vm.runInNewContext(source,{module:loaded,exports:loaded.exports,Buffer,process,setTimeout,clearTimeout,console,require:id=>id==='node:fs/promises'?{...fs,writeFile:async(file,...args)=>{if(file===path.join(root,'python.json')){writing=true;await writes.promise;}return fs.writeFile(file,...args)},rename:async(from,to)=>{if(path.dirname(to)===path.join(root,'notemind-preferences')){writing=true;await(writeGates[preferenceRenames++]||writes).promise;}return fs.rename(from,to)}}:id==='electron'?{app,ipcMain:{on(){},handle:(name,fn)=>handlers.set(name,fn)},dialog:{showSaveDialog:async()=>({canceled:false,filePath:path.join(root,'image.svg')}),showOpenDialog:async()=>({canceled:false,filePaths:[path.join(root,'Project.nmpr')]})}}:id==='node:child_process'?{spawn:()=>{const child=Object.assign(new EventEmitter(),{pid:12345,unref(){}});setImmediate(()=>child.emit('spawn'));return child}}:id==='./guarded-write.cjs'?{...guard,replaceIfUnchanged:async(...args)=>{writing=true;await writes.promise;return guard.replaceIfUnchanged(...args)}}:id==='../archive/archive-codec.cjs'?{encodeWithDigest:async()=>({bytes,revision:'drawing-revision'}),encodeDrawingOwned:async()=>({bytes,revision:'drawing-revision'})}:id==='../ink/drawing-save-transport.cjs'?{installDrawingSaveTransport:ipc=>transport=relative(id).installDrawingSaveTransport(ipc)}:relative(id)});const projectService=projects?relative('./projects.cjs')(root,path.join(root,'Workspaces'),path.join(root,'Projects')):{home:root,root,registry:{},recents:{}},features=loaded.exports(()=>null,projectService),noop={dispose:async()=>{}};
 const start=main.indexOf('let coreQuitReady'),end=main.indexOf('\n\nlet cameraWrite',start);if(core)vm.runInNewContext(main.slice(start,end),{app,Promise,AggregateError,console,features,fileOperationRequests:noop,sheetReads:noop,sheetLoads:noop,sheetUploads:noop,cameraUploads:noop,imagePickerIPC:noop,documentIO:noop,pdfReferences:noop,notesIPC:{stop:async()=>{},dispose:async()=>{}},sheetWrite:Promise.resolve(),cameraWrite:Promise.resolve(),sheetPersistenceService:noop,cameraPersistenceService:noop,require:id=>{assert.equal(id,'../archive/archive-codec.cjs');return{dispose:async()=>{archive.push('retired')}}}});
 return{app,root,writes,quits,archive,features,handlers,projectService,writeGates,preferenceRenames:()=>preferenceRenames,transport:()=>transport,writing:()=>writing,save:()=>handlers.get('save-pane')({}, {name:'Drawing',aspect:1,strokes:[]},'PHN2Zy8+',path.join(root,'drawing.wm'),{versioned:true}),image:()=>handlers.get('export-image')({},'PHN2Zy8+','svg'),preference:()=>handlers.get('preference-set')({},'pen',{width:3})};
}
for(const operation of['save','image'])test('actual Core final quit keeps feature '+operation+' owned through guarded file publication',async t=>{
 const h=await fixture(t),saving=h[operation]();await until(h.writing);h.app.quit();await tick();await tick();assert.deepEqual(h.archive,[],'Archive/core retirement must wait the accepted output write');assert.ok(h.quits.every(prevented=>prevented));h.writes.resolve();await saving;await tick();assert.equal(h.quits.at(-1),false);assert.equal(h.archive.length,1);
});

test('repeated final quit retains consumed drawing payload ownership until output finally retires it',async t=>{
 const h=await fixture(t),owner=new EventEmitter();owner.isDestroyed=()=>false;const graphics=require('../src/shared/graphics-pane.js'),data=Buffer.from(graphics.encodeBytes({name:'Drawing',aspect:1,strokes:[]})).toString('base64'),image='PHN2Zy8+',values={graphics:data,image},header=Object.fromEntries(Object.entries(values).map(([key,text])=>[key,{bytes:Buffer.from(text,'base64').length,chars:text.length}])),opened=h.handlers.get('drawing-save-begin')({sender:owner},header);for(const[stream,text]of Object.entries(values))h.handlers.get('drawing-save-write')({sender:owner},opened.token,{stream,offset:0,data:text});const saving=h.handlers.get('save-pane')({sender:owner},{drawingUpload:opened.token},null,path.join(h.root,'uploaded.wm'),{versioned:true});await until(h.writing);h.app.quit();h.app.quit();await tick();assert.equal(h.transport().stats().sessions,1);assert.deepEqual(h.archive,[]);await assert.rejects(h.image(),/closing/);h.writes.resolve();await saving;await tick();assert.deepEqual(h.transport().stats(),{bytes:0,sessions:0,owners:0});assert.equal(h.quits.at(-1),false);assert.equal(h.archive.length,1);assert.equal((await fs.readFile(path.join(h.root,'uploaded.wm'))).toString(),'encoded drawing receipt');
});
test('a failed accepted output settles its caller without poisoning quit or replaying the file write',async t=>{
 const h=await fixture(t),saving=h.save(),rejected=assert.rejects(saving,/output disk failed/);await until(h.writing);h.app.quit();h.writes.reject(Error('output disk failed'));await rejected;await tick();await tick();assert.equal(h.quits.at(-1),false);assert.equal(h.archive.length,1);await assert.rejects(h.save(),/closing/);await assert.rejects(fs.stat(path.join(h.root,'drawing.wm')),{code:'ENOENT'});
});
test('cleanup rejection retains closed admission and another quit retries cleanup without replaying accepted output',async t=>{
 const h=await fixture(t),dispose=h.transport().dispose.bind(h.transport());let attempts=0;h.transport().dispose=()=>{attempts++;if(attempts===1)throw Error('retirement failed');return dispose()};await assert.rejects(h.features.dispose(),/retirement failed/);await assert.rejects(h.image(),/closing/);await h.features.dispose();assert.equal(attempts,2);await h.features.dispose();assert.equal(attempts,2);
});

test('standalone feature quit barrier is idempotent and waits the same accepted output receipt',async t=>{
 const h=await fixture(t,{core:false}),saving=h.image();await until(h.writing);h.app.quit();h.app.quit();await tick();assert.ok(h.quits.every(prevented=>prevented));const retirement=h.features.dispose();let settled=false;void retirement.then(()=>settled=true);await tick();assert.equal(settled,false);h.writes.resolve();await saving;await retirement;await tick();assert.equal(h.quits.at(-1),false);assert.deepEqual(h.archive,[]);
});

test('actual Core final quit joins an accepted preference checkpoint before final rename',async t=>{
 const h=await fixture(t),saving=h.preference();await until(h.writing);h.app.quit();await tick();await tick();assert.deepEqual(h.archive,[],'Accepted preference publication must finish before final quit');h.writes.resolve();await saving;await tick();assert.equal(h.quits.at(-1),false);assert.deepEqual(JSON.parse(await fs.readFile(path.join(h.root,'notemind-preferences','pen.json'),'utf8')),{width:3});
});

test('shutdown joins every already accepted per-key preference tail, including one queued behind a failed predecessor',async t=>{
 for(const failure of[false,true])await t.test(failure?'first failed':'both committed',async t=>{const h=await fixture(t),second=gate();h.writeGates.push(second);const first=h.preference(),firstResult=failure?assert.rejects(first,/first preference write failed/):first,latest=h.handlers.get('preference-set')({},'pen',{width:7});await until(()=>h.preferenceRenames()===1);h.app.quit();if(failure)h.writes.reject(Error('first preference write failed'));else h.writes.resolve();await firstResult;await until(()=>h.preferenceRenames()===2);assert.deepEqual(h.archive,[]);assert.ok(h.quits.every(prevented=>prevented));await assert.rejects(h.preference(),/closing/);second.resolve();await latest;await tick();assert.equal(h.quits.at(-1),false);assert.equal(h.preferenceRenames(),2);assert.deepEqual(JSON.parse(await fs.readFile(path.join(h.root,'notemind-preferences','pen.json'),'utf8')),{width:7});const remaining=await fs.readdir(path.join(h.root,'notemind-preferences'));assert.deepEqual(remaining,['pen.json']);});
});

test('actual accepted workspace registry checkpoint remains owned before Core final quit',async t=>{
 const h=await fixture(t,{projects:true}),file=path.join(h.root,'Project.nmpr'),project=await linking(h.projectService,file),rename=fs.rename;let writing=false;t.mock.method(fs,'rename',async(from,to,...args)=>{if(to===file){writing=true;await h.writes.promise;}return rename(from,to,...args)});const saving=h.handlers.get('workspace-put')({}, {...project,files:[path.join(h.root,'New note.nm')]});await until(()=>writing);h.app.quit();await tick();await tick();assert.deepEqual(h.archive,[],'Accepted project checkpoint must finish before final quit');h.writes.resolve();await saving;await tick();assert.equal(h.quits.at(-1),false);assert.deepEqual((await require('../src/main/workspaces.cjs').readProject(file)).files,[path.join(h.root,'New note.nm')]);
});

async function holdProjectCheckpoint(t,h,channel,args,checkpoint){
 const rename=fs.rename,destinations=[];let waiting=false;
 t.mock.method(fs,'rename',async(from,to,...rest)=>{
  destinations.push(to);
  if(to===checkpoint){waiting=true;await h.writes.promise;}
  return rename(from,to,...rest);
 });
 // A new project (section 8.2 container) is published with link(), never overwriting: the same checkpoint.
 const link=fs.link;
 t.mock.method(fs,'link',async(from,to,...rest)=>{
  if(to===checkpoint){waiting=true;await h.writes.promise;}
  return link(from,to,...rest);
 });
 const invocation=h.handlers.get(channel)({},...args);
 try{
  await until(()=>waiting);h.app.quit();await tick();await tick();
  assert.ok(h.quits.length&&h.quits.every(Boolean));
  assert.deepEqual(h.archive,[],'Accepted '+channel+' checkpoint must finish before final quit');
  await assert.rejects(h.handlers.get(channel)({},...args),/closing/);
 }finally{h.writes.resolve();}
 const result=await invocation;await tick();
 assert.equal(h.quits.at(-1),false);assert.deepEqual(h.archive,['retired']);
 return {result,destinations};
}

for(const channel of['workspace-save','workspace-new'])test('accepted '+channel+' keeps the new project publication owned through final quit',async t=>{
 const h=await fixture(t,{projects:true}),file=path.join(h.root,'Project.nmpr'),project=await linking(h.projectService,file);
 const target=path.join(h.root,'image.svg.nmpr'),args=channel==='workspace-save'?[project]:[];
 // New Project asks in NoteMind's own window (protect.cjs), not in the save dialog.
 t.mock.method(require('../src/main/protect.cjs'),'newProject',async(info,create)=>create({name:'image.svg',folder:h.root,password:null}));
 const {result}=await holdProjectCheckpoint(t,h,channel,args,target);
 assert.equal(result.file,target);assert.ok(await fs.stat(target));
});

test('accepted workspace rename keeps its registry publication owned through final quit',async t=>{
 const h=await fixture(t,{projects:true}),file=path.join(h.root,'Project.nmpr'),project=await linking(h.projectService,file);
 const source=await fs.readFile(file,'utf8'),target=path.join(h.root,'Renamed.nmpr');
 const registry=path.join(h.projectService.root,'index.json');
 const {result,destinations}=await holdProjectCheckpoint(t,h,'workspace-rename',[project,'Renamed'],registry);
 assert.equal(result.file,target);assert.equal(result.renameCommitted,true);
 assert.equal(await fs.readFile(target,'utf8'),source);await assert.rejects(fs.stat(file),{code:'ENOENT'});
 assert.ok(!destinations.includes(target),'the physical rename should keep the canonical project bytes');
 assert.equal((await h.projectService.registry.list()).find(item=>item.id===project.id).file,target);
});

for(const channel of['workspace-open-path','workspace-open','workspace-window'])for(const changed of[false,true])test('accepted '+channel+' retains '+(changed?'a registry refresh':'the unchanged project’s launch metadata')+' through final quit',async t=>{
 const h=await fixture(t,{projects:true}),file=path.join(h.root,'Project.nmpr');
 await linking(h.projectService,file);
 const project=await h.projectService.open(file),registry=path.join(h.projectService.root,'index.json');
 const folder=path.join(h.root,'Changed outside NoteMind');
 if(changed)await fs.writeFile(file,require('../src/main/projectfile.cjs').write({...project,folders:[folder]}));
 const before=await fs.readFile(file,'utf8'),stamp=await fs.stat(file,{bigint:true});
 const seed=path.join(h.projectService.root,project.id,'workspace.json');
 const args=channel==='workspace-open-path'?[file]:channel==='workspace-window'?[project]:[];
 const checkpoint=changed?registry:channel==='workspace-window'?seed:path.join(h.root,'recent.json');
 const {result,destinations}=await holdProjectCheckpoint(t,h,channel,args,checkpoint);
 assert.equal(await fs.readFile(file,'utf8'),before);assert.equal((await fs.stat(file,{bigint:true})).ino,stamp.ino);
 assert.ok(!destinations.includes(file),'opening a project does not replace its file');
 assert.equal(destinations.includes(registry),changed,'only a changed project refreshes the registry');
 const opened=channel==='workspace-window'?JSON.parse(await fs.readFile(seed,'utf8')):result;
 assert.equal(opened.id,project.id);assert.deepEqual(opened.folders,changed?[folder]:[]);
});

test('accepted migration from workspace-list retains its actual newly created project before quit',async t=>{
 const h=await fixture(t,{projects:true}),file=path.join(h.root,'Projects','Legacy (legacy)','Legacy.nmpr'),rename=fs.rename;await fs.mkdir(path.join(h.root,'Workspaces'),{recursive:true});await fs.writeFile(path.join(h.root,'Workspaces','index.json'),JSON.stringify([{id:'legacy',name:'Legacy',folders:[],files:[]}]));let writing=false;t.mock.method(fs,'rename',async(from,to,...args)=>{if(to===path.join(h.root,'Workspaces','index.json')){writing=true;await h.writes.promise;}return rename(from,to,...args)});const saving=h.handlers.get('workspace-list')({});await until(()=>writing);h.app.quit();await tick();await tick();assert.deepEqual(h.archive,[],'Accepted legacy migration must finish before final quit');h.writes.resolve();const result=await saving;await tick();assert.equal(h.quits.at(-1),false);assert.equal(result[0].file,file);assert.ok(await fs.stat(file));
});
test('accepted Python interpreter selection retains its actual preference file before quit',async t=>{
 const h=await fixture(t),saving=h.handlers.get('python-select')({});await until(h.writing);h.app.quit();await tick();await tick();assert.deepEqual(h.archive,[],'Accepted interpreter preference must finish before final quit');h.writes.resolve();await saving;await tick();assert.equal(h.quits.at(-1),false);assert.deepEqual(JSON.parse(await fs.readFile(path.join(h.root,'python.json'),'utf8')),{executable:path.join(h.root,'Project.nmpr')});
});
test('accepted queued project checkpoints remain joined after an earlier caller write fails',async t=>{
 const h=await fixture(t,{projects:true}),file=path.join(h.root,'Project.nmpr'),project=await linking(h.projectService,file),first=gate(),second=gate(),rename=fs.rename;let writes=0;t.mock.method(fs,'rename',async(from,to,...args)=>{if(to===file){const index=writes++;await(index===0?first:second).promise;}return rename(from,to,...args)});const saving=h.handlers.get('workspace-put')({}, {...project,files:[path.join(h.root,'First.nm')]}),failed=assert.rejects(saving,/project write failed/),latest=h.handlers.get('workspace-put')({}, {...project,files:[path.join(h.root,'Newest.nm')]});await until(()=>writes===1);h.app.quit();first.reject(Error('project write failed'));await failed;await until(()=>writes===2);assert.deepEqual(h.archive,[]);second.resolve();await latest;await tick();assert.equal(h.quits.at(-1),false);assert.equal(writes,2);assert.deepEqual((await require('../src/main/workspaces.cjs').readProject(file)).files,[path.join(h.root,'Newest.nm')]);
});
test('every feature mutation registration rejects later admission after its shared service closes',async t=>{
 const h=await fixture(t);await h.features.dispose();for(const channel of['save-pane','export-image','preference-set','workspace-put','workspace-save','workspace-new','workspace-rename','workspace-open-path','workspace-open','workspace-window','workspace-list','workspace-seed','workspace-reload','python-select'])await assert.rejects(h.handlers.get(channel)({}),/closing/,channel);
});
