// A Markdown note in Recently Deleted leaves its pictures in <name>.assets. A newer note of its name uses that folder too, and takes it along when
// it is moved or renamed: the deleted one must still have its pictures when it is restored. Through the real handlers of the main process.
// Two things see to that: a move leaves a folder that a deleted note needs, and the pictures are kept with the copy of a deleted note. A note
// deleted before 3.6.0 (`early`) has only the first.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs'),{NotesStore}=require('../src/main/notes-store.cjs');
const OLD=Buffer.from('the older picture'),NEW=Buffer.from('the newer picture');
async function room(t,early=false){
 const h=await library(t);h.at=(...parts)=>path.join(h.notes,...parts);
 h.put=async(file,data)=>{await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,data);return file;};
 h.md=async(file,text)=>{await h.put(file,text);await h.store.register(await h.open(file));return file;};
 // What the pictures the file shows hold: its links, tags and definitions, read from the disk.
 h.shown=async file=>Promise.all([...(await fs.readFile(file,'utf8')).matchAll(/\]\(<?([^)>]+)|src="([^"]+)|\]: <([^>]+)/g)].map(m=>fs.readFile(path.join(path.dirname(file),decodeURIComponent(m[1]||m[2]||m[3])),'utf8').catch(()=>'missing')));
 h.names=async()=>(await fs.readdir(h.notes,{recursive:true})).map(name=>name.replaceAll('\\','/')).sort();
 h.trash=async file=>{await h.run('trash-entry',file);const {id}=(await h.store.deleted()).at(-1);if(early)await fs.rm(h.kept(id),{recursive:true,force:true});return id;};
 h.kept=id=>path.join(h.store.root,'deleted',id+'.notemind');
 // s2/<name>.md with old.png goes to Recently Deleted; a newer one of its name shows new.png in the same folder.
 h.both=async(name='A',link=url=>'![p]('+encodeURI(url)+')',dir='s2')=>{
  const file=h.at(dir,name+'.md'),folder=name+'.assets';await fs.mkdir(h.at('s1'),{recursive:true});
  await h.put(h.at(dir,folder,'old.png'),OLD);await h.md(file,'Older\n\n'+link(folder+'/old.png')+'\n');const id=await h.trash(file);
  await h.put(h.at(dir,folder,'new.png'),NEW);await h.md(file,'Newer\n\n'+link(folder+'/new.png')+'\n');return {file,id,folder};
 };
 return h;
}
const older=[OLD.toString()],newer=[NEW.toString()];

test('a restored Markdown note has its pictures after a newer one of its name was moved or renamed',async t=>{
 const links=[url=>'![p]('+encodeURI(url)+')',url=>'<img src="'+encodeURI(url)+'" width="80">',url=>'[p]: <'+url+'>\n\n![p]'];
 for(const early of [true,false])for(const name of ['A','Über Trip'])for(const link of links)for(const act of ['move','rename']){
  const h=await room(t,early),{file,id}=await h.both(name,link),what=name+' '+act+' '+link('x');
  const to=act==='move'?await h.run('move-entry',file,h.at('s1')):await h.run('rename-entry',file,'Later.md');
  assert.deepEqual(await h.shown(to),newer,what);
  assert.equal(await h.store.restoreDeleted(id),file);assert.deepEqual(await h.shown(file),older,what);assert.deepEqual(await h.shown(to),newer,what);
  // Neither loses anything when the other is deleted for good.
  await h.run('trash-entry',to);await h.store.clearDeleted();assert.deepEqual(await h.shown(file),older,what);
 }
});
test('the newer note keeps its pictures when the older one is cleared from Recently Deleted or deleted again',async t=>{
 const h=await room(t,true),{file,id}=await h.both(),to=await h.run('move-entry',file,h.at('s1'));
 await h.store.clearDeleted(id);assert.deepEqual(await h.shown(to),newer);
 const b=await room(t),both=await b.both(),moved=await b.run('rename-entry',both.file,'B.md');
 await b.store.restoreDeleted(both.id);await b.trash(both.file);await b.store.clearDeleted();assert.deepEqual(await b.shown(moved),newer);
});
test('where it cannot be told whether a deleted note needs the pictures, the move goes through and the folder stays',async t=>{
 const index=h=>path.join(h.store.root,'index.json');
 for(const [what,harm] of [['damaged index',h=>fs.writeFile(index(h),'{"records":')],['no copy',async h=>fs.rm(path.join(h.store.root,'deleted'),{recursive:true})]]){
  const h=await room(t,true),{file}=await h.both(),before=await fs.readFile(index(h));await harm(h);
  await h.fileActions.rename(file,h.at('s1','A.md'));
  assert.deepEqual(await h.shown(h.at('s1','A.md')),newer,what);assert.deepEqual(await fs.readdir(h.at('s2','A.assets')),['new.png','old.png'],what);
  if(what!=='damaged index')continue;
  await fs.writeFile(index(h),before);const [{id}]=await h.store.deleted();await h.store.restoreDeleted(id);assert.deepEqual(await h.shown(file),older);
 }
});
test('a pictures folder no deleted note needs goes along whole, and Recently Deleted is asked only for one',async t=>{
 const h=await room(t);let asked=0;const real=h.store.deletedMarkdown.bind(h.store);h.store.deletedMarkdown=()=>{asked++;return real();};
 await h.md(h.at('s2','Plain.md'),'no pictures');await h.run('move-entry',h.at('s2','Plain.md'),await fs.mkdir(h.at('s1')).then(()=>h.at('s1')));assert.equal(asked,0);
 // Deleted beside it without a link into the folder, with a link to a longer name, and one of the same name elsewhere.
 await h.put(h.at('s2','A.assets','new.png'),NEW);await h.md(h.at('s2','A.md'),'![n](A.assets/new.png)');await h.put(h.at('s2','My A.assets','x.png'),OLD);
 for(const [file,text] of [['s2/Words.md','words'],['s2/My A.md','![x](<My A.assets/x.png>)'],['s3/A.md','![n](A.assets/new.png)']]){await h.md(h.at(file),text);await h.trash(h.at(file));}
 const read=[],readFile=fs.readFile;t.mock.method(fs,'readFile',(file,...rest)=>{if(String(file).includes(path.join('notes-library','deleted')))read.push(file);return readFile(file,...rest);});
 await h.run('move-entry',h.at('s2','A.md'),h.at('s1'));t.mock.restoreAll();
 assert.deepEqual([asked,read.length],[1,2]);assert.equal(await h.exists(h.at('s2','A.assets')),false);assert.deepEqual(await h.shown(h.at('s1','A.md')),newer);
});
const step=(h,which)=>h.run('file-history',which);
const acts={move:(h,file)=>h.run('move-entry',file,h.at('s1')),rename:(h,file)=>h.run('rename-entry',file,'Later.md'),'folder renamed':async(h,file)=>path.join(await h.run('rename-entry',h.at('s2'),'s4'),'A.md'),'folder moved':async(h,file)=>path.join(await h.run('move-entry',h.at('s2'),h.at('s1')),'A.md')};
test('Undo and Redo leave exactly what was there, and the deleted note can be restored after each',async t=>{
 for(const [what,act] of Object.entries(acts))for(const steps of [[],['undo'],['undo','redo'],['undo','redo','undo']]){
  const h=await room(t,true),{file,id}=await h.both(),states=[await h.names()],to=await act(h,file);states.push(await h.names());
  for(const which of steps){await step(h,which);assert.deepEqual(await h.names(),states[which==='undo'?0:1],what+' '+steps);}
  const undone=steps.at(-1)==='undo',now=undone?file:to;assert.deepEqual(await h.shown(now),newer,what+' '+steps);
  if(undone){await h.run('rename-entry',file,'Later.md');await h.store.restoreDeleted(id);assert.deepEqual(await h.shown(h.at('s2','Later.md')),newer);}else await h.store.restoreDeleted(id);
  assert.deepEqual(await h.shown(file),older,what+' '+steps);if(!undone)assert.deepEqual(await h.shown(to),newer,what+' '+steps);
 }
});
test('a picture added after the move comes back with Undo into the folder that stayed',async t=>{
 for(const act of ['move','rename']){
  const h=await room(t,true),{file,id}=await h.both(),before=await h.names(),to=await acts[act](h,file),folder=to.replace(/md$/,'assets');
  await h.put(path.join(folder,'more.png'),'one more');await fs.appendFile(to,'\n![q]('+path.basename(folder)+'/more.png)\n');const moved=await h.names();
  await step(h,'undo');assert.deepEqual(await h.shown(file),[...newer,'one more'],act);assert.deepEqual(await h.names(),[...before,'s2/A.assets/more.png'].sort(),act);
  await step(h,'redo');assert.deepEqual(await h.shown(to),[...newer,'one more'],act);assert.deepEqual((await h.names()).filter(name=>name!=='s2/A.assets/more.png'),moved,act);
  await h.store.restoreDeleted(id);assert.deepEqual(await h.shown(file),older,act);
  // One that was changed at the new place is another picture now: neither takes the place of the other.
  const b=await room(t),both=await b.both(),there=await acts[act](b,both.file),changed=path.join(path.dirname(there),path.basename(there,'.md')+'.assets','new.png');await fs.writeFile(changed,'drawn on');
  await step(b,'undo');const back=both.file;assert.deepEqual(await b.shown(back),['drawn on'],act);assert.equal(await fs.readFile(b.at('s2','A.assets','new.png'),'utf8'),NEW.toString());assert.equal(await fs.readFile(b.at('s2','A.assets','old.png'),'utf8'),OLD.toString());
 }
});
test('Restore, and Restore To, bring the pictures also after a restart, wherever the newer note went',async t=>{
 for(const early of [true,false])for(const [what,act] of Object.entries(acts))for(const to of [null,'s3/A.md','s3/Other name.md','s1/Older.md','s2/Older.md']){
  const h=await room(t,early),{file,id}=await h.both(),moved=await act(h,file),store=new NotesStore(h.store.root,h.store.recoveryRoot,()=>h.notes);
  const target=to?h.at(to):file;assert.equal(await store.restoreDeleted(id,to?target:undefined),target);
  assert.deepEqual(await h.shown(target),older,what+' '+to);assert.deepEqual(await h.shown(moved),newer,what+' '+to);assert.equal(await fs.readFile(target,'utf8'),'Older\n\n![p](A.assets/old.png)\n');
 }
});
test('the pictures of a deleted note are followed through more than one move of the folder around it',async t=>{
 const h=await room(t,true),{file,id}=await h.both();
 await h.run('rename-entry',h.at('s2'),'s4');await h.run('move-entry',h.at('s4'),h.at('s1'));
 // From there the newer note goes on alone, and then the folder once more.
 const alone=await h.run('move-entry',h.at('s1','s4','A.md'),h.notes);await h.run('rename-entry',h.at('s1'),'Year');assert.deepEqual(await h.shown(alone),newer);
 assert.equal(await h.store.restoreDeleted(id),file);assert.deepEqual(await h.shown(file),older);assert.deepEqual(await fs.readdir(h.at('s2','A.assets')),['old.png']);
 // Without a newer note too, and with a way back there is nothing left to follow.
 const b=await room(t,true);await b.put(b.at('s2','A.assets','old.png'),OLD);await b.md(b.at('s2','A.md'),'![p](A.assets/old.png)');const gone=await b.trash(b.at('s2','A.md'));
 await b.run('rename-entry',b.at('s2'),'s4');assert.equal((await b.store.readIndex()).deleted[0].beside,b.at('s4','A.md'));await step(b,'undo');assert.equal('beside' in (await b.store.readIndex()).deleted[0],false);
 await step(b,'redo');await b.store.restoreDeleted(gone);assert.deepEqual(await b.shown(b.at('s2','A.md')),older);
});
test('a note restored beside the newer one keeps its pictures when that one is moved or renamed',async t=>{
 for(const act of ['move','rename']){
  const h=await room(t),{file,id}=await h.both(),beside=h.at('s2','Older.md');await h.store.restoreDeleted(id,beside);const before=await h.names(),to=await acts[act](h,file),after=await h.names();
  assert.deepEqual([await h.shown(beside),await h.shown(to)],[older,newer],act);
  await step(h,'undo');assert.deepEqual(await h.names(),before,act);await step(h,'redo');assert.deepEqual(await h.names(),after,act);assert.deepEqual([await h.shown(beside),await h.shown(to)],[older,newer],act);
 }
});
test('a restored note never takes or replaces a different picture of the same name',async t=>{
 const h=await room(t),{file,id}=await h.both();await h.run('rename-entry',h.at('s2'),'s4');await h.put(h.at('s2','A.assets','old.png'),'something else');
 assert.equal(await h.store.restoreDeleted(id),file);assert.deepEqual(await h.shown(file),older);assert.equal(await fs.readFile(file,'utf8'),'Older\n\n![p](A%202.assets/old.png)\n');
 assert.equal(await fs.readFile(h.at('s2','A.assets','old.png'),'utf8'),'something else');assert.deepEqual(await fs.readdir(h.at('s2','A 2.assets')),['old.png']);assert.deepEqual(await h.store.deleted(),[]);
});
test('the pictures come back when their folder was deleted, or something else took it away',async t=>{
 const ways={
  'the folder around it deleted':async h=>{await h.run('trash-entry',h.at('s2'));},
  'and cleared':async h=>{const id=await h.trash(h.at('s2'));await h.store.clearDeleted(id);},
  'renamed, then deleted':async h=>{await h.run('rename-entry',h.at('s2'),'s4');await h.run('trash-entry',h.at('s4'));},
  'the pictures folder deleted in the file manager':async h=>{await fs.rm(h.at('s2','A.assets'),{recursive:true});},
  'one picture of it':async h=>{await fs.unlink(h.at('s2','A.assets','old.png'));}};
 for(const [what,act] of Object.entries(ways))for(const to of [null,'s3/B.md','s2/Older.md']){
  const h=await room(t),{file,id}=await h.both();if(what.startsWith('the pictures')||what.startsWith('one'))await h.run('trash-entry',file);await act(h);
  const target=to?h.at(to):file;await h.store.restoreDeleted(id,to?target:undefined);assert.deepEqual(await h.shown(target),older,what+' '+to);
  assert.equal(await h.exists(h.kept(id)),false,what);await h.store.clearDeleted();assert.deepEqual(await fs.readdir(path.join(h.store.root,'deleted')),[],what);assert.deepEqual(await h.shown(target),older,what);
 }
});
test('pictures are kept with a deleted note only while it is in Recently Deleted, all of them or none',async t=>{
 const h=await room(t),left=()=>fs.readdir(path.join(h.store.root,'deleted')),file=h.at('s2','A.md'),text='![p](A.assets/old.png) <img src="Shared.assets/deep/n.png"> ![web](https://example.com/x.png) ![dead](A.assets/none.png)';
 const write=async()=>{await h.put(h.at('s2','A.assets','old.png'),OLD);await h.put(h.at('s2','A.assets','other.png'),'not shown');await h.put(h.at('s2','Shared.assets','deep','n.png'),NEW);await h.md(file,text);};
 await write();const id=await h.trash(file);assert.deepEqual((await fs.readdir(h.kept(id),{recursive:true})).map(name=>name.replaceAll('\\','/')).sort(),['A.assets','A.assets/old.png','Shared.assets','Shared.assets/deep','Shared.assets/deep/n.png']);
 await h.store.clearDeleted(id);assert.deepEqual(await left(),[]);
 // Undo of Move to Trash brings back what is missing. Where a picture was changed since, it stays as it is now, and the note shows its own.
 await write();await h.run('trash-entry',file);await fs.rm(h.at('s2','Shared.assets'),{recursive:true});await step(h,'undo');assert.equal(await fs.readFile(h.at('s2','Shared.assets','deep','n.png'),'utf8'),NEW.toString());assert.deepEqual(await left(),[]);
 const changed=await h.trash(file);await fs.writeFile(h.at('s2','A.assets','old.png'),'drawn on');await step(h,'undo');assert.equal(await h.exists(h.kept(changed)),false);assert.equal(await fs.readFile(file,'utf8'),text.replace('A.assets/old','A%202.assets/old').replace('A.assets/none','A%202.assets/none'));
 assert.equal(await fs.readFile(h.at('s2','A 2.assets','old.png'),'utf8'),OLD.toString());assert.equal(await fs.readFile(h.at('s2','A.assets','old.png'),'utf8'),'drawn on');assert.deepEqual(await left(),[]);await write();
 // The Recycle Bin refuses the file: nothing of it is kept.
 const bin=h.shell.trashItem;h.shell.trashItem=async()=>{throw Error('refused');};await assert.rejects(h.run('trash-entry',file),/refused/);h.shell.trashItem=bin;assert.deepEqual(await left(),[]);assert.ok(await h.exists(file));
 // A picture that cannot be copied stops the delete and says so: the file is still there, and no half of the pictures is kept.
 const copyFile=fs.copyFile;t.mock.method(fs,'copyFile',(from,...rest)=>path.basename(from)==='n.png'?Promise.reject(Object.assign(Error('no space left'),{code:'ENOSPC'})):copyFile(from,...rest));
 await assert.rejects(h.run('trash-entry',file),/pictures and files of "A\.md" could not be kept with it, so it was not deleted: no space left/);t.mock.restoreAll();assert.deepEqual(await left(),[]);assert.equal(await fs.readFile(file,'utf8'),text);assert.deepEqual(await h.store.deleted(),[]);
});
test('a picture changed after the delete stops neither Undo nor Restore, and neither picture is lost',async t=>{
 const links=['![m](Plan.assets/map.png)','<img src="Plan.assets/map.png" width="80">','[m]: <Plan.assets/map.png>\n\n![m]'];
 for(const link of links)for(const way of ['undo','restore','Plan 2.md','sub/Plan.md']){
  const h=await room(t),what=link+' '+way,plan=h.at('Plan.md'),other=h.at('Other.md'),map=h.at('Plan.assets','map.png');await h.put(map,'first');await h.put(h.at('Plan.assets','same.png'),'same');
  const text=link+' ![s](Plan.assets/same.png)\n';await h.md(plan,text);await h.md(other,'![m](Plan.assets/map.png)');const id=await h.trash(plan);await fs.writeFile(map,'edited');
  if(way==='undo')await step(h,'undo');else await h.store.restoreDeleted(id,way==='restore'?undefined:h.at(way));
  const back=['undo','restore'].includes(way)?plan:h.at(way);assert.deepEqual(await h.shown(back),['first','same'],what);assert.deepEqual(await h.shown(other),['edited'],what);assert.equal(await fs.readFile(map,'utf8'),'edited',what);
  if(way==='sub/Plan.md')assert.equal(await fs.readFile(back,'utf8'),text);
  assert.deepEqual(await fs.readdir(path.join(h.store.root,'deleted')),[],what);assert.equal((await h.open(back)).text,await fs.readFile(back,'utf8'),what);
  if(way!=='undo')continue;
  // Redo and Undo go on, and make no further folder.
  const names=await h.names(),now=await fs.readFile(plan,'utf8');for(let i=0;i<2;i++){await step(h,'redo');assert.equal(await h.exists(plan),false,what);await step(h,'undo');assert.deepEqual(await h.names(),names,what);assert.equal(await fs.readFile(plan,'utf8'),now);}
 }
});

test('a restored note keeps its date when its links changed, and a file with the name of its pictures folder is no obstacle',async t=>{
 const then=new Date('2020-05-04T10:00:00Z');
 for(const way of ['undo','restore'])for(const change of ['edited','file']){
  const h=await room(t),what=way+' '+change,plan=h.at('Plan.md'),folder=h.at('Plan.assets'),map=path.join(folder,'map.png');
  await h.put(map,'first');await h.md(plan,'![m](Plan.assets/map.png)\n');await fs.utimes(plan,then,then);const id=await h.trash(plan);
  if(change==='edited')await fs.writeFile(map,'edited');else{await fs.rm(folder,{recursive:true});await fs.writeFile(folder,'a file');}
  if(way==='undo')await step(h,'undo');else await h.store.restoreDeleted(id);
  assert.deepEqual(await h.shown(plan),['first'],what);assert.equal(await fs.readFile(change==='edited'?map:folder,'utf8'),change==='edited'?'edited':'a file',what);
  assert.equal((await fs.stat(plan)).mtime.getUTCFullYear(),2020,what);
 }
});
