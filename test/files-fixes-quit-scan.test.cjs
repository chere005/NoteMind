// Quitting while the library is read for the first time ends the read at once and leaves a sound index.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),Module=require('node:module'),{EventEmitter}=require('node:events');
const {folder}=require('./helpers/files-fixes.cjs'),{NotesStore}=require('../src/main/notes-store.cjs');
// The real notes-ipc.cjs and library, with Electron stubbed. `opened(n)` runs inside the read of the nth note.
async function library(t,opened){
 const dir=await folder(t,'scan'),notes=path.join(dir,'Notes'),handlers=new Map(),electron={app:Object.assign(new EventEmitter(),{getPath:()=>path.join(dir,'data')}),ipcMain:{handle:(name,run)=>handlers.set(name,run),on(){}},dialog:{},BrowserWindow:{getAllWindows:()=>[],fromWebContents:()=>null}};
 await fs.mkdir(notes);for(let i=0;i<40;i++)await fs.writeFile(path.join(notes,'n'+i+'.md'),'# Note '+i+'\n');
 const store=new NotesStore(path.join(dir,'library'),path.join(dir,'recovery')),read=[],load=Module._load;
 Module._load=function(name,...rest){return name==='electron'?electron:load.call(this,name,...rest);};
 let ipc;try{delete require.cache[require.resolve('../src/main/notes-ipc.cjs')];ipc=require('../src/main/notes-ipc.cjs')({store,getWin:()=>null,documentIO:{},saveDocument:async()=>{},openPath:async file=>{read.push(file);await opened?.(read.length,ipc);return store.register({path:file,text:await fs.readFile(file,'utf8'),assets:{}});}});}finally{Module._load=load;}
 return {store,read,notes,ipc,scan:roots=>handlers.get('notes-scan')(null,roots)};
}
test('quitting ends a library scan after the note being read, and that note is in the index',async t=>{
 let stopping;const h=await library(t,(n,ipc)=>{if(n===3)stopping=ipc.stop();});
 const first=h.scan([h.notes]),second=h.scan([h.notes]);   // the second waits for the first
 await assert.rejects(first,/closing/);await assert.rejects(second,/closing/);await stopping;
 assert.equal(h.read.length,3);
 const index=await h.store.readIndex(),records=Object.values(index.records);assert.equal(records.length,3);assert.ok(records.every(record=>record.fileMtime>0&&h.read.includes(record.path)));
 // A scan that is left alone reads everything.
 const next=await library(t);assert.equal((await next.scan([next.notes])).length,40);
});
test('quitting while missing files are looked for looks for no more of them, and forgets none by mistake',async t=>{
 const h=await library(t);assert.equal((await h.scan([h.notes])).length,40);
 const prune=h.store.pruneStale.bind(h.store);let asked=0;h.store.pruneStale=async({keep})=>{void h.ipc.stop();return prune({keep:file=>{asked++;const kept=keep(file);assert.equal(kept,true);return kept;}});};
 await assert.rejects(h.scan([h.notes]),/closing/);assert.equal(asked,40);assert.equal(Object.keys((await h.store.readIndex()).records).length,40);assert.equal(h.read.length,40);
});
