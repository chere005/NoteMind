// A program that holds a file of NoteMind's working folder does not make a finished save, rename, close or open fail.
const {test}=require('node:test'),assert=require('node:assert/strict'),raw=require('node:fs'),fs=require('node:fs/promises'),path=require('node:path');
const {folder,note,refusal}=require('./helpers/files-fixes.cjs');
const nmFiles=require('../src/archive/nm-open-files.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),working=require('../src/archive/nm-working.cjs');
const pack=require('../src/archive/nm-pack.cjs').pack;
async function setup(t){
 const dir=await folder(t,'working'),old=process.env.NOTEMIND_DATA;process.env.NOTEMIND_DATA=path.join(dir,'data');t.after(()=>{if(old===undefined)delete process.env.NOTEMIND_DATA;else process.env.NOTEMIND_DATA=old;});
 nmFiles.configure({dialog:{showMessageBox:async()=>assert.fail('nothing to ask')},alive:()=>false,sessions:{packImpl:pack,setTimer:()=>null,clearTimer:()=>{}}});
 const file=await note(path.join(dir,'Note.nm')),{session,doc,revision}=await nmFiles.sessions().openDocument(file);
 await nmFiles.sessions().save({...doc,revision,text:doc.text+'\ntyped\n'},file);
 return {dir,file,held:session.folder,doc};
}
// Another program holds manifest.json of `held`: it, and so the folder, cannot be deleted or renamed. The rest of the folder can.
function hold(t,held){
 const rm=fs.rm,rename=fs.rename,rmSync=raw.rmSync,mocks=[t.mock.method(fs,'rm',async(target,options)=>{if(path.resolve(target)!==held||!raw.existsSync(held))return rm(target,options);for(const name of raw.readdirSync(held))if(name!=='manifest.json')await rm(path.join(held,name),{recursive:true,force:true});throw refusal('EBUSY');}),
  t.mock.method(fs,'rename',async(from,to)=>{if(path.resolve(from)===held)throw refusal('EBUSY');return rename(from,to);}),
  t.mock.method(raw,'rmSync',(target,options)=>{if(path.resolve(target)===path.join(held,'working.lock'))throw refusal('EBUSY');return rmSync(target,options);})];
 return ()=>mocks.forEach(mock=>mock.mock.restore());
}
test('renaming an open note goes on when only its working folder cannot be cleaned up',async t=>{
 const {dir,file,held}=await setup(t),release=hold(t,held);
 assert.deepEqual(await nmFiles.settleOpenCopies(file),[file]);
 const moved=path.join(dir,'Renamed.nm');await fs.rename(file,moved);await nmFiles.reopenMoved([file],file,moved);
 assert.match((await nmdoc.read(moved)).text,/typed/);assert.ok(nmFiles.sessions().get(moved),'the note is open at its new place');
 release();
 // What stayed is not offered as unsaved work, and goes at the next start.
 await nmFiles.sessions().closeAll();assert.deepEqual((await nmdoc.scan(path.dirname(held),{alive:()=>false})).map(entry=>entry.status),['clean']);
 await nmFiles.recoverer().startup();assert.equal(raw.existsSync(held),false);
});
test('a folder that clears after a moment is gone after the close',async t=>{
 const {held,file}=await setup(t);let left=2;
 // The real removal retries; it is asked to.
 const rm=fs.rm,mock=t.mock.method(fs,'rm',(target,options)=>{if(path.resolve(target)===held&&left-->0&&!options.maxRetries)return Promise.reject(refusal('EBUSY'));return rm(target,options);});
 await nmFiles.sessions().get(file).close();mock.mock.restore();assert.equal(raw.existsSync(held),false);
});
test('a discarded working copy that cannot be deleted is not offered again',async t=>{
 const {held,file}=await setup(t),session=nmFiles.sessions().get(file);working.releaseLock(held,session.lock.record);session.closed=true;nmFiles.sessions().forget(session);
 const [entry]=await nmdoc.scan(path.dirname(held),{alive:()=>false});assert.equal(entry.status,'newer');
 const release=hold(t,held);assert.equal((await nmdoc.settle(entry,'discard')).action,'discard');release();
 assert.deepEqual((await nmdoc.scan(path.dirname(held),{alive:()=>false})).map(item=>item.status),['clean']);
});
test('a clean leftover that cannot be deleted does not keep the note from opening',async t=>{
 const {held,file}=await setup(t);const release=hold(t,held);await nmFiles.settleOpenCopies(file);
 assert.deepEqual((await nmFiles.recoverer().beforeOpen(file)).map(item=>item.action),['discard']);release();
 assert.match((await nmFiles.sessions().openDocument(file)).doc.text,/typed/);await nmFiles.sessions().closeAll();
});
