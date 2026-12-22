'use strict';
// A letter beside bold or italic text can be saved as its number (`**Total:**&#52;2`). Titles, previews and every search show and find the letter.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{randomUUID}=require('node:crypto');
const M=require('../src/document/document-renderer.cjs'),title=require('../src/renderer/notes-title.js'),{NotesStore,titleOf}=require('../src/main/notes-store.cjs'),project=require('../src/archive/nm-project.cjs');
const folder=t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-number-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;};
const saved=M.toMarkdown('<p><strong>注意：</strong>これは大事です</p><p>the bud<em>(get)</em>ary plan</p>');

test('the text used here does hold number codes',()=>assert.match(saved,/&#12371;れは/));
test('a title shows the letter, and an escaped code as it was typed',()=>{
 for(const [text,wanted] of [[saved,'注意：これは大事です'],['**Total:**&#52;2 euro','Total:42 euro'],['# **a.**&#x62;c','a.bc'],['**x.**&#128512;','x.😀'],['a &#0; &#xd800; &#9999999; &# &#x; b','a &#0; &#xd800; &#9999999; &# &#x; b']]){
  assert.equal(title.automaticTitleInfo(text).title,wanted);assert.equal(titleOf(text),wanted);
 }
 assert.equal(title.automaticTitleInfo('typed \\&#35; here').title,'typed &#35; here');assert.equal(titleOf('typed \\&#35; here'),'typed \\&#35; here');
});
test('the library finds the word and shows it',async t=>{
 const store=new NotesStore(path.join(folder(t),'library'));
 await store.register({text:saved,assets:{},meta:{}});await store.register({text:'typed \\&#35; here',assets:{},meta:{}});
 for(const query of ['これは','ary plan']){const found=await store.list({query});assert.equal(found.length,1,query);assert.ok(found[0].excerpt.includes(query),found[0].excerpt);assert.doesNotMatch(found[0].excerpt,/&#/);}
 for(const query of ['&#35;','typed'])assert.equal((await store.list({query})).length,1,query);
 assert.equal((await store.list({query:'12371'})).length,1,'the text as it is written is still found');
});
test('a project finds the word and shows it in the note list',async t=>{
 const dir=folder(t),id=randomUUID(),local=path.join(dir,'document.md');fs.writeFileSync(local,'Title\n\n'+saved);
 const nothing={notes:new Map(),files:new Map()},held={archive:null,project:{id:randomUUID(),items:[{note:id}]},catalog:nothing,overlay:name=>name==='notes/'+id+'/document.md'?local:null};
 const {rows}=await project.listing(held);assert.equal(rows[0].excerpt,'注意：これは大事です the bud(get)ary plan');
 for(const query of ['これは','ary plan']){const found=await project.search({...held,query});assert.equal(found.length,1,query);assert.ok(found[0].snippet.includes(query));}
});
test('a folder search finds the word in notes and Markdown files, and leaves other text files as they are',async t=>{
 const main=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),start=main.indexOf("ipcMain.handle('search-folder'"),end=main.indexOf('\nconst withSheetForeground',start),dir=folder(t);let handler;
 vm.runInNewContext(main.slice(start,end),{ipcMain:{handle:(_,run)=>{handler=run;}},virtualNote:()=>false,fs:fs.promises,path,Set,require:name=>require(path.join(__dirname,'../src/main',name)),protect:{isAway:()=>false}});
 fs.writeFileSync(path.join(dir,'One.md'),saved);fs.writeFileSync(path.join(dir,'Page.txt'),'&#52;2 euro');
 const found=Array.from(await handler(null,dir,'これは'));assert.equal(found.length,1);assert.match(found[0].excerpt,/これは/);
 assert.equal((await handler(null,dir,'42 euro')).length,0);assert.equal((await handler(null,dir,'&#52;')).length,1);
});
