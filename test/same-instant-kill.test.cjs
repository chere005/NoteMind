// NoteMind is killed at every step of a save: the file is always there and whole, and the next start leaves nothing behind.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const zip=require('../src/archive/nm-zip.cjs'),working=require('../src/archive/nm-working.cjs'),pack=require('../src/archive/nm-pack.cjs'),replacing=require('../src/archive/replace-file.cjs');
const child=path.join(__dirname,'helpers','same-instant-child.cjs'),PNG=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(200000,7)]);
async function setup(t,kind){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nm-kill-')),dir=path.join(root,'Notes'),data=path.join(root,'data'),folder=path.join(data,'open','one'),file=path.join(dir,kind==='md'?'Note.md':'Note.nm');fs.mkdirSync(dir);fs.mkdirSync(path.join(folder,'img'),{recursive:true});
 replacing.useFolder(path.join(data,'replaced'));const told=[];replacing.setOnKept(item=>told.push(item));t.after(()=>{replacing.useFolder(null);replacing.setOnKept(null);fs.rmSync(root,{recursive:true,force:true});});
 if(kind==='md')fs.writeFileSync(file,'one');
 else{
  fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify({format:'notemind',version:2,id:'doc-1',created:'2026-12-08T00:00:00.000Z'}));fs.writeFileSync(path.join(folder,'document.md'),'# One\n');fs.writeFileSync(path.join(folder,'img','p.png'),PNG);
  await working.writeState(folder,{...working.newState({id:'doc-1',source:{path:file,size:null,mtimeMs:null,directory:null}}),changed:new Date().toISOString()});await pack.pack({folder,target:file});fs.writeFileSync(path.join(folder,'document.md'),'# Ours\n');
 }
 const text=async()=>{if(kind==='md')return fs.readFileSync(file,'utf8');const archive=await zip.openArchive(file);try{assert.ok((await zip.readEntry(archive,archive.byName.get('img/p.png'))).equals(PNG));return (await zip.readEntry(archive,archive.byName.get('document.md'))).toString();}finally{await archive.close();}};
 const run=(step,drive,more)=>spawnSync(process.execPath,[child,JSON.stringify({kind,drive,step,file,folder,...more})],{env:{...process.env,NOTEMIND_DATA:data},encoding:'utf8',windowsHide:true});
 return {root,dir,data,folder,file,told,text,run,left:()=>fs.existsSync(path.join(data,'replaced'))?fs.readdirSync(path.join(data,'replaced')):[]};
}
const STEPS={md:['checked','compared','replaced','done','held'],compact:['compact-written','checked','compared','replaced','done','compact-renamed','held'],append:['packing','checked','writing','entries-written','entries-synced','directory-written','directory-synced','written','held']};
for(const kind of Object.keys(STEPS))for(const drive of kind==='append'?['swap']:['swap','link','plain'])test(`${kind} (${drive}): killed at any step, the file is whole`,async t=>{
 for(const step of STEPS[kind])await t.test(step,async t=>{
  const h=await setup(t,kind),ended=h.run(step,drive);assert.ok(ended.signal==='SIGKILL'||process.platform==='win32'&&ended.status,ended.stderr);
  const one=kind==='md'?'one':'# One\n',ours=kind==='md'?'ours '.repeat(5000):'# Ours\n',now=await h.text();
  assert.ok([one,ours].includes(now));if(['done','held','compact-renamed'].includes(step))assert.equal(now,ours);
  replacing.settleLeft();assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[]);assert.equal(await h.text(),now);
  // Before the step itself the temporary file has no record yet (it is ours alone, and no name anybody sees).
  if(!['checked','compact-written'].includes(step))assert.deepEqual(fs.readdirSync(h.dir).filter(name=>!name.endsWith('.notemind-lock')),[path.basename(h.file)]);   // the next save takes the lock over
  if(kind!=='md'){const result=await pack.pack({folder:h.folder,target:h.file}).catch(error=>error);assert.ok(result.mode||result.code==='TARGET_CHANGED',result.stack);if(result.mode)assert.equal(await h.text(),'# Ours\n');}
 });
});
test('a file left by a kill that holds a version we do not know becomes a file beside the note',async t=>{
 for(const drive of ['swap','link'])await t.test(drive,async t=>{
  const h=await setup(t,'compact');assert.equal(h.run('held',drive).stdout,'saved');
  const record=JSON.parse(fs.readFileSync(path.join(h.data,'replaced',h.left().find(name=>name.endsWith('.json'))),'utf8'));fs.appendFileSync(record.hold,'their last words');const theirs=fs.readFileSync(record.hold);
  replacing.settleLeft();
  assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[{file:h.file,copy:path.join(h.dir,'Note (from another program).nm')}]);assert.ok(fs.readFileSync(h.told[0].copy).equals(theirs));assert.equal(await h.text(),'# Ours\n');
 });
});
for(const step of ['compared','aside'])test('killed at the end of a move, over a version that came in the last instant ('+step+'): the next start has it, and says so',async t=>{
 const h=await setup(t,'md'),ended=h.run(step,'swap',{kind:'move'});assert.ok(ended.signal==='SIGKILL'||process.platform==='win32'&&ended.status,ended.stderr);
 replacing.settleLeft();
 const copy=step==='compared'?h.file:path.join(h.dir,'Note (from another program).md');assert.equal(fs.readFileSync(copy,'utf8'),'their words');
 assert.deepEqual(fs.readdirSync(h.dir),[path.basename(copy)]);assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,step==='compared'?[]:[{file:h.file,copy,unsaved:true}]);
});
test('killed at the end of a move of a file nobody changed: the next start finishes it, and says nothing',async t=>{
 const h=await setup(t,'md'),ended=h.run('aside','swap',{kind:'move',alone:true});assert.ok(ended.signal==='SIGKILL'||process.platform==='win32'&&ended.status,ended.stderr);
 assert.equal(fs.readdirSync(h.dir).length,1);replacing.settleLeft();assert.deepEqual(fs.readdirSync(h.dir),[]);assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[]);
});
test('what a running NoteMind holds is not touched by another one that starts',async t=>{
 const h=await setup(t,'compact');assert.equal(h.run('held','swap').stdout,'saved');const before=h.left();
 assert.equal(replacing.settleLeft({running:()=>true}),0);assert.deepEqual(h.left(),before);
});
