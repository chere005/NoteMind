// Another program changes a file in the same instant NoteMind saves it. Whatever it does and whenever it does it: its version and ours both exist
// where the person can reach them, and it is noticed. The steps are those of nm-pack.cjs and replace-file.cjs; `link` is a drive that cannot swap
// two files, `plain` one without second names as well. Windows has no swap: there `swap` is what NoteMind does there, the same as `link`.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{createHash,randomBytes}=require('node:crypto');
const zip=require('../src/archive/nm-zip.cjs'),seal=require('../src/archive/nm-seal.cjs'),working=require('../src/archive/nm-working.cjs'),pack=require('../src/archive/nm-pack.cjs');
const {replaceIfUnchanged}=require('../src/main/guarded-write.cjs');
let replacing=null;try{replacing=require('../src/archive/replace-file.cjs');}catch{}   // not there before this rule
const sha=bytes=>createHash('sha256').update(bytes).digest('hex'),PNG=Buffer.from([137,80,78,71,13,10,26,10]);
const put=(folder,name,data)=>{const file=path.join(folder,...name.split('/'));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);};
const setting=(t,name,value)=>{const before=process.env[name];process.env[name]=value;t.after(()=>{if(before===undefined)delete process.env[name];else process.env[name]=before;});};
// ---------- what the other program does ----------
const ways={
 rename:(file,bytes)=>{const other=path.join(path.dirname(file),'other.tmp');fs.writeFileSync(other,bytes);fs.renameSync(other,file);},
 write:(file,bytes)=>fs.writeFileSync(file,bytes),
 append:(file,bytes)=>fs.appendFileSync(file,bytes.subarray(0,900)),
 truncate:file=>fs.truncateSync(file,Math.floor(fs.statSync(file).size/2)),
 delete:file=>fs.rmSync(file),
};
// Windows does not let a file be replaced that somebody has open, NoteMind included: false, and nothing was changed.
const REFUSED=['EPERM','EBUSY','EACCES'],windows=process.platform==='win32';
function does(way,file,bytes){
 try{ways[way](file,bytes);return true;}
 catch(error){if(!windows||way!=='rename'||!REFUSED.includes(error.code))throw error;fs.rmSync(path.join(path.dirname(file),'other.tmp'));return false;}
}
// Without a swap there is nothing to see of a version that was there between the last comparison and the rename (docs section 7.5).
const unseen=(drive,step,way)=>step==='compared'&&(drive==='plain'||(windows||drive==='link')&&['rename','delete'].includes(way));
const leftOf=h=>[...fs.existsSync(path.join(h.data,'replaced'))?fs.readdirSync(path.join(h.data,'replaced')):[],...fs.readdirSync(h.dir).filter(name=>/tmp|old/.test(name))];
function files(dir,skip){const found=[];for(const item of fs.readdirSync(dir,{withFileTypes:true})){const at=path.join(dir,item.name);if(skip.includes(at))continue;if(item.isDirectory())found.push(...files(at,skip));else found.push([at,fs.readFileSync(at)]);}return found;}
async function setup(t,drive){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nm-instant-')),dir=path.join(root,'Notes'),data=path.join(root,'data');fs.mkdirSync(dir);fs.mkdirSync(data);t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 setting(t,'NOTEMIND_DATA',data);const told=[];
 if(replacing){
  replacing.useFolder(null);replacing.setOnKept(item=>told.push(item));const {native,step,hold,fs:real}=replacing.seams;
  if(drive!=='swap')replacing.seams.native=null;
  if(drive==='plain')replacing.seams.hold=null;   // nor anything that keeps others from writing: test/replace-file.test.cjs has that
  if(drive==='plain')replacing.seams.fs=Object.assign(Object.create(fs),{linkSync(){throw Object.assign(Error('ENOTSUP'),{code:'ENOTSUP'});}});
  t.after(()=>{for(const record of [...replacing.held.values()])replacing.settle(record,{wait:false});Object.assign(replacing.seams,{native,step,hold,fs:real});replacing.setOnKept(null);replacing.useFolder(null);});
 }
 return {root,dir,data,told,settled(){for(const record of [...replacing?.held.values()||[]])replacing.settle(record,{wait:false});}};
}
// `act` runs at `step`. Before there were steps, the only place between the check and the write was the rename itself.
function at(t,step,act){
 let done=false;const once=()=>{if(!done){done=true;act();}};
 if(replacing)replacing.seams.step=name=>{if(name===step)once();};
 else t.mock.method(fsp,'rename',async function(from,to){if(/\.(nm|nmpr|md|txt)$/.test(to)&&['checked','compared'].includes(step)&&!from.includes('data'))once();const result=await rename(from,to);if(/\.(nm|nmpr|md|txt)$/.test(to)&&['replaced','done'].includes(step))once();return result;});
 return ()=>done;
}
const rename=fsp.rename;
// ---------- .nm, protected .nm, .nmpr ----------
async function archive(t,h,{kind,mode}){
 const project=kind==='nmpr',file=path.join(h.dir,project?'Work.nmpr':'Note.nm'),folder=path.join(h.data,'open','one'),profile=project?'project':'nm',id='7c1f0b52-6e0a-4d6c-9a8e-2f4f8f1d3b10';
 fs.mkdirSync(folder,{recursive:true});
 const text=project?'notes/'+id+'/document.md':'document.md',content=(where,value)=>{put(where,text,value);if(project){put(where,'notes/'+id+'/manifest.json',JSON.stringify({format:'notemind',version:2,id,created:'2026-12-08T00:00:00.000Z'}));put(where,'project.json',JSON.stringify({...require('../src/archive/nm-project.cjs').newProject(),id:'0b0f0a52-6e0a-4d6c-9a8e-2f4f8f1d3b11',items:[{type:'note',id,name:'One'}]}));put(where,'files/7c1f0b52-6e0a-4d6c-9a8e-2f4f8f1d3b12/p.png',big);}else{put(where,'manifest.json',JSON.stringify({format:'notemind',version:2,id,created:'2026-12-08T00:00:00.000Z'}));put(where,'img/p.png',big);}};
 const big=Buffer.concat([PNG,randomBytes(60000)]),fresh=target=>({...working.newState({id,source:{path:target,size:null,mtimeMs:null,directory:null}}),...(project?{profile}:{}),changed:new Date().toISOString()});
 if(kind==='protected'){const salt=await seal.create('test password',{kdf:{logN:10,r:8,p:1}});seal.cover(file,salt);seal.cover(folder,salt);t.after(()=>seal.forget(salt));}
 content(folder,'# One\n');await working.writeState(folder,fresh(file));await pack.pack({folder,target:file});
 // Another version of the same document, whole and valid, written elsewhere.
 const elsewhere=path.join(h.data,'elsewhere');fs.mkdirSync(elsewhere);const theirs=path.join(elsewhere,path.basename(file));
 if(kind==='protected'){seal.coverLike(theirs,file);seal.coverLike(path.join(elsewhere,'w'),file);}
 fs.mkdirSync(path.join(elsewhere,'w'));content(path.join(elsewhere,'w'),'# Theirs, which is longer\n');await working.writeState(path.join(elsewhere,'w'),fresh(theirs));await pack.pack({folder:path.join(elsewhere,'w'),target:theirs});
 fs.writeFileSync(path.join(folder,...text.split('/')),'');fs.rmSync(path.join(folder,...text.split('/')));
 if(kind==='protected')await seal.fsp.writeFile(path.join(folder,'document.md'),'# Ours\n');else put(folder,text,'# Ours\n');
 {const state=working.readState(folder);await working.writeState(folder,{...state,changed:new Date(Date.parse(state.packed)+5).toISOString()});}
 return {file,folder,theirs:fs.readFileSync(theirs),options:{folder,target:file,forceCompact:mode==='compact'},ours:async at=>{let a;try{a=await zip.openArchive(at);const entry=a.byName.get(text);return !!entry&&(await zip.readEntry(a,entry)).toString()==='# Ours\n'&&(await zip.readEntry(a,a.byName.get(project?'files/7c1f0b52-6e0a-4d6c-9a8e-2f4f8f1d3b12/p.png':'img/p.png'))).equals(big);}catch{return false;}finally{await a?.close();}},copy:async()=>(await seal.fsp.readFile(path.join(folder,...text.split('/')))).toString()==='# Ours\n'};
}
const OPEN={append:['packing','checked','looked','writing','entries-written','entries-synced','directory-written','directory-synced','written'],compact:['compact-written']};   // steps at which NoteMind has the file open
const STEPS={append:['before','packing','checked','looked','writing','entries-written','entries-synced','directory-written','directory-synced','written','after'],compact:['before','compact-written','checked','compared','replaced','done','compact-renamed','after']};
for(const [kind,mode] of [['nm','append'],['nm','compact'],['protected','compact'],['nmpr','append'],['nmpr','compact']])for(const drive of mode==='append'?['swap']:['swap','link','plain'])
 test(`${kind} ${mode} (${drive}): both versions are kept and it is noticed, whatever another program does during the pack`,async t=>{
  for(const step of STEPS[mode])for(const way of Object.keys(ways)){
   await t.test(way+' at '+step,async t=>{
    const h=await setup(t,drive),n=await archive(t,h,{kind,mode});let theirs=null,ran=false,refused=false;
    const act=()=>{ran=true;if(!does(way,n.file,n.theirs)){refused=true;return;}theirs=way==='delete'?null:fs.readFileSync(n.file);};
    let failed=null,result=null;
    if(step==='before')act();else if(step!=='after')at(t,step,act);
    const once=async name=>{if(name===step&&!ran)act();};
    try{result=await pack.pack({...n.options,hooks:{after:once}});}catch(error){failed=error;}
    if(replacing)replacing.seams.step=null;else t.mock.restoreAll();
    if(step==='after')act();
    if(!ran)return t.skip('no such step before');
    const state=working.readState(n.folder);
    if(refused)assert.ok(OPEN[mode].includes(step),'refused though nothing of ours has it open');
    if(refused||unseen(drive,step,way)){
     // Nothing happened to the file, or nothing that can be seen: the save is a plain save.
     assert.equal(failed,null,failed?.stack);assert.ok(await n.ours(n.file));assert.ok(await working.matchesStamp(n.file,state.source,{packing:state.packing}));assert.ok(!working.later(state.changed,state.packed));
     h.settled();assert.deepEqual(h.told,[]);assert.deepEqual(leftOf(h),[]);return;
    }
    if(failed)assert.equal(failed.code,'TARGET_CHANGED',failed.stack);
    h.settled();
    // Noticed: now, or by the very next look.
    assert.ok(failed||h.told.length||!await working.matchesStamp(n.file,state.source,{packing:state.packing}),'nobody is told');
    if(failed)assert.equal(await working.matchesStamp(n.file,state.source,{packing:state.packing}),false,'the next look finds nothing');
    const found=files(h.dir,[]);
    if(theirs)assert.ok(found.some(([,bytes])=>bytes.equals(theirs)),'the other version is nowhere: '+found.map(([at,bytes])=>path.basename(at)+' '+bytes.length)+', theirs '+theirs.length);
    assert.ok(await n.copy(),'our words are gone from the working copy');
    if(failed)assert.ok(working.later(state.changed,state.packed),'our changes count as saved');
    // Asked, the person takes ours: the whole document is there again, but for what the other program took out of the file.
    if(failed&&way!=='delete')try{await pack.pack({...n.options,overwrite:true,seen:failed.seen});assert.ok(await n.ours(n.file));}catch(error){if(!['ENTRIES_UNAVAILABLE'].includes(error.code))throw error;}
    h.settled();assert.deepEqual(leftOf(h),[],'something is left behind');
   });
  }
 });
// ---------- .md and .txt ----------
for(const ext of ['md','txt'])for(const drive of ['swap','link','plain'])test(`.${ext} (${drive}): both versions are kept and it is noticed`,async t=>{
 for(const step of ['before','checked','compared','replaced','done','after'])for(const way of Object.keys(ways)){
  await t.test(way+' at '+step,async t=>{
   const h=await setup(t,drive),file=path.join(h.dir,'Note.'+ext),one=Buffer.from('one '.repeat(500)),ours=Buffer.from('ours '.repeat(300)),other=Buffer.from('theirs '.repeat(400));fs.writeFileSync(file,one);
   let theirs=null,ran=false;const act=()=>{ran=true;assert.ok(does(way,file,other));theirs=way==='delete'?null:fs.readFileSync(file);};
   if(step==='before')act();else if(step!=='after')at(t,step,act);
   let failed=null,written=null;try{written=await replaceIfUnchanged(file,ours,{bytes:one.length,sha256:sha(one)});}catch(error){failed=error;}
   if(replacing)replacing.seams.step=null;else t.mock.restoreAll();
   if(step==='after')act();
   assert.ok(ran);h.settled();
   const now=fs.existsSync(file)?fs.readFileSync(file):null,found=files(h.dir,[]);
   if(unseen(drive,step,way)){assert.equal(failed,null);assert.ok(now.equals(ours));assert.deepEqual(h.told,[]);}
   else if(theirs)assert.ok(found.some(([,bytes])=>bytes.equals(theirs)),'the other version is nowhere');
   if(!failed){
    // What the revision cache of main.cjs goes by: the file is ours only while it is what was written.
    const stat=fs.statSync(file,{bigint:true,throwIfNoEntry:false}),believed=!!stat&&!!written&&stat.size===BigInt(written.bytes)&&stat.mtimeNs===written.mtimeNs;
    assert.equal(believed,!!now?.equals(ours));
   }
   h.settled();assert.deepEqual(leftOf(h),[]);
  });
 }
});
// ---------- a program that had the file open ----------
// Refused with the system's own message, and nothing has changed: the file, the working copy, what waits.
function refusedWhole(h,n,file,old,failed){
 assert.ok(REFUSED.includes(failed?.code),failed?.stack||'not refused');assert.match(failed.message,/^(EPERM|EBUSY|EACCES): .*, rename '/);assert.ok(fs.readFileSync(file).equals(old));
 if(n){const state=working.readState(n.folder);assert.ok(working.later(state.changed,state.packed),'our changes count as saved');}
 assert.deepEqual(h.told,[]);assert.equal(replacing.held.size,0);assert.deepEqual(leftOf(h),[]);
}
for(const drive of ['swap','link'])for(const kind of ['nm','protected','nmpr','md'])test(`${kind} (${drive}): what a program writes into the file it had open since before goes beside it, and the person is told`,async t=>{
 for(const step of ['checked','compared','replaced','done','later'])await t.test(step,async t=>{
  const h=await setup(t,drive);let file,run,n=null;const late=Buffer.from('their late words '.repeat(5000));
  if(kind==='md'){file=path.join(h.dir,'Note.md');fs.writeFileSync(file,'one');run=()=>replaceIfUnchanged(file,'ours',Buffer.from('one'));}
  else{n=await archive(t,h,{kind,mode:'compact'});file=n.file;run=()=>pack.pack(n.options);}
  const old=fs.readFileSync(file);let fd=fs.openSync(file,'r+');const act=()=>{fs.ftruncateSync(fd,0);fs.writeSync(fd,late,0,late.length,0);};let failed=null;
  try{
   if(step!=='later')at(t,step,act);try{await run();}catch(error){failed=error;}if(replacing)replacing.seams.step=null;else t.mock.restoreAll();
   // Windows refuses the save as long as the file is open there.
   if(windows&&['replaced','done','later'].includes(step)){refusedWhole(h,n,file,old,failed);fs.closeSync(fd);fd=null;await run();assert.ok(n?await n.ours(file):fs.readFileSync(file,'utf8')==='ours');h.settled();assert.deepEqual(h.told,[]);assert.deepEqual(leftOf(h),[]);return;}
   if(step==='later')act();
  }finally{if(fd!==null)fs.closeSync(fd);}
  h.settled();
  const found=files(h.dir,[]).filter(([,bytes])=>bytes.equals(late));assert.equal(found.length,1,'the late version is nowhere');
  if(failed)assert.equal(found[0][0],file);
  else{assert.equal(h.told.length,1);assert.deepEqual(h.told[0],{file,copy:found[0][0]});assert.match(path.basename(found[0][0]),/^(Note|Work) \(from another program\)\.(nm|nmpr|md)$/);}
 });
});
test('a truncation of an interrupted append cuts nothing off a file that changed directly before it',async t=>{
 for(const way of ['rename','write','append','truncate','delete'])await t.test(way,async t=>{
  const h=await setup(t,'swap'),n=await archive(t,h,{kind:'nm',mode:'append'});
  await assert.rejects(pack.pack({...n.options,hooks:{after:async step=>{if(step==='entries-synced')throw Error('crash');}}}),/crash/);
  let theirs=null;let refused=false;const act=()=>{if(!does(way,n.file,n.theirs)){refused=true;return;}theirs=way==='delete'?null:fs.readFileSync(n.file);};
  if(replacing)at(t,'checked',act);
  else{const open=fsp.open;let n2=0;t.mock.method(fsp,'open',async(file,flags,...rest)=>{const handle=await open(file,flags,...rest);if(file===n.file&&flags==='r+'&&!n2++){const cut=handle.truncate.bind(handle);handle.truncate=async length=>{act();return cut(length);};}return handle;});}
  if(windows&&way==='rename'){await pack.pack(n.options);assert.ok(refused);assert.ok(await n.ours(n.file));return;}   // refused: nothing was changed
  await assert.rejects(pack.pack(n.options),{code:'TARGET_CHANGED'});
  if(theirs)assert.ok(fs.readFileSync(n.file).equals(theirs),'the other version was cut');
  assert.ok(await n.copy());
 });
});
test('a pack in its worker thread hands the replaced file over: what is written into it late is kept too',async t=>{
 const h=await setup(t,'swap'),n=await archive(t,h,{kind:'nm',mode:'compact'}),{packInWorker}=require('../src/archive/nm-pack-host.cjs'),old=fs.readFileSync(n.file);let fd=fs.openSync(n.file,'r+');const late=Buffer.from('their late words');
 try{
  let failed=null,result=null;try{result=await packInWorker(n.options);}catch(error){failed=error;}
  if(windows){refusedWhole(h,n,n.file,old,failed);fs.closeSync(fd);fd=null;result=await packInWorker(n.options);}else assert.equal(failed,null);
  assert.equal(result.mode,'compact');for(let i=0;i<100&&!replacing.held.size;i++)await new Promise(done=>setTimeout(done,10));assert.equal(replacing.held.size,1);
  fd??=fs.openSync([...replacing.held.values()][0].hold,'r+');fs.writeSync(fd,late,0,late.length,0);
 }finally{if(fd!==null)fs.closeSync(fd);}
 h.settled();assert.equal(h.told.length,1);assert.ok(fs.readFileSync(h.told[0].copy).subarray(0,late.length).equals(late));assert.ok(await n.ours(n.file));assert.deepEqual(fs.readdirSync(path.join(h.data,'replaced')),[]);
});
test('what cannot be taken off another program\'s version again is a conflict, and the next look neither cuts it nor takes it for ours',async t=>{
 for(const way of ['write','append','truncate'])await t.test(way,async t=>{
  const h=await setup(t,'swap'),n=await archive(t,h,{kind:'nm',mode:'append'});let theirs=null,cut=null;
  at(t,'looked',()=>{ways[way](n.file,n.theirs);theirs=fs.readFileSync(n.file);cut=t.mock.method(fs,'ftruncateSync',()=>{throw Object.assign(Error('EPERM: operation not permitted, ftruncate'),{code:'EPERM',syscall:'ftruncate'});});});
  await assert.rejects(pack.pack(n.options),{code:'TARGET_CHANGED'});replacing.seams.step=null;assert.equal(cut.mock.callCount(),1);cut.mock.restore();
  const now=fs.readFileSync(n.file),state=working.readState(n.folder);assert.ok(now.length>theirs.length&&now.subarray(0,theirs.length).equals(theirs));
  assert.equal(state.packing,undefined);assert.ok(working.later(state.changed,state.packed));assert.equal(await working.matchesStamp(n.file,state.source,{packing:state.packing}),false);
  await assert.rejects(pack.pack(n.options),{code:'TARGET_CHANGED'});assert.ok(fs.readFileSync(n.file).equals(now));assert.ok(await n.copy());
 });
});
