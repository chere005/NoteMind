'use strict';
// A draft two windows had open, drafts saved over a file by older versions, and what the page writer and the footnotes do with a
// line break or the caret's own place.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {NotesStore}=require('../src/main/notes-store.cjs'),D=require('../src/document/document-renderer.cjs');
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
async function windows(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nm-two-windows-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const at=name=>new NotesStore(path.join(root,'library'),path.join(root,name));
 return {root,first:at('first'),second:at('second'),again:at};
}
const texts=async session=>(await session).tabs.map(tab=>tab.text.trim()).sort(),listed=async store=>(await store.list()).filter(r=>!r.path&&!r.savedOver).map(r=>r.id);

test('both texts of a draft that was open in two windows come back, also after another start',async t=>{
 const {first,second,again}=await windows(t),doc={path:null,meta:{tags:['work']},assets:{},dirty:true};
 const {id}=await first.draft({...doc,text:'Plan\n\nonly here'});await first.session({tabs:[{id,visual:true,scroll:3}],active:id});
 await second.draft({...doc,id,text:'Plan\n\nonly there'});await second.session({tabs:[{id}],active:id});
 let store=again('first'),found=await store.recover();assert.deepEqual(await texts(Promise.resolve(found)),['Plan\n\nonly here','Plan\n\nonly there']);
 const mine=found.tabs.find(tab=>/only here/.test(tab.text));assert.notEqual(mine.id,id);assert.equal(mine.dirty,true);assert.equal(mine.path,null);assert.equal(found.active,mine.id,'the window shows the text it had');assert.equal(mine.scroll,3);
 assert.deepEqual((await store.readIndex()).records[mine.id].meta.tags,['work']);
 // The window died before it wrote its new list of tabs: nothing is made twice, and nothing is lost.
 store=again('first');found=await store.recover();assert.deepEqual(await texts(Promise.resolve(found)),['Plan\n\nonly there']);assert.deepEqual((await listed(store)).sort(),[id,mine.id].sort());
 assert.match((await store.loadDraft(mine.id)).text,/only here/);
 // As usual it writes both, and the next start finds them.
 for(const tab of [mine,...found.tabs])await store.draft({...tab,dirty:true});await store.session({tabs:[{id:mine.id},{id}],active:mine.id});
 assert.deepEqual(await texts(again('first').recover()),['Plan\n\nonly here','Plan\n\nonly there']);
 assert.match((await again('second').loadDraft(id)).text,/only there/);
});
test('a draft that only went on in the other window is not doubled; one with a picture of its own is',async t=>{
 const {first,second,again}=await windows(t),doc={path:null,meta:{},assets:{},dirty:true};
 const {id}=await first.draft({...doc,text:'Plan'});await first.session({tabs:[{id}]});await second.draft({...doc,id,text:'Plan\n\nand more'});
 assert.deepEqual(await texts(again('first').recover()),['Plan\n\nand more']);
 const other=await first.draft({...doc,text:'![p](assets/p.png)',assets:{'assets/p.png':PNG}});await first.session({tabs:[{id:other.id}]});
 await second.draft({...doc,id:other.id,text:'![p](assets/p.png) and words'});
 const found=await again('first').recover();assert.equal(found.tabs.length,2);assert.deepEqual(found.tabs.map(tab=>Object.keys(tab.assets||{}).length).sort(),[0,1]);
 // A saved file has one recovery copy per window as before.
 const file=path.join(path.dirname(first.root),'Saved.md');await fs.writeFile(file,'a');await first.draft({id:'saved',path:file,text:'here',meta:{},assets:{},dirty:true});await first.session({tabs:[{id:'saved',path:file}]});
 await second.draft({id:'saved',path:file,text:'there',meta:{},assets:{},dirty:true});assert.deepEqual(await texts(again('first').recover()),['here']);
});
test('drafts an older version saved over a file are marked once, and later ones are left alone',async t=>{
 const {root,first}=await windows(t),file=path.join(root,'Plan.md'),draft=async(text,extra)=>(await first.draft({path:null,text,meta:{},assets:{},dirty:true,...extra})).id;
 await fs.writeFile(file,'x');await first.register({path:file,text:'# Plan\n\nwords',meta:{},assets:{}});
 const same=await draft('# Plan\n\nwords'),differs=await draft('# Plan\n\nother words'),open=await draft('# Plan\n\nwords'),blank=await draft('');await first.session({tabs:[{id:open}]});
 assert.deepEqual((await listed(first)).sort(),[same,differs,open,blank].sort());
 assert.equal(await first.markSavedOver(),1);assert.deepEqual((await listed(first)).sort(),[differs,open,blank].sort());
 assert.equal((await first.readIndex()).records[same].savedOver,file);assert.match((await first.loadDraft(same)).text,/words/,'it is only not listed');
 const later=await draft('# Plan\n\nwords');assert.equal(await first.markSavedOver(),0);assert.ok((await listed(first)).includes(later),'a copy made since then is a draft');
});

test('a footnote that holds only a line break is drawn and written back',()=>{
 for(const text of ['One ^[<br>] two','^[<br>]','One ^[<br><br>] two\n\n> ^[<br>]'])for(const options of [{},{markdownMode:true}])assert.doesNotThrow(()=>D.render(text,{}, {},undefined,undefined,options),text);
 assert.equal(D.toMarkdown(D.render('One ^[<br>] two',{},{})).trim(),'One ^[<br>] two');
});
test('the caret\'s own place after a shortcut does not split what stands around it',()=>{
 const hold='<span data-editor-control="caret">\u200b</span>';
 for(const [tag,sign] of [['code','`'],['strong','**'],['em','*'],['mark','==']]){
  const page=held=>D.toMarkdown('<p>a <'+tag+'>git</'+tag+'>'+held+'<'+tag+'>x</'+tag+'> b</p>').trim();
  assert.equal(page(hold),page(''));assert.equal(page(hold),'a '+sign+'gitx'+sign+' b');
 }
 assert.equal(D.toMarkdown('<p><code>git</code>'+hold+'</p>').trim(),'`git`');
});
