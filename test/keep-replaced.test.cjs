'use strict';
// A tab was closed while its file did not have all of it: the rest is only in its recovery copy. Every way to put something else in the place of that file
// keeps it, in the history of the note or as an unsaved Notepad.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs'),kinds=require('./helpers/keep-kinds.cjs');
const inline=async(store,doc)=>({...doc,assets:Object.fromEntries(await Promise.all(Object.entries(doc.assets||{}).map(async([name,data])=>[name,typeof data==='string'?data:(await store.assetBytes(data)).toString('base64')])))});
// What the library has of `want`: for each version and unsaved Notepad that has its text, what it lacks.
async function kept(store,want){
 const {records}=await store.readIndex(),found=[];
 for(const record of Object.values(records)){
  if(record.deleted&&record.deleted!==true&&!record.versions?.length)continue;
  for(const version of record.versions||[]){const got=kinds.inventory(await inline(store,await store.versionDoc(record.id,version.id)));if(got.text===want.text)found.push({at:'version '+version.label,lost:kinds.lostFrom(want,got)});}
  if(!record.path&&!record.deleted){const got=kinds.inventory(await inline(store,await store.loadDraft(record.id)));if(got.text===want.text)found.push({at:'draft '+record.title,lost:kinds.lostFrom(want,got)});}
 }
 return found;
}
// `file` as it was saved, and the closed tab's recovery copy with every kind of content.
async function closed(h,file){
 let doc;const md=!/\.nm$/.test(file);if(md){await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,'Start\n\nEnd\n');doc=await h.open(file);}else doc=await h.note(file,'Start');
 const {id:_id,path:_path,...held}=await kinds.sample('held');delete held.meta.frontMatter;
 const draft=await h.store.draft({...doc,...held,mode:doc.mode,dirty:true});await h.store.session({tabs:[],active:null});if(!md)await h.close(file);
 return kinds.inventory(await inline(h.store,await h.store.loadDraft(draft.id)));
}
const isKept=async(h,want,what)=>{assert.ok(want.text&&want['drawing strokes']&&want['PDF marks']);const found=await kept(h.store,want);assert.ok(found.some(item=>!item.lost.length),what+': '+JSON.stringify(found));};

for(const name of ['Over.md','Over.txt','Over.nm'])for(const fresh of [false,true])test('Save As over '+name+(fresh?' after a restart':'')+' keeps what its closed tab had',async t=>{
 const h=await library(t),file=path.join(h.notes,name),want=await closed(h,file);if(fresh){h.store.written.clear();h.store.inHistory.clear();}
 const other=await h.store.draft({path:null,text:'Replacement words\n',assets:{},meta:{},dirty:true});h.dialog.picked=file;h.answers.push(0,0);
 await h.save({...other},true);if(!/nm$/.test(name))assert.match(await fs.readFile(file,'utf8'),/Replacement/);await isKept(h,want,name);
});

test('the same in the scope of a window\'s save, where pictures are descriptors of the window',async t=>{
 const h=await library(t),file=path.join(h.notes,'Over.md'),want=await closed(h,file),codec=require('../src/archive/archive-codec.cjs'),other=await h.store.draft({path:null,text:'Replacement words\n',assets:{},meta:{},dirty:true});h.dialog.picked=file;
 const lease=await codec.preflightRawAssets([],{owner:require('node:crypto').randomUUID()});try{await lease.run(()=>h.save(other,true));}finally{await lease.release();}await isKept(h,want,'in a save of the app');
});
test('a copy that cannot be read is not written over',async t=>{
 const h=await library(t),file=path.join(h.notes,'Over.md');await closed(h,file);const {id}=await h.store.at(file),copy=path.join(h.store.recoveryRoot,id+'.wm');await fs.writeFile(copy,'damaged');h.store.written.clear();
 const other=await h.store.draft({path:null,text:'Replacement words\n',assets:{},meta:{},dirty:true});h.dialog.picked=file;await h.save(other,true);assert.match((await h.store.loadDraft(id)).text,/Replacement/);
 const texts=await Promise.all((await fs.readdir(h.store.recoveryRoot)).filter(name=>name.endsWith('.wm')).map(name=>fs.readFile(path.join(h.store.recoveryRoot,name),'utf8')));assert.ok(texts.includes('damaged'));
});
for(const way of ['rename','duplicate','restore','deleted and made again','exported over'])test('a file that takes the place of the one a closed tab had: '+way,async t=>{
 const h=await library(t),file=path.join(h.notes,'Over.md'),second=path.join(h.notes,'Second.md');await fs.writeFile(second,'Second words\n');await h.open(second);let item=null;
 if(way==='restore'){await fs.writeFile(file,'First of that name\n');await h.open(file);await h.trashNotepad(file);item=(await h.store.deleted()).find(entry=>entry.path===file);assert.ok(item);}
 const want=await closed(h,file);
 if(way==='exported over')await fs.writeFile(file,'Exported words\n');else await fs.rm(file);
 if(way==='rename'){await h.store.rename(second,file,{move:()=>fs.rename(second,file)});}
 if(way==='duplicate'){await h.fileActions.duplicate(second,file);}
 if(way==='restore')await h.store.restoreDeleted(item.id);
 if(way==='deleted and made again')await fs.writeFile(file,'New words\n');
 h.answers.push('Reload from Disk');const doc=await h.open(file);h.last=doc;
 if(doc.dirty){const got=kinds.lostFrom(want,kinds.inventory(await inline(h.store,doc)));assert.deepEqual(got,[],way+': the tab has it');return;}
 await h.store.draft({...doc,dirty:false});await h.store.pruneStale();await isKept(h,want,way);
});
