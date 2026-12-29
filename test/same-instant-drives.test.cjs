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
