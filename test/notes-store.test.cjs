const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {NotesStore,titleOf}=require('../src/notes-store.cjs'),format=require('../src/notepad-format.cjs'),render=require('../src/document-renderer.cjs');
test('iCloud draft listings do not inherit an expired raw archive lease',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-store-raw-scope-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const store=new NotesStore(root),id='draft-one';await fs.mkdir(store.recoveryRoot,{recursive:true});
 await fs.writeFile(path.join(root,'index.json'),JSON.stringify({records:{[id]:{id,title:'Draft',text:'Unsaved note',created:'2026-01-01'}}}));
 await fs.writeFile(path.join(store.recoveryRoot,id+'.wm'),'archive');
 const codec=require('../src/archive-codec.cjs'),parse=codec.parseJson;
 codec.parseJson=async bytes=>{assert.equal(codec.rawScope.getStore(),undefined,'library index parsing is unscoped');return JSON.parse(bytes.toString('utf8'));};
 try{
  const stale={entered:true,released:true,lost:true,epoch:-1,lease:'expired',tokens:new Set()};
  const drafts=await codec.rawScope.run(stale,()=>require('../src/icloud-copy.cjs').libraryDrafts(store));
  assert.deepEqual(drafts.map(({id,title})=>({id,title})),[{id,title:'Draft'}]);
 }finally{codec.parseJson=parse;}
});
test('library title fallback resolves exceptional prefixes cooperatively and keeps escaped text literal',async t=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-store-title-')),store=new NotesStore(root);t.after(()=>fs.rm(root,{recursive:true,force:true}));const doc=await store.register({text:' '.repeat(70000)+'\\[Exact\\] \\<br\\>',assets:{},meta:{}});assert.equal(doc.title,'[Exact] <br>');assert.equal((await store.record(doc.id)).title,'[Exact] <br>');assert.equal(await require('../src/notes-store.cjs').resolveTitleOf(' '.repeat(70000)+'File name'),'File name');});
test('the editable tag list starts with Priority and keeps existing note tags',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-tag-catalog-')),store=new NotesStore(root);
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const note=await store.register({text:'A note',assets:{},meta:{tags:['Priority','Earlier tag']}});
 assert.deepEqual((await store.settings()).tagCatalog,['Priority']);
 assert.deepEqual((await store.settings({tag:{name:' #Ideas '}})).tagCatalog,['Priority','Ideas']);
 await assert.rejects(store.settings({tag:{name:'ideas'}}),/already in the list/);
 assert.deepEqual((await store.settings({tag:{previous:'Priority',name:'Urgent'}})).tagCatalog,['Urgent','Ideas']);
 await assert.rejects(store.settings({tag:{previous:'Priority',name:'Stale rename'}}),/already changed/);
 assert.deepEqual((await new NotesStore(root).settings()).tagCatalog,['Urgent','Ideas']);
 assert.deepEqual((await store.record(note.id)).meta.tags,['Priority','Earlier tag']);
});
test('tag colors survive reopening and follow catalog renames by tag name',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-tag-colors-')),store=new NotesStore(root);
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 assert.deepEqual((await store.settings()).tagColors,{});
 const note=await store.register({text:'Earlier note',assets:{},meta:{tags:['Priority','Earlier tag']}});
 const other=new NotesStore(root);
 await Promise.all([
  store.settings({tagColor:{name:'PRIORITY',color:'#AB1234'}}),
  other.settings({tagColor:{name:'Earlier tag',color:'#2468ac'}}),
 ]);
 assert.deepEqual((await other.settings()).tagColors,{priority:'#ab1234','earlier tag':'#2468ac'});
 assert.deepEqual((await store.settings({tag:{previous:'Priority',name:'priority'}})).tagColors,{priority:'#ab1234','earlier tag':'#2468ac'});
 assert.deepEqual((await store.settings({tag:{previous:'priority',name:'Urgent'}})).tagColors,{priority:'#ab1234',urgent:'#ab1234','earlier tag':'#2468ac'});
 assert.deepEqual((await other.record(note.id)).meta.tags,['Priority','Earlier tag']);
 await other.settings({tagColor:{name:'uRGENT',color:null}});
 assert.deepEqual((await new NotesStore(root).settings()).tagColors,{priority:'#ab1234','earlier tag':'#2468ac'});
});
test('catalog renames preserve colors for recoverable notes and move unused colors',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-tag-color-rename-')),store=new NotesStore(root);
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const draft=await store.draft({text:'Recoverable note',assets:{},meta:{tags:['PRIORITY']}});
 const deleted=await store.deleteDraft(draft.id);
 await store.settings({tagColor:{name:'Priority',color:'#aa2233'}});
 await store.settings({tagColor:{name:'Later',color:'#2468ac'}});
 const renamed=await store.settings({tag:{previous:'Priority',name:'Later'}});
 assert.deepEqual(renamed.tagColors,{priority:'#aa2233',later:'#2468ac'});
 await store.restoreDeleted(deleted);
 assert.deepEqual((await store.record(draft.id)).meta.tags,['PRIORITY']);
 const moved=await store.settings({tag:{previous:'Later',name:'Someday'}});
 assert.deepEqual(moved.tagColors,{priority:'#aa2233',someday:'#2468ac'});
});
test('tag color settings validate hex values and support tag names used as object keys',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-tag-color-validation-')),store=new NotesStore(root);
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await store.settings({tagColor:{name:'__proto__',color:'#aa2233'}});
 for(const color of ['red','#abc','#ff000000','var(--accent)',123456,undefined]){
  await assert.rejects(store.settings({tagColor:{name:'__proto__',color}}),/valid tag color/);
 }
 await assert.rejects(store.settings({tagColor:{name:'',color:'#445566'}}),/tag name/);
 assert.deepEqual((await store.settings()).tagColors,{['__proto__']:'#aa2233'});
 assert.deepEqual((await store.settings({tagColor:{name:'__proto__',color:null}})).tagColors,{});
});
test('draft recovery, metadata, smart filters, and versions survive a fresh store',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-store-')),store=new NotesStore(root);
 const doc=await store.draft({text:'# Weekend\n\n- [ ] Buy groceries',assets:{'assets/test.svg':Buffer.from('<svg/>').toString('base64')},meta:{tags:['home','home'],pinned:true,collapsed:['0:Weekend']},dirty:true,visual:false});
 await store.session({tabs:[{id:doc.id,visual:false}],active:doc.id});await store.version(doc,'First draft');await store.version({...doc,text:'# New text'},'Updated');
 const reopened=new NotesStore(root),recovery=await reopened.recover();assert.equal(recovery.tabs[0].text,doc.text);assert.equal(recovery.tabs[0].dirty,true);assert.equal(recovery.tabs[0].visual,false);assert.equal(recovery.active,doc.id);assert.deepEqual(recovery.tabs[0].meta.tags,['home']);
 const settings=await reopened.settings({folder:{name:'Household',tags:['home'],checklists:true,attachments:true,pinned:true,days:7}});assert.equal((await reopened.list({smartId:settings.smartFolders[0].id})).length,1);assert.equal((await reopened.list({query:'groceries'})).length,1);
 await reopened.indexText(doc.id,{'assets/test.svg':{hash:'test',text:'handwritten birthday list'}});assert.equal((await new NotesStore(root).list({query:'birthday'})).length,1);
 const versions=await reopened.versions(doc.id);assert.equal(versions.length,2);assert.equal((await reopened.versionDoc(doc.id,versions[0].id)).text,doc.text);assert.equal(titleOf('\n# Weekend\n\nBody'),'Weekend');
});
test('persistent deleted items restore safely and reject occupied targets',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-delete-')),store=new NotesStore(path.join(root,'store')),file=path.join(root,'one.wm');await fs.writeFile(file,'original');const doc=await store.register({path:file,text:'Original',assets:{}}),item=await store.captureDeleted(file);await fs.unlink(file);await store.finishDeleted(item);
 assert.equal((await store.list({})).length,0);const next=new NotesStore(path.join(root,'store'));assert.equal((await next.deleted()).length,1);await fs.writeFile(file,'replacement');await assert.rejects(()=>next.restoreDeleted(item.id),/already exists/);assert.equal(await fs.readFile(file,'utf8'),'replacement');const to=path.join(root,'restored.wm');await next.restoreDeleted(item.id,to);assert.equal(await fs.readFile(to,'utf8'),'original');assert.equal((await next.record(doc.id)).path,to);assert.equal((await next.deleted()).length,0);
});
test('deleted drafts preserve content and cannot return through recovery or stale autosave',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-deleted-draft-')),store=new NotesStore(root),assets={'assets/ink.svg':Buffer.from('<svg>ink</svg>').toString('base64')};
 try{
  const doc=await store.draft({text:'# Latest writing',title:'My draft',manualTitle:true,assets,meta:{tags:['work'],pinned:true},dirty:true,visual:false});
  await store.session({tabs:[{id:doc.id,visual:false}],active:doc.id});const deleted=await store.deleteDraft(doc.id),restarted=new NotesStore(root,path.join(root,'another-window'));
  assert.equal((await restarted.list()).length,0);assert.equal((await store.recover()).tabs.length,0);await restarted.reconcileDeleted(path.join(root,'unrelated.nm'));assert.equal((await restarted.deleted()).length,1);
  await assert.rejects(()=>store.draft(doc),/Recently Deleted/);await assert.rejects(()=>store.loadDraft(doc.id),/Recently Deleted/);
  assert.deepEqual(await restarted.restoreDeleted(deleted),{draft:doc.id});const restored=await restarted.loadDraft(doc.id);
  assert.equal(restored.text,doc.text);assert.deepEqual(restored.assets,assets);assert.equal(restored.manualTitle,true);assert.equal(restored.visual,false);assert.equal(restored.meta.pinned,true);assert.equal((await restarted.deleted()).length,0);
  const file=path.join(root,'Saved.nm');await fs.writeFile(file,format.encode(doc));const saved=await store.register({...doc,id:undefined,path:file});
  await assert.rejects(()=>store.deleteDraft(saved.id),/Move to Trash/);
  const item=await store.captureDeleted(file);await fs.unlink(file);await store.finishDeleted(item);await assert.rejects(()=>store.draft(saved),/Recently Deleted/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('permanent draft deletion removes recovery and version files and blocks pending stale saves',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-purge-draft-'));
 const store=new NotesStore(path.join(root,'library')),other=new NotesStore(store.root,path.join(root,'another-workspace'));
 const draft=await store.draft({text:'Disposable permanent-delete fixture',assets:{},dirty:true});
 const version=await store.version(draft,'Fixture version');
 await store.session({tabs:[{id:draft.id,visual:true}],active:draft.id});
 const recovery=path.join(store.recoveryRoot,draft.id+'.wm'),unlink=fs.rm;
 let reached,release;
 const cleanup=new Promise(resolve=>reached=resolve),gate=new Promise(resolve=>release=resolve);
 t.after(async()=>{release();await unlink(root,{recursive:true,force:true});});
 t.mock.method(fs,'rm',async(file,options)=>{if(file===recovery){reached();await gate;}return unlink(file,options);});
 const deleting=other.purgeDraft(draft.id);
 await cleanup;
 try{await assert.rejects(()=>store.draft(draft),/permanently deleted/);}finally{release();}
 assert.equal(await deleting,true);
 assert.equal((await store.recover()).tabs.length,0);
 assert.equal((await other.list()).length,0);
 assert.equal((await other.deleted()).length,0);
 assert.deepEqual((await other.readIndex()).records[draft.id],{id:draft.id,path:null,deleted:'permanently-deleted'});
 await assert.rejects(()=>store.loadDraft(draft.id),/permanently deleted/);
 for(const file of [recovery,path.join(store.recoveryRoot,draft.id+'.json'),path.join(store.root,'versions',version+'.snapshot.json')]){
  await assert.rejects(()=>fs.access(file),{code:'ENOENT'});
 }
 const savedFile=path.join(root,'Saved.nm'),bytes=format.encode({text:'Already on disk',assets:{}});
 await fs.writeFile(savedFile,bytes);
 const saved=await store.register({path:savedFile,text:'Already on disk',assets:{}});
 await assert.rejects(()=>store.purgeDraft(saved.id),/Move to Trash/);
 assert.deepEqual(await fs.readFile(savedFile),bytes);
});
test('concurrent library instances preserve updates and copies get distinct identities',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-concurrent-')),a=new NotesStore(root),b=new NotesStore(root);await Promise.all(Array.from({length:12},(_,i)=>(i%2?a:b).register({text:'Note '+i,assets:{}})));assert.equal((await a.list({})).length,12);
 const p=path.join(root,'original.wm'),q=path.join(root,'copy.wm');await fs.writeFile(p,'one');await fs.writeFile(q,'two');const one=await a.register({path:p,text:'one',assets:{}}),two=await b.register({...one,path:q});assert.notEqual(one.id,two.id);await a.rename(p,path.join(root,'moved.wm'));assert.equal((await a.record(one.id)).path,path.join(root,'moved.wm'));
});
test('an interrupted empty library lock does not delay recovery',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-lock-')),store=new NotesStore(root);
 try{const lock=path.join(root,'.lock');await fs.writeFile(lock,'');const old=new Date(Date.now()-2000);await fs.utimes(lock,old,old);await store.draft({text:'Recovered promptly',assets:{}});assert.equal((await store.list()).length,1);await assert.rejects(()=>fs.access(lock),{code:'ENOENT'});}
 finally{await fs.rm(root,{recursive:true,force:true});}
});
test('overlapping recovery writes retain the newest complete draft across store instances',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-draft-order-')),olderStore=new NotesStore(root),newerStore=new NotesStore(root);let release,reached;
 const gate=new Promise(resolve=>release=resolve),paused=new Promise(resolve=>reached=resolve);t.after(async()=>{release();await fs.rm(root,{recursive:true,force:true});});
 const original=await olderStore.draft({id:'same-note',text:'Initial',assets:{},dirty:true}),rename=fs.rename;let newerReached=false;
 t.mock.method(fs,'rename',async(from,to)=>{if(to===path.join(olderStore.recoveryRoot,'same-note.wm')){const doc=format.decode(await fs.readFile(from));if(doc.text==='Older snapshot'){reached();await gate;}if(doc.text==='Newest edits')newerReached=true;}return rename(from,to);});
 const older=olderStore.draft({...original,text:'Older snapshot',dirty:false});await paused;
 const newer=newerStore.draft({...original,text:'Newest edits',dirty:true});await new Promise(resolve=>setTimeout(resolve,30));assert.equal(newerReached,false,'the first transaction owns its recovery files until both writes finish');release();await Promise.all([older,newer]);
 assert.equal((await olderStore.record(original.id)).text,'Newest edits');const recovered=await olderStore.loadDraft(original.id);assert.equal(recovered.text,'Newest edits');assert.equal(recovered.dirty,true);
});
test('restoring a saved dirty Notepad elsewhere retargets its recovery state and retains current edits',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-restore-dirty-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const store=new NotesStore(path.join(root,'library')),old=path.join(root,'Old.nm'),target=path.join(root,'Restored.nm'),saved={id:'saved-note',path:old,text:'On disk',assets:{}};
 const bytes=format.encode(saved),revision=require('../src/notes-store.cjs').digest(bytes);await fs.writeFile(old,bytes);await store.draft({...saved,text:'Latest unsaved edits',dirty:true,revision});const item=await store.captureDeleted(old);await fs.unlink(old);await store.finishDeleted(item);await store.restoreDeleted(item.id,target);
 const recovered=await store.loadDraft(saved.id),state=JSON.parse(await fs.readFile(path.join(store.recoveryRoot,saved.id+'.json'),'utf8'));assert.equal(recovered.path,target);assert.equal(state.path,target);assert.equal(recovered.text,'Latest unsaved edits');assert.equal(recovered.dirty,true);assert.equal(recovered.revision,require('../src/notes-store.cjs').digest(await fs.readFile(target)));assert.equal(format.decode(await fs.readFile(target)).text,'On disk');
});
test('library path changes remain authoritative over old recovery states from another workspace',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-draft-path-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const store=new NotesStore(path.join(root,'library')),old=path.join(root,'Old.nm'),target=path.join(root,'Moved.nm');const doc=await store.draft({path:old,text:'Recovered edits',assets:{},dirty:true});await store.rename(old,target);
 const recovered=await store.loadDraft(doc.id);assert.equal(recovered.path,target);assert.equal(recovered.text,'Recovered edits');
});
test('fresh document metadata replaces cached metadata while explicit patches retain priority',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-meta-reload-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const store=new NotesStore(root),file=path.join(root,'note.nm');const old=await store.register({path:file,text:'First',assets:{},meta:{tags:['old'],pinned:true}});
 const fresh=await store.register({...old,text:'External change',meta:{tags:['new'],pinned:false}});assert.deepEqual(fresh.meta.tags,['new']);assert.equal(fresh.meta.pinned,false);
 const plain=await store.register({path:file,text:'Plain text source',assets:{}});assert.deepEqual(plain.meta.tags,['new']);const patched=await store.register({...fresh,meta:{tags:['incoming']}},{meta:{tags:['explicit']}});assert.deepEqual(patched.meta.tags,['explicit']);
});
test('distinct case-sensitive paths keep distinct Notepad identities',{skip:process.platform==='win32'},async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-case-paths-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const store=new NotesStore(path.join(root,'library')),upper=await store.register({path:path.join(root,'A.nm'),text:'Upper',assets:{}}),lower=await store.register({path:path.join(root,'a.nm'),text:'Lower',assets:{}});assert.notEqual(upper.id,lower.id);assert.equal((await store.list()).length,2);
});
test('writing and attachment markup round trips without editor decoration',()=>{
 const text='# Heading\n\n- [ ] Open\n- [x] Done\n    - Nested\n\n==Marked==\n\n| Name | Value |\n| --- | --- |\n| A | B |\n\n[Report](assets/report.pdf)\n\n[Linked note](notemind:abc)',assets={'assets/report.pdf':Buffer.from('PDF').toString('base64')},meta={attachments:{'assets/report.pdf':{title:'Report',pages:3}}};const html=render.render(text,assets,meta);assert.match(html,/type="checkbox"/);assert.match(html,/<mark>Marked<\/mark>/);assert.match(html,/data-attachment/);const back=render.toMarkdown(html.replace('Heading','Heading<button data-editor-control="fold">▾</button>'));assert.match(back,/-\s+\[ \]\s+Open/);assert.match(back,/-\s+\[x\]\s+Done/);assert.match(back,/==Marked==/);assert.match(back,/\[Report\]\(assets\/report.pdf\)/);assert.ok(!back.includes('▾'));assert.match(back,/notemind:abc/);const decoded=format.decode(format.encode({text,assets,meta}));assert.equal(decoded.meta.attachments['assets/report.pdf'].pages,3);
});
test('Word export and import retain interactive tasks and highlighting',async()=>{
 const {exportWord,importWord}=require('../src/documents.cjs');const bytes=await exportWord({text:'- [ ] Open\n- [x] Done\n\n==A highlight==',assets:{}}),back=await importWord(bytes);assert.match(back.text,/\[ \]/);assert.match(back.text,/\[x\]/);assert.match(back.text,/==A highlight==/);
});
test('a tab detached from a deleted Notepad saves as a new file under a fresh identity while the old identity stays deleted',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-detach-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const store=new NotesStore(path.join(root,'store')),file=path.join(root,'one.wm');await fs.writeFile(file,'original');
 const doc=await store.register({path:file,text:'Original',assets:{}}),item=await store.captureDeleted(file);await fs.unlink(file);await store.finishDeleted(item);
 await assert.rejects(()=>store.draft({...doc,text:'edited',dirty:true}),/Recently Deleted/);
 const fresh={...doc,id:'fresh-identity',path:null,revision:null};delete fresh.recoveryId;
 const draft=await store.draft({...fresh,text:'edited',dirty:true});assert.equal(draft.id,'fresh-identity');
 const target=path.join(root,'new.wm'),saved=await store.register({...fresh,path:target,text:'edited',assets:{}},{adoptDraft:true});assert.equal(saved.path,target);
 assert.equal((await store.deleted()).length,1);
});
