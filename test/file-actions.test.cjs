const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
test('file undo restores renamed, duplicated and trashed items without overwriting conflicts',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-actions-'));let counter=0;
 const actions=require('../src/main/file-actions.cjs')(path.join(root,'backups'),file=>fs.rename(file,path.join(root,'trash-'+counter++)));
 try{const a=path.join(root,'a.md'),b=path.join(root,'b.md'),copy=path.join(root,'copy.md');await fs.writeFile(a,'original');await actions.rename(a,b);await actions.step('undo');assert.equal(await fs.readFile(a,'utf8'),'original');await actions.step('redo');await actions.duplicate(b,copy);await actions.step('undo');await actions.step('redo');assert.equal(await fs.readFile(copy,'utf8'),'original');await actions.trash(copy);await fs.writeFile(copy,'new');await assert.rejects(actions.step('undo'),/already exists/);await fs.unlink(copy);await actions.step('undo');assert.equal(await fs.readFile(copy,'utf8'),'original');}finally{await fs.rm(root,{recursive:true,force:true});}
});

test('duplicate name conflicts retain EEXIST so the app can choose the next copy name',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-copy-conflict-'));try{const source=path.join(root,'a.md'),target=path.join(root,'a copy.md');await fs.writeFile(source,'original');await fs.writeFile(target,'existing copy');const actions=require('../src/main/file-actions.cjs')(path.join(root,'backups'),async()=>{});await assert.rejects(actions.duplicate(source,target),{code:'EEXIST'});assert.equal(await fs.readFile(target,'utf8'),'existing copy');}finally{await fs.rm(root,{recursive:true,force:true});}
});

test('copying a Notepad to a project retains assets, skips occupied names and has one undo step',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-project-copy-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const source=path.join(root,'Field notes.nm'),folder=path.join(root,'Project'),existing=path.join(folder,'Field notes.nm'),trash=path.join(root,'trashed.nm');
 await fs.mkdir(folder);
 const format=require('../src/archive/notepad-format.cjs');
 const contents={id:'source-id',text:'![Picture](assets/diagram.svg)',assets:{'assets/diagram.svg':Buffer.from('<svg/>').toString('base64')}};
 await fs.writeFile(source,format.encode(contents));
 await fs.writeFile(existing,'occupied');
 const actions=require('../src/main/file-actions.cjs')(path.join(root,'backups'),file=>fs.rename(file,trash));
 const before={folders:[],files:[existing],excluded:[]};
 const target=await actions.copyNotepad(source,folder,before);
 assert.equal(target,path.join(folder,'Field notes (2).nm'));
 const duplicate=format.decode(await fs.readFile(target));
 assert.notEqual(duplicate.id,contents.id);
 assert.equal(duplicate.text,contents.text);
 assert.deepEqual(duplicate.assets,contents.assets);
 assert.equal(format.decode(await fs.readFile(source)).id,contents.id);
 assert.equal(await fs.readFile(existing,'utf8'),'occupied');
 assert.deepEqual((await actions.step('undo')).project,before);
 await assert.rejects(fs.stat(target),{code:'ENOENT'});
 assert.deepEqual((await actions.step('redo')).project,{...before,files:[existing,target]});
 assert.equal(format.decode(await fs.readFile(target)).id,duplicate.id);
});

async function libraryHistory(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'notemind-copy-recovery-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const {NotesStore}=require('../src/main/notes-store.cjs'),format=require('../src/archive/notepad-format.cjs');
 const store=new NotesStore(path.join(root,'library'));
 const actions=require('../src/main/file-actions.cjs')(path.join(root,'history'),async file=>{
  const item=await store.captureDeleted(file);
  await fs.unlink(file);
  await store.finishDeleted(item);
  return item.id;
 },{
  replaceDeletedAtPath:(target,retired)=>store.replaceDeletedAtPath(target,retired),
  clearDeleted:(id,retired)=>store.clearDeleted(id,retired),
  restoreDeleted:id=>store.restoreDeleted(id)
 });
 const read=async file=>({...format.decode(await fs.readFile(file)),path:file});
 return {root,store,actions,format,read};
}

test('duplicating again replaces the old recovery, opens with a fresh identity, and has working Undo and Redo',async t=>{
 const {root,store,actions,format,read}=await libraryHistory(t);
 const source=path.join(root,'Original.nm'),target=path.join(root,'Original copy.nm');
 const original={id:'source-note',text:'Original body',assets:{}};
 await fs.writeFile(source,format.encode(original));
 await actions.duplicate(source,target);
 const first=await store.register(await read(target));
 await actions.trash(target);
 const deleted=(await store.deleted())[0];
 await fs.writeFile(source,format.encode({...original,text:'Updated body'}));
 await actions.duplicate(source,target);
 const second=await store.register(await read(target));
 assert.notEqual(second.id,first.id);
 assert.equal(second.text,'Updated body');
 assert.deepEqual(await store.deleted(),[]);
 await assert.rejects(store.restoreDeleted(deleted.id),{code:'NOTEMIND_DELETED_UNAVAILABLE'});
 await assert.rejects(store.draft(first),/permanently deleted/);
 assert.equal((await actions.step('undo')).label,'Duplicate');
 assert.equal(actions.status().undo,null);
 assert.equal((await actions.step('redo')).restored,target);
 assert.equal((await read(target)).id,second.id);
});

test('file history cannot restore a recovery cleared through another library instance',async t=>{
 const {root,store,actions,format}=await libraryHistory(t);
 const file=path.join(root,'Removed.nm');
 await fs.writeFile(file,format.encode({id:'removed-note',text:'Deleted body',assets:{}}));
 await actions.trash(file);
 const [item]=await store.deleted();
 const other=new (require('../src/main/notes-store.cjs').NotesStore)(store.root);
 await other.clearDeleted(item.id);
 assert.equal(await actions.step('undo'),null);
 assert.equal(actions.status().undo,null);
 await assert.rejects(fs.stat(file),{code:'ENOENT'});
 await assert.rejects(fs.stat(path.join(root,'history')),{code:'ENOENT'});
});
