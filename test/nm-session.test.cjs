const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const format=require('../src/archive/notepad-format.cjs'),graphics=require('../src/shared/graphics-pane.js'),nmdoc=require('../src/archive/nm-document.cjs'),zip=require('../src/archive/nm-zip.cjs'),working=require('../src/archive/nm-working.cjs');
const {NmSessions,fingerprint}=require('../src/archive/nm-session.cjs');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nm-session-'));
const b64=v=>Buffer.from(v).toString('base64');
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(40,3)]);
const sheet=n=>({name:'Drawing '+n,aspect:1.5,paper:{kind:'ruled',spacing:'medium',colour:'white'},backdrop:null,strokes:[{colorHex:'#FfAa00',width:3,points:[{x:.1,y:.2},{x:.3,y:.4+n/100}]}]});
// A fresh timer wheel: setTimer/clearTimer record callbacks so a test advances time by hand.
function clock(){const timers=new Map();let id=0,now=Date.parse('2026-12-08T10:00:00Z');return {now:()=>new Date(now),setTimer:(fn,ms)=>{const t={id:++id,fn,at:now+ms,unref(){}};timers.set(t.id,t);return t;},clearTimer:t=>{if(t)timers.delete(t.id);},advance:async ms=>{now+=ms;for(const t of [...timers.values()].sort((a,b)=>a.at-b.at))if(t.at<=now&&timers.delete(t.id))await t.fn();await new Promise(r=>setImmediate(r));},pending:()=>timers.size};}
// Build a version 2 file with three drawings, a picture and an attachment, through the document writer.
async function fixture(name='Note.nm',{drawings=3}={}){
 const dir=temp(),file=path.join(dir,name),root=path.join(dir,'open');
 const assets={'assets/p.png':b64(png),'assets/s.txt':b64('spec')};let text='# Note\n\n![Pic](assets/p.png)\n\n[Spec](assets/s.txt)\n';const panes={};
 for(let n=0;n<drawings;n++){const key='assets/d'+n+'.svg';assets[key]=b64('<svg/>');assets[key+'.json']=b64(graphics.encode(sheet(n)));panes[key]={version:1};text+='\n![D](assets/d'+n+'.svg)\n';}
 await nmdoc.write({id:'doc-'+name,text,meta:{graphicsPanes:panes},assets},file,{workRoot:path.join(dir,'seed')});
 return {dir,file,root};
}
const strokesIn=folder=>{const d=path.join(folder,'strokes');return fs.existsSync(d)?fs.readdirSync(d):[];};
module.exports={temp,b64,png,sheet,clock,fixture,strokesIn};

test('opening a .nm with three drawings unpacks no stroke database and serves assets from the file by offset',async()=>{
 const {file,root}=await fixture(),sessions=new NmSessions({workRoot:root});
 const {session,doc}=await sessions.openDocument(file);
 assert.deepEqual(fs.readdirSync(session.folder).filter(n=>!/^working|^manifest|^document/.test(n)),[],'only manifest, document and bookkeeping are in the folder');
 assert.deepEqual(strokesIn(session.folder),[],'0 stroke databases materialised');
 assert.ok(fs.existsSync(path.join(session.folder,'document.md')));assert.ok(!fs.existsSync(path.join(session.folder,'img')));assert.ok(!fs.existsSync(path.join(session.folder,'assets')));
 assert.equal(Object.keys(doc.meta.graphicsPanes).length,3);assert.equal(Object.keys(doc.assets).filter(n=>n.endsWith('.json')).length,3,'the editor still gets each drawing');
 // a byte range of the picture straight from the archive
 const part=await session.readAssetRange('assets/p.png',8,10);assert.ok(part.equals(png.subarray(8,18)));
 const whole=await session.readAssetRange('assets/p.png',0,10000);assert.ok(whole.equals(png));
 await session.close();assert.equal(fs.existsSync(session.folder),false);
});
test('nm-document.read does not preload pictures and attachments unless asked',async()=>{
 const {file}=await fixture(),lazy=await nmdoc.read(file);
 assert.deepEqual(Object.keys(lazy.assets),[]);
 assert.ok(lazy.lazy['assets/p.png']&&lazy.lazy['assets/s.txt']);assert.equal(lazy.sidecars.size,3);
 const inline=await nmdoc.read(file,{assets:'inline'});assert.ok(inline.assets['assets/p.png']);
});


const entriesOf=async file=>{const a=await zip.openArchive(file);try{return new Map(a.entries.map(e=>[e.name,e]));}finally{await a.close();}};
const edit=(doc,text)=>({...doc,text});
test('autosave writes the working folder only; the debounced pack (30 s) appends the change and a later edit restarts the wait',async()=>{
 const {file,root}=await fixture(),clk=clock(),sessions=new NmSessions({workRoot:root,...clk});
 const {session,doc}=await sessions.openDocument(file),before=fs.readFileSync(file);
 await sessions.save(edit(doc,doc.text+'\nmore\n'),file);
 assert.ok(fs.readFileSync(file).equals(before),'autosave does not touch the file');
 assert.match(fs.readFileSync(path.join(session.folder,'document.md'),'utf8'),/more/);assert.ok(session.hasUnpacked);
 await clk.advance(20000);await sessions.save(edit(doc,doc.text+'\nmore\nand more\n'),file);   // restarts the debounce
 await clk.advance(20000);assert.ok(fs.readFileSync(file).equals(before),'20 s after the last change is too early');
 await clk.advance(10000);
 const after=await nmdoc.read(file);assert.match(after.text,/and more/);assert.equal(session.hasUnpacked,false);
 assert.ok(fs.readFileSync(file).subarray(0,before.length).equals(before),'a pack appends: the earlier bytes are untouched');
 await session.close();
});
test('while changes keep coming the packMinutes interval still packs',async()=>{
 const {file,root}=await fixture(),clk=clock(),sessions=new NmSessions({workRoot:root,packMinutes:()=>2,...clk});
 const {session,doc}=await sessions.openDocument(file);let text=doc.text;
 for(let i=1;i<=7;i++){text+='\nline '+i;await sessions.save(edit(doc,text),file);await clk.advance(20000);}   // 140 s of steady edits, never 30 s quiet
 assert.match((await nmdoc.read(file)).text,/line [4-6]/,'the 2-minute timer packed during continuous writing');
 await session.close();assert.match((await nmdoc.read(file)).text,/line 7/);
});
test('a document that was only viewed is never packed, and a clean close deletes the folder',async()=>{
 const {file,root}=await fixture(),clk=clock(),sessions=new NmSessions({workRoot:root,...clk});
 const before=fs.readFileSync(file),mtime=fs.statSync(file).mtimeMs;
 const {session}=await sessions.openDocument(file);await clk.advance(20*60000);
 const result=await session.close();assert.ok(result.closed);
 assert.ok(fs.readFileSync(file).equals(before));assert.equal(fs.statSync(file).mtimeMs,mtime);assert.equal(fs.existsSync(session.folder),false);assert.equal(clk.pending(),0);
});
test('Save and close pack; only the drawing whose strokes changed gets a database in the folder and a new entry in the file',async()=>{
 const {file,root}=await fixture(),sessions=new NmSessions({workRoot:root});
 const {session,doc}=await sessions.openDocument(file),names=await entriesOf(file),sidecar=Object.keys(doc.assets).filter(n=>n.endsWith('.json')).sort()[1];
 const changed={...doc.assets,[sidecar]:b64(graphics.encode({...sheet(1),strokes:[...sheet(1).strokes,{colorHex:'#112233',width:2,points:[{x:.6,y:.6},{x:.7,y:.8}]}]}))};
 await sessions.save({...doc,assets:changed},file);
 assert.equal(strokesIn(session.folder).length,1,'one database materialised for the one changed drawing');
 const saved=await sessions.save({...doc,assets:changed},file,{pack:true});assert.equal(saved.packed.mode,'append');assert.deepEqual(strokesIn(session.folder),[],'packed entries leave the folder');
 const now=await entriesOf(file);let moved=0;for(const [name,entry] of now)if(name.startsWith('strokes/')&&names.get(name)&&names.get(name).offset!==entry.offset)moved++;
 assert.equal(moved,1,'exactly one stroke database was rewritten; the others keep their offsets');
 assert.ok([...now.keys()].filter(n=>n.startsWith('img/')||n.startsWith('assets/')).every(n=>now.get(n).offset===names.get(n).offset),'pictures and attachments were not rewritten');
 const back=await nmdoc.read(file,{assets:'inline'});assert.equal(graphics.decode(Buffer.from(back.assets[sidecar],'base64')).strokes.length,2);
 // a second identical save is a no-op: nothing changes, nothing is rebuilt
 const again=await sessions.save({...doc,assets:changed},file,{pack:true});assert.equal(again.applied.changed,false);assert.equal(again.packed.mode,'none');
 await session.close();
});
test('quitting packs every open document; a final pack that cannot finish keeps the working folder and is reported',async()=>{
 const a=await fixture('A.nm'),b=await fixture('B.nm'),reports=[];
 const never=new Promise(()=>{});let slow=false;
 const clk=clock(),sessions=new NmSessions({workRoot:a.root,...clk,onReport:r=>reports.push(r),packImpl:async options=>{if(slow&&/B\.nm$/.test(options.target))return never;return require('../src/archive/nm-pack.cjs').pack(options);}});
 const one=await sessions.openDocument(a.file),two=await sessions.openDocument(b.file);
 await sessions.save({...one.doc,text:one.doc.text+'\nquit A\n'},a.file);await sessions.save({...two.doc,text:two.doc.text+'\nquit B\n'},b.file);
 slow=true;const folderB=two.session.folder;
 const quit=sessions.closeAll({deadlineMs:5000});for(let i=0;i<12000&&fs.existsSync(one.session.folder);i++)await new Promise(r=>setTimeout(r,10));await clk.advance(5000);const report=await quit;
 assert.match((await nmdoc.read(a.file)).text,/quit A/);assert.equal(fs.existsSync(one.session.folder),false,'A was packed and its folder deleted');
 assert.ok(fs.existsSync(folderB),'B could not finish: its folder is kept');assert.equal(report.kept.length,1);assert.equal(report.closed.length,1);
 assert.ok(reports.some(r=>r.kind==='quit-kept'),'the failure is reported');
 assert.doesNotMatch((await nmdoc.read(b.file)).text,/quit B/);
 // the process ends; the next start finds B's working copy (its lock belongs to a dead process) and offers it
 fs.rmSync(path.join(folderB,working.LOCK_NAME));
 const found=await nmdoc.scan(a.root,{alive:()=>false});assert.ok(found.some(f=>f.folder===folderB&&f.status==='newer'));
});
test('a pack that fails on close raises, keeps the folder and releases its lock for recovery',async()=>{
 const {file,root}=await fixture(),sessions=new NmSessions({workRoot:root,packImpl:async()=>{throw Error('disk full');}});
 const {session,doc}=await sessions.openDocument(file);await sessions.save({...doc,text:doc.text+'x'},file);
 await assert.rejects(session.close(),/disk full/);assert.ok(fs.existsSync(session.folder));assert.equal(working.readLock(session.folder),null);
});

// ---------- recovery (section 7.4), external change (7.3 step 1), duplicate ids (2.3), raw assets (7.1), stamps (7.2) ----------
const {createRecovery}=require('../src/archive/nm-recovery.cjs');
// A crash: the process is gone, its timers and lock with it, the folder stays.
function crash(sessions,session){session.clearTimers();session.closed=true;fs.rmSync(path.join(session.folder,working.LOCK_NAME),{force:true});sessions.forget(session);return session.folder;}
const fakeDialog=answers=>{const calls=[];return {calls,showMessageBox:async(...args)=>{const options=args.find(a=>a&&a.buttons);calls.push(options);const answer=answers.shift();return {response:typeof answer==='function'?answer(options):answer};},showSaveDialog:async()=>({canceled:false,filePath:answers.save})};};
test('recovery: a newer working copy is offered and packed; a clean one is deleted without asking',async()=>{
 const {file,root}=await fixture(),sessions=new NmSessions({workRoot:root}),{session,doc}=await sessions.openDocument(file);
 await sessions.save({...doc,text:doc.text+'\nunsaved\n'},file);const folder=crash(sessions,session);
 const dialog=fakeDialog([0]),recovery=createRecovery({workRoot:root,dialog,alive:()=>false});
 const found=await nmdoc.scan(root,{alive:()=>false});assert.equal(found[0].status,'newer');
 const results=await recovery.startup();assert.equal(results[0].action,'pack');assert.match(dialog.calls[0].message,/unsaved changes/);
 assert.match((await nmdoc.read(file)).text,/unsaved/);assert.equal(fs.existsSync(folder),false);
 // a folder whose changes were all packed is nothing: no question
 const again=await sessions.openDocument(file);await sessions.save({...again.doc,text:again.doc.text+'\nmore\n'},file,{pack:true});const second=crash(sessions,again.session);
 const quiet=fakeDialog([]);const outcome=await createRecovery({workRoot:root,dialog:quiet,alive:()=>false}).startup();assert.equal(quiet.calls.length,0);assert.equal(outcome[0].action,'discard');assert.equal(fs.existsSync(second),false);
});
test('recovery: opening a file settles only that file\'s working copy, and Discard drops the unsaved changes',async()=>{
 const a=await fixture('A.nm'),b=await fixture('B.nm'),sessions=new NmSessions({workRoot:a.root});
 const x=await sessions.openDocument(a.file),y=await sessions.openDocument(b.file);
 await sessions.save({...x.doc,text:x.doc.text+'\nA edit\n'},a.file);await sessions.save({...y.doc,text:y.doc.text+'\nB edit\n'},b.file);
 const fa=crash(sessions,x.session),fb=crash(sessions,y.session);
 const dialog=fakeDialog([1]),recovery=createRecovery({workRoot:a.root,dialog,alive:()=>false});
 const results=await recovery.beforeOpen(a.file);assert.equal(results.length,1);assert.equal(results[0].action,'discard');
 assert.doesNotMatch((await nmdoc.read(a.file)).text,/A edit/);assert.equal(fs.existsSync(fa),false);assert.ok(fs.existsSync(fb),'B\'s working copy is untouched');
});
// Another NoteMind (its own working folder) changes the text of `file` and packs: an append that keeps every other entry.
async function theirs(file,dir,edit=doc=>({...doc,text:'theirs\n'})){const other=new NmSessions({workRoot:path.join(dir,'elsewhere-'+Math.random().toString(36).slice(2))}),{session,doc}=await other.openDocument(file);await other.save(edit(doc),file,{pack:true});await session.close();}
const entryNames=async file=>{const a=await zip.openArchive(file);try{return a.entries.map(e=>e.name).sort();}finally{await a.close();}};
test('recovery: both changed asks, and Keep Both opens the file as it is and saves the working copy beside it',async()=>{
 const {file,root,dir}=await fixture(),sessions=new NmSessions({workRoot:root}),{session,doc}=await sessions.openDocument(file);
 await sessions.save({...doc,text:doc.text+'\nmine\n'},file);const folder=crash(sessions,session);
 // something else changes the file in the meantime
 await theirs(file,dir);
 const found=await nmdoc.scan(root,{alive:()=>false});assert.equal(found[0].status,'both');
 const dialog=fakeDialog([0]),results=await createRecovery({workRoot:root,dialog,alive:()=>false}).beforeOpen(file);
 assert.equal(results[0].action,'keep-both');assert.equal(dialog.calls[0].buttons[0],'Keep Both');
 assert.equal((await nmdoc.read(file)).text,'theirs\n','the file is as the other writer left it');
 const kept=results[0].file;assert.match(path.basename(kept),/recovered/);assert.match((await nmdoc.read(kept)).text,/mine/);assert.equal(fs.existsSync(folder),false);
 assert.notEqual((await nmdoc.read(kept)).id,(await nmdoc.read(file)).id,'the saved working copy is a document of its own');
});
test('recovery: an orphan (its file is gone) is offered as a recovered document',async()=>{
 const {file,root,dir}=await fixture(),sessions=new NmSessions({workRoot:root}),{session,doc}=await sessions.openDocument(file);
 await sessions.save({...doc,text:'# Lost\n\nsurvives\n'},file);const folder=crash(sessions,session);fs.rmSync(file);
 const target=path.join(dir,'Recovered.nm'),answers=[0];answers.save=target;
 const results=await createRecovery({workRoot:root,dialog:fakeDialog(answers),alive:()=>false}).startup();
 assert.equal(results[0].status,'orphan');assert.equal(results[0].action,'saved');assert.match((await nmdoc.read(target)).text,/survives/);assert.equal(fs.existsSync(folder),false);
});
test('a working copy that cannot be read is left in place',async()=>{
 const {root}=await fixture(),folder=path.join(root,'broken');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'working.json'),'{nope');fs.writeFileSync(path.join(folder,'document.md'),'text');
 const dialog=fakeDialog([]),results=await createRecovery({workRoot:root,dialog,alive:()=>false}).startup();
 assert.equal(results[0].action,'kept');assert.ok(fs.existsSync(folder));assert.equal(dialog.calls.length,0);
});
test('target changed externally: Save asks to overwrite, save the working copy elsewhere, discard it, or decide later',async()=>{
 for(const choice of ['overwrite','saveAs','discard','wait']){
  const {file,root,dir}=await fixture(),asked=[],other=path.join(dir,'Mine.nm');
  const sessions=new NmSessions({workRoot:root,resolveConflict:async(session,error)=>{asked.push(error.reason);return choice==='saveAs'?{action:'saveAs',file:other}:{action:choice};}});
  const {session,doc}=await sessions.openDocument(file);
  await theirs(file,dir);
  const edit={...doc,text:doc.text+'\nmine\n'};
  if(choice==='wait'){await assert.rejects(sessions.save(edit,file,{pack:true}),/changed/);assert.ok(fs.existsSync(session.folder),'nothing is thrown away');assert.equal((await nmdoc.read(file)).text,'theirs\n');await session.close({discard:true});continue;}
  const saved=await sessions.save(edit,file,{pack:true});assert.deepEqual(asked,['changed']);
  if(choice==='overwrite'){assert.match((await nmdoc.read(file)).text,/mine/);assert.equal(saved.packed.mode,'compact');assert.equal((await entryNames(file)).length,10,'every picture, attachment and drawing is kept');await session.close();}
  if(choice==='saveAs'){assert.equal((await nmdoc.read(file)).text,'theirs\n');assert.match((await nmdoc.read(other)).text,/mine/);assert.equal((await entryNames(other)).length,10);assert.equal(fs.existsSync(session.folder),false);}
  if(choice==='discard'){assert.equal((await nmdoc.read(file)).text,'theirs\n');assert.equal(fs.existsSync(session.folder),false);assert.equal(sessions.get(file),null);}
 }
});
test('overwrite, save as and keep both after an external change carry every entry that was never unpacked, or refuse',async()=>{
 // the other writer appended a generation without the picture: it comes from the generation this copy opened, still in the file
 {const {file,root,dir}=await fixture(),sessions=new NmSessions({workRoot:root,resolveConflict:async()=>({action:'overwrite'})}),{session,doc}=await sessions.openDocument(file);
  const all=await entryNames(file);await sessions.save({...doc,text:doc.text+'\nedited\n'},file);
  await theirs(file,dir,doc=>{const assets={...doc.assets};delete assets['assets/p.png'];return {...doc,text:'theirs\n',assets};});assert.ok(!(await entryNames(file)).includes('img/p.png'));
  await sessions.save({...doc,text:doc.text+'\nmine\n'},file,{pack:true});
  assert.deepEqual(await entryNames(file),all,'the replacement holds the whole document');assert.ok((await nmdoc.readAsset(file,'img/p.png')).equals(png));
  assert.match((await nmdoc.read(file)).text,/mine/);await session.close();}
 // the other writer rewrote the file without them (they exist nowhere else): nothing is written, the working copy stays
 for(const choice of ['overwrite','saveAs','keepBoth']){
  const {file,root,dir}=await fixture(),other=path.join(dir,'Mine.nm');
  const sessions=new NmSessions({workRoot:root,resolveConflict:async()=>choice==='saveAs'?{action:'saveAs',file:other}:{action:'overwrite'}}),{session,doc}=await sessions.openDocument(file);
  await nmdoc.write({id:'x',text:'theirs\n',assets:{},meta:{}},file,{workRoot:path.join(dir,'elsewhere'),overwrite:true});const before=fs.readFileSync(file);
  if(choice==='keepBoth'){await sessions.save({...doc,text:doc.text+'\nmine\n'},file);const folder=crash(sessions,session);
   await assert.rejects(createRecovery({workRoot:root,dialog:fakeDialog([0]),alive:()=>false}).beforeOpen(file),error=>error.code==='ENTRIES_UNAVAILABLE');
   assert.ok(fs.existsSync(folder),'the unsaved changes are kept for recovery');assert.equal(fs.readdirSync(dir).filter(name=>/recovered/.test(name)).length,0,'no partial copy is written');}
  else{await assert.rejects(sessions.save({...doc,text:doc.text+'\nmine\n'},file,{pack:true}),error=>error.code==='ENTRIES_UNAVAILABLE'&&/img\/p\.png/.test(error.message));
   assert.ok(fs.existsSync(session.folder),'the unsaved changes are kept');assert.equal(fs.existsSync(other),false,'no partial copy is written');await session.close({discard:true});}
  assert.ok(fs.readFileSync(file).equals(before),'the changed file is untouched');
 }
 // a rewrite that kept the entries unchanged (same CRC-32 and size) is enough
 {const {file,root,dir}=await fixture(),sessions=new NmSessions({workRoot:root,resolveConflict:async()=>({action:'overwrite'})}),{session,doc}=await sessions.openDocument(file);
  const all=await entryNames(file);await theirs(file,dir,doc=>({...doc,text:doc.text.replace('# Note','# Theirs')}));await nmdoc.compact(file,{workRoot:path.join(dir,'compacting')});
  await sessions.save({...doc,text:doc.text+'\nmine\n'},file,{pack:true});assert.deepEqual(await entryNames(file),all);assert.match((await nmdoc.read(file)).text,/mine/);await session.close();}
});
test('a timed pack that meets an externally changed target does not write and does not nag',async()=>{
 const {file,root,dir}=await fixture(),clk=clock();let asked=0;
 const sessions=new NmSessions({workRoot:root,...clk,resolveConflict:async()=>{asked++;return {action:'wait'};}});
 const {session,doc}=await sessions.openDocument(file);await sessions.save({...doc,text:doc.text+'\nmine\n'},file);
 await nmdoc.write({id:'x',text:'theirs\n',assets:{},meta:{}},file,{workRoot:path.join(dir,'elsewhere'),overwrite:true});const theirs=fs.readFileSync(file);
 await clk.advance(31000);assert.equal(asked,1);assert.ok(fs.readFileSync(file).equals(theirs));
 await clk.advance(10*60000);assert.equal(asked,1,'once the user said "later" the timers stay quiet until the next change');
 assert.ok(fs.existsSync(session.folder));
});
test('duplicate ids: the copy known later gets a new id at its next pack; a copy that is only read is not modified',async()=>{
 const {file,root,dir}=await fixture('One.nm'),copy=path.join(dir,'Copy.nm');fs.copyFileSync(file,copy);
 const sessions=new NmSessions({workRoot:root}),first=await sessions.openDocument(file),second=await sessions.openDocument(copy);
 assert.equal(first.doc.id,'doc-One.nm');assert.notEqual(second.doc.id,first.doc.id,'the later copy is given a new identity');
 const bytes=fs.readFileSync(copy);await second.session.close();assert.ok(fs.readFileSync(copy).equals(bytes),'only read: not modified');
 const again=await sessions.openDocument(copy);
 await sessions.save({...again.doc,text:again.doc.text+'\nedit\n'},copy,{pack:true});
 const id=async f=>(await nmdoc.read(f)).id;assert.notEqual(await id(copy),'doc-One.nm');assert.equal(await id(file),'doc-One.nm','the first copy keeps the id');
 assert.equal(await id(copy),again.doc.id);await again.session.close();await first.session.close();
});
test('raw asset descriptors are streamed into the working folder in bounded pieces and packed',async()=>{
 const {file,root}=await fixture(),sessions=new NmSessions({workRoot:root}),{session,doc}=await sessions.openDocument(file);
 const big=Buffer.alloc(3*1024*1024+17);for(let i=0;i<big.length;i+=4099)big[i]=i&255;
 const descriptor={rawAssetToken:'11111111-2222-3333-4444-555555555555',bytes:big.length,chars:4*Math.ceil(big.length/3),epoch:1};const reads=[];
 const readRaw=async(value,{offset,length})=>{reads.push(length);assert.equal(value.rawAssetToken,descriptor.rawAssetToken);return new Uint8Array(big.subarray(offset,offset+length));};
 const edited={...doc,text:doc.text+'\n[Big](assets/big.bin)\n',assets:{...doc.assets,'assets/big.bin':descriptor}};
 await sessions.save(edited,file,{readRaw});assert.ok(reads.length>=6&&Math.max(...reads)<=512*1024,'read in pieces of at most 512 KiB');
 assert.ok(fs.readFileSync(path.join(session.folder,'assets','big.bin')).equals(big),'streamed into the working folder');
 const packed=await sessions.save(edited,file,{readRaw,pack:true});assert.ok(['append','compact'].includes(packed.packed.mode));assert.equal(reads.length>=6,true);
 const count=reads.length;await sessions.save(edited,file,{readRaw,pack:true});assert.equal(reads.length,count,'the same descriptor is not read again');
 assert.ok((await nmdoc.readAsset(file,'assets/big.bin')).equals(big));assert.ok((await nmdoc.readAssetRange(file,'assets/big.bin',1000,5000)).equals(big.subarray(1000,6000)));
 await session.close();
});
test('revisions are the section 7.2 stamp: a .nm is never hashed whole, a .md still is',async()=>{
 const sourceRevision=require('../src/main/source-file-revision.cjs'),original=sourceRevision.sourceFileRevision;let hashed=0;
 sourceRevision.sourceFileRevision=async(...args)=>{hashed++;return original(...args);};
 try{
  const {file,root,dir}=await fixture(),sessions=new NmSessions({workRoot:root}),revisions=require('../src/archive/nm-revision.cjs');
  const one=await revisions.fileRevision(file);assert.equal(one.nm,true);assert.match(one.sha256,/^[a-f0-9]{64}$/);
  const {session,doc}=await sessions.openDocument(file);assert.equal(session.revision,one.sha256,'the session and the file agree on the revision');
  const saved=await sessions.save({...doc,text:doc.text+'\nx\n'},file,{pack:true});assert.notEqual(saved.revision,one.sha256);assert.equal(saved.revision,(await revisions.fileRevision(file)).sha256);
  assert.equal(await sessions.revisionCheck(file,one.sha256).then(r=>r&&r.changed),false,'earlier revisions of this working copy stay valid');
  await session.close();assert.equal(hashed,0,'no full-file digest on open, save or pack');
  const md=path.join(dir,'x.md');fs.writeFileSync(md,'plain');assert.equal((await revisions.fileRevision(md)).bytes,5);assert.equal(hashed,1,'Markdown keeps the guarded digest');
 }finally{sourceRevision.sourceFileRevision=original;}
});
test('wiring: the app asks for the final pack on close and on quit, and recovers at startup',()=>{
 const main=fs.readFileSync(path.join(__dirname,'..','src','main', 'main.cjs'),'utf8'),core=fs.readFileSync(path.join(__dirname,'..','src','renderer', 'notes-core.js'),'utf8');
 assert.match(main,/app\.on\('will-quit',event=>\{\s*if\(nmQuitReady\)return;[^]*?nmFiles\.sessions\(\)\.closeAll\(\)/,'quit packs every open document before it proceeds');
 assert.match(main,/ipcMain\.handle\('document-closed'/);assert.match(main,/recoverer\(\)\.startup\(\)/);assert.match(main,/recoverer\(\)\.beforeOpen\(file\)/);
 assert.match(main,/File Changed Outside NoteMind/);assert.match(core,/documentClosed/);
});
test('a new file is created by its first pack, then extended by appends; Save As over an existing file replaces its contents',async()=>{
 const dir=temp(),root=path.join(dir,'open'),file=path.join(dir,'Fresh.nm'),sessions=new NmSessions({workRoot:root});
 const first=await sessions.save({id:'fresh-1',text:'# Fresh\n\n![P](assets/p.png)\n',meta:{},assets:{'assets/p.png':b64(png)}},file,{pack:true});
 assert.equal(first.packed.mode,'compact');assert.equal((await nmdoc.read(file)).id,'fresh-1');
 const next=await sessions.save({id:'fresh-1',text:'# Fresh\n\n![P](assets/p.png)\n\nmore\n',meta:{},assets:{'assets/p.png':b64(png)}},file,{pack:true});assert.equal(next.packed.mode,'append');
 await first.session.close();
 // Save As onto an existing file: nothing of the old file survives except what the new document has
 const target=await fixture('Old.nm'),old=await entriesOf(target.file);assert.ok([...old.keys()].some(n=>n.startsWith('strokes/')));
 const sessions2=new NmSessions({workRoot:path.join(target.dir,'open2')}),saved=await sessions2.save({id:'new-doc',text:'# Replaced\n',meta:{},assets:{}},target.file,{pack:true,replaceAll:true});
 const names=[...(await entriesOf(target.file)).keys()];assert.deepEqual(names.sort(),['document.md','manifest.json']);assert.equal((await nmdoc.read(target.file)).id,'new-doc');await saved.session.close();
});
test('a session another process owns is read-only and its folder and lock are never touched',async()=>{
 const {file,root}=await fixture(),mine=new NmSessions({workRoot:root}),{session}=await mine.openDocument(file);
 await mine.save({...(await session.document()),text:'# Mine\n'},file);
 const theirs=new NmSessions({workRoot:root});
 // the same process id cannot be told apart from an owner here, so present the lock as another live process's
 fs.writeFileSync(path.join(session.folder,working.LOCK_NAME),JSON.stringify({pid:process.pid+100000,host:os.hostname(),token:'other',started:'x'}));
 const original=process.kill;process.kill=(pid,sig)=>{if(pid===process.pid+100000)return true;return original.call(process,pid,sig);};
 try{
  const other=await theirs.open(file);assert.equal(other.readOnly,true);assert.match((await other.document()).text,/Mine/);
  await assert.rejects(other.applyDocument({text:'x',assets:{},meta:{}}),/another NoteMind window/);
  await other.close();assert.ok(fs.existsSync(session.folder),'the owner\'s folder survives');assert.equal(working.readLock(session.folder).token,'other');
 }finally{process.kill=original;}
 session.clearTimers();
});
test('after a successful Save As the old path\'s working copy is closed unpacked and deleted; the old file stays as last packed',async()=>{
 const open=require('../src/archive/nm-open-files.cjs'),{file,root,dir}=await fixture();open.configure({sessions:{workRoot:root}});
 const sessions=open.sessions(),{session,doc}=await sessions.openDocument(file),before=fs.readFileSync(file);
 await sessions.save({...doc,text:doc.text+'\nunsaved\n'},file);
 const target=path.join(dir,'Elsewhere.nm');await sessions.save({...doc,id:'copy',text:doc.text+'\nunsaved\n'},target,{pack:true,replaceAll:false});
 assert.equal(await open.releaseAfterSaveAs(file,target),true);
 assert.equal(fs.existsSync(session.folder),false);assert.equal(sessions.get(file),null);assert.ok(fs.readFileSync(file).equals(before),'not packed');
 assert.match((await nmdoc.read(target)).text,/unsaved/);
 assert.equal(await open.releaseAfterSaveAs(file,file),false);
 const main=fs.readFileSync(path.join(__dirname,'..','src','main', 'main.cjs'),'utf8');assert.match(main,/if\(saveAs\)await require\('\.\.\/archive\/nm-open-files\.cjs'\)\.releaseAfterSaveAs\(previousPath,file\)/);
 open.configure({});
});
test('a drawing added in this session keeps its strokes on every later save, and a save before the document was served drops what the document dropped',async()=>{
 const {file,root,dir}=await fixture('Ink.nm',{drawings:1}),sessions=new NmSessions({workRoot:root}),{session,doc}=await sessions.openDocument(file);
 const added={...doc,text:doc.text+'\n![New](assets/new.svg)\n',meta:{...doc.meta,graphicsPanes:{...doc.meta.graphicsPanes,'assets/new.svg':{version:1}}},assets:{...doc.assets,'assets/new.svg':b64('<svg/>'),'assets/new.svg.json':b64(graphics.encode(sheet(7)))}};
 await sessions.save(added,file,{pack:true});await sessions.save({...added,text:added.text+'\nlater\n'},file,{pack:true});
 const back=await nmdoc.read(file,{assets:'inline'});assert.ok(back.assets['assets/new.svg.json'],'the unchanged new drawing still has its strokes');
 assert.equal(graphics.decode(Buffer.from(back.assets['assets/new.svg.json'],'base64')).name,'Drawing 7');await session.close();
 // another session that saves without having served the document: the dropped picture leaves the file, the drawing keeps its database
 const before=(await entryNames(file)).filter(name=>name.startsWith('strokes/'));
 const fresh=new NmSessions({workRoot:path.join(dir,'fresh')}),{assets,...rest}=back,kept={...assets};delete kept['assets/p.png'];
 const meta=structuredClone(back.meta);for(const pane of Object.values(meta.graphicsPanes))delete pane.ink;   // a model that never had the ink ids (converted from version 1)
 await fresh.save({...rest,meta,text:back.text.replace('![Pic](assets/p.png)',''),assets:kept},file,{pack:true});await fresh.get(file).close();
 const names=await entryNames(file);assert.ok(!names.includes('img/p.png'),'the dropped picture is removed');
 assert.deepEqual(names.filter(name=>name.startsWith('strokes/')),before,'each drawing keeps its stroke database: no new ids, no orphans');
});
