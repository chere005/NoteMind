// Duplicating a password protected note: the copy has the same password, its text is never on disk in the clear, and the password is
// asked for first. Runs the app's own handlers, taken out of main.cjs.
const {test}=require('node:test'),assert=require('node:assert/strict'),raw=require('node:fs'),fs=require('node:fs/promises'),path=require('node:path'),vm=require('node:vm'),{createRequire}=require('node:module');
require('./helpers/plain-rename.cjs');
const {folder,names}=require('./helpers/files-fixes.cjs');
const seal=require('../src/archive/nm-seal.cjs'),{NmSessions}=require('../src/archive/nm-session.cjs'),{createRecovery}=require('../src/archive/nm-recovery.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),{copy}=require('../src/archive/markdown-files.cjs');
const SECRET='quetzal-secret-text',main=require.resolve('../src/main/main.cjs'),source=raw.readFileSync(main,'utf8');
const handler=name=>{const from=source.indexOf("ipcMain.handle('"+name+"'"),to=source.indexOf('\n}));',from)+5;assert.ok(from>=0&&to>from,name);return source.slice(from,to);};
const sealed=file=>raw.readFileSync(file).subarray(0,8).equals(seal.MAGIC);
async function fixture(t){
 const root=await folder(t,'protected'),file=path.join(root,'Note.nm'),other=path.join(root,'Other'),handlers=new Map(),asked=[],answers=[];await fs.mkdir(other);
 const options={workRoot:path.join(root,'open'),setTimer:()=>null,clearTimer:()=>{}},sessions=new NmSessions(options),recovery=createRecovery({workRoot:options.workRoot,dialog:{showMessageBox:async()=>({response:0})}});
 const nmFiles={sessions:()=>sessions,projectSessions:()=>({list:()=>[],get:()=>null}),recoverer:()=>recovery,packOpenCopies:async file=>{await sessions.get(file)?.pack({reason:'save',interactive:false});}};
 const protect=require('../src/main/protect.cjs').createProtect({ask:async(info,submit)=>{asked.push(info.mode);const values=answers.shift();return values?(await submit(values)).value??null:null;},nmFiles,userData:()=>path.join(root,'data')});
 t.after(async()=>{await sessions.closeAll().catch(()=>{});seal.forgetAll();});
 await sessions.save({id:'protected-note',text:'# Plans\n\n'+SECRET+'\n',meta:{},assets:{}},file,{pack:true});await sessions.closeAll();
 answers.push({password:'pw',confirm:'pw'});await protect.manage(file);asked.length=0;
 const relative=createRequire(main),projects=[{id:'a',folders:[root],files:[]},{id:'b',folders:[other],files:[]}];
 const context=vm.createContext({path,Error,ipcMain:{handle:(name,run)=>handlers.set(name,run)},fileOperationRequests:{run:job=>job()},refuseNote(){},settleDocumentWrites:async()=>{},notesIPC:{send(){}},nmFiles,keyPath:value=>value,projectContainsPath:(inner,outer)=>!path.relative(outer,inner).startsWith('..'),projectContentFolder:async()=>other,projectFilesAndFolders:project=>project,
  projectService:{registry:{list:async()=>projects}},fileActions:require('../src/main/file-actions.cjs')(path.join(root,'history'),async()=>'id'),require:name=>name==='./protect.cjs'?protect:name==='../archive/nm-open-files.cjs'?nmFiles:relative(name)});
 for(const name of ['duplicate-entry','copy-project-notepad'])vm.runInContext(handler(name),context);
 return {root,file,other,protect,sessions,asked,answers,duplicate:()=>handlers.get('duplicate-entry')(null,file),toProject:()=>handlers.get('copy-project-notepad')(null,file,'a','b',other)};
}
// Every byte any file in the folder holds, watched while `run` works.
async function watched(t,h,run){
 const seen=[],open=fs.open,write=fs.writeFile;
 t.mock.method(fs,'open',async(file,flags,...rest)=>{const handle=await open(file,flags,...rest);if(typeof flags==='string'&&/[wa+]/.test(flags)){const put=handle.write.bind(handle),all=handle.writeFile.bind(handle);handle.write=(bytes,...at)=>{if(Buffer.from(bytes).subarray(0,2).equals(Buffer.from('PK'))||Buffer.from(bytes).includes(SECRET))seen.push(path.basename(String(file)));return put(bytes,...at);};handle.writeFile=(bytes,...at)=>{if(Buffer.from(bytes).subarray(0,2).equals(Buffer.from('PK')))seen.push(path.basename(String(file)));return all(bytes,...at);};}return handle;});
 t.mock.method(fs,'writeFile',async(file,bytes,...rest)=>{if(Buffer.from(bytes).subarray(0,2).equals(Buffer.from('PK')))seen.push(path.basename(String(file)));return write(file,bytes,...rest);});
 const made=await run();assert.deepEqual(seen,[],'written in the clear');return made;
}
for(const [label,go] of [['Duplicate',h=>h.duplicate()],['Copy to another project',h=>h.toProject()]])test(label+' of a protected note keeps its password',async t=>{
 const h=await fixture(t);await h.protect.open(h.file);
 const made=await watched(t,h,()=>go(h));
 assert.notEqual(made,h.file);assert.ok(sealed(made));assert.equal(raw.readFileSync(made).includes(SECRET),false);assert.equal(await seal.sealedId(made),await seal.sealedId(h.file));
 const [a,b]=[await nmdoc.read(h.file),await nmdoc.read(made)];assert.equal(b.text,a.text);assert.notEqual(b.id,a.id);
 // Nothing but the password opens it later.
 seal.forgetAll();await assert.rejects(h.protect.open(made,{ask:false}),{code:'SEAL_LOCKED'});
 h.answers.push({password:'pw'});await h.protect.open(made);assert.match((await nmdoc.read(made)).text,/quetzal/);
 assert.deepEqual((await names(h.root)).filter(name=>/\.tmp$/.test(name)),[]);
});
for(const [label,lock] of [['locked behind its cover',h=>h.protect.leave([h.file])],['not opened yet',()=>seal.forgetAll()]])test('a protected note that is '+label+' is duplicated only after its password',async t=>{
 const h=await fixture(t);await h.protect.open(h.file);lock(h);const before=await names(h.root);
 for(const values of [null,{password:'wrong'}]){if(values)h.answers.push(values);await assert.rejects(h.duplicate(),error=>error.code==='SEAL_LOCKED'&&/"Note" is locked\./.test(error.message));}
 assert.equal(h.asked.length,2);assert.deepEqual((await names(h.root)).filter(name=>name.endsWith('.nm')),before.filter(name=>name.endsWith('.nm')));
});
test('without the password the copy itself refuses, whatever asked for it',async t=>{
 const h=await fixture(t);seal.forgetAll();const target=path.join(h.root,'Note copy.nm');
 await assert.rejects(copy(h.file,target,{duplicate:true}),{code:'SEAL_LOCKED'});assert.equal(raw.existsSync(target),false);
});
test('a duplicate that cannot be written leaves nothing, and never touches a protected note of that name',async t=>{
 const h=await fixture(t);await h.protect.open(h.file);const target=path.join(h.root,'Note copy.nm');
 const full=t.mock.method(fs,'rename',async()=>{throw Object.assign(Error('disk full'),{code:'ENOSPC'});});
 await assert.rejects(copy(h.file,target,{duplicate:true}),{code:'ENOSPC'});full.mock.restore();
 assert.equal(raw.existsSync(target),false);assert.equal(seal.coverOf(target),null);
 await copy(h.file,target,{duplicate:true});const bytes=raw.readFileSync(target);
 await assert.rejects(copy(h.file,target,{duplicate:true}),{code:'EEXIST'});
 assert.ok(raw.readFileSync(target).equals(bytes));assert.match((await nmdoc.read(target)).text,/quetzal/,'still readable with the password given');
 assert.deepEqual((await names(h.root)).filter(name=>/\.tmp$/.test(name)),[]);
});
