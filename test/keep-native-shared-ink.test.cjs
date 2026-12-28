// NoteMind up to 3.8.0 pasted a drawing with the name of its stroke database, so two drawings of a note can name one. Such a note, and any other
// that version saved, still saves; each drawing ends with a database of its own.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const {b64,HASH,temp,sheet,stroke,pageSheet,encoded,pdfNote,drawingNote,strokesOf,ysOf,read,entries,manager,changeEntry,changeInk,inkEntries}=require('./helpers/keep-ink.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs'),nmproject=require('../src/archive/nm-project.cjs');
const seed=async(root,doc,name='N.nm')=>{const file=path.join(root,name);await nmdoc.write(doc,file,{workRoot:path.join(root,'seed')});return file;};
const text=(root,file,change)=>changeEntry(root,file,(name,data)=>name==='document.md'?Buffer.from(change(data.toString())):null);
const inkIds=value=>[...value.matchAll(/\bink=([\w-]+)/g)].map(match=>match[1]);
// Every place that names a database names the first one.
const share=async(root,file)=>{let first;await text(root,file,value=>value.replace(/\bink=[\w-]+/g,all=>first||=all));const written=(await entries(file)).get('document.md').toString();assert.equal(new Set(inkIds(written)).size,1);return file;};
const A='assets/a.svg.json',B='assets/b.svg.json',ys=(doc,name)=>strokesOf(doc,name).map(item=>item.points[0].y);
const own=async file=>{const ids=inkIds((await entries(file)).get('document.md').toString()),held=new Set((await inkEntries(file)).map(([name])=>name));assert.equal(new Set(ids).size,ids.length,'each has a database of its own');for(const id of ids)assert.ok(held.has('strokes/'+id+'.sqlite'));};
const EDITS={'only the text':{},'the first':{[A]:[.1,.5]},'the second':{[B]:[.6]},'both':{[A]:[.7],[B]:[.8,.1]}};
for(const [what,edit] of Object.entries(EDITS))for(const how of ['a save','an autosave'])test('a drawing and its copy with one database: '+how+' of a change of '+what,async t=>{
 const root=temp(t),file=await share(root,await seed(root,drawingNote({a:sheet(.1,.2),b:sheet(.1,.2)}))),sessions=manager(root),{doc}=await sessions.openDocument(file);
 for(const round of [1,2]){
  doc.text+='\ntyped '+round+'\n';for(const [name,list] of Object.entries(edit))doc.assets[name]=encoded(sheet(...list,round/100));
  await sessions.save(structuredClone(doc),file,{pack:how==='a save'});
 }
 await sessions.get(file).pack();await sessions.get(file).close();await own(file);
 const back=(await manager(root,'later').openDocument(file)).doc;assert.match(back.text,/typed 2/);for(const name of [A,B])assert.deepEqual(ys(back,name),edit[name]?[...edit[name],.02]:[.1,.2],name);
});
test('two PDFs with one database keep their pages, whichever is written on',async t=>{
 for(const which of [null,'assets/r.pdf','assets/s.pdf']){
  const root=temp(t),doc=pdfNote({1:[.1],2:[.2]}),other=pdfNote({1:[.1],2:[.2]},{name:'assets/s.pdf'});doc.text+='\n'+other.text;Object.assign(doc.assets,other.assets);Object.assign(doc.meta.attachments,other.meta.attachments);
  const file=await share(root,await seed(root,doc)),sessions=manager(root),{doc:open}=await sessions.openDocument(file),want={'assets/r.pdf':{1:[.1],2:[.2]},'assets/s.pdf':{1:[.1],2:[.2]}};
  open.text+='\ntyped\n';if(which){open.assets[open.meta.attachments[which].reference.pages[2].asset]=encoded(pageSheet(2,[.9]));want[which][2]=[.9];}
  await sessions.save(structuredClone(open),file);await sessions.save(structuredClone(open),file,{pack:true});await sessions.get(file).close();await own(file);
  const back=await read(file);for(const [name,pages] of Object.entries(want))assert.deepEqual(ysOf(back,name),pages,which+': '+name);
 }
});
test('the copy of a drawing takes what this version does not show of its strokes along',async t=>{
 const root=temp(t),file=await share(root,await seed(root,drawingNote({a:sheet(.1,.2),b:sheet(.1,.2)})));await changeInk(root,file,'UPDATE strokes SET tool=5 WHERE order_index=0');
 const sessions=manager(root),{doc}=await sessions.openDocument(file);doc.assets[B]=encoded(sheet(.1,.2,.3));await sessions.save(structuredClone(doc),file,{pack:true});await sessions.get(file).close();
 const tools=[];for(const [,data] of await inkEntries(file)){const at=path.join(root,'x.sqlite');fs.writeFileSync(at,data);const db=new DatabaseSync(at,{readOnly:true});tools.push(db.prepare('SELECT tool FROM strokes ORDER BY order_index').all().map(row=>row.tool).join());db.close();}
 assert.ok(tools.includes('5,0')&&tools.includes('5,0,0'),tools.join(' | '));
});
// Files that NoteMind 3.8.0 opens and saves. None of them holds anything that a save could lose.
const ODD={
 'a drawing and a copy whose database is missing':async(root)=>{const file=await share(root,await seed(root,drawingNote({a:sheet(.1),b:sheet(.1)})));await text(root,file,value=>value.replace(/\bink=[\w-]+/g,'ink=gone-for-good'));return file;},
 'a drawing without strokes':root=>seed(root,drawingNote({a:sheet()})),
 'a drawing without its picture':async root=>{const doc=drawingNote({a:sheet(.1),b:sheet(.2)});delete doc.assets['assets/b.svg'];return seed(root,doc);},
 'a PDF whose pages are empty':root=>seed(root,pdfNote({1:[],2:[]})),
 'a PDF with ink and no thumbnail':async root=>{const doc=pdfNote({1:[.1]});doc.meta.attachments['assets/r.pdf'].thumbnail='assets/r.pdf.preview.png';return seed(root,doc);},
 'a PDF whose database is missing':async root=>{const file=await seed(root,pdfNote({1:[.1]}));await text(root,file,value=>value.replace(/\bink=[\w-]+/,'ink=gone-for-good'));return file;},
 'a PDF that names no database':async root=>{const file=await seed(root,pdfNote({1:[.1]}));await text(root,file,value=>value.replace(/\{ink=[\w-]+\}/,''));return file;},
 'pictures and files that nothing links to':root=>{const doc=drawingNote({a:sheet(.1)});Object.assign(doc.assets,{'assets/x.png':b64('png'),'assets/y.docx':b64('docx'),'assets/z.json':b64('{"not":"ink"}')});return seed(root,doc);},
 'a picture with a file beside it that is not a drawing':root=>seed(root,{id:'n',text:'![p](assets/p.png)\n',meta:{},assets:{'assets/p.png':b64('png'),'assets/p.png.json':b64('{"exif":1}')}})
};
for(const [what,make] of Object.entries(ODD))test(what+': the note opens, saves, and is saved as another',async t=>{
 const root=temp(t),file=await make(root),sessions=manager(root),{doc}=await sessions.openDocument(file),first=await read(file);
 for(const round of [1,2]){doc.text+='typed '+round+'\n';await sessions.save(structuredClone(doc),file,{pack:round===2});}
 const copy=path.join(root,'Copy.nm');await sessions.save(structuredClone(doc),copy,{pack:true});for(const name of [file,copy])await sessions.get(name)?.close();
 for(const name of [file,copy]){const back=await read(name);assert.match(back.text,/typed 2/);for(const [key,data] of Object.entries(first.assets))assert.equal(back.assets[key],data,key);}
});
test('a version 1 note with odd ink still becomes a version 2 one',async t=>{
 const root=temp(t),doc=drawingNote({a:sheet(.1),b:sheet()});doc.text+='\n![c](assets/c.svg)\n';doc.meta.graphicsPanes['assets/c.svg']={version:1};doc.assets['assets/c.svg']=b64('<svg/>');doc.meta.graphicsPanes['assets/none.svg']={version:1};
 const back=await read(await seed(root,doc));assert.deepEqual(ys(back,A),[.1]);assert.deepEqual(ys(back,B),[]);assert.equal(back.assets['assets/c.svg'],b64('<svg/>'));
});
test('a note of a project with a drawing and its copy saves the same way',async t=>{
 const root=temp(t),source=await share(root,await seed(root,drawingNote({a:sheet(.1,.2),b:sheet(.1,.2)}))),sessions=new ProjectSessions({workRoot:path.join(root,'open'),setTimer:()=>null,clearTimer(){}}),file=path.join(root,'P.nmpr');
 await nmproject.writeNew(file,nmproject.newProject());
 const project=await sessions.open(file),{notes:[id]}=await project.importPaths([source]);await project.pack();const note=await project.openNote(id),doc=await note.document();
 doc.assets[B]=encoded(sheet(.4));doc.text+='typed\n';await note.applyDocument(structuredClone(doc));await project.pack();await project.close();
 const back=await nmdoc.read(file,{assets:'inline',prefix:'notes/'+id+'/'});assert.deepEqual([ys(back,A),ys(back,B)],[[.1,.2],[.4]]);
});
