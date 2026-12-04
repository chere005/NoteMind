const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
test('file undo restores renamed, duplicated and trashed items without overwriting conflicts',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-actions-'));let counter=0;
 const actions=require('../src/file-actions.cjs')(path.join(root,'backups'),file=>fs.rename(file,path.join(root,'trash-'+counter++)));
 try{const a=path.join(root,'a.md'),b=path.join(root,'b.md'),copy=path.join(root,'copy.md');await fs.writeFile(a,'original');await actions.rename(a,b);await actions.step('undo');assert.equal(await fs.readFile(a,'utf8'),'original');await actions.step('redo');await actions.duplicate(b,copy);await actions.step('undo');await actions.step('redo');assert.equal(await fs.readFile(copy,'utf8'),'original');await actions.trash(copy);await fs.writeFile(copy,'new');await assert.rejects(actions.step('undo'),/already exists/);await fs.unlink(copy);await actions.step('undo');assert.equal(await fs.readFile(copy,'utf8'),'original');}finally{await fs.rm(root,{recursive:true,force:true});}
});

test('duplicate name conflicts retain EEXIST so the app can choose the next copy name',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-copy-conflict-'));try{const source=path.join(root,'a.md'),target=path.join(root,'a copy.md');await fs.writeFile(source,'original');await fs.writeFile(target,'existing copy');const actions=require('../src/file-actions.cjs')(path.join(root,'backups'),async()=>{});await assert.rejects(actions.duplicate(source,target),{code:'EEXIST'});assert.equal(await fs.readFile(target,'utf8'),'existing copy');}finally{await fs.rm(root,{recursive:true,force:true});}
});

test('copying a Notepad to a project retains assets, skips occupied names and has one undo step',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-project-copy-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const source=path.join(root,'Field notes.nm'),folder=path.join(root,'Project'),existing=path.join(folder,'Field notes.nm'),trash=path.join(root,'trashed.nm');
 await fs.mkdir(folder);
 const format=require('../src/notepad-format.cjs');
 const contents={id:'source-id',text:'![Picture](assets/diagram.svg)',assets:{'assets/diagram.svg':Buffer.from('<svg/>').toString('base64')}};
 await fs.writeFile(source,format.encode(contents));
 await fs.writeFile(existing,'occupied');
 const actions=require('../src/file-actions.cjs')(path.join(root,'backups'),file=>fs.rename(file,trash));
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
