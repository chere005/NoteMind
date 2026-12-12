const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {NotesStore}=require('../src/main/notes-store.cjs'),state=require('../src/main/app-state.cjs');
const temp=async t=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-stale-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;};
const write=async(file,text='x')=>{await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,text);return file;};

test('only NoteMind document types outside copies, bundles and app state are indexable',()=>{
 state.configure({roots:['/d/NoteMind']});
 for(const file of ['/d/NoteMind/Work/a.nm','/d/NoteMind/b.md','/d/c.markdown','/d/x/d.txt','/d/e.py'])assert.equal(state.indexable(file),true,file);
 for(const file of [
  '/d/NoteMind/Backups/a.nm','/d/NoteMind/Installation Backups/NoteMind 0.35.0.app/Contents/Resources/app/node_modules/x/README.md',
  '/d/node_modules/x/README.md','/d/NoteMind.app/Contents/readme.md','/d/NoteMind/PDF Markup/a.nm','/d/NoteMind/Devices/pad-owner.json',
  '/d/Recovered Myst.tmp','/d/a.nm.tmp','/d/.hidden.nm','/d/photo.png','/d/NoteMind/Asset Sources/z.md'])assert.equal(state.indexable(file),false,file);
 assert.equal(state.excludedPath('/d/NoteMind/Backups/a.nm'),true);
 assert.equal(state.excludedPath('/private/tmp/scratch.nm'),false);
 // Only the exact legacy locations are excluded: a user folder with the same name anywhere else is an ordinary folder.
 for(const file of ['/d/NoteMind/Work/Backups/a.nm','/d/Projects/Backups/a.nm','/d/NoteMind/Work/Devices/a.md','/d/Backups/a.nm','/d/NoteMind/Backupsx/a.nm'])assert.equal(state.indexable(file),true,file);
 assert.equal(state.excludedPath('/d/NoteMind/Work/Backups/a.nm'),false);
 assert.equal(state.excludedPath('/d/NoteMind/Installation Backups/a.nm'),true);
 assert.equal(state.hiddenFolder('/d/NoteMind','Backups'),true);assert.equal(state.hiddenFolder('/d/Proj','Backups'),false);
 assert.equal(state.hiddenFolder('/d/Proj','node_modules'),true);assert.equal(state.hiddenFolder('/d/Proj','.git'),true);
assert.equal(state.indexable('/home/u/.config/work/a.md'),true,'a dot-folder above the project hides nothing');
 state.configure({roots:[]});
});

test('pruning drops records of files that are gone or live in excluded folders, and keeps drafts and open files',async t=>{
 const root=await temp(t),store=new NotesStore(path.join(root,'library'),path.join(root,'recovery'));
 const alive=await write(path.join(root,'Docs','alive.nm')),gone=path.join(root,'Docs','gone.nm'),open=await write(path.join(root,'Docs','open.nm'));
 const backup=await write(path.join(root,'Docs','node_modules','old.nm')),bundle=await write(path.join(root,'Docs','X.app','Contents','README.md'));
 const ids={};
 for(const [name,file] of Object.entries({alive,gone,open,backup,bundle}))ids[name]=(await store.register({path:file,text:'# '+name,assets:{}})).id;
 const draft=await store.register({text:'A draft',assets:{}});
 await fs.rm(open);
 const removed=await store.pruneStale({keep:file=>file===open});
 assert.deepEqual(removed.map(item=>item.id).sort(),[ids.backup,ids.bundle,ids.gone].sort());
 const left=(await store.list()).map(record=>record.id).sort();
 assert.deepEqual(left,[ids.alive,ids.open,draft.id].sort());
 assert.deepEqual(await store.pruneStale(),[{id:ids.open,path:open}],'a file that is no longer open and is gone is dropped on the next pass');
});

test('pruning one path leaves every other record alone',async t=>{
 const root=await temp(t),store=new NotesStore(path.join(root,'library'),path.join(root,'recovery'));
 const a=path.join(root,'a.nm'),b=path.join(root,'b.nm');await write(a);await write(b);
 const first=await store.register({path:a,text:'a',assets:{}}),second=await store.register({path:b,text:'b',assets:{}});
 await fs.rm(a);await fs.rm(b);
 const removed=await store.pruneStale({only:a});
 assert.deepEqual(removed.map(item=>item.id),[first.id]);
 assert.deepEqual((await store.list()).map(record=>record.id),[second.id]);
});

test('migration moves app-state folders out of Documents/NoteMind, merges without overwriting newer files, and leaves notes and backups',async t=>{
 const root=await temp(t),documents=path.join(root,'Documents','NoteMind'),userData=path.join(root,'userData');
 await write(path.join(documents,'Asset Sources','a','one.bin'),'old-source');
 await write(path.join(documents,'PDF Markup','job.json'),'documents-copy');
 await write(path.join(documents,'Image Search Work','tmp.png'));
 await write(path.join(documents,'OCR Work','o.txt'));await write(path.join(documents,'Thumbnail Work','t.png'));
 await write(path.join(documents,'Devices','pad-owner.json'),'{"id":"x"}');
 await write(path.join(documents,'Recovered Myst copy2.tmp'),'lost');
 await write(path.join(documents,'Backups','NoteMind 1.0','n.nm'),'backup');await write(path.join(documents,'Installation Backups','app.txt'));
 await write(path.join(documents,'My Note.nm'),'mine');await write(path.join(documents,'Work','x.md'),'mine');
 await write(path.join(userData,'work','PDF Markup','job.json'),'userdata-newer');
 const old=new Date(Date.now()-3600e3);await fs.utimes(path.join(documents,'PDF Markup','job.json'),old,old);
 const log=[];
 await state.migrate({documentsFolder:documents,userData,log:line=>log.push(line)});
 for(const name of ['Asset Sources','PDF Markup','Image Search Work','OCR Work','Thumbnail Work','Devices'])assert.equal(await state.exists(path.join(documents,name)),false,name+' left Documents');
 assert.equal(await fs.readFile(path.join(userData,'work','Asset Sources','a','one.bin'),'utf8'),'old-source');
 assert.equal(await fs.readFile(path.join(userData,'work','PDF Markup','job.json'),'utf8'),'userdata-newer','the newer userData copy wins');
 assert.equal(await fs.readFile(path.join(userData,'devices','pad-owner.json'),'utf8'),'{"id":"x"}');
 assert.equal(await fs.readFile(path.join(userData,'stray-recovered','Recovered Myst copy2.tmp'),'utf8'),'lost');
 for(const kept of ['Backups/NoteMind 1.0/n.nm','Installation Backups/app.txt','My Note.nm','Work/x.md'])assert.equal(await state.exists(path.join(documents,kept)),true,kept+' stays');
 assert.ok(log.length);
 await state.migrate({documentsFolder:documents,userData});
 assert.equal(await state.exists(path.join(documents,'My Note.nm')),true,'a second run changes nothing');
});

test('no source file writes app work or state into the Documents folder any more',async()=>{
 const sources=(await fs.readdir(path.join(__dirname,'../src'))).filter(name=>/\.(cjs|js)$/.test(name)&&!/bundle|vendor|welcome\.js/.test(name));
 const offenders=[];
 for(const name of sources){
  const text=await fs.readFile(path.join(__dirname,'../src',name),'utf8');
  for(const folder of ['Asset Sources','Image Search Work','PDF Markup','OCR Work','Thumbnail Work','Devices'])
   if(new RegExp("getPath\\('documents'\\)[^\\n]{0,200}'"+folder+"'").test(text))offenders.push(name+': '+folder);
 }
 assert.deepEqual(offenders,[]);
});

test('a temporarily unavailable documents folder keeps library history without protecting unrelated deletions',async t=>{
 const root=await temp(t),documents=path.join(root,'Documents','NoteMind'),store=new NotesStore(path.join(root,'library'),undefined,()=>documents);
 const file=await write(path.join(documents,'Section','Work.nm'));
 const doc=await store.register({path:file,text:'work',assets:{}});
 await store.version(doc,'Saved');
 const versions=await store.versions(doc.id);
 assert.ok(versions.length);
 const outside=await store.register({path:path.join(root,'outside.nm'),text:'other',assets:{}});
 const away=path.join(root,'offline');
 await fs.rename(documents,away);
 assert.deepEqual(await store.pruneStale({only:file}),[]);
 assert.deepEqual(await store.pruneStale(),[{id:outside.id,path:outside.path}]);
 assert.deepEqual(await store.versions(doc.id),versions);
 await fs.rename(away,documents);
 assert.equal((await store.record(doc.id)).path,file);
 await fs.rm(file);
 assert.deepEqual(await store.pruneStale(),[{id:doc.id,path:file}]);
});
