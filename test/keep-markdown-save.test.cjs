'use strict';
// A Notepad saved as Markdown keeps what is attached to it, or says what a .md cannot hold before anything is written.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
require('./helpers/plain-rename.cjs');
const {sheet,stroke,setup,fullNote,pageStreams,tree,sha,b64,PNG,SVG}=require('./helpers/main-save.cjs');

test('Save As .md: the PDF with its marks, the file, the drawing and the picture are there when the .md is opened again',async t=>{
 const h=await setup(t),note=await fullNote(),doc=await h.write('Trip.nm',note.doc),file=h.at('Trip.md'),before=tree(h.folder);
 h.atDialog=()=>assert.deepEqual(tree(h.folder),before,'nothing is written before the answer');
 const saved=await h.saveAs(doc,file,'Save as Markdown');assert.equal(saved?.path,file);assert.equal(h.asked.length,1);
 const [box]=h.asked;assert.equal(box.buttons[box.defaultId],'Cancel');assert.equal(box.buttons[box.cancelId],'Cancel');assert.match(box.detail,/Marks on 2 pages of "report\.pdf"/);assert.match(box.detail,/drawing "Sketch"/);
 const links=h.linked(file),named=ext=>Object.values(links).find(target=>target.endsWith(ext));
 for(const target of Object.values(links)){assert.ok(fs.existsSync(target),target);assert.equal(path.dirname(target),h.at('Trip.assets'));}
 assert.deepEqual(fs.readFileSync(named('.csv')),Buffer.from('a,b\n1,2\n'));assert.deepEqual(fs.readFileSync(named('.svg')),SVG);assert.deepEqual(fs.readFileSync(named('.png')),PNG);
 const [one,two,three]=await pageStreams(fs.readFileSync(named('.pdf'))),plain=await pageStreams(note.report);
 assert.match(one,/1 0 0 RG/);assert.match(two,/0 1 0 RG/);assert.match(two,/0 0 1 RG/);assert.equal(three,plain[2]);
 const opened=await h.readMode(file);assert.deepEqual(Object.values(opened.assets).sort(),[b64(SVG),b64(PNG)].sort());assert.equal(opened.text,saved.text);
 // The Notepad keeps its own file as it was.
 const kept=await h.reread(h.at('Trip.nm'));assert.equal(kept.text,note.doc.text);assert.equal(kept.assets['assets/report.pdf'],note.doc.assets['assets/report.pdf']);
 assert.equal(Object.keys(kept.meta.attachments['assets/report.pdf'].reference.pages).length,2);
});
const records=async h=>JSON.stringify((await h.store.readIndex()).records),{randomUUID}=require('node:crypto');
const helpers=require('./helpers/main-save.cjs'),MARKS='Save as Markdown';
test('Cancel leaves the Notepad, its file, the library and the folder exactly as they were',async t=>{
 const h=await setup(t),note=await fullNote(),doc=await h.write('Trip.nm',note.doc),typed={...doc,text:doc.text+'\nLast words.\n',dirty:true},before=tree(h.folder),listed=await records(h),given=JSON.stringify(typed);
 assert.equal(await h.saveAs(typed,h.at('Trip.md')),null);assert.equal(h.asked.length,1);
 assert.deepEqual(tree(h.folder),before);assert.equal(await records(h),listed);assert.equal(JSON.stringify(typed),given);assert.deepEqual(await h.store.versions(doc.id),[]);
});
test('words typed after the last autosave are in the Notepad itself before the .md is written',async t=>{
 const h=await setup(t),note=await fullNote(),doc=await h.write('Trip.nm',note.doc),saved=await h.saveAs({...doc,text:doc.text+'\nLast words.\n',dirty:true},h.at('Trip.md'),MARKS);
 assert.match(saved.text,/Last words/);assert.notEqual(saved.id,doc.id);const kept=await h.reread(h.at('Trip.nm'));assert.match(kept.text,/Last words/);assert.equal(Object.keys(kept.assets).length,Object.keys(note.doc.assets).length);
});
test('a Notepad without a file, or whose file is gone, keeps its whole recovery copy, and the history of the .md starts with it',async t=>{
 for(const gone of [false,true]){
  const h=await setup(t),note=await fullNote(),doc=gone?{...await h.write('Trip.nm',note.doc),dirty:true}:await h.store.draft({id:randomUUID(),path:null,...note.doc,dirty:true});if(gone){await h.nmFiles.sessions().closeAll();fs.unlinkSync(h.at('Trip.nm'));}
  const saved=await h.saveAs(doc,h.at('Out.md'),MARKS);assert.notEqual(saved.id,doc.id);assert.deepEqual([...saved.saveWarnings],[]);
  const draft=await h.store.loadDraft(doc.id);assert.equal(draft.dirty,true);assert.equal(draft.text,note.doc.text);assert.deepEqual(Object.keys(draft.assets).sort(),Object.keys(doc.assets).sort());for(const [name,data] of Object.entries(doc.assets))assert.equal(draft.assets[name],data,name);
  const history=await h.store.versions(saved.id);assert.equal(history.length,2);const whole=await h.store.versionDoc(saved.id,history[0].id);assert.equal(whole.text,note.doc.text);assert.equal(whole.assets['assets/report.pdf'],note.doc.assets['assets/report.pdf']);assert.equal(Object.keys(whole.assets).length,Object.keys(note.doc.assets).length);
  assert.ok((await h.store.list()).some(record=>record.id===doc.id),'still listed');
 }
});
test('nothing to lose, nothing to ask: an unsaved Notepad with a plain PDF keeps it as a .md, and its identity',async t=>{
 const h=await setup(t),note=await fullNote(),data=note.doc.assets['assets/report.pdf'],doc=await h.store.draft({id:randomUUID(),path:null,text:'See [Report](assets/report.pdf#page=2)\n',meta:{attachments:{'assets/report.pdf':{title:'Report'}}},assets:{'assets/report.pdf':data},dirty:true});
 const saved=await h.saveAs(doc,h.at('My notes (1).md'));assert.equal(h.asked.length,0);assert.equal(saved.id,doc.id);assert.match(saved.text,/#page=2\)/);
 assert.equal(fs.readFileSync(h.at('My notes (1).assets','Report.pdf')).toString('base64'),data);assert.ok(fs.existsSync(Object.values(h.linked(h.at('My notes (1).md')))[0].replace(/#.*$/,'')));
});
test('a PDF that cannot be written with its marks stops the save with its name, and nothing is left behind',async t=>{
 const cases={
  'unreadable marks':(note)=>{note.doc.assets['assets/pdf-ink-2.json']=b64('{"broken":');},
  'marks of another PDF':(note)=>{note.doc.assets['assets/pdf-ink-2.json']=b64(helpers.page('a'.repeat(64),2,note.pages[2]));},
  'a PDF that is no PDF':(note)=>{const bytes=Buffer.from('%PDF-1.4 broken'),hash=sha(bytes);note.doc.assets['assets/report.pdf']=b64(bytes);note.doc.meta.attachments['assets/report.pdf'].reference.sourceHash=hash;for(const n of [1,2])note.doc.assets['assets/pdf-ink-'+n+'.json']=b64(helpers.page(hash,n,note.pages[n]));},
 };
 for(const [name,change] of Object.entries(cases)){
  const h=await setup(t),note=await fullNote();change(note);const doc={id:randomUUID(),path:null,title:'Trip',...note.doc,dirty:true};await h.store.draft({...doc});
  const before=tree(h.folder),listed=await records(h);await assert.rejects(h.saveAs(doc,h.at('Trip.md'),MARKS),/report\.pdf.*nothing was saved/s,name);
  assert.deepEqual(tree(h.folder),before,name);assert.equal(await records(h),listed,name);
 }
});
test('a write that fails takes the new files, their folder, the version and the library entry away again',async t=>{
 for(const there of [false,true]){
  const h=await setup(t),note=await fullNote(),doc=await h.write('Trip.nm',note.doc),file=h.at('Out.md');if(there)fs.writeFileSync(file,'what was there\n');
  const before=tree(h.folder),listed=await records(h),fsp=require('node:fs/promises'),rename=fsp.rename;t.mock.method(fsp,'rename',(from,to)=>to===file?Promise.reject(Object.assign(Error('no space left'),{code:'ENOSPC'})):rename(from,to));
  if(!there){const link=fsp.link;t.mock.method(fsp,'link',(from,to)=>to===file?Promise.reject(Object.assign(Error('no space left'),{code:'ENOSPC'})):link(from,to));}
  await assert.rejects(h.saveAs(doc,file,MARKS),/no space left/);t.mock.restoreAll();
  assert.deepEqual(tree(h.folder),before);assert.equal(await records(h),listed);assert.ok(!fs.existsSync(h.at('Out.assets')));
 }
});
test('names in the pictures folder never replace a file that is there, in any spelling; one with the same bytes is used',async t=>{
 const h=await setup(t),note=await fullNote(),doc=await h.write('Trip.nm',note.doc);fs.mkdirSync(h.at('Trip.assets'));fs.writeFileSync(h.at('Trip.assets','REPORT.pdf'),'mine');fs.writeFileSync(h.at('Trip.assets','data.csv'),'a,b\n1,2\n');
 await h.saveAs(doc,h.at('Trip.md'),MARKS);assert.equal(fs.readFileSync(h.at('Trip.assets','REPORT.pdf'),'utf8'),'mine');
 const names=fs.readdirSync(h.at('Trip.assets'));assert.ok(names.includes('report (2).pdf'),names.join());assert.equal(names.filter(name=>name.endsWith('.csv')).length,1);
 for(const target of Object.values(h.linked(h.at('Trip.md'))))assert.ok(fs.existsSync(target),target);
});
test('every other thing a .md has no place for is named: sizes, titles, tags, pinned, folded',async t=>{
 const h=await setup(t),doc=await h.write('Notes.nm',{text:'![P](assets/p.png)\n\n[here](assets/a.csv)\n',assets:{'assets/p.png':b64(PNG),'assets/a.csv':b64('x'),'assets/b.csv':b64('y')},meta:{imageWidths:{'assets/p.png':320},tags:['work','home'],pinned:true,collapsed:['h1'],attachments:{'assets/a.csv':{title:'Costs: 2026?'},'assets/b.csv':{title:'b.csv'}}}});
 await h.saveAs(doc,h.at('Notes.md'));const [{detail}]=h.asked;for(const said of [/size of "P"/,/tags work, home/,/pinned/,/folded/,/title "Costs: 2026\?"/,/"b\.csv" is not linked/])assert.match(detail,said);
});
test('front matter a person wrote stays and follows what was set since; nothing is added and nothing is escaped',async t=>{
 const h=await setup(t),yaml='title: "A"   # mine\nauthor: me\ntags: [old]',doc=await h.write('A.nm',{text:'![p](assets/p.png)\\{width=3} and {.x}\n',assets:{'assets/p.png':b64(PNG)},meta:{frontMatter:yaml,tags:['new']}});
 const saved=await h.saveAs(doc,h.at('A.md'));assert.equal(h.asked.length,0);assert.ok(saved.text.startsWith('---\ntitle: "A"   # mine\nauthor: me\ntags: [new]\n---\n![p](A.assets/'),saved.text);assert.match(saved.text,/\)\\\{width=3\} and \{\.x\}\n$/);
 // A text file that begins like front matter is written as it is.
 const text='---\na: 1\n---\n\n![p](x.png){width=9}\n',plain=h.at('B.txt');fs.writeFileSync(plain,text);const opened={...await h.store.register({path:plain,text,assets:{},meta:{}}),path:plain,revision:sha(text),dirty:false};
 await h.saveAs(opened,h.at('B.md'));assert.equal(fs.readFileSync(h.at('B.md'),'utf8'),text);
});
test('Save As .txt or code names what goes, and refuses what is attached',async t=>{
 const h=await setup(t),doc=await h.write('T.nm',{text:'words\n',assets:{},meta:{tags:['a'],frontMatter:'author: me',pinned:true}}),before=tree(h.folder);
 assert.equal(await h.saveAs(doc,h.at('T.txt')),null);assert.match(h.asked[0].detail,/tag a/);assert.match(h.asked[0].detail,/front matter \(author\)/);assert.deepEqual(tree(h.folder),before);
 const saved=await h.saveAs(doc,h.at('T.txt'),'Save as Text');assert.equal(saved.path,h.at('T.txt'));assert.equal(fs.readFileSync(h.at('T.txt'),'utf8'),'words\n');
 const note=await fullNote(),full=await h.write('F.nm',note.doc);await assert.rejects(h.saveAs(full,h.at('F.py'),'Save as Text'),/\.nm to keep attachments/);assert.equal(h.asked.length,0);
});
test('an autosave or a plain Save of a .md never drops a drawing: it says why; a file without marks goes into the folder',async t=>{
 const h=await setup(t),note=await fullNote(),file=h.at('Plain.md');fs.writeFileSync(file,'# Plain\n');const doc=await h.openMarkdown(file),before=tree(h.folder);
 const drawn={...doc,text:'# Plain\n\n![Sketch](assets/s.svg)\n',assets:{'assets/s.svg':b64(SVG),'assets/s.svg.json':note.doc.assets['assets/sketch.svg.json']},meta:{...doc.meta,graphicsPanes:{'assets/s.svg':{version:1}}},dirty:true};
 for(const automatic of [true,false]){await assert.rejects(h.saveDocument({...drawn},false,automatic),/cannot keep everything.*drawing "Sketch".*Save As/);assert.deepEqual(tree(h.folder),before);assert.deepEqual(await h.store.versions(doc.id),[]);}
 const data=note.doc.assets['assets/report.pdf'],saved=await h.saveDocument({...doc,text:'# Plain\n\n[report.pdf](assets/r.pdf)\n',assets:{'assets/r.pdf':data,'assets/r.preview.png':b64(PNG)},meta:{...doc.meta,attachments:{'assets/r.pdf':{title:'report.pdf',thumbnail:'assets/r.preview.png'}}},dirty:true},false,true);
 assert.equal(fs.readFileSync(h.at('Plain.assets','report.pdf')).toString('base64'),data);assert.deepEqual(Object.keys(saved.assets),[]);assert.match(saved.text,/\[report\.pdf\]\(Plain\.assets\/report\.pdf\)/);assert.deepEqual(fs.readdirSync(h.at('Plain.assets')),['report.pdf']);
 await h.saveDocument({...saved,text:saved.text+'more\n',dirty:true},false,true);assert.ok(fs.existsSync(h.at('Plain.assets','report.pdf')));
});
test('a .md saved in another folder takes along the files that lie with it, and its other links still lead where they did',async t=>{
 const h=await setup(t),from=h.at('One'),to=h.at('Two','Deep');fs.mkdirSync(path.join(from,'files','sub folder'),{recursive:true});fs.mkdirSync(to,{recursive:true});
 const put=(name,data)=>fs.writeFileSync(path.join(from,...name.split('/')),data);put('files/a b.pdf','pdf bytes');put('files/sub folder/a b.pdf','another');put('p.png',PNG);put('q.png',PNG);put('other.md','# other');fs.writeFileSync(h.at('outside.zip'),'zip');
 const file=path.join(from,'N.md');fs.writeFileSync(file,'---\nx: 1\n---\n![p](p.png) [a](files/a%20b.pdf#page=3) [b](<files/sub folder/a b.pdf>) [o](other.md#top) [z](../outside.zip) [d](files) [dead](nothing.pdf) [w](https://example.invalid/a.pdf) <img src="q.png" width="3">\n');
 const doc=await h.openMarkdown(file),before=tree(from),saved=await h.saveAs(doc,path.join(to,'M.md'));assert.equal(h.asked.length,0);assert.deepEqual(tree(from),before);assert.ok(saved.text.startsWith('---\nx: 1\n---\n'));
 const links=Object.fromEntries([...saved.text.matchAll(/\[(\w+)\]\(<?([^)>]+)>?\)/g)].map(([,name,url])=>[name,url])),lead=name=>path.resolve(to,decodeURIComponent(links[name].replace(/#.*$/,'')));
 assert.equal(fs.readFileSync(lead('a'),'utf8'),'pdf bytes');assert.match(links.a,/#page=3$/);assert.equal(fs.readFileSync(lead('b'),'utf8'),'another');assert.ok(lead('a').startsWith(path.join(to,'M.assets')));assert.equal(lead('o'),path.join(from,'other.md'));assert.match(links.o,/#top$/);assert.equal(lead('z'),h.at('outside.zip'));assert.equal(lead('d'),path.join(from,'files'));
 assert.equal(links.dead,'nothing.pdf');assert.equal(links.w,'https://example.invalid/a.pdf');assert.deepEqual(fs.readFileSync(path.resolve(to,/<img src="([^"]+)"/.exec(saved.text)[1])),PNG);assert.deepEqual(fs.readFileSync(lead('p')),PNG);
 // As a Notepad it holds those itself; links to notes, folders and to the file that lies elsewhere lead back.
 const all=tree(h.folder);assert.equal(await h.saveAs(doc,path.join(to,'M.nm')),null);assert.equal(h.asked.length,1);assert.equal(h.asked[0].defaultId,1);assert.ok(h.asked[0].detail.includes('"'+h.at('outside.zip')+'" is not in the folder'));assert.match(h.asked[0].detail,/"nothing\.pdf" was not found/);assert.deepEqual(tree(h.folder),all);
 await h.saveAs(doc,path.join(to,'M.nm'),'Save');const kept=await h.reread(path.join(to,'M.nm'));assert.deepEqual(Object.values(kept.assets).map(data=>Buffer.from(data,'base64').toString('latin1')).filter(text=>text.length<20).sort(),['another','pdf bytes']);
 const back=name=>new RegExp('\\['+name+'\\]\\(<?([^)>#]+)').exec(kept.text)[1];for(const name of ['a','b','p'])assert.ok(kept.assets[back(name)],name);assert.equal(path.resolve(to,back('z')),h.at('outside.zip'));assert.match(kept.text,/\[a\]\([^)]+#page=3\)/);assert.equal(path.resolve(to,back('o')),path.join(from,'other.md'));assert.equal(path.resolve(to,back('d')),path.join(from,'files'));
});
test('a picture this window could not read is named before a copy is written, not after',async t=>{
 const h=await setup(t),note=await fullNote(),doc=await h.write('Trip.nm',note.doc),{['assets/photo.png']:_,...assets}=doc.assets,partial={...doc,assets,unloadedAssets:['assets/photo.png']},before=tree(h.folder);
 for(const name of ['Copy.nm','Copy.md']){assert.equal(await h.saveAs(partial,h.at(name)),null);assert.match(h.asked[0].detail,/"photo\.png", which could not be read from "Trip\.nm"/);assert.deepEqual(tree(h.folder),before);}
 const saved=await h.saveAs(partial,h.at('Copy.nm'),'Save Without Them');assert.equal(saved.path,h.at('Copy.nm'));assert.deepEqual([...saved.saveWarnings],[]);
});
test('the last look before the write stops on anything that is not accounted for',async t=>{
 const h=await setup(t),files=require('../src/archive/markdown-files.cjs'),note=await fullNote(),file=h.at('X.md'),doc=note.doc,placed=[],flat=await files.flattenMarked(doc,await files.rolesOf(doc));
 await files.prepareMode(doc,file,{flat,placed});const agreed=require('../src/archive/keep-check.cjs').cannotHold(doc,file);
 await files.checkKept(doc,placed,{agreed});await assert.rejects(files.checkKept(doc,placed,{agreed:agreed.filter(item=>item.kind!=='strokes')}),/would have been lost, so nothing was saved/);
 await assert.rejects(files.checkKept(doc,placed.filter(item=>!item.asset.endsWith('.csv')),{agreed}),/data\.csv/);fs.writeFileSync(placed.find(item=>item.asset.endsWith('.csv')).file,'cut');await assert.rejects(files.checkKept(doc,placed,{agreed}),/data\.csv.*could not be written/);
});
test('a note of a project saved as Markdown: the project keeps all of it, with what was typed last',async t=>{
 const nmproject=require('../src/archive/nm-project.cjs');
 for(const press of ['Cancel',MARKS]){
  const h=await setup(t),note=await fullNote(),file=h.at('P.nmpr');await nmproject.writeNew(file);const project=await h.nmFiles.projectSessions().open(file),made=await project.createNote({name:'Trip'}),id=typeof made==='string'?made:made.id||made.note;
  const at=nmproject.notePath(file,id),first=await h.saveDocument({id,path:at,title:'Trip',...note.doc,dirty:true},false,false);assert.equal(h.asked.length,0);
  const saved=await h.saveAs({...first,text:first.text+'\nLast words.\n',dirty:true},h.at('Trip.md'),press);assert.equal(h.asked.length,1);
  if(press==='Cancel'){assert.equal(saved,null);assert.ok(!fs.existsSync(h.at('Trip.md')));}else{assert.match(saved.text,/Last words/);assert.notEqual(saved.id,id);assert.ok(fs.readdirSync(h.at('Trip.assets')).includes('report.pdf'));}
  await h.nmFiles.projectSessions().closeAll();const again=await h.nmFiles.projectSessions().open(file),kept=await (await again.openNote(id)).document();
  assert.equal(/Last words/.test(kept.text),press!=='Cancel');assert.equal(Object.keys(kept.assets).length,Object.keys(note.doc.assets).length);await h.nmFiles.projectSessions().closeAll();
 }
});
test('a picture with a size of its own does not keep the words typed after it out of a .md; strokes do, and that is said',async t=>{
 const h=await setup(t),file=h.at('N.md');fs.writeFileSync(file,'one\n');const doc=await h.openMarkdown(file),sized={...doc,text:'one\n\n![p](assets/p.png)\n\ntyped after\n',assets:{'assets/p.png':b64(PNG)},meta:{...doc.meta,imageWidths:{'assets/p.png':120}},dirty:true};
 for(const automatic of [true,false]){
  // As the window does it: its draft first, whose number the save has to find again.
  const draft=await h.store.draft({...sized,recoveryId:undefined}),now=await h.saveDocument(automatic?{...sized,recoveryId:draft.recoveryId}:{...sized,recoveryId:draft.recoveryId,text:sized.text+'and more\n',revision:require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex')},false,automatic);assert.match(fs.readFileSync(file,'utf8'),automatic?/typed after\n$/:/and more\n$/);assert.deepEqual(fs.readFileSync(h.linked(file)[Object.keys(h.linked(file))[0]]),PNG);assert.equal(now.meta.imageWidths?.['assets/p.png'],undefined);
 }
 assert.equal(h.asked.length,0);assert.deepEqual((await h.store.versions(doc.id)).filter(item=>item.label===require('../src/main/notes-store.cjs').WHOLE_VERSION),[]);const before=fs.readFileSync(file);
 await assert.rejects(h.saveDocument({...sized,revision:require('node:crypto').createHash('sha256').update(before).digest('hex'),assets:{...sized.assets,'assets/d.svg':b64(SVG),'assets/d.svg.json':b64(sheet([stroke(.1)]))},text:sized.text+'![D](assets/d.svg)\n'},false,true),/Not saved: "N\.md" cannot keep everything\. The drawing "D"/);assert.deepEqual(fs.readFileSync(file),before);
 // Save As still names the size.
 await h.saveAs({...sized,path:null,revision:undefined},h.at('Other.md'));assert.match(h.asked[0].detail,/chosen size of "p"/);
});
