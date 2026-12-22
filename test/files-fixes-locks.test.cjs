// A lock file that Windows refuses for a moment, and a lock left by a crash whose process number now belongs to another program.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),raw=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const {NotesStore}=require('../src/main/notes-store.cjs'),recents=require('../src/main/recents.cjs'),{withFileLock}=require('../src/main/guarded-write.cjs'),working=require('../src/archive/nm-working.cjs');
const refusal=code=>Object.assign(Error(code+': refused'),{code});
async function folder(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-locks-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;}
// Refuse `method` on the lock `count` times. `without` takes hard links away as well.
function refuse(t,method,isLock,codes,{without=false}={}){
 const original=fs[method],left=[...codes];
 t.mock.method(fs,method,async function(...args){const file=method==='link'?args[1]:args[0];if(isLock(file)&&(method!=='open'||args[1]==='wx')&&left.length)throw refusal(left.shift());return original.apply(this,args);});
 if(without)t.mock.method(fs,'link',async()=>{throw refusal('ENOTSUP');});
 return left;
}
// The same three users of a lock file: the library, the recent files and a file being saved.
const users={
 library:root=>({lock:path.join(root,'.lock'),use:run=>new NotesStore(root).transaction(async()=>{await run?.();return 'done';})}),
 recents:root=>({lock:path.join(root,'recent.json.lock'),use:async run=>{await recents(path.join(root,'recent.json')).remember(path.join(root,'a.nm'));await run?.();return 'done';}}),
 file:root=>({lock:path.join(root,'Note.md.notemind-lock'),use:run=>withFileLock(path.join(root,'Note.md'),async()=>{await run?.();return 'done';})}),
};
const quick=t=>{const later=setImmediate;t.mock.method(globalThis,'setTimeout',(run,_ms,...args)=>later(run,...args));};
for(const [kind,make] of Object.entries(users)){
 for(const code of ['EBUSY','EPERM','EACCES'])test(kind+': a lock refused once with '+code+' is tried again',async t=>{
  const {lock,use}=make(await folder(t)),left=refuse(t,'link',file=>file===lock,[code]);
  assert.equal(await use(),'done');assert.equal(left.length,0);assert.equal(raw.existsSync(lock),false);
 });
 test(kind+': a refusal while the lock is let go does not leave it behind',async t=>{
  const {lock,use}=make(await folder(t)),left=refuse(t,'unlink',file=>file===lock,['EBUSY','EPERM']);
  assert.equal(await use(),'done');assert.equal(left.length,0);assert.equal(raw.existsSync(lock),false);
 });
 test(kind+': without hard links the lock is made in place, also when that is refused for a moment',async t=>{
  const {lock,use}=make(await folder(t)),left=refuse(t,'open',file=>file===lock,['EPERM','EBUSY'],{without:true});
  assert.equal(await use(),'done');assert.equal(left.length,0);assert.equal(raw.existsSync(lock),false);
 });
 test(kind+': a refusal that does not end fails with the system\'s reason, runs nothing and leaves nothing',async t=>{
  quick(t);const root=await folder(t),{lock,use}=make(root);let ran=false;
  refuse(t,'link',file=>file===lock,Array(600).fill('EACCES'));
  await assert.rejects(use(()=>{ran=true;}),{code:'EACCES'});
  assert.equal(ran,false);assert.deepEqual(await fs.readdir(root),[]);
 });
}
test('refusals never let two holders in at the same time',async t=>{
 const file=path.join(await folder(t),'Note.md'),lock=file+'.notemind-lock',link=fs.link;let n=0,active=0,most=0,ran=0;
 // The system-wide mutex would hide it: only the lock file decides here.
 t.mock.method(require('../src/archive/native-file-lock.cjs'),'runWithNativeLock',(_file,run)=>run());
 t.mock.method(fs,'link',async(from,to)=>{if(to===lock&&++n%3)throw refusal(['EBUSY','EPERM','EACCES'][n%3]);return link(from,to);});
 await Promise.all(Array.from({length:8},()=>withFileLock(file,async()=>{most=Math.max(most,++active);await new Promise(resolve=>setTimeout(resolve,5));active--;ran++;})));
 assert.equal(ran,8);assert.equal(most,1);assert.equal(raw.existsSync(lock),false);
});
test('the project registry waits through a refused lock',async t=>{
 const root=await folder(t),store=require('../src/main/workspaces.cjs').store(root,path.join(root,'Default.nmpr')),lock=path.join(root,'index.json.lock'),left=refuse(t,'open',file=>file===lock,['EBUSY','EPERM']);
 await store.put({id:'one',name:'One',folders:[],files:[]});assert.equal(left.length,0);assert.deepEqual((await store.list()).map(item=>item.id),['one']);
});
test('a new project is written although the link to its name is refused',async t=>{
 const root=await folder(t),file=path.join(root,'New.nmpr'),nmproject=require('../src/archive/nm-project.cjs');
 for(const code of ['EBUSY','EACCES']){await fs.rm(file,{force:true});const link=t.mock.method(fs,'link',async()=>{throw refusal(code);});await nmproject.writeNew(file);link.mock.restore();assert.equal((await fs.readFile(file)).subarray(0,2).toString(),'PK');assert.deepEqual(await fs.readdir(root),['New.nmpr']);}
});

// Another program: a real process that is not NoteMind.
async function stranger(t){
 const child=spawn(process.execPath,['-e','process.stdout.write("up");setInterval(()=>{},1000)'],{stdio:['ignore','pipe','ignore'],windowsHide:true});
 t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null||child.signalCode?resolve():child.once('exit',resolve));});
 await new Promise((resolve,reject)=>{child.stdout.once('data',resolve);child.once('error',reject);});return child.pid;
}
for(const [kind,make] of Object.entries(users))test(kind+': a lock left by a crash does not hold because another program has its process number',async t=>{
 const {lock,use}=make(await folder(t)),pid=await stranger(t);
 await fs.writeFile(lock,JSON.stringify({pid,host:os.hostname(),born:'the crashed one'}));
 assert.equal(await use(),'done');
 // The crashed one may also have had the number this process has now.
 await fs.writeFile(lock,JSON.stringify({pid:process.pid,host:os.hostname(),born:'the crashed one'}));
 assert.equal(await use(),'done');assert.equal(raw.existsSync(lock),false);
});
test('a note open at the crash opens writable when another program has the process number',async t=>{
 const root=await folder(t),pid=await stranger(t),lock=path.join(root,'working.lock'),host=os.hostname();
 const owned=async record=>{await fs.writeFile(lock,JSON.stringify(record));return working.lockOwner(root);};
 assert.equal((await owned({pid,host,token:'x',started:new Date().toISOString(),born:'the crashed one'})).live,false);
 // Version 3.3 and earlier wrote when the note was opened, not when the process started: a program of another name that started later.
 if(process.platform!=='linux')assert.equal((await owned({pid,host,token:'x',started:'2026-01-02T03:04:05.000Z'})).live,false);
 assert.equal(working.acquireLock(root).acquired,true);
 assert.equal(working.lockOwner(root).self,true);
 // The number of the crashed one is now this process's own.
 const crashed=await owned({pid:process.pid,host,token:'x',started:'2026-01-02T03:04:05.000Z',born:'the crashed one'});
 assert.equal(crashed.self,false);assert.equal(crashed.live,false);
});
test('a second NoteMind that is really running keeps its locks',async t=>{
 const root=await folder(t),pid=await stranger(t),{processOf,ownerRunning}=require('../src/archive/lock-owner.cjs'),host=os.hostname();
 const born=processOf(pid).id;assert.equal(processOf(pid).id,born,'the same process reads the same');
 assert.equal(ownerRunning({pid,host,born}),true);
 assert.equal(ownerRunning({pid,host,started:new Date().toISOString()}),true,'an older version that is running');
 assert.equal(ownerRunning({pid,host}),true,'what cannot be told apart counts as running');
 assert.equal(ownerRunning({pid,host:host+'-other',born:'elsewhere'}),true,'another computer');
 await fs.writeFile(path.join(root,'working.lock'),JSON.stringify({pid,host,token:'x',started:'2020-01-01T00:00:00.000Z',born}));
 const answer=working.acquireLock(root);assert.equal(answer.acquired,false);assert.equal(answer.owner.live,true);
 const file=path.join(root,'Note.md'),lock=file+'.notemind-lock';await fs.writeFile(lock,JSON.stringify({pid,host,born}));let entered=false;
 const pending=withFileLock(file,async()=>{entered=true;});await new Promise(resolve=>setTimeout(resolve,120));assert.equal(entered,false);
 await fs.unlink(lock);await pending;assert.equal(entered,true);
});
