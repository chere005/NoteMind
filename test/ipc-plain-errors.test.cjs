const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/preload/preload.cjs'),'utf8');
function load(reject){
 let api;const warned=[],ipcRenderer={invoke:async()=>{throw reject.error;},on(){}};
 const globals={require:()=>({contextBridge:{exposeInMainWorld:(name,value)=>{if(name==='notemind')api=value}},ipcRenderer,webFrame:{},webUtils:{}}),process:{platform:'darwin'},console:{warn:(...args)=>warned.push(args.join(' '))},ArrayBuffer,Uint8Array,Buffer,structuredClone,setTimeout,clearTimeout,setInterval,clearInterval,Error,Promise,String,RegExp};
 vm.runInNewContext(source,globals);return{api,warned};
}
const wrap=(channel,text)=>"Error invoking remote method '"+channel+"': "+text;
const table=[
 [wrap('project-rename-item','ProjectError: That item no longer exists.'),'That item no longer exists.'],
 [wrap('list-folder',"Error: ENOENT: no such file or directory, scandir '/a/b/Notes'"),'"Notes" is no longer there.'],
 [wrap('x',"Error: ENOTDIR: not a directory, lstat '/p/Field project.nmpr/notes/0a1b2c3d-0000-4000-8000-000000000000.nm'"),'this note is no longer there.'],
 [wrap('x',"Error: EACCES: permission denied, open '/private/tmp/ro/Plan.nm'"),'NoteMind is not allowed to change "Plan.nm".'],
 [wrap('x',"Error: EACCES: permission denied, open '/r/Refused.md.44a3b44a-2f84-439a-9ae0-1729c878bd01.tmp'"),'NoteMind is not allowed to change "Refused.md".'],
 [wrap('x',"Error: EEXIST: file already exists, link '/a/b' -> '/a/Plan.nm'"),'"Plan.nm" already exists.'],
 [wrap('x',"Error: ENOSPC: no space left on device, write '/a/b.nm'"),'The disk is full.'],
 [wrap('x','Error: ENOSPC: no space left on device, write'),'The disk is full.'],
 [wrap('x','Error: EIO: i/o error, fsync'),'The file could not be read or written (EIO).'],
 [wrap('x',"Error: EBUSY: resource busy or locked, rename '/a/b.nm'"),'"b.nm" is in use by another app.'],
 [wrap('x',"Error: EROFS: read-only file system, open '/a/b.nm'"),'This disk is read only.'],
 [wrap('x',"Error: EIO: i/o error, read '/a/b.nm'"),'"b.nm" could not be read or written (EIO).'],
 [wrap('document-call','PackConflict: The file was changed by something else.'),'The file was changed by something else.'],
 ['Save As needs a name.','Save As needs a name.'],
];
test('every failure from main reaches the page as one plain sentence',async()=>{
 for(const [raw,expected] of table){
  const {api,warned}=load({error:new Error(raw)});
  await assert.rejects(()=>api.openPath('/x'),error=>{assert.equal(error.message,expected,raw);assert.doesNotMatch(error.message,/Error invoking|E[A-Z]{4,}:|\/private\/|[0-9a-f]{8}-[0-9a-f]{4}-/);return true;});
  assert.equal(warned.length,1);assert.ok(warned[0].includes(raw),'the raw text is kept for the log');
 }
});
test('an AbortError keeps its name',async()=>{
 const {api}=load({error:new Error(wrap('ocr-begin','AbortError: Reading cancelled.'))});
 await assert.rejects(()=>api.openPath('/x'),error=>error.name==='AbortError'&&error.message==='Reading cancelled.');
});
test('ipcRenderer.invoke is called only from the one wrapper',()=>{
 assert.equal(source.split('ipcRenderer.invoke(').length-1,1);
});
