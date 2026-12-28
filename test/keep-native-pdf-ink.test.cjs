// The ink of a PDF is one database: whatever page changes, every other page is in it after the save, read back from the file.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {b64,HASH,temp,pageSheet,encoded,pdfNote,ysOf,read,entries,manager,inkEntries}=require('./helpers/keep-ink.cjs'),nmdoc=require('../src/archive/nm-document.cjs');
const page=(doc,n,...ys)=>{doc.assets[doc.meta.attachments['assets/r.pdf'].reference.pages[n].asset]=encoded(pageSheet(n,ys));return doc;};
const looseInk=async file=>[...(await entries(file)).keys()].filter(name=>/^assets\/pdf-ink/.test(name));

test('a change on one page keeps the ink of the others, through a text save and more changes',async t=>{
 const root=temp(t),file=path.join(root,'N.nm'),sessions=manager(root),doc=pdfNote({1:[.1],2:[.2],3:[.3,.35]}),save=async()=>{await sessions.save(structuredClone(doc),file,{pack:true});return ysOf(await read(file));};
 assert.deepEqual(await save(),{1:[.1],2:[.2],3:[.3,.35]});
 page(doc,2,.2,.9);assert.deepEqual(await save(),{1:[.1],2:[.2,.9],3:[.3,.35]},'page 2 changed');
 doc.text+='\nmore\n';assert.deepEqual(await save(),{1:[.1],2:[.2,.9],3:[.3,.35]},'only the text changed');
 page(doc,1,.5);page(doc,3,.3);assert.deepEqual(await save(),{1:[.5],2:[.2,.9],3:[.3]});
 page(doc,2);assert.deepEqual(await save(),{1:[.5],2:[],3:[.3]},'a page rubbed out stays empty');
 assert.deepEqual(await looseInk(file),[],'no page is left beside the database');assert.equal((await inkEntries(file)).length,1,'and it is one database throughout');
 await sessions.get(file).close();
});
test('the same for a note opened from its file, saved without a pack in between',async t=>{
 const root=temp(t),file=path.join(root,'N.nm');await nmdoc.write(pdfNote({1:[.1],2:[.2]}),file,{workRoot:path.join(root,'seed')});
 const sessions=manager(root),{doc}=await sessions.openDocument(file);
 page(doc,2,.9);await sessions.save(structuredClone(doc),file);page(doc,1,.1,.15);await sessions.save(structuredClone(doc),file);doc.text+='x\n';await sessions.save(structuredClone(doc),file);
 await sessions.get(file).close();assert.deepEqual(ysOf(await read(file)),{1:[.1,.15],2:[.9]});
 const again=(await sessions.openDocument(file)).doc;page(again,1,.4);await sessions.save(again,file,{pack:true});await sessions.get(file).close();
 assert.deepEqual(ysOf(await read(file)),{1:[.4],2:[.9]});
});
test('a new page, pages in another order and a second PDF leave every page as it was',async t=>{
 const root=temp(t),file=path.join(root,'N.nm'),sessions=manager(root),doc=pdfNote({1:[.1],2:[.2]}),other=pdfNote({1:[.6],4:[.7]},{name:'assets/s.pdf',hash:'b'.repeat(64)});
 await sessions.save(structuredClone(doc),file,{pack:true});
 doc.text=other.text+doc.text;Object.assign(doc.assets,other.assets);doc.meta.attachments={...other.meta.attachments,...doc.meta.attachments};
 const reference=doc.meta.attachments['assets/r.pdf'].reference;doc.assets['assets/pdf-ink-new.json']=encoded(pageSheet(7,[.75]));reference.pages={7:{asset:'assets/pdf-ink-new.json',revision:'n'},2:reference.pages[2],1:reference.pages[1]};
 await sessions.save(structuredClone(doc),file,{pack:true});page(doc,1,.11);await sessions.save(structuredClone(doc),file,{pack:true});
 const back=await read(file);assert.deepEqual(ysOf(back),{1:[.11],2:[.2],7:[.75]});assert.deepEqual(ysOf(back,'assets/s.pdf'),{1:[.6],4:[.7]});
 await sessions.get(file).close();
});
// The app takes no page off this list: a page the person cleared is on it, without strokes. A list that lacks one was made without knowing of it.
test('ink taken off a page is gone; a page the document does not name is not',async t=>{
 const root=temp(t),file=path.join(root,'N.nm'),sessions=manager(root);await nmdoc.write(pdfNote({1:[.1],2:[.2],3:[.3]}),file,{workRoot:path.join(root,'seed')});
 const {doc}=await sessions.openDocument(file),reference=doc.meta.attachments['assets/r.pdf'].reference;
 page(doc,1);delete doc.assets[reference.pages[2].asset];delete reference.pages[2];await sessions.save(structuredClone(doc),file,{pack:true});assert.deepEqual(ysOf(await read(file)),{1:[],2:[.2],3:[.3]});
 page(doc,3,.33);await sessions.save(structuredClone(doc),file,{pack:true});assert.deepEqual(ysOf(await read(file)),{1:[],2:[.2],3:[.33]});await sessions.get(file).close();
});
test('two windows that hold one note: the page the other added is not dropped, and the older window is stopped',async t=>{
 const root=temp(t),file=path.join(root,'N.nm');await nmdoc.write(pdfNote({1:[.1]}),file,{workRoot:path.join(root,'seed')});
 // Two computers (a folder each), and two windows of one computer (one folder, which only the first may write into).
 const first=manager(root,'one'),second=manager(root,'two'),mine=(await first.openDocument(file)).doc,theirs=(await second.openDocument(file)).doc,reference=mine.meta.attachments['assets/r.pdf'].reference;
 mine.assets['assets/pdf-ink-new.json']=encoded(pageSheet(2,[.2]));reference.pages[2]={asset:'assets/pdf-ink-new.json',revision:'n'};await first.save(structuredClone(mine),file,{pack:true});const now=fs.readFileSync(file);
 page(theirs,1,.9);theirs.text+='stale\n';await second.save(structuredClone(theirs),file);await assert.rejects(second.get(file).pack({interactive:false}),{code:'TARGET_CHANGED'});
 assert.ok(fs.readFileSync(file).equals(now));assert.deepEqual(ysOf(await read(file)),{1:[.1],2:[.2]});await first.get(file).close();
 const script="const {NmSessions}=require("+JSON.stringify(require.resolve('../src/archive/nm-session.cjs'))+");(async()=>{const s=new NmSessions({workRoot:process.argv[2],setTimer:()=>null,clearTimer(){}}),{doc}=await s.openDocument(process.argv[1]);doc.text+='stale\\n';try{await s.save(doc,process.argv[1],{pack:true});console.log('saved');}catch(error){console.log(error.message);}})()";
 const third=manager(root,'three');await third.openDocument(file);const said=require('node:child_process').execFileSync(process.execPath,['-e',script,file,path.join(root,'three')],{encoding:'utf8'});
 assert.match(said,/open in another NoteMind window/);assert.ok(fs.readFileSync(file).equals(now));await third.get(file).close();
});
test('a page that cannot be read stops the save, and the file stays as it was',async t=>{
 const root=temp(t),file=path.join(root,'N.nm'),sessions=manager(root),doc=pdfNote({1:[.1],2:[.2]});await sessions.save(structuredClone(doc),file,{pack:true});const before=fs.readFileSync(file);
 const broken=structuredClone(doc);page(broken,1,.8);broken.assets[broken.meta.attachments['assets/r.pdf'].reference.pages[2].asset]={gone:true};broken.text+='typed\n';
 await assert.rejects(sessions.save(broken,file,{pack:true}),/could not be read/);assert.ok(fs.readFileSync(file).equals(before));
 await sessions.save(structuredClone(doc),file,{pack:true});assert.deepEqual(ysOf(await read(file)),{1:[.1],2:[.2]},'nothing of the stopped save is kept');await sessions.get(file).close();
});
test('a page the window never got stays in the database when another one changes',async t=>{
 const root=temp(t),file=path.join(root,'N.nm');await nmdoc.write(pdfNote({1:[.1],2:[.2]}),file,{workRoot:path.join(root,'seed')});
 const sessions=manager(root),{doc}=await sessions.openDocument(file);delete doc.assets[doc.meta.attachments['assets/r.pdf'].reference.pages[1].asset];page(doc,2,.9);
 await sessions.save(doc,file,{pack:true});assert.deepEqual(ysOf(await read(file)),{1:[.1],2:[.9]});await sessions.get(file).close();
});
// What an earlier version left: the changed page in the database, the others as files beside it.
async function leftover(root,extra={}){const file=path.join(root,'N.nm'),doc=pdfNote({2:[.9]});doc.assets['assets/pdf-ink-old-1.json']=encoded(pageSheet(1,[.1]));Object.assign(doc.assets,extra);await nmdoc.write(doc,file,{workRoot:path.join(root,'seed')});return file;}
test('ink an earlier version left beside its database is shown on its page again, and saved into the database',async t=>{
 const root=temp(t),file=await leftover(root),sessions=manager(root);assert.equal((await looseInk(file)).length,1);
 const {doc}=await sessions.openDocument(file);assert.deepEqual(ysOf(doc),{1:[.1],2:[.9]});
 doc.text+='typed\n';await sessions.save(doc,file,{pack:true});await sessions.get(file).close();
 assert.deepEqual(ysOf(await read(file)),{1:[.1],2:[.9]});assert.deepEqual(await looseInk(file),[],'it is in the database now');
});
test('such ink stays in the file when the document no longer names its page',async t=>{
 const root=temp(t),file=await leftover(root),sessions=manager(root),{doc}=await sessions.openDocument(file),reference=doc.meta.attachments['assets/r.pdf'].reference;
 delete doc.assets[reference.pages[1].asset];delete reference.pages[1];for(const round of [1,2]){doc.text+='typed\n';await sessions.save(structuredClone(doc),file,{pack:true});assert.deepEqual(ysOf(await read(file)),{1:[.1],2:[.9]},'save '+round);}await sessions.get(file).close();
});
test('such ink stays in the file when it is not clear where it belongs, or the window never got it',async t=>{
 const root=temp(t),file=await leftover(root,{'assets/pdf-ink-old-2.json':encoded(pageSheet(2,[.2])),'assets/pdf-ink-else-1.json':encoded(pageSheet(1,[.4],'c'.repeat(64)))}),sessions=manager(root);
 const {doc}=await sessions.openDocument(file);assert.deepEqual(ysOf(doc),{1:[.1],2:[.9]});doc.text+='typed\n';await sessions.save(doc,file,{pack:true});await sessions.get(file).close();
 assert.deepEqual((await looseInk(file)).sort(),['assets/pdf-ink-else-1.json','assets/pdf-ink-old-2.json']);
 const second=path.join(root,'b');fs.mkdirSync(second);const next=await leftover(second),older=pdfNote({2:[.95]});
 await sessions.save(older,next,{pack:true});await sessions.get(next).close();assert.deepEqual(ysOf(await read(next)),{1:[.1],2:[.95]});
});
test('a drawing whose sheet cannot be read stops the save',async t=>{
 const {drawingNote,sheet}=require('./helpers/keep-ink.cjs'),root=temp(t),file=path.join(root,'N.nm'),sessions=manager(root),doc=drawingNote({a:sheet(.1),b:sheet(.2)});
 await sessions.save(structuredClone(doc),file,{pack:true});const before=fs.readFileSync(file),broken=structuredClone(doc);broken.assets['assets/a.svg.json']={gone:true};
 await assert.rejects(sessions.save(broken,file,{pack:true}),/could not be read/);assert.ok(fs.readFileSync(file).equals(before));await sessions.get(file).close();
});
test('a note in a project keeps every page the same way',async t=>{
 const root=temp(t),nmproject=require('../src/archive/nm-project.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs'),file=path.join(root,'P.nmpr');await nmproject.writeNew(file);
 const projects=new ProjectSessions({workRoot:path.join(root,'open'),setTimer:()=>null,clearTimer(){}}),project=await projects.open(file),id=await project.createNote({text:'x'}),note=await project.openNote(id),doc=pdfNote({1:[.1],2:[.2]});
 await note.applyDocument(structuredClone(doc));await project.pack();page(doc,2,.9);await note.applyDocument(structuredClone(doc));await project.pack();doc.text+='x\n';await note.applyDocument(structuredClone(doc));await project.close();
 const back=await (await (await projects.open(file)).openNote(id)).document();assert.deepEqual(ysOf(back),{1:[.1],2:[.9]});await projects.get(file).close();
});
