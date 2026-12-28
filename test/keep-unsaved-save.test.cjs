'use strict';
// Saving while NoteMind's own folder cannot be written: the file is on a disk with room and gets its text, and nothing is replaced whose only other copy would have been there.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {setup,fullNote,tree,sha,b64,PNG}=require('./helpers/main-save.cjs');
const files=require('../src/archive/markdown-files.cjs'),keep=require('../src/archive/keep-check.cjs');
const full=()=>Object.assign(Error('ENOSPC: no space left on device, write'),{code:'ENOSPC'});
// What NoteMind keeps for itself cannot be written: recovery copies, versions, receipts. The working copies of .nm files are in a folder that cannot be written either.
function fill(h,t){
 const was={};for(const name of ['register','draft','version','versionFromFile','recordCommitIntent','takeName'])if(h.store[name]){was[name]=h.store[name];h.store[name]=async()=>{throw full();};}
 const sessions=h.nmFiles.sessions(),save=sessions.save;sessions.save=async()=>{throw full();};const root=sessions.workRoot;sessions.workRoot=path.join(h.root,'full');fs.writeFileSync(sessions.workRoot,'');
 const empty=()=>{for(const name in was)delete h.store[name];delete sessions.save;sessions.workRoot=root;fs.rmSync(path.join(h.root,'full'),{force:true});};t.after(empty);return empty;
}
const WHY=/The disk with NoteMind's own data is full\./;
const typed=(doc,text)=>({...doc,text,dirty:true,recoveryId:undefined});

test('a .md gets what was typed by autosave, Save and Save As, and the answer says that there is no recovery copy',async t=>{
 const h=await setup(t),file=h.at('N.md');fs.writeFileSync(file,'Start\n\nEnd\n');let doc=await h.openMarkdown(file);fill(h,t);
 doc=await h.saveDocument(typed(doc,'Start\n\nEnd typed\n'),false,true);assert.equal(fs.readFileSync(file,'utf8'),'Start\n\nEnd typed\n');assert.equal(doc.recoverySaved,false);assert.ok(doc.saveWarnings.length);for(const text of doc.saveWarnings)assert.match(text,WHY);
 doc=await h.saveDocument(typed(doc,'Start\n\nEnd typed again\n'),false,false);assert.equal(fs.readFileSync(file,'utf8'),'Start\n\nEnd typed again\n');
 const copy=await h.saveAs(typed(doc,doc.text+'more\n'),h.at('Copy.md'));assert.equal(copy.path,h.at('Copy.md'));assert.equal(fs.readFileSync(copy.path,'utf8'),'Start\n\nEnd typed again\nmore\n');assert.equal(h.asked.length,0);
});
test('text that would be replaced and have no other copy is not: autosave stops, Save asks',async t=>{
 const h=await setup(t),file=h.at('N.md'),before='One\n\nTwo\n\nThree\n';fs.writeFileSync(file,before);let doc=await h.openMarkdown(file);const empty=fill(h,t);h.press='Cancel';
 await assert.rejects(h.saveDocument(typed(doc,'One\n\nThree changed\n'),false,true),/^Error: Not saved: NoteMind cannot keep a copy of what "N\.md" has now\. The disk with NoteMind's own data is full\. Use Save to replace it\.$/);
 assert.equal(fs.readFileSync(file,'utf8'),before);assert.equal(h.asked.length,0,'an autosave never asks');
 assert.equal(await h.saveDocument(typed(doc,'One\n\nThree changed\n'),false,false),null);assert.equal(h.asked.length,1);assert.equal(h.asked[0].buttons[h.asked[0].defaultId],'Cancel');assert.equal(fs.readFileSync(file,'utf8'),before);
 h.press='Replace It';doc=await h.saveDocument(typed(doc,'One\n\nThree changed\n'),false,false);assert.equal(fs.readFileSync(file,'utf8'),'One\n\nThree changed\n');
 doc=await h.saveDocument(typed(doc,'One\n'),false,true);assert.equal(fs.readFileSync(file,'utf8'),'One\n','what this window wrote itself it may replace');assert.equal(h.asked.length,2);
 empty();doc=await h.saveDocument(typed(doc,'Two\n'),false,true);assert.deepEqual([...doc.saveWarnings],[]);const versions=await h.store.versions(doc.id);assert.ok(versions.length);
});
test('Save As over a file whose text cannot be kept asks first, also for one this window wrote, and Cancel leaves everything as it was',async t=>{
 const h=await setup(t),one=h.at('One.md'),two=h.at('Two.md');fs.writeFileSync(one,'one\n');fs.writeFileSync(two,'two\n');let doc=await h.openMarkdown(one),other=await h.openMarkdown(two);other=await h.saveDocument({...other,text:'two and more\n',dirty:true},false,true);
 fill(h,t);const before=tree(h.folder);assert.equal(await h.saveAs(typed(doc,'one typed\n'),two),null);assert.equal(h.asked.length,1);assert.match(h.asked[0].message,/cannot keep a copy of what "Two\.md" has now/);assert.deepEqual(tree(h.folder),before);
 const saved=await h.saveAs(typed(doc,'one typed\n'),two,'Replace It');assert.equal(saved.path,two);assert.equal(fs.readFileSync(two,'utf8'),'one typed\n');
});
test('a save that would drop something still stops when the whole of it can be kept nowhere, and says why',async t=>{
 const h=await setup(t),note=await fullNote(),doc=await h.store.draft({id:randomUUID(),path:null,...note.doc,dirty:true});fill(h,t);
 await assert.rejects(h.saveAs(doc,h.at('Out.md'),'Save as Markdown'),error=>WHY.test(error.message)&&/Save it as \.nm\./.test(error.message));assert.deepEqual(tree(h.folder),{});
});
test('a .nm is saved, by Save As and over itself, with everything in it: its working copy is made beside the file and leaves nothing behind',async t=>{
 const h=await setup(t),note=await fullNote(),before=note.doc.assets,doc=await h.store.draft({id:randomUUID(),path:null,...note.doc,dirty:true}),empty=fill(h,t);
 let saved=await h.saveAs({...doc,recoveryId:undefined},h.at('Out.nm'));assert.equal(saved.path,h.at('Out.nm'));assert.deepEqual(fs.readdirSync(h.folder),['Out.nm']);for(const text of saved.saveWarnings)assert.match(text,WHY);
 saved=await h.saveDocument(typed(saved,saved.text+'\nLast words.\n'),false,true);saved=await h.saveDocument(typed(saved,saved.text+'\nAnd more.\n'),false,false);assert.deepEqual(fs.readdirSync(h.folder),['Out.nm']);
 empty();const kept=await h.reread(h.at('Out.nm'));assert.match(kept.text,/Last words\.[^]*And more\./);const graphics=require('../src/shared/graphics-pane.js'),strokes=data=>graphics.decode(Buffer.from(data,'base64')).strokes;
 for(const [name,data] of Object.entries(before))if(/\.json$/.test(name)){const at=/pdf-ink/.test(name)?Object.values(kept.meta.attachments['assets/report.pdf'].reference.pages).map(page=>page.asset):[name];assert.ok(at.some(key=>JSON.stringify(strokes(kept.assets[key]))===JSON.stringify(strokes(data))),name);}else assert.equal(kept.assets[name],data,name);
 saved=await h.saveDocument({...saved,text:saved.text+'\nWith room.\n',dirty:true},false,false);assert.deepEqual([...saved.saveWarnings],[]);assert.match((await h.reread(h.at('Out.nm'))).text,/With room/);
});
test('a .nm that another program changed is not written over from beside it',async t=>{
 const h=await setup(t),doc=await h.write('N.nm',{text:'Start\n'}),other=await h.write('Other.nm',{text:'Another\n'});await h.nmFiles.sessions().get(h.at('Other.nm')).close();fill(h,t);
 fs.copyFileSync(h.at('Other.nm'),h.at('N.nm'));const bytes=fs.readFileSync(h.at('N.nm'));await assert.rejects(h.saveDocument(typed(doc,'Start typed\n'),false,false),/changed outside this window/);assert.deepEqual(fs.readFileSync(h.at('N.nm')),bytes);assert.deepEqual(fs.readdirSync(h.folder).sort(),['N.nm','Other.nm']);assert.ok(other);
});
test('an error of another kind is still an error',async t=>{
 const h=await setup(t),file=h.at('N.md');fs.writeFileSync(file,'Start\n');const doc=await h.openMarkdown(file);h.store.recordCommitIntent=async()=>{throw Error('The recovery draft changed before its file could be committed.');};
 await assert.rejects(h.saveDocument(typed(doc,'Start typed\n'),false,true),/recovery draft changed/);assert.equal(fs.readFileSync(file,'utf8'),'Start\n');
});

// Another program deletes what a .md links to.
async function linked(t){const h=await setup(t),file=h.at('N.md');fs.mkdirSync(h.at('pics','in'),{recursive:true});for(const name of ['a.png','in/a.png'])fs.writeFileSync(h.at('pics',name),PNG);const text='![a](pics/a.png) ![b](pics/in/a.png)\n';fs.writeFileSync(file,text);return {h,file,text,doc:await h.openMarkdown(file)};}
test('which linked pictures are gone is known without saving, and an autosave says it every time',async t=>{
 const {h,file,text,doc}=await linked(t),ask=(names=Object.keys(doc.assets),now=text)=>files.missingLinks({file,text:now,names});assert.deepEqual(await ask(),[]);
 fs.rmSync(h.at('pics','in'),{recursive:true});assert.deepEqual(await ask(),['pics/in/a.png']);assert.deepEqual(await ask(undefined,'![a](pics/a.png)\n'),[],'nothing links to it any more');assert.deepEqual(await ask(['pics/never.png'],'![n](pics/never.png)\n'),[],'it never was there');
 let now=doc;for(const word of ['one','two']){now=await h.saveDocument({...now,text:text+word+'\n',dirty:true},false,true);assert.deepEqual([...now.missingLinks],['pics/in/a.png']);assert.deepEqual([...now.saveWarnings],[]);}
 fs.rmSync(file);assert.equal(await ask(),null,'the .md itself is away: not known');assert.equal(await files.missingLinks({file:path.sep==='\\'?'\\\\server\\share\\N.md':'/net/server/N.md',text,names:['a.png']}),null);
});
test('300 linked pictures are looked at once each, and none is read',async t=>{
 const h=await setup(t),file=h.at('N.md'),names=Array.from({length:300},(_,at)=>'pics/'+at+'.png');fs.mkdirSync(h.at('pics'));for(const name of names)fs.writeFileSync(h.at(name),PNG);const text=names.map(name=>'![p]('+name+')').join('\n');fs.writeFileSync(file,text);await h.openMarkdown(file);fs.rmSync(h.at('pics','7.png'));
 const fsp=require('node:fs/promises'),looked=[],{stat}=fsp,read=t.mock.method(fsp,'readFile'),opened=t.mock.method(fsp,'open');fsp.stat=(at,...rest)=>{looked.push(at);return stat(at,...rest);};
 try{assert.deepEqual(await files.missingLinks({file,text,names}),['pics/7.png']);}finally{fsp.stat=stat;}
 assert.equal(looked.length,301);assert.equal(read.mock.callCount()+opened.mock.callCount(),0);
});
test('Put Back writes the same bytes to their place, folders too, and never over a file that is there by then or outside the folder',async t=>{
 const {h,file,doc}=await linked(t),put=names=>h.saveDocument({path:file,text:'',meta:{},assets:doc.assets,putBack:names},false),plain=value=>JSON.parse(JSON.stringify(value));fs.rmSync(h.at('pics'),{recursive:true});
 assert.deepEqual(plain(await put(['pics/in/a.png'])),{back:['pics/in/a.png'],failed:[]});assert.deepEqual(fs.readFileSync(h.at('pics','in','a.png')),PNG);assert.equal(fs.existsSync(h.at('pics','a.png')),false,'only what was asked');
 fs.writeFileSync(h.at('pics','a.png'),'another');assert.deepEqual(plain(await put(['pics/a.png','pics/in/a.png'])),{back:['pics/in/a.png'],failed:[{name:'pics/a.png',reason:'Another file is there now.'}]});assert.equal(fs.readFileSync(h.at('pics','a.png'),'utf8'),'another');
 const before=tree(h.root),out=await h.saveDocument({path:file,text:'',meta:{},assets:{'../data/x.png':b64(PNG),'/x.png':b64(PNG)},putBack:['../data/x.png','/x.png']},false);assert.equal(out.back.length,0);assert.equal(out.failed.length,2);assert.deepEqual(tree(h.root),before);
 if(process.platform!=='win32'){fs.rmSync(h.at('pics'),{recursive:true});fs.symlinkSync(h.home,h.at('pics'));const away=await put(['pics/a.png']);assert.equal(away.failed.length,1);assert.equal(fs.existsSync(path.join(h.home,'a.png')),false);}
});
test('files of one name are told apart by their links, one of a name of its own is not',async t=>{
 const h=await setup(t),file=h.at('N.md');fs.writeFileSync(file,'[a](one/no.csv) [b](two/no.csv) [c](no.csv) [d](sub/only.csv)\n');const left=[];await files.withLinkedFiles({text:fs.readFileSync(file,'utf8'),assets:{},meta:{}},h.folder,{left});
 assert.deepEqual(files.leftText(left).split('\n'),['• "one/no.csv" was not found','• "two/no.csv" was not found','• "no.csv" was not found','• "only.csv" was not found']);
});
test('a file that cannot hold what is in the tab names each thing, up to ten',()=>{
 const lost=n=>Array.from({length:n},(_,at)=>({text:'Thing '+(at+1)}));assert.equal(keep.refusal(lost(1),'/x/A.md'),'Not saved: "A.md" cannot keep everything. Thing 1. Use Save As: a .nm keeps it all.');
 assert.equal(keep.refusal(lost(3),'/x/A.md'),'Not saved: "A.md" cannot keep everything. Thing 1; Thing 2; Thing 3. Use Save As: a .nm keeps it all.');assert.match(keep.refusal(lost(12),'/x/A.md'),/Thing 10; and 2 more\. Use/);
});
test('the hash of what is replaced decides, not its length',async t=>{
 const h=await setup(t),file=h.at('N.txt');fs.writeFileSync(file,'aaaa');const doc=await h.store.register({path:file,text:'aaaa',assets:{},meta:{}});fill(h,t);await assert.rejects(h.saveDocument({...typed(doc,'aaba'),path:file,revision:sha('aaaa')},false,true),/cannot keep a copy/);assert.equal(fs.readFileSync(file,'utf8'),'aaaa');
});
