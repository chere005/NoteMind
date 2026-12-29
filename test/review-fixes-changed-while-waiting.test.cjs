// Another program (a sync client, a copy from another computer) writes its own version of a note while NoteMind is about to save it, or
// while NoteMind waits for it to let go of the file. Its version stays, and what was typed here stays in the working copy.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {folder,note,refusal}=require('./helpers/files-fixes.cjs');
const zip=require('../src/archive/nm-zip.cjs'),working=require('../src/archive/nm-working.cjs'),seal=require('../src/archive/nm-seal.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),nmproject=require('../src/archive/nm-project.cjs');
const {NmSessions}=require('../src/archive/nm-session.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs'),{pack}=require('../src/archive/nm-pack.cjs');   // packed here, not in the worker, where nothing can be injected
const THEIRS='# From the other computer\n\n'+'Their longer version. '.repeat(400);
// `method` of node:fs/promises first lets the other program finish. On Windows it held the file until then, so that first try is refused.
function interrupted(t,method,when,change){
 const original=fs[method];let done=false,failed=null;
 const mock=t.mock.method(fs,method,async function(...args){if(!done&&when(args)){done=true;await change().catch(error=>{failed=error;});if(process.platform==='win32')throw refusal('EBUSY');}return original.apply(this,args);});
 return ()=>{mock.mock.restore();assert.ok(done,'the other program had its turn');assert.ifError(failed);};
}
const conflict={code:'TARGET_CHANGED'};
async function opened(t,{edit='typed here',...options}={}){
 const root=await folder(t,'changed'),file=await note(path.join(root,'N.nm')),newer=await note(path.join(root,'newer.nm'),THEIRS,{pictures:false});
 const sessions=new NmSessions({workRoot:path.join(root,'open'),packImpl:pack,setTimer:()=>null,clearTimer:()=>{},...options}),{session,doc}=await sessions.openDocument(file);
 await sessions.save({...doc,text:doc.text+'\n'+edit+'\n'},file);t.after(async()=>{await session.close({discard:true}).catch(()=>{});});
 return {root,file,newer,sessions,session,doc,theirs:await fs.readFile(newer),typed:()=>require('node:fs').readFileSync(path.join(session.folder,'document.md'),'utf8')};
}
async function kept(h){
 assert.ok((await fs.readFile(h.file)).equals(h.theirs),'the other version is untouched');assert.equal((await nmdoc.read(h.file)).text,THEIRS);
 assert.match(h.typed(),/typed here/);assert.equal(working.readState(h.session.folder).packing,undefined,'no append is on record');
 await assert.rejects(h.session.pack({interactive:false}),conflict,'the next save still says so');assert.ok((await fs.readFile(h.file)).equals(h.theirs));
}
for(const [how,write] of [['written into the same file',h=>fs.writeFile(h.file,h.theirs)],['put in its place',async h=>{await fs.rm(h.file);await fs.rename(h.newer,h.file);}]])test('a save never appends to a note that was replaced while it waited ('+how+')',async t=>{
 const h=await opened(t),stop=interrupted(t,'open',args=>args[0]===h.file&&args[1]!=='r',()=>write(h));
 await assert.rejects(h.session.pack({interactive:false}),conflict);stop();
 await kept(h);
});
test('closing the tab at that moment keeps the working copy for recovery',async t=>{
 const h=await opened(t),stop=interrupted(t,'open',args=>args[0]===h.file&&args[1]!=='r',()=>fs.writeFile(h.file,h.theirs));
 await assert.rejects(h.session.close({interactive:false}),conflict);stop();
 assert.ok((await fs.readFile(h.file)).equals(h.theirs));assert.match(h.typed(),/typed here/);
});
test('an interrupted append is not cut off a note that was replaced while it waited',async t=>{
 const h=await opened(t,{hooks:{after:step=>{if(step==='entries-written'&&!h?.crashed)throw Error('power cut');}}});
 await assert.rejects(h.session.pack({interactive:false}),/power cut/);h.crashed=true;assert.ok(working.readState(h.session.folder).packing);
 const stop=interrupted(t,'open',args=>args[0]===h.file&&args[1]!=='r',()=>fs.writeFile(h.file,h.theirs));
 await assert.rejects(h.session.pack({interactive:false}),conflict);stop();
 assert.ok((await fs.readFile(h.file)).equals(h.theirs));assert.match(h.typed(),/typed here/);
});
test('a project replaced while a save waited keeps the other version of its notes',async t=>{
 const root=await folder(t,'changed'),file=path.join(root,'P.nmpr'),newer=path.join(root,'newer.nmpr'),sessions=new ProjectSessions({workRoot:path.join(root,'open'),packImpl:pack,setTimer:()=>null,clearTimer:()=>{}});
 await nmproject.writeNew(file);await nmproject.writeNew(newer,nmproject.newProject());const theirs=await fs.readFile(newer);
 const project=await sessions.open(file);t.after(()=>project.close({discard:true}).catch(()=>{}));
 await project.importPaths([await note(path.join(root,'A.nm'))]);const before=(await nmproject.readContainer(file));await before.archive.close();assert.equal(before.catalog.notes.size,1);
 const stop=interrupted(t,'open',args=>args[0]===file&&args[1]!=='r',()=>fs.writeFile(file,theirs));
 await assert.rejects(project.importPaths([await note(path.join(root,'B.nm'))]),conflict);stop();
 assert.ok((await fs.readFile(file)).equals(theirs));
});
for(const windows of [false,true])test('a note that is written whole does not replace a version that came '+(windows?'while the rename waited':'while it was being written'),{skip:windows&&process.platform!=='win32'&&'only Windows refuses a file another program has open'},async t=>{
 let h;const other=()=>fs.writeFile(h.file,h.theirs);
 h=await opened(t,{packImpl:options=>pack({...options,forceCompact:true}),hooks:windows?{}:{after:step=>step==='compact-written'?other():null}});
 // The routine that replaces a file makes the rename itself (replace-file.cjs): the first try finds the file held, and the other program finishes then.
 const {seams}=require('../src/archive/replace-file.cjs'),real=seams.fs;let turns=0;
 if(windows)seams.fs=Object.assign(Object.create(real),{renameSync(from,to){if(to===h.file&&!turns++){real.writeFileSync(h.file,h.theirs);throw refusal('EBUSY');}return real.renameSync(from,to);}});
 const stop=()=>{seams.fs=real;if(windows)assert.equal(turns,1,'the other program had its turn, and nothing was replaced after it');};t.after(()=>{seams.fs=real;});
 await assert.rejects(h.session.pack({interactive:false}),conflict);stop();
 await kept(h);assert.deepEqual((await fs.readdir(h.root)).filter(name=>/\.tmp$/.test(name)),[],'nothing is left beside it');
});
test('a protected note, always written whole, does not replace a version that came meanwhile',async t=>{
 t.after(()=>seal.forgetAll());
 const root=await folder(t,'changed'),file=await note(path.join(root,'N.nm')),newer=await note(path.join(root,'newer.nm'),THEIRS,{pictures:false}),salt=await seal.create('pw',{kdf:{logN:10,r:8,p:1}});
 await seal.rewrite(file,salt);await seal.rewrite(newer,salt);const theirs=await fs.readFile(newer);let other=true;
 const sessions=new NmSessions({workRoot:path.join(root,'open'),packImpl:pack,setTimer:()=>null,clearTimer:()=>{},hooks:{after:async step=>{if(step==='compact-written'&&other){other=false;await fs.writeFile(file,theirs);}}}}),{session,doc}=await sessions.openDocument(file);
 t.after(()=>session.close({discard:true}).catch(()=>{}));
 await sessions.save({...doc,text:doc.text+'\ntyped here\n'},file);await assert.rejects(session.pack({interactive:false}),conflict);
 assert.ok((await fs.readFile(file)).equals(theirs));assert.equal((await nmdoc.read(file)).text,THEIRS);
});
test('setting or removing a password does not replace a version that came meanwhile',async t=>{
 t.after(()=>seal.forgetAll());
 const root=await folder(t,'changed'),file=await note(path.join(root,'N.nm')),newer=await note(path.join(root,'newer.nm'),THEIRS,{pictures:false}),salt=await seal.create('pw',{kdf:{logN:10,r:8,p:1}});
 for(const remove of [false,true]){
  if(remove){await seal.rewrite(file,salt);await seal.rewrite(newer,salt);}
  const own=await fs.readFile(file),theirs=await fs.readFile(newer),open=fs.open;let done=false;
  // The other program is done once the new file has been written beside the note.
  const mock=t.mock.method(fs,'open',async(name,flags,...rest)=>{const handle=await open(name,flags,...rest);if(flags==='wx'){const sync=handle.sync.bind(handle);handle.sync=async()=>{await sync();if(!done){done=true;await fs.writeFile(file,theirs);}};}return handle;});
  await assert.rejects(seal.rewrite(file,remove?null:salt),/was changed by something else/);mock.mock.restore();assert.ok(done);
  assert.ok((await fs.readFile(file)).equals(theirs));assert.equal(!!seal.coverOf(file),remove,'its cover is as it was');assert.deepEqual((await fs.readdir(root)).sort(),['N.nm','newer.nm']);
  await fs.writeFile(file,own);
 }
 await seal.rewrite(file,null);assert.equal(await seal.sealedId(file),null);
});
test('a file that appears under the name of a first save is not replaced, and a chosen overwrite still is one',async t=>{
 const root=await folder(t,'changed'),file=path.join(root,'New.nm');let other=async()=>{await fs.writeFile(file,'theirs');};
 const sessions=new NmSessions({workRoot:path.join(root,'open'),packImpl:pack,setTimer:()=>null,clearTimer:()=>{},hooks:{after:step=>step==='compact-written'?other():null}});
 await assert.rejects(sessions.save({id:'new-note',text:'mine\n',meta:{},assets:{}},file,{pack:true,interactive:false}),conflict);
 assert.equal(await fs.readFile(file,'utf8'),'theirs');other=async()=>{};
 await sessions.get(file).pack({interactive:false,overwrite:true});assert.equal((await nmdoc.read(file)).text,'mine\n');
 await sessions.closeAll();
});
test('a note held for a moment and not changed is still saved',async t=>{
 const h=await opened(t),stop=interrupted(t,'open',args=>args[0]===h.file&&args[1]!=='r',async()=>{});
 assert.equal((await h.session.pack({interactive:false})).mode,'append');stop();
 assert.match((await nmdoc.read(h.file)).text,/typed here/);const archive=await zip.openArchive(h.file);assert.equal(archive.scanned,false);await archive.close();
});
