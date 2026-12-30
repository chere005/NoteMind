// Drives that behave in their own way (a network share, a cloud drive), a scanner that holds a file for a moment, and what a power cut leaves:
// nothing is counted as saved that is not in the file, and no step fails in a way that loses the only copy.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomBytes,randomUUID}=require('node:crypto');
const working=require('../src/archive/nm-working.cjs'),pack=require('../src/archive/nm-pack.cjs'),zip=require('../src/archive/nm-zip.cjs'),seal=require('../src/archive/nm-seal.cjs'),replacing=require('../src/archive/replace-file.cjs'),moving=require('../src/archive/move-entry.cjs');
const moveDocument=(from,to)=>require('../src/archive/markdown-files.cjs').copy(from,to,{move:true});
const refusal=(code,call='open')=>Object.assign(Error(code+': refused, '+call),{code,syscall:call});
// Its last change was more than a minute ago.
const aged=(t,file)=>{const {lstatSync}=fs;t.mock.method(fs,'lstatSync',(at,...rest)=>{const stat=lstatSync(at,...rest);if(stat&&at===file&&!rest[0]?.bigint)stat.ctimeMs-=61000;return stat;});};
function setup(t,over={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nm-drives-')),dir=path.join(root,'Notes'),data=path.join(root,'data');fs.mkdirSync(dir);fs.mkdirSync(data);
 const env=process.env.NOTEMIND_DATA,seams={...replacing.seams},told=[];process.env.NOTEMIND_DATA=data;replacing.useFolder(null);replacing.setOnKept(item=>told.push(item));Object.assign(replacing.seams,over);pack.volumes?.clear();
 const settle=()=>{for(const record of [...replacing.held.values()])replacing.settle(record,{wait:false});};
 t.after(()=>{t.mock.restoreAll();for(const record of [...replacing.held.values()]){clearTimeout(record.timer);replacing.held.delete(record.id);}Object.assign(replacing.seams,seams);replacing.setOnKept(null);replacing.useFolder(null);pack.volumes?.clear();if(env===undefined)delete process.env.NOTEMIND_DATA;else process.env.NOTEMIND_DATA=env;fs.rmSync(root,{recursive:true,force:true});});
 return {root,dir,data,told,settle,replaced:path.join(data,'replaced'),names:()=>fs.readdirSync(dir).sort(),left:()=>fs.existsSync(path.join(data,'replaced'))?fs.readdirSync(path.join(data,'replaced')):[]};
}
async function note(h){
 const file=path.join(h.dir,'Note.nm'),folder=path.join(h.data,'open','one'),id=randomUUID();fs.mkdirSync(path.join(folder,'assets'),{recursive:true});fs.writeFileSync(path.join(folder,'assets','a.bin'),randomBytes(60000));fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify({format:'notemind',version:2,id,created:'2026-12-08T00:00:00.000Z'}));
 await working.writeState(folder,working.newState({id,source:{path:file,size:null,mtimeMs:null,directory:null}}));
 const type=async text=>{fs.writeFileSync(path.join(folder,'document.md'),text);const state=working.readState(folder);await working.writeState(folder,{...state,changed:new Date().toISOString()});};
 const text=async()=>{const archive=await zip.openArchive(file);try{return (await zip.readEntry(archive,archive.byName.get('document.md'))).toString();}finally{await archive.close();}};
 await type('one '.repeat(2000));await pack.pack({folder,target:file});return {file,folder,type,text,options:{folder,target:file},state:()=>working.readState(folder)};
}
// ---------- a drive that takes no appends ----------
// `act(real, fd, args)` is what a write through a handle opened for appending does there.
function appends(t,act){
 const handles=new Set(),{open}=seal.fsp,{writeSync}=fs;let count=0;
 t.mock.method(seal.fsp,'open',async function(file,flags,...rest){const handle=await open.call(this,file,flags,...rest);if(typeof flags==='number'&&flags&fs.constants.O_APPEND){handles.add(handle.fd);const {close}=handle;handle.close=()=>{handles.delete(handle.fd);return close.call(handle);};}return handle;});
 t.mock.method(fs,'writeSync',(fd,...args)=>{if(!handles.has(fd))return writeSync(fd,...args);count++;return act(writeSync,fd,args);});
 return {handles,count:()=>count};
}
for(const code of ['EBADF','EINVAL','ENOTSUP','EPERM','UNKNOWN'])test('a drive that refuses to append ('+code+') has every save, and the next one is written in place',async t=>{
 const h=setup(t),n=await note(h),drive=appends(t,()=>{assert.equal(fs.readdirSync(h.dir).length,1);throw refusal(code,'write');});
 for(let k=1;k<=4;k++){
  await n.type('edit '+k);const result=await pack.pack(n.options);assert.equal(result.mode,k===1?'compact':'append');assert.equal(await n.text(),'edit '+k);assert.equal(drive.handles.size,0);
  const state=n.state();assert.equal(state.packing,undefined);assert.ok(!working.later(state.changed,state.packed));assert.ok(await working.matchesStamp(n.file,state.source));
 }
 assert.equal(drive.count(),1,'asked again');h.settle();assert.deepEqual(h.names(),['Note.nm']);assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[]);
});
test('a drive that cannot even open a file for appending has every save',async t=>{
 const h=setup(t),n=await note(h),{open}=seal.fsp;t.mock.method(working,'briefly',run=>run());t.mock.method(seal.fsp,'open',function(file,flags,...rest){if(typeof flags==='number'&&flags&fs.constants.O_APPEND)return Promise.reject(refusal('EINVAL'));return open.call(this,file,flags,...rest);});
 for(const text of ['two','three']){await n.type(text);await pack.pack(n.options);assert.equal(await n.text(),text);assert.equal(n.state().packing,undefined);}
});
test('what the drive only pretends to have written is not counted as saved',async t=>{
 // Nothing arrives, or it arrives somewhere else in the file.
 await t.test('nothing arrives',async t=>{const h=setup(t),n=await note(h);appends(t,(real,fd,[bytes,at,length])=>length);await n.type('two');await pack.pack(n.options);assert.equal(await n.text(),'two');await n.type('three');await pack.pack(n.options);assert.equal(await n.text(),'three');});
 await t.test('the start of the file is overwritten, and the size looks right',async t=>{
  const h=setup(t),n=await note(h);let end=null;appends(t,(real,fd,[bytes,at,length])=>{end??=fs.fstatSync(fd).size;const other=fs.openSync(n.file,'r+');fs.ftruncateSync(other,end+=length);fs.closeSync(other);return length;});
  await n.type('two');await assert.rejects(pack.pack(n.options),{code:'TARGET_CHANGED'});const state=n.state();assert.ok(working.later(state.changed,state.packed),'counted as saved');assert.equal(state.packing,undefined);
  t.mock.restoreAll();await pack.pack({...n.options,overwrite:true});assert.equal(await n.text(),'two');await n.type('three');assert.equal((await pack.pack(n.options)).mode,'compact');assert.equal(await n.text(),'three');
 });
});
test('a drive that refuses to append and to write at a position too has every save, always whole',async t=>{
 for(const answer of ['refused','nothing written'])await t.test(answer,async t=>{
  const h=setup(t),n=await note(h),{open}=seal.fsp,{writeSync}=fs,handles=new Set();let count=0;
  t.mock.method(seal.fsp,'open',async function(file,...rest){const handle=await open.call(this,file,...rest);if(file===n.file){handles.add(handle.fd);const {close}=handle,{fd}=handle;handle.close=()=>{handles.delete(fd);return close.call(handle);};}return handle;});
  t.mock.method(fs,'writeSync',(fd,...args)=>{if(!handles.has(fd))return writeSync(fd,...args);count++;if(answer==='refused')throw refusal('EINVAL','write');return args[2];});
  for(let k=1;k<=5;k++){await n.type('edit '+k);assert.equal((await pack.pack(n.options)).mode,'compact');assert.equal(await n.text(),'edit '+k);const state=n.state();assert.equal(state.packing,undefined);assert.ok(!working.later(state.changed,state.packed));}
  assert.equal(count,2,'once appending, once at a position');assert.equal(pack.volumes.get(pack.volumeOf(n.file)),'whole');h.settle();assert.deepEqual(h.told,[]);assert.deepEqual(h.names(),['Note.nm']);
 });
});
test('a full disk and a file in use are not a drive that takes no appends',async t=>{
 for(const code of ['ENOSPC','EDQUOT','EIO','EBUSY'])await t.test(code,async t=>{const h=setup(t),n=await note(h);appends(t,()=>{throw refusal(code,'write');});await n.type('two');await assert.rejects(pack.pack(n.options),{code});assert.equal(pack.volumes.size,0);t.mock.restoreAll();await pack.pack(n.options);assert.equal(await n.text(),'two');});
});
test('what the worker finds out about a drive, the next worker knows',async t=>{
 const h=setup(t),n=await note(h),{packInWorker}=require('../src/archive/nm-pack-host.cjs');pack.volumes.set(pack.volumeOf(n.file),'whole');
 await n.type('two');assert.equal((await packInWorker(n.options)).mode,'compact');pack.volumes.set(pack.volumeOf(n.file),'place');await n.type('three');assert.equal((await packInWorker(n.options)).mode,'append');assert.equal(await n.text(),'three');assert.equal(pack.volumes.get(pack.volumeOf(n.file)),'place');
});
// ---------- moves ----------
// A scanner opens the file at the new name it sees, and holds it for `times` tries.
const scanner=(times,which=/^\..*\.tmp$/)=>({unlinkSync(file){if(which.test(path.basename(file))&&times-->0)throw refusal('EBUSY','unlink');return fs.unlinkSync(file);}});
for(const times of [1,30])test(`a file moved while a scanner holds it (${times}) is at its new place, and only there`,async t=>{
 const h=setup(t);replacing.seams.fs=Object.assign(Object.create(fs),scanner(times));const from=path.join(h.dir,'Note.md'),into=path.join(h.dir,'Sub'),to=path.join(into,'Note.md');fs.mkdirSync(into);fs.writeFileSync(from,'the only copy');
 await moveDocument(from,to);assert.equal(fs.readFileSync(to,'utf8'),'the only copy');assert.equal(fs.existsSync(from),false);
 replacing.seams.fs=fs;h.settle();assert.deepEqual(h.names(),['Sub']);assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[]);
});
test('what a refused removal leaves goes at the next start',async t=>{
 const h=setup(t);replacing.seams.fs=Object.assign(Object.create(fs),scanner(Infinity));const file=path.join(h.dir,'Note.md');fs.writeFileSync(file,'moved');
 assert.equal(replacing.removeOwned(file,replacing.look(file)),true);assert.equal(fs.existsSync(file),false);for(const record of [...replacing.held.values()]){clearTimeout(record.timer);replacing.held.delete(record.id);}
 replacing.seams.fs=fs;assert.equal(h.names().length,1);replacing.settleLeft({running:()=>false});for(const name of h.left()){const at=path.join(h.replaced,name);const record=JSON.parse(fs.readFileSync(at));fs.writeFileSync(at,JSON.stringify({...record,pid:1,host:'gone'}));}
 replacing.settleLeft({running:()=>false});assert.deepEqual(h.names(),[]);assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[]);
});
test('another program\'s version that was taken away has its name again, though the program holds it',async t=>{
 for(const share of ['copy','nothing'])await t.test(share,async t=>{
  let on=false;const refuse=call=>(from,...rest)=>{if(on&&path.basename(from).startsWith('.'))throw refusal('EBUSY',call);return fs[call](from,...rest);};
  const h=setup(t,{native:null});replacing.seams.fs=Object.assign(Object.create(fs),{renameSync:refuse('renameSync'),linkSync:refuse('linkSync'),unlinkSync:refuse('unlinkSync'),...(share==='nothing'?{copyFileSync:refuse('copyFileSync')}:{})});
  const file=path.join(h.dir,'Note.md');fs.writeFileSync(file,'one');const expected=replacing.look(file);replacing.seams.step=name=>{if(name==='compared'){fs.writeFileSync(file,'their words');on=true;}};
  assert.equal(replacing.removeOwned(file,expected),false);replacing.seams.step=null;on=false;
  if(share==='copy'){assert.equal(fs.readFileSync(file,'utf8'),'their words');h.settle();assert.deepEqual(h.names(),['Note.md']);assert.deepEqual(h.told,[]);}
  else{assert.equal(h.told.length,1);assert.equal(fs.readFileSync(h.told[0].copy,'utf8'),'their words');}
 });
});
test('a move that fails late never removes the copy when the original is gone',async t=>{
 const h=setup(t),from=path.join(h.dir,'Note.md'),into=path.join(h.dir,'Sub'),to=path.join(into,'Note.md');fs.mkdirSync(into);fs.writeFileSync(from,'the only copy');
 t.mock.method(replacing,'removeOwned',file=>{fs.renameSync(file,path.join(h.root,'away'));throw refusal('EIO','unlink');});
 await assert.rejects(moveDocument(from,to));assert.equal(fs.readFileSync(to,'utf8'),'the only copy');
});
test('a folder that went to another drive stays there when the original can neither be deleted nor given back',async t=>{
 const h=setup(t),from=path.join(h.dir,'Box'),to=path.join(h.dir,'There');fs.mkdirSync(from);fs.writeFileSync(path.join(from,'a.txt'),'the only copy');let stuck=false;
 const {moveNew}=replacing,{rm}=fsp;t.mock.method(replacing,'moveNew',(a,b)=>{if(a===from&&b===to)throw refusal('EXDEV','rename');if(stuck&&b===from)throw refusal('EIO','rename');return moveNew(a,b);});
 t.mock.method(fsp,'rm',async(file,...rest)=>{if(/^\..*\.tmp$/.test(path.basename(file))&&path.dirname(file)===h.dir&&!fs.existsSync(from)){stuck=true;throw refusal('EIO','rm');}return rm(file,...rest);});t.mock.method(fsp,'unlink',async()=>{throw refusal('EIO','unlink');});
 await moving.moveEntry(from,to).catch(()=>{});t.mock.restoreAll();assert.equal(fs.readFileSync(path.join(to,'a.txt'),'utf8'),'the only copy');
});
test('a file that got its new name by a second one keeps it when the old name went meanwhile',t=>{
 const h=setup(t,{native:null}),from=path.join(h.dir,'a.md'),to=path.join(h.dir,'b.md');fs.writeFileSync(from,'the only copy');
 replacing.seams.fs=Object.assign(Object.create(fs),{unlinkSync(file){if(file===from){fs.unlinkSync(file);throw refusal('ENOENT','unlink');}return fs.unlinkSync(file);}});
 try{replacing.moveNew(from,to);}catch{}assert.equal(fs.readFileSync(to,'utf8'),'the only copy');
});
// ---------- a name is never taken from another file ----------
test('a system call that would replace a taken name is not relied on',t=>{
 // Seen on a network share from Windows: the move that must refuse a taken name replaces it.
 const h=setup(t),from=path.join(h.dir,'a.md'),to=path.join(h.dir,'b.md');fs.writeFileSync(from,'ours');const exclusive=(a,b)=>{fs.renameSync(a,b);return null;};
 replacing.seams.native={swap:null,exclusive,sure:()=>false};replacing.seams.fs=Object.assign(Object.create(fs),{linkSync(a,b){fs.writeFileSync(b,'theirs');return fs.linkSync(a,b);}});
 assert.throws(()=>replacing.moveNew(from,to),{code:'EEXIST'});assert.equal(fs.readFileSync(to,'utf8'),'theirs');assert.equal(fs.readFileSync(from,'utf8'),'ours');
});
test('a file that takes a free name on this computer\'s own drive is renamed in one step',async t=>{
 const h=setup(t),long=path.join(h.dir,...Array(4).fill('x'.repeat(60)));fs.mkdirSync(long,{recursive:true});let links=0;replacing.seams.fs=Object.assign(Object.create(fs),{linkSync(...args){links++;return fs.linkSync(...args);}});
 for(const name of ['b.md','Ünï cödé 日本 😀.md','B.md']){const from=path.join(long,'a.md'),to=path.join(long,name);fs.rmSync(to,{force:true});fs.writeFileSync(from,name);const {ino}=replacing.look(from);replacing.moveNew(from,to);assert.equal(replacing.look(to).ino,ino);assert.equal(fs.existsSync(from),false);assert.equal(fs.readFileSync(to,'utf8'),name);}
 const from=path.join(long,'a.md'),to=path.join(long,'B.md');fs.writeFileSync(from,'mine');assert.throws(()=>replacing.moveNew(from,to),{code:'EEXIST'});assert.equal(fs.readFileSync(to,'utf8'),'B.md');
 if(process.platform!=='linux')assert.equal(links,0);
});
// ---------- what waits, without a record ----------
async function taken(h){const file=path.join(h.dir,'Note.md'),temp=path.join(h.dir,'.t.tmp');fs.writeFileSync(file,'old words');fs.writeFileSync(temp,'ours');await replacing.replaceFile(temp,file);const [record]=replacing.held.values();clearTimeout(record.timer);replacing.held.delete(record.id);return {file,record};}
for(const lost of ['empty','missing'])test('an old file whose record is '+lost+' is deleted at a start, and another version is told about',async t=>{
 for(const changed of [false,true])await t.test(changed?'another version':'the old file',async t=>{
  const h=setup(t),{record}=await taken(h);if(changed)fs.writeFileSync(record.hold,'their late words');
  if(lost==='empty'){fs.writeFileSync(record.journal,'');fs.utimesSync(record.journal,1,1);}else fs.unlinkSync(record.journal);
  aged(t,record.hold);replacing.settleLeft({running:()=>false});replacing.settleLeft({running:()=>false});
  if(!changed){assert.deepEqual(h.left(),[]);assert.deepEqual(h.told,[]);}
  else{assert.equal(h.told.length,1);assert.equal(path.basename(h.told[0].file),'Note.md');assert.equal(fs.readFileSync(h.told[0].copy,'utf8'),'their late words');}
 });
});
test('a save leaves alone what waits in NoteMind\'s own folder from before',async t=>{
 const h=setup(t),hold=path.join(h.replaced,'.~Note.md.0a1b2c3d-9-dnx6ifxk4d70.tmp');fs.mkdirSync(h.replaced);fs.writeFileSync(hold,'their late words');aged(t,hold);
 const file=path.join(h.dir,'Other.md'),temp=path.join(h.dir,'.o.tmp');fs.writeFileSync(file,'one');fs.writeFileSync(temp,'ours');await replacing.replaceFile(temp,file);h.settle();
 assert.deepEqual(h.told,[]);assert.deepEqual(h.left(),[path.basename(hold)]);assert.deepEqual(h.names(),['Other.md']);
});
test('an old file that no record can be written for waits beside its own',async t=>{
 const h=setup(t);replacing.seams.fs=Object.assign(Object.create(fs),{writeFileSync(file,...rest){if(String(file).endsWith('.json'))throw refusal('ENOSPC','write');return fs.writeFileSync(file,...rest);}});
 const {file,record}=await taken(h);assert.equal(path.dirname(record.hold),h.dir);assert.deepEqual(h.left(),[]);fs.writeFileSync(record.hold,'their late words');aged(t,record.hold);replacing.settleBeside(h.dir);
 assert.deepEqual(h.names(),['Note (from another program).md','Note.md']);assert.equal(h.told[0].file,file);
});
// ---------- only the time changed ----------
for(const kind of ['text','archive'])test('an old file whose time alone is corrected late is no other version ('+kind+')',async t=>{
 const h=setup(t);let file;
 if(kind==='text'){({file}=await taken(h));fs.writeFileSync(path.join(h.dir,'.u.tmp'),'again');await replacing.replaceFile(path.join(h.dir,'.u.tmp'),file);}
 else{const n=await note(h);file=n.file;await n.type('two');await pack.pack({...n.options,forceCompact:true});}
 const [record]=replacing.held.values();fs.utimesSync(record.hold,1e9,1e9);h.settle();assert.deepEqual(h.told,[]);assert.equal(fs.existsSync(record.hold),false);
 if(kind==='text')return;
 // Written into without a change of its length or its directory, it is one.
 const n={file,folder:path.join(h.data,'open','one')};fs.writeFileSync(path.join(n.folder,'document.md'),'three');await pack.pack({folder:n.folder,target:file,dirty:new Set(['document.md']),forceCompact:true});
 const [next]=replacing.held.values(),fd=fs.openSync(next.hold,'r+');fs.writeSync(fd,'their late words',0);fs.closeSync(fd);h.settle();assert.equal(h.told.length,1);assert.equal(fs.readFileSync(h.told[0].copy).subarray(0,16).toString(),'their late words');
});
test('a file of which only the time keeps changing is replaced',async t=>{
 const h=setup(t),file=path.join(h.dir,'Note.md'),temp=path.join(h.dir,'.t.tmp');fs.writeFileSync(file,'one');fs.writeFileSync(temp,'ours');let time=1e9;
 replacing.seams.step=name=>{if(name==='checked')fs.utimesSync(file,time,time++);};await replacing.replaceFile(temp,file,{verify:async()=>assert.equal(fs.readFileSync(file,'utf8'),'one')});replacing.seams.step=null;
 assert.equal(fs.readFileSync(file,'utf8'),'ours');h.settle();assert.deepEqual(h.told,[]);assert.deepEqual(h.names(),['Note.md']);
 // The same length and other words are another version.
 fs.writeFileSync(temp,'mine');replacing.seams.step=name=>{if(name==='checked')fs.writeFileSync(file,'hers');};await assert.rejects(replacing.replaceFile(temp,file),{code:'FILE_CHANGED'});assert.equal(fs.readFileSync(file,'utf8'),'hers');
});
test('the notice says that NoteMind saved the file only where it did',async t=>{
 const h=setup(t),boxes=[],nmFiles=require('../src/archive/nm-open-files.cjs');nmFiles.configure({dialog:{showMessageBox:async(...args)=>{boxes.push(args.at(-1).detail);return {response:0};}}});t.after(()=>nmFiles.configure({}));
 const file=path.join(h.dir,'Note.md'),temp=path.join(h.dir,'.t.tmp'),swap=(a,b)=>{const c=a+'.c';fs.renameSync(a,c);fs.renameSync(b,a);fs.renameSync(c,b);return null;};replacing.seams.native={swap,exclusive:null};
 const put=text=>{fs.writeFileSync(file+'.x',text);fs.renameSync(file+'.x',file);};
 for(const third of [false,true]){
  fs.writeFileSync(file,'one');fs.writeFileSync(temp,'ours');
  replacing.seams.step=name=>{if(name==='compared')put('second version');if(name==='replaced'&&third)put('third version');};
  let failed=null;try{await replacing.replaceFile(temp,file,{verify:async()=>{if(fs.readFileSync(file,'utf8')!=='one')throw Error('changed');}});}catch(error){failed=error;}
  replacing.seams.step=null;h.settle();assert.ok(failed);if(third){assert.equal(fs.readFileSync(file,'utf8'),'third version');assert.equal(boxes.length,1);assert.doesNotMatch(boxes[0],/What NoteMind saved is in/);assert.match(boxes[0],/^Another version of "Note\.md" is in/);assert.match(boxes[0],/from another program/);}
 }
});
test('a drive that answers a hard link with EINVAL (a network share seen from Windows) saves, moves and renames like one without links',async t=>{
 const h=setup(t,{native:null}),none=()=>{throw refusal('EINVAL','link');};replacing.seams.fs=Object.assign(Object.create(fs),{linkSync:none});t.mock.method(fsp,'link',async()=>none());
 const {replaceIfUnchanged}=require('../src/main/guarded-write.cjs'),file=path.join(h.dir,'Note.md'),to=path.join(h.dir,'Sub','Note.md');fs.mkdirSync(path.dirname(to));
 const release=await require('../src/archive/lock-owner.cjs').claimLock(path.join(h.dir,'x.notemind-lock'),{io:fsp,busy:()=>Error('busy')});assert.equal(typeof release,'function');await release();
 await replaceIfUnchanged(file,Buffer.from('one'),null);await replaceIfUnchanged(file,Buffer.from('two'),Buffer.from('one'));assert.equal(fs.readFileSync(file,'utf8'),'two');
 // It has another number at its new name there.
 const renumbered=stat=>{if(stat&&typeof stat.ino==='bigint')stat.ino+=1n;return stat;},{lstat}=fsp,{lstatSync}=fs,there=at=>path.basename(at)==='Note.md';
 const one=t.mock.method(fsp,'lstat',async(at,...rest)=>there(at)?renumbered(await lstat(at,...rest)):lstat(at,...rest)),two=t.mock.method(replacing.seams.fs,'lstatSync',(at,...rest)=>there(at)?renumbered(lstatSync(at,...rest)):lstatSync(at,...rest));
 await moveDocument(file,to);one.mock.restore();two.mock.restore();assert.equal(fs.readFileSync(to,'utf8'),'two');assert.equal(fs.existsSync(file),false);
 const service=require('../src/main/projects.cjs')(h.data,path.join(h.data,'workspaces')),older=path.join(h.dir,'Older.nmpr');await service.create(path.join(h.dir,'New'));assert.ok(fs.existsSync(path.join(h.dir,'New.nmpr')));
 fs.writeFileSync(older,JSON.stringify({version:2,folders:['Kept'],files:[]}));const moved=await service.rename(await service.open(older),'Renamed');assert.equal(JSON.parse(fs.readFileSync(moved.file)).folders[0],'Kept');assert.equal(fs.existsSync(older),false);
});
// Seen on a cloud drive: the open file is no file any more once another one has its name.
for(const interrupted of [false,true])test('a drive that ends the open file when another one takes its place: that is the change of another program, not an error of the drive'+(interrupted?' (after an interrupted append)':''),async t=>{
 const h=setup(t),n=await note(h);await n.type('two');
 if(interrupted)await assert.rejects(pack.pack({...n.options,hooks:{after:async step=>{if(step==='entries-synced')throw Error('crash');}}}),/crash/);
 const {fstatSync}=fs,theirs=Buffer.from('theirs '.repeat(9000));let gone=null;
 t.mock.method(fs,'fstatSync',(fd,...rest)=>{const stat=fstatSync(fd,...rest);if(gone&&String(stat.ino)===gone)throw refusal('EINVAL','fstat');return stat;});
 // Written in place here: Windows lets nobody rename over a file that is open.
 replacing.seams.step=name=>{if(name==='checked'&&!gone){gone=String(fs.statSync(n.file,{bigint:true}).ino);fs.writeFileSync(n.file,theirs);}};
 await assert.rejects(pack.pack(n.options),{code:'TARGET_CHANGED'});replacing.seams.step=null;
 assert.ok(fs.readFileSync(n.file).equals(theirs));assert.equal(pack.volumes.size,0,'and the drive takes appends as before');
});
// `file` is on such a drive from now on: what has it open gets the errors seen there once the name leads to another file. Returns `replace(bytes)`, the
// other program (Windows lets nobody rename over an open file here: the old one is moved away first), and what is open.
function ending(t,file){
 const inside=new Set(),real={open:fsp.open,readFile:fsp.readFile,fstatSync:fs.fstatSync,writeSync:fs.writeSync,readSync:fs.readSync},over=fd=>inside.has(fd)&&String(real.fstatSync(fd,{bigint:true}).ino)!==String(fs.statSync(file,{bigint:true,throwIfNoEntry:false})?.ino);
 t.mock.method(fsp,'open',async function(at,...rest){
  const handle=await real.open.call(this,at,...rest);if(at!==file)return handle;
  const {fd}=handle;inside.add(fd);for(const [name,code,call] of [['read','ENOENT','read'],['stat','EINVAL','fstat'],['truncate','ENOENT','ftruncate']]){const run=handle[name];handle[name]=async(...args)=>{if(over(fd))throw refusal(code,call);return run.apply(handle,args);};}
  const {close}=handle;handle.close=()=>{inside.delete(fd);return close.call(handle);};return handle;
 });
 for(const [name,code,call] of [['fstatSync','EINVAL','fstat'],['writeSync','UNKNOWN','write'],['readSync','ENOENT','read']])t.mock.method(fs,name,(fd,...args)=>{if(over(fd))throw refusal(code,call);return real[name](fd,...args);});
 let n=0;return {inside,replace(bytes){const away=path.join(os.tmpdir(),'nm-away-'+randomUUID());fs.renameSync(file,away);fs.writeFileSync(file,bytes);t.after(()=>fs.rmSync(away,{force:true}));n++;}};
}
for(const [mode,step] of [['append','packing'],['append','checked'],['append','looked'],['append','entries-written'],['append','written'],['compact','before'],['compact','compact-written'],['compact','checked']])test('the file is replaced while it is open there ('+mode+', '+step+'): the person is asked, and the drive is taken for what it was',async t=>{
 const h=setup(t),n=await note(h),drive=ending(t,n.file),theirs=Buffer.from('theirs '.repeat(9000));await n.type('two');let did=false;const act=name=>{if(name===step&&!did){did=true;drive.replace(theirs);}};
 replacing.seams.step=act;await assert.rejects(pack.pack({...n.options,forceCompact:mode==='compact',hooks:{before:async()=>act('before'),after:async name=>act(name)}}),{code:'TARGET_CHANGED'});replacing.seams.step=null;
 assert.ok(did);assert.ok(fs.readFileSync(n.file).equals(theirs));assert.equal(pack.volumes.size,0);assert.equal(drive.inside.size,0,'left open');const state=n.state();assert.ok(working.later(state.changed,state.packed));assert.equal(state.packing,undefined);
});
test('an entry that is copied from a file that is replaced meanwhile is no damaged one',async t=>{
 const h=setup(t),n=await note(h);await pack.pack(n.options);const drive=ending(t,n.file),archive=await zip.openArchive(n.file),entry=archive.byName.get('assets/a.bin');
 drive.replace(Buffer.from('theirs'));await assert.rejects(zip.readEntry(archive,entry),error=>error.code==='MOVED_ON'&&error.path===n.file&&/changed while it was being opened/.test(error.message));await archive.close();
});
test('an error like that in a file nobody replaced stays an error',async t=>{
 const h=setup(t),n=await note(h);await n.type('two');const {read}=zip.FileSource.prototype;for(const code of ['EINVAL','EBADF','ENOENT']){
  let handles=0;const {open}=fsp;const mock=t.mock.method(fsp,'open',async function(at,...rest){const handle=await open.call(this,at,...rest);if(at===n.file){handles++;handle.read=async()=>{throw refusal(code,'read');};}return handle;});
  await assert.rejects(zip.openArchive(n.file),{code,syscall:'read'});assert.ok(handles<=4);await assert.rejects(pack.pack({...n.options,forceCompact:true}),error=>error.code===code||error.code==='TARGET_CHANGED');mock.mock.restore();
 }
 assert.equal(read,zip.FileSource.prototype.read);assert.equal(pack.volumes.size,0);
});
test('a file that another program is deleting is not called read only',async t=>{
 // Windows refuses to open it (EPERM) until the last program has closed it.
 const h=setup(t),n=await note(h);await n.type('two');const {open}=fsp;let gone=false;t.mock.method(working,'briefly',run=>run());
 t.mock.method(fsp,'open',async function(at,flags,...rest){if(at===n.file&&flags==='r+'){if(!gone){gone=true;fs.renameSync(n.file,n.file+'.gone');}throw refusal('EPERM');}return open.call(this,at,flags,...rest);});
 await assert.rejects(pack.pack({...n.options,forceCompact:true}),{code:'TARGET_CHANGED'});
});
// The first try reads a file that is replaced meanwhile; what counts is the one that is there then.
test('what is read while it is replaced is read again: text, a project, whether there is a password, and what a save compares with',async t=>{
 const guard=require('../src/main/guarded-write.cjs'),{readLimited}=require('../src/main/read-limited.cjs'),{sourceFileRevision}=require('../src/main/source-file-revision.cjs'),nmproject=require('../src/archive/nm-project.cjs'),h=setup(t),file=path.join(h.dir,'A.md');
 const newer='newer words',sha=require('node:crypto').createHash('sha256').update(newer).digest('hex'),{open,readFile}=fsp;let once=false;const replace=()=>{once=false;fs.rmSync(file);fs.writeFileSync(file,newer);};
 t.mock.method(fsp,'readFile',async function(at,...rest){if(at===file&&once){replace();throw refusal('ENOENT','read');}return readFile.call(this,at,...rest);});
 t.mock.method(fsp,'open',async function(at,...rest){const handle=await open.call(this,at,...rest);if(at===file&&once){const {close}=handle;handle.read=async()=>{throw refusal('ENOENT','read');};handle.close=async()=>{await close.call(handle);if(once)replace();};}return handle;});
 for(const [name,run,wanted] of [['readExisting',()=>guard.readExisting(file).then(String),newer],['fingerprintFile',()=>guard.fingerprintFile(file).then(value=>value.sha256),sha],['readLimited',()=>readLimited(file,1000,'').then(String),newer],['sourceFileRevision',()=>sourceFileRevision(file).then(value=>value.sha256),sha],['the archive modules',()=>seal.fsp.readFile(file,'utf8'),newer],['sniff',()=>nmproject.sniff(file),null]]){fs.writeFileSync(file,name==='sniff'?'{"version":2}':'old');once=true;assert.equal(await run(),wanted,name);assert.equal(once,false,name);}
 // A password was set by the other program: never "no password" because of the error.
 const key=await seal.create('test password',{kdf:{logN:10,r:8,p:1}}),plain=path.join(h.dir,'S.nm');seal.cover(plain,key);await seal.fsp.writeFile(plain,'words');seal.forget(key);const sealed=fs.readFileSync(plain);
 fs.writeFileSync(file,'old');once=true;const before=fs.writeFileSync;t.mock.method(fs,'writeFileSync',(at,data,...rest)=>before(at,at===file?sealed:data,...rest));assert.ok(await seal.sealedId(file));t.mock.restoreAll();
 // Saved over: the usual question, not the drive's error, and the newer words stay.
 fs.writeFileSync(file,'old');let did=false;t.mock.method(fsp,'readFile',async function(at,...rest){if(at===file&&!did){did=true;fs.rmSync(file);fs.writeFileSync(file,newer);throw refusal('ENOENT','read');}return readFile.call(this,at,...rest);});
 await assert.rejects(guard.replaceIfUnchanged(file,Buffer.from('ours'),Buffer.from('old')),/The file changed while it was being saved/);assert.equal(fs.readFileSync(file,'utf8'),newer);
});
test('a check that dies with the file is a change, not an error (replace-file.cjs)',async t=>{
 const h=setup(t),file=path.join(h.dir,'A.md'),temp=path.join(h.dir,'.A.tmp');fs.writeFileSync(file,'old');fs.writeFileSync(temp,'ours');let checks=0;
 await assert.rejects(replacing.replaceFile(temp,file,{verify:async()=>{checks++;fs.rmSync(file);fs.writeFileSync(file,'newer '+checks);throw refusal('EINVAL','fstat');}}),{code:'FILE_CHANGED'});assert.equal(checks,5);assert.equal(fs.readFileSync(file,'utf8'),'newer 5');
 await assert.rejects(replacing.replaceFile(temp,file,{verify:async()=>{throw refusal('EINVAL','fstat');}}),{code:'EINVAL'});
});
test('a note and a project that are replaced while they are opened open as they are then',async t=>{
 const {NmSessions}=require('../src/archive/nm-session.cjs'),h=setup(t),n=await note(h);await n.type('newer');const old=fs.readFileSync(n.file);await pack.pack(n.options);const newer=fs.readFileSync(n.file);fs.writeFileSync(n.file,old);
 const {readEntry}=zip;let left=1;const drive=ending(t,n.file),sessions=new NmSessions({workRoot:path.join(h.data,'other'),setTimer:()=>null,clearTimer:()=>{},tempDirectory:h.root});
 t.mock.method(zip,'readEntry',(...args)=>{if(left-->0)drive.replace(newer);return readEntry(...args);});
 const session=await sessions.open(n.file);assert.equal(fs.readFileSync(path.join(session.folder,'document.md'),'utf8'),'newer');await sessions.closeAll();
});
test('an append that never began leaves nothing behind that would make the next save cut off what another program appends',async t=>{
 for(const at of ['the opening','the first write'])await t.test(at,async t=>{
  const h=setup(t),n=await note(h),{open}=fsp,{writeSync}=fs;await n.type('two');t.mock.method(working,'briefly',run=>run());
  if(at==='the opening')t.mock.method(fsp,'open',async function(file,...rest){if(file===n.file&&rest[0]!=='r')throw refusal('EPERM');return open.call(this,file,...rest);});
  else t.mock.method(fs,'writeSync',(fd,...args)=>{if(Buffer.isBuffer(args[0])&&args[0].length>30)throw refusal('EIO','write');return writeSync(fd,...args);});
  await assert.rejects(pack.pack(n.options),error=>['EPERM','EIO'].includes(error.code));t.mock.restoreAll();assert.equal(n.state().packing,undefined);
  fs.appendFileSync(n.file,'their words');await assert.rejects(pack.pack(n.options),{code:'TARGET_CHANGED'});assert.ok(fs.readFileSync(n.file).includes('their words'));
 });
});
test('a file that is being deleted when it is read is a deleted one, and one that is only locked is not',async t=>{
 const h=setup(t),n=await note(h),{open}=fsp;await n.type('two');t.mock.method(working,'briefly',run=>run());let gone=false;
 for(const deleted of [false,true]){
  const mock=t.mock.method(fsp,'open',async function(file,...rest){if(file===n.file){if(deleted&&!gone){gone=true;fs.renameSync(n.file,n.file+'.gone');}throw Object.assign(refusal('EPERM'),{path:n.file});}return open.call(this,file,...rest);});
  await assert.rejects(pack.pack(n.options),{code:deleted?'TARGET_CHANGED':'EPERM'});mock.mock.restore();
 }
});
test('a file that is being deleted when it is opened for appending is a deleted one',async t=>{
 const h=setup(t),n=await note(h),{open}=fsp;await n.type('two');t.mock.method(working,'briefly',run=>run());let gone=false;
 t.mock.method(fsp,'open',async function(file,...rest){if(file===n.file&&rest[0]!=='r'){if(!gone){gone=true;fs.renameSync(n.file,n.file+'.gone');}throw refusal('EPERM');}return open.call(this,file,...rest);});
 await assert.rejects(pack.pack(n.options),{code:'TARGET_CHANGED'});assert.equal(n.state().packing,undefined);
});
// ---------- a drive that does not append in one step: the file is open to nobody else while it is written in place ----------
const windows=process.platform==='win32',crash=async(n,step)=>assert.rejects(pack.pack({...n.options,hooks:{after:async name=>{if(name===step)throw Error('crash');}}}),/crash/);
test('Windows: while NoteMind writes in place no other program can write there, and it can again afterwards',{skip:!windows},async t=>{
 for(const interrupted of [false,true])await t.test(interrupted?'an append after an interrupted one':'an append',async t=>{
  const h=setup(t,{alone:true}),n=await note(h);await n.type('two');if(interrupted)await crash(n,'entries-synced');const met=[];
  replacing.seams.step=name=>{if(['looked','writing','written'].includes(name))try{fs.appendFileSync(n.file,'theirs');met.push('done');}catch(error){met.push(error.code);}};
  assert.equal((await pack.pack(n.options)).mode,'append');replacing.seams.step=null;assert.ok(met.length>=3);assert.deepEqual([...new Set(met)],['EBUSY']);assert.equal(await n.text(),'two');assert.equal(pack.volumes.size,0);
  fs.appendFileSync(n.file,'theirs');await n.type('three');await assert.rejects(pack.pack(n.options),{code:'TARGET_CHANGED'});assert.ok(fs.readFileSync(n.file).includes('theirs'));
 });
});
test('Windows: a program that writes the file is waited for, and one that never closes it does not keep it from being saved',{skip:!windows},async t=>{
 const h=setup(t,{alone:true}),n=await note(h);let fd;
 await n.type('three');fd=fs.openSync(n.file,'r+');setTimeout(()=>{fs.writeSync(fd,'x',0);fs.closeSync(fd);},60);await assert.rejects(pack.pack(n.options),{code:'TARGET_CHANGED'});
 await pack.pack({...n.options,overwrite:true});const {beside}=replacing;let waited;t.mock.method(replacing,'beside',async file=>{const at=Date.now();try{return await beside(file);}finally{waited=Date.now()-at;}});
 fd=fs.openSync(n.file,'r+');try{for(const [text,least,most] of [['four',150,500],['five',0,60],['six',0,60]]){await n.type(text);assert.equal((await pack.pack(n.options)).mode,'append');assert.equal(await n.text(),text);assert.ok(waited>=least&&waited<=most,text+': '+waited+' ms');}}finally{fs.closeSync(fd);}
});
test('changed after the check where others cannot be kept out, the file is the other program\'s',async t=>{
 for(const interrupted of [false,true])await t.test(interrupted?'an interrupted append':'an append',async t=>{
  const h=setup(t,{alone:true,write:null}),n=await note(h);await n.type('two');if(interrupted)await crash(n,'entries-synced');let did=false;
  replacing.seams.step=name=>{if(name==='checked'&&!did){did=true;fs.appendFileSync(n.file,'their words');}};await assert.rejects(pack.pack(n.options),{code:'TARGET_CHANGED'});replacing.seams.step=null;assert.ok(fs.readFileSync(n.file).includes('their words'));
 });
});
test('a drive that refuses to be written in place while nobody else has the file is asked once, and its file is replaced',async t=>{
 const h=setup(t,{alone:true}),n=await note(h),{writeSync}=fs;let asked=0;t.mock.method(fs,'writeSync',(fd,...args)=>{if(Buffer.isBuffer(args[0])&&args[0].length>30&&String(fs.fstatSync(fd,{bigint:true}).ino)===String(fs.statSync(n.file,{bigint:true}).ino)){asked++;throw refusal('EINVAL','write');}return writeSync(fd,...args);});
 for(let k=1;k<=3;k++){await n.type('edit '+k);assert.equal((await pack.pack(n.options)).mode,'compact');assert.equal(await n.text(),'edit '+k);}
 assert.equal(asked,1);assert.equal(pack.volumes.get(pack.volumeOf(n.file)),'whole');const archive=await zip.openArchive(n.file);assert.equal((await zip.readEntry(archive,archive.byName.get('assets/a.bin'))).length,60000);await archive.close();
});
// ---------- while the file is written it can be read, and what cannot be read now is not taken for gone ----------
const lazyAssets=require('../src/archive/lazy-assets.cjs'),{NotesStore}=require('../src/main/notes-store.cjs');
const picture=async n=>{const archive=await zip.openArchive(n.file);try{return await lazyAssets.describe({file:n.file,archive,name:'assets/a.bin',entryName:'assets/a.bin'});}finally{await archive.close();}};
const busy=file=>Object.assign(refusal('EBUSY'),{path:file});
// Opening `file` to read is refused `times` times, by whatever name of its folder: once something was moved, a picture is also looked for at the real path.
const real=file=>{try{return path.join(fs.realpathSync.native(path.dirname(file)),path.basename(file));}catch{return file;}};
function holding(t,file,times,code='EBUSY'){let asked=0;const {open}=fsp,held=real(file);fsp.open=async function(at,flags,...rest){if((at===file||real(at)===held)&&(flags??'r')==='r'&&asked++<times)throw Object.assign(refusal(code),{path:file});return open.call(this,at,flags,...rest);};let ended=false;const end=()=>{if(!ended){ended=true;fsp.open=open;}};t.after(end);return {asked:()=>asked,end};}
test('Windows: while NoteMind writes in place, it and others read the file, opened before and after',{skip:!windows},async t=>{
 const h=setup(t,{alone:true}),n=await note(h),asset=await picture(n),before=fs.openSync(n.file,'r');await n.type('two');let reads=0;
 try{
  replacing.seams.step=async name=>{if(!['checked','writing','written'].includes(name))return;fs.closeSync(fs.openSync(n.file,'r'));fs.readSync(before,Buffer.alloc(4),0,4,0);assert.equal((await lazyAssets.readAll(asset)).length,60000);reads++;};
  const at=Date.now();assert.equal((await pack.pack(n.options)).mode,'append');assert.ok(Date.now()-at<900,'waited for a reader');
 }finally{fs.closeSync(before);}
 assert.ok(reads>=3);assert.equal(await n.text(),'two');
});
test('a reader keeps no file on such a drive from being saved, and nothing is judged by what a refused append leaves behind',async t=>{
 const h=setup(t,{alone:true}),n=await note(h),{statSync,fstatSync}=fs;let wrong=false;
 // Seen on a network share: with an append that was refused, the length is wrong for as long as that handle is open.
 const drive=appends(t,()=>{wrong=true;throw refusal('EBADF','write');}),off=stat=>{if(wrong&&drive.handles.size)stat.size+=typeof stat.size==='bigint'?53n:53;return stat;};
 t.mock.method(fs,'statSync',(...args)=>{const stat=statSync(...args);return args[0]===n.file?off(stat):stat;});t.mock.method(fs,'fstatSync',(...args)=>off(fstatSync(...args)));
 const reader=fs.openSync(n.file,'r');try{for(const text of ['two','three']){await n.type(text);await pack.pack(n.options);assert.equal(await n.text(),text);assert.equal(n.state().packing,undefined);}}finally{fs.closeSync(reader);}
 assert.equal(drive.count(),0,'opened for appending');
});
test('a length that is only wrong while the file is open is not another program\'s change',async t=>{
 const h=setup(t),n=await note(h),{open}=fsp,{fstatSync}=fs,mine=new Set();await n.type('two');
 t.mock.method(fsp,'open',async function(file,flags,...rest){const handle=await open.call(this,file,flags,...rest);if(file===n.file&&flags!=='r'){const {fd,close}=handle;mine.add(fd);handle.close=()=>{mine.delete(fd);return close.call(handle);};}return handle;});
 t.mock.method(fs,'fstatSync',(fd,...rest)=>{const stat=fstatSync(fd,...rest);if(mine.has(fd)&&rest[0]?.bigint)stat.size+=53n;return stat;});
 assert.equal((await pack.pack(n.options)).mode,'compact');assert.equal(await n.text(),'two');assert.equal(n.state().packing,undefined);
});
test('a drive that goes away in the middle of an append has not changed the file, and what is in it of ours is known afterwards',async t=>{
 const h=setup(t),n=await note(h),root=path.parse(h.dir).root;let gone=false;const lost=file=>gone&&typeof file==='string'&&(file===root||file===h.dir||file.startsWith(h.dir+path.sep)),missing=(file,syscall)=>Object.assign(refusal('ENOENT',syscall),{path:file});
 for(const name of ['statSync','lstatSync']){const real=fs[name];t.mock.method(fs,name,(file,...rest)=>{if(lost(file)){if(rest[0]?.throwIfNoEntry===false)return undefined;throw missing(file,name==='statSync'?'stat':'lstat');}return real(file,...rest);});}
 for(const name of ['stat','open']){const real=fsp[name];t.mock.method(fsp,name,async function(file,...rest){if(lost(file))throw missing(file,name);return real.call(this,file,...rest);});}
 {const {existsSync}=fs;t.mock.method(fs,'existsSync',file=>!lost(file)&&existsSync(file));}
 await n.type('two');await assert.rejects(pack.pack({...n.options,hooks:{after:async step=>{if(step==='entries-written')gone=true;}}}),error=>error.code==='ENOENT'&&!!error.syscall);
 assert.ok(n.state().packing,'forgotten what is ours');if(windows)await assert.rejects(pack.pack(n.options),{code:'ENOENT'});
 gone=false;await pack.pack(n.options);assert.equal(await n.text(),'two');assert.equal(n.state().packing,undefined);
});
test('a file or a folder that somebody deleted is a missing one, as before',async t=>{
 for(const what of ['file','folder'])await t.test(what,async t=>{const h=setup(t),n=await note(h);await n.type('two');fs.rmSync(what==='file'?n.file:h.dir,{recursive:true});await assert.rejects(pack.pack(n.options),{code:'TARGET_CHANGED',reason:'missing'});});
});
test('a file somebody holds for a moment is read all the same, and one that stays held says so soon',async t=>{
 const h=setup(t,{platform:'win32'}),n=await note(h),asset=await picture(n),link=path.join(h.root,'Link');fs.symlinkSync(h.dir,link,'junction');
 const linked=await picture({file:path.join(link,'Note.nm')});lazyAssets.rememberMove(path.join(h.dir,'Before.nm'),path.join(h.dir,'After.nm'));
 for(const [name,read] of [['the archive',async()=>(await zip.openArchive(n.file)).close()],['its directory',async()=>(await zip.openArchiveCached(n.file)).close()],['a picture',()=>lazyAssets.readAll(asset)],['a picture in a folder with two names',()=>lazyAssets.readAll(linked)]])for(const code of ['EBUSY','EPERM'])await t.test(name+', '+code,async t=>{
  let held=holding(t,n.file,3,code);await read();assert.ok(held.asked()>3);held.end();
  held=holding(t,n.file,Infinity,code);const at=Date.now();await assert.rejects(read(),{code});const took=Date.now()-at;held.end();assert.ok(took>=180&&took<700,took+' ms');
 });
});
test('no reader keeps the file open: not one that read it, nor one that was refused or found it changed',async t=>{
 const h=setup(t),n=await note(h),asset=await picture(n),kept=await picture(n),store=new NotesStore(path.join(h.data,'library'),path.join(h.data,'recovery')),handles=new Map(),{open}=fsp;
 fsp.open=async function(at,...rest){const handle=await open.call(this,at,...rest);if(real(String(at))===real(n.file)){const {close}=handle;handles.set(handle,rest[0]);handle.close=()=>{handles.delete(handle);return close.call(handle);};}return handle;};t.after(()=>{fsp.open=open;});
 const free=what=>{assert.equal(handles.size,0,what);if(windows)fs.closeSync(fs.openSync(n.file,fs.constants.O_RDWR|0x10000000));};   // UV_FS_O_EXLOCK: refused while anybody has it open
 for(const options of [{},{legacy:false},{profile:'nm'}]){await Promise.all([1,2,3].map(async()=>(await zip.openArchiveCached(n.file,options)).close()));free('its directory');}
 await lazyAssets.readAll(asset);free('a picture');for await(const piece of lazyAssets.stream(asset)){assert.ok(piece.length);break;}free('a picture that is no longer wanted');
 await store.draft({id:randomUUID(),path:null,text:'[a](assets/a.bin)',meta:{},assets:{'assets/a.bin':asset},dirty:true});free('a draft');
 for(const text of ['two','three']){await n.type(text);await Promise.all([pack.pack(n.options),lazyAssets.readAll(asset)]);free('a save');}
 const failing=async(code,run)=>{const now=fsp.open;fsp.open=async function(...args){const handle=await now.apply(this,args);handle.read=async()=>{throw refusal(code,'read');};return handle;};try{await assert.rejects(run());}finally{fsp.open=now;}};
 for(const code of ['EIO','EBUSY'])for(const run of [()=>lazyAssets.readAll(kept),()=>zip.openArchive(n.file)]){await failing(code,run);free('a read that failed, '+code);}
 fs.writeFileSync(n.file,'theirs');await assert.rejects(lazyAssets.readAll(kept));await assert.rejects(zip.openArchiveCached(n.file));free('another file');
 fs.renameSync(n.file,n.file+'.moved');fs.rmSync(n.file+'.moved');assert.deepEqual(h.names(),[]);
});
test('a file that grows between two looks of a reader is read whole, not with the end it had',async t=>{
 const h=setup(t),n=await note(h),{open}=fsp;fs.writeFileSync(path.join(n.folder,'assets','b.bin'),require('node:crypto').randomBytes(200000));await n.type('more');await pack.pack(n.options);
 const names=async options=>{const archive=await zip.openArchiveCached(n.file,options);try{return archive.entries.length;}finally{await archive.close();}},all=await names();
 let opened=0;fsp.open=async function(at,...rest){if(at===n.file&&++opened===2)fs.appendFileSync(n.file,'the first bytes of the next save');return open.call(this,at,...rest);};t.after(()=>{fsp.open=open;});
 assert.equal(await names({profile:'nm'}),all);assert.equal(opened,2);
});
test('a file that cannot be read now is neither another file nor none',async t=>{
 const h=setup(t),n=await note(h),stamp={...n.state().source,mtimeMs:1};
 const {sniff}=require('../src/archive/nm-project.cjs'),{kind}=require('../src/archive/nm-document.cjs'),{exportWorkingCopy}=require('../src/archive/nm-session.cjs');
 const asks=[['its stamp',()=>working.matchesStamp(n.file,stamp)],['its stamp after an interrupted append',()=>working.matchesStamp(n.file,stamp,{packing:{from:stamp.size}})],['whether it is a project',()=>sniff(n.file)],['which version it is',()=>kind(n.file)],
  ['its pictures for a copy',()=>{fs.rmSync(path.join(n.folder,'assets'),{recursive:true,force:true});return exportWorkingCopy({folder:n.folder,state:n.state(),target:path.join(h.dir,'Copy.nm')});}]];
 for(const [name,ask] of asks)await t.test(name,async t=>{const held=holding(t,n.file,Infinity,'EIO');await assert.rejects(ask(),{code:'EIO'});held.end();});
 assert.deepEqual(h.names(),['Note.nm']);fs.rmSync(n.file);assert.equal(await sniff(n.file),null);assert.equal(await kind(n.file),null);assert.equal(await working.matchesStamp(n.file,stamp),false);
});
test('a save of a file that stays held asks for it as often as it did, and does not wait twice',async t=>{
 const h=setup(t,{platform:'win32'}),guard=require('../src/main/guarded-write.cjs'),file=path.join(h.dir,'Note.md');fs.writeFileSync(file,'before');const expected=await guard.fingerprintFile(file);
 // Ten tries more, 1.1 s: with the 200 ms of every reading it was 3.6 s, and over a hundred.
 let held=holding(t,file,Infinity);await assert.rejects(guard.replaceIfUnchanged(file,Buffer.from('after'),expected),{code:'EBUSY'});held.end();assert.equal(held.asked(),11);assert.equal(fs.readFileSync(file,'utf8'),'before');assert.deepEqual(h.names(),['Note.md']);
 held=holding(t,file,4);await guard.replaceIfUnchanged(file,Buffer.from('after'),expected);held.end();assert.equal(fs.readFileSync(file,'utf8'),'after');
});
test('a draft never leaves out a picture without a word because its file cannot be read just now',async t=>{
 const h=setup(t),n=await note(h),name='assets/a.bin',asset=await picture(n),store=new NotesStore(path.join(h.data,'library'),path.join(h.data,'recovery')),read=file=>JSON.parse(fs.readFileSync(path.join(h.data,'recovery',file+'.json'),'utf8'));
 const draft=(id,text,more)=>store.draft({id,path:null,text:text+'\n\n[a]('+name+')',meta:{},assets:{[name]:asset},dirty:true,...more}),kept=async id=>{const doc=await store.loadDraft(id);return [doc.text.split('\n')[0],Object.keys(doc.assets).length,doc.unloadedAssets||null];};
 for(const code of ['EBUSY','EACCES','EIO'])await t.test(code,async t=>{
  const had=randomUUID(),fresh=randomUUID();const first=await draft(had,'one'),{recoveryId}=await draft(fresh,'first',{assets:{}});let held=holding(t,n.file,Infinity,code);
  // The copy written before has it.
  await draft(had,'two',{recoveryId:first.recoveryId});assert.deepEqual(await kept(had),['two',1,null]);
  // Nothing has it: the words are kept, and it is no success. The window goes on with the draft it knows, and the next one has everything.
  await assert.rejects(draft(fresh,'words',{recoveryId}),error=>error.code===code&&/could not be read or written/.test(error.message)&&error.id===fresh);
  assert.deepEqual(await kept(fresh),['words',0,[name]]);assert.equal(read(fresh).recoveryId,recoveryId);held.end();
  const whole=await draft(fresh,'words',{recoveryId});assert.deepEqual(await kept(fresh),['words',1,null]);
  // The copy written before cannot be read just now: it is not written over.
  held=holding(t,n.file,Infinity,code);const copy=holding(t,path.join(h.data,'recovery',fresh+'.wm'),Infinity,'EIO');await assert.rejects(draft(fresh,'later',{recoveryId:whole.recoveryId}),{code:'EIO'});copy.end();held.end();assert.deepEqual(await kept(fresh),['words',1,null]);
 });
 await t.test('deleted',async()=>{fs.rmSync(n.file);const id=randomUUID();await draft(id,'words');assert.deepEqual(await kept(id),['words',0,[name]]);});
 await t.test('its drive is away',async()=>{const id=randomUUID(),far={...asset,file:pulledOut()},drafted=text=>store.draft({id,path:null,text:text+'\n\n[a]('+name+')',meta:{},assets:{[name]:far},dirty:true});
  // What its window is told: the words are kept, and which picture is not, and why.
  await assert.rejects(drafted('words'),error=>error.code==='ENOENT'&&error.kept.id===id&&!!error.kept.recoveryId&&assert.deepEqual(error.notRead,{names:['a.bin'],why:'"Note.nm" is on a drive that is not connected.'})===undefined);assert.deepEqual(await kept(id),['words',0,[name]]);
  // The window that has no name for that copy yet goes on writing: its own words before are no other draft.
  await assert.rejects(drafted('more words'),{code:'ENOENT'});assert.deepEqual(await kept(id),['more words',0,[name]]);assert.equal((await store.readIndex()).records[id].versions?.length||0,0);});
});
// A note on a drive that is not there: a letter that no drive has, or a volume that is not mounted.
function pulledOut(){
 if(process.platform!=='win32')return path.join(process.platform==='darwin'?'/Volumes':'/mnt','nm-'+randomUUID(),'Notes','Note.nm');
 const letter=[...'QRWYZ'].find(letter=>{try{fs.statSync(letter+':\\');return false;}catch{return true;}});assert.ok(letter);return letter+':\\Notes\\Note.nm';
}
// Not so a folder that was deleted or renamed: what was in it is gone from its place, as a deleted file is, and no draft fails for it, now or ever.
for(const [what,act] of [['deleted',h=>fs.rmSync(h.dir,{recursive:true})],['renamed',h=>fs.renameSync(h.dir,path.join(h.root,'Other'))]])test('a file whose folder was '+what+' is a missing one for everything that reads it',async t=>{
 const h=setup(t),n=await note(h),name='assets/a.bin',asset=await picture(n),store=new NotesStore(path.join(h.data,'library'),path.join(h.data,'recovery')),stamp=n.state().source,id=randomUUID();
 const {sniff}=require('../src/archive/nm-project.cjs'),{kind}=require('../src/archive/nm-document.cjs');act(h);
 assert.equal(await sniff(n.file),null);assert.equal(await kind(n.file),null);assert.equal(await working.matchesStamp(n.file,stamp),false);assert.equal(replacing.absent(refusal('ENOENT'),n.file),true);
 let recoveryId;for(const text of ['one','two','three']){({recoveryId}=await store.draft({id,path:null,text:text+'\n\n[a]('+name+')',meta:{},assets:{[name]:asset},dirty:true,recoveryId}));const doc=await store.loadDraft(id);assert.match(doc.text,new RegExp('^'+text));assert.deepEqual(doc.unloadedAssets,[name]);}
 const far=pulledOut();assert.equal(replacing.absent(refusal('ENOENT'),far),false);await assert.rejects(sniff(far),{code:'ENOENT'});await assert.rejects(kind(far),{code:'ENOENT'});
});
test('Windows: a worker that is ended while it writes a file or holds it leaves it open to nobody',{skip:!windows},async t=>{
 const h=setup(t),file=path.join(h.dir,'Note.nm'),{Worker}=require('node:worker_threads'),warned=[];fs.writeFileSync(file,'words');const warn=warning=>warned.push(warning.message);process.on('warning',warn);t.after(()=>process.off('warning',warn));
 const run=`const {workerData:{file,ends},parentPort}=require('node:worker_threads'),fs=require('node:fs'),replacing=require(${JSON.stringify(path.join(__dirname,'../src/archive/replace-file.cjs'))});replacing.seams.alone=true;
  (async()=>{const handle=await replacing.beside(file);fs.writeSync(handle.fd,'x',0);await handle.sync();if(ends)await handle.close();parentPort.postMessage('open');if(!ends)setInterval(()=>{},1000);})();`;
 for(const ends of [true,false,false]){
  const worker=new Worker(run,{eval:true,workerData:{file,ends}});await new Promise(resolve=>worker.once('message',resolve));
  if(!ends)assert.throws(()=>fs.closeSync(fs.openSync(file,'r+')),{code:'EBUSY'});
  await worker.terminate();fs.closeSync(fs.openSync(file,'r+'));
 }
 assert.deepEqual(warned,[]);assert.equal(fs.readFileSync(file,'utf8'),'xords');
});
