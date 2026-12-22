'use strict';
// What the library and the sidebar do once per file or per key must not grow with the size of the library. Counted, not timed.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {NotesStore}=require('../src/main/notes-store.cjs'),{keyPath}=require('../src/main/path-key.cjs');

async function library(t,count){
 const root=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-library-speed-'))),notes=path.join(root,'Notes');await fsp.mkdir(notes);
 t.after(()=>fsp.rm(root,{recursive:true,force:true}));
 const store=new NotesStore(path.join(root,'library'),path.join(root,'recovery')),records={};
 for(let n=0;n<count;n++){const file=path.join(notes,'Note '+n+'.md'),text='# Note '+n+'\n\nwords\n';await fsp.writeFile(file,text);const {mtimeMs,mtime}=await fsp.stat(file);records['id-'+n]={id:'id-'+n,path:file,title:'Note '+n,text,meta:{tags:[],pinned:false},created:mtime.toISOString(),modified:mtime.toISOString(),attachments:[],versions:[{id:'v'+n,created:mtime.toISOString(),reason:'Saved'}],ocr:{'img/a.png':{text:'seen'}},fileMtime:mtimeMs};}
 await fsp.mkdir(store.root,{recursive:true});await fsp.writeFile(path.join(store.root,'index.json'),JSON.stringify({records,smartFolders:[],deleted:[],sort:'manual'}));
 return {root,notes,store,records};
}
// How often the system is asked for the real path of a file while `run` runs.
async function lookups(t,run){const mock=t.mock.method(fs.realpathSync,'native');try{await run();return mock.mock.callCount();}finally{mock.mock.restore();}}
function scanner(store,openPath){
 const file=require.resolve('../src/main/notes-ipc.cjs'),load=require('node:module').createRequire(file),handlers={},scope={module:{exports:{}},process,console,setTimeout,clearTimeout};
 const electron={app:{getPath:()=>os.tmpdir(),on(){}},ipcMain:{handle:(name,run)=>{handlers[name]=run;},on(){}},dialog:{},BrowserWindow:{getAllWindows:()=>[]}};
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{...scope,require:name=>name==='electron'?electron:load(name)});
 scope.module.exports({store,getWin:()=>null,openPath,documentIO:{}});
 return roots=>handlers['notes-scan'](null,roots);
}

test('a file is found in the library by its path, whatever the size of the library, and by another spelling of it',async t=>{
 const {store,notes,root}=await library(t,40),file=path.join(notes,'Note 33.md');
 assert.equal(await lookups(t,async()=>assert.equal((await store.at(file)).id,'id-33')),1);
 assert.equal(await store.at(path.join(notes,'None.md')),undefined);
 // A record kept under a path that leads there another way (a linked folder).
 const linked=path.join(root,'Linked');await fsp.symlink(notes,linked,'junction');
 await store.transaction(index=>{index.records['id-7'].path=path.join(linked,'Note 7.md');});
 assert.equal((await store.at(path.join(notes,'Note 7.md'))).id,'id-7');
 assert.equal((await store.register({path:path.join(notes,'Note 7.md'),text:'again',meta:{},assets:{}})).id,'id-7');
 assert.equal(Object.keys((await store.readIndex()).records).length,40);
});

test('saving into the library looks up the path of the note, not of every note',async t=>{
 const {store,notes}=await library(t,40),file=path.join(notes,'Note 20.md'),doc={id:'id-20',path:file,text:'typed',meta:{},assets:{}};
 assert.ok(await lookups(t,()=>store.register(doc))<=4);
 assert.equal((await store.record('id-20')).text,'typed');
});

test('a record in Recently Deleted gives way to the live one of the same path',async t=>{
 const {store,notes}=await library(t,5),file=path.join(notes,'Note 1.md');
 await store.transaction(index=>{index.records['id-0'].path=file;index.records['id-0'].deleted='bin';});
 assert.equal((await store.at(file)).id,'id-1');
 assert.equal((await store.register({path:file,text:'typed',meta:{},assets:{}})).id,'id-1');
});

test('of two live records at one path, the one the library lists first is meant',async t=>{
 const {store,notes}=await library(t,5),file=path.join(notes,'Note 1.md');
 await store.transaction(index=>{Object.assign(index.records['id-0'],{path:file,modified:'2020-01-01T00:00:00.000Z'});});
 assert.equal((await store.at(file)).id,'id-1');
 await store.transaction(index=>{index.records['id-0'].modified='2099-01-01T00:00:00.000Z';index.records['id-1'].meta.pinned=true;});
 assert.equal((await store.at(file)).id,'id-1');await store.patch('id-1',{pinned:false});assert.equal((await store.at(file)).id,'id-0');
 assert.equal((await store.at(file)).id,(await store.list({paths:[file]}))[0].id);
});

test('a scan that cannot read the library at its start still lists what is new',async t=>{
 const {store,notes}=await library(t,20);await fsp.writeFile(path.join(notes,'New.md'),'new');
 const scan=scanner(store,async file=>store.register({path:file,text:await fsp.readFile(file,'utf8'),meta:{},assets:{}})),list=store.list;let failed=0;
 await fsp.writeFile(path.join(notes,'Newer.md'),'newer');t.mock.method(store,'list',(...args)=>failed++?list.apply(store,args):Promise.reject(Object.assign(Error('resource busy or locked'),{code:'EBUSY'})));
 // Only the file that asked first can be passed over; the next scan has it.
 const found=[...await scan([notes])];assert.ok(found.length>=1);assert.equal(failed,2);found.push(...await scan([notes]));assert.equal(new Set(found).size,2);
 for(const name of ['New.md','Newer.md'])assert.ok(await store.at(path.join(notes,name)));
});

test('a scan reads the library once and opens only what is new or changed',async t=>{
 const {store,notes}=await library(t,30),opened=[];
 const scan=scanner(store,async file=>{opened.push(path.basename(file));return store.register({path:file,text:await fsp.readFile(file,'utf8'),meta:{},assets:{}});});
 const reads=t.mock.method(store,'readIndex');
 assert.deepEqual([...await scan([notes])],[]);assert.deepEqual(opened,[]);
 const quiet=reads.mock.callCount();assert.ok(quiet<=4,quiet+' reads');
 await fsp.writeFile(path.join(notes,'Note 3.md'),'changed');await fsp.utimes(path.join(notes,'Note 3.md'),new Date(),new Date(Date.now()+5000));
 await fsp.writeFile(path.join(notes,'New.md'),'new');
 assert.equal((await scan([notes])).length,2);assert.deepEqual(opened.sort(),['New.md','Note 3.md']);
 assert.equal((await store.at(path.join(notes,'Note 3.md'))).id,'id-3');assert.equal((await store.record('id-3')).text,'changed');
 opened.length=0;await scan([notes]);assert.deepEqual(opened,[]);
});

test('the list for the sidebar carries no version history, which stays in the library',async t=>{
 const {store}=await library(t,3),[record]=await store.list({});
 for(const name of ['text','imageText','versions','ocr'])assert.equal(name in record,false,name);
 assert.equal((await store.versions('id-1')).length,1);assert.deepEqual(await store.ocrCache('id-1'),{'img/a.png':{text:'seen'}});
});

test('the sidebar sorts by date as it did, with one pass over the library',()=>{
 const source=fs.readFileSync(require.resolve('../src/renderer/shell.js'),'utf8'),at=source.indexOf(' function orderItems(items){'),line=source.slice(at,source.indexOf('\n',at));
 let reads=0;const day=n=>new Date(1e12+(n*7919%300)*864e5).toISOString();
 const libraryRecords=Array.from({length:300},(_,n)=>({get path(){reads++;return 'C:\\Notes\\Note '+n+'.md';},created:day(n),modified:day(n+50)}));
 const items=[...Array.from({length:120},(_,n)=>({type:'file',name:'Note '+n,path:'c:\\notes\\NOTE '+n+'.md'})),{type:'file',name:'Unknown',path:'C:\\Notes\\Unknown.md'},{type:'directory',name:'Folder',path:'C:\\Notes\\Folder'}];
 for(const sort of ['modified','created','title','manual']){
  reads=0;const order=vm.runInNewContext('('+line+')',{librarySettings:{sort},libraryRecords});
  const names=[...order(items)].map(item=>item.name);assert.ok(reads<=1200,sort+': '+reads);
  reads=0;for(const few of [[],items.slice(0,1),items])order(few);assert.equal(reads,0,sort+': the library is read again');
  if(sort==='manual'){assert.deepEqual(names,items.map(item=>item.name));continue;}
  const value=item=>sort==='title'?item.name:libraryRecords.find(r=>r.path.toLowerCase()===item.path.toLowerCase())?.[sort]||'';
  const expected=[...items].sort((a,b)=>a.type!==b.type?a.type==='directory'?-1:1:sort==='title'?a.name.localeCompare(b.name):value(b).localeCompare(value(a))).map(item=>item.name);
  assert.deepEqual(names,expected,sort);
 }
});

test('indent asks once which of the selected lines are code, and answers as before',()=>{
 const source=fs.readFileSync(require.resolve('../src/renderer/notes-writing.js'),'utf8'),helpers=source.slice(source.indexOf(' function fenceState('),source.indexOf('\n\n',source.indexOf(' const fenceAt=')));
 const {insideFence,fenceAt}=vm.runInNewContext('(()=>{'+helpers+'\nreturn {insideFence,fenceAt};})()');
 const text='one\n```js\ncode\n\n~~~\n```\ntwo\n~~~~\ntilde\n~~~\nstill\n~~~~\nend\n   ```\nopen',starts=[0];for(let i=0;i<text.length;i++)if(text[i]==='\n')starts.push(i+1);
 const end=at=>{const next=text.indexOf('\n',at);return next<0?text.length:next;};
 const lines=text.split('\n');
 for(let a=0;a<starts.length;a++){const fenced=fenceAt(text,starts[a]);assert.deepEqual(lines.slice(a).map(line=>fenced(line)),starts.slice(a).map(at=>insideFence(text,at)),'from '+a);}
});

test('a key in a long Markdown file converts the block typed in; a tick counts although the HTML stays the same',()=>{
 const domino=require('@mixmark-io/domino'),{markdownMode:M}=require('../src/document/document-renderer.cjs');
 const text=Array.from({length:60},(_,n)=>n%3?'Paragraph '+n+' with **bold** words.':'- item '+n+'\n- [ ] task '+n).join('\n\n')+'\n';
 const {html,model}=M.render(text,{assets:{}}),root=domino.createDocument().createElement('div');root.innerHTML=html;
 assert.equal(M.serialize(root,model),text);
 const clones=[];for(const el of root.childNodes){if(el.nodeType!==1)continue;const {cloneNode}=el;Object.defineProperty(el,'cloneNode',{value(...args){clones.push(el);return cloneNode.apply(this,args);}});}
 const typed=root.querySelectorAll('p')[20];typed.firstChild.data='Typed '+typed.firstChild.data;
 const changed=text.replace(typed.textContent.replace(/^Typed /,'').slice(0,13),all=>'Typed '+all);
 assert.equal(M.serialize(root,model),changed);
 assert.ok(clones.filter(el=>!el.querySelector('input')).length<=2,clones.length+' blocks converted');
 const box=root.querySelectorAll('input')[4];box.checked=true;
 assert.match(M.serialize(root,model),/\[x\] +task 12\n/);box.checked=false;
 assert.equal(M.serialize(root,model),changed);
});
