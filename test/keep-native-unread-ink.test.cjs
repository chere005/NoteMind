// Ink this version cannot show (damaged, or of a newer version) stays in the file byte for byte, goes into every copy, and the person is told.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const {b64,temp,sheet,stroke,pageSheet,encoded,pdfNote,drawingNote,strokesOf,ysOf,read,entries,manager,changeEntry,changeInk,inkEntries}=require('./helpers/keep-ink.cjs'),nmdoc=require('../src/archive/nm-document.cjs');
const png='data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(40,3)]).toString('base64');
const WAYS={'a damaged database':(root,file)=>changeEntry(root,file,(name,data)=>name.endsWith('.sqlite')?Buffer.concat([data.subarray(0,100),Buffer.alloc(data.length-100,7)]):null),
 'a newer schema':(root,file)=>changeInk(root,file,'PRAGMA user_version=2'),'strokes of a newer format':(root,file)=>changeInk(root,file,'UPDATE strokes SET format=9')};
const seed=async(root,doc)=>{const file=path.join(root,'N.nm');await nmdoc.write(doc,file,{workRoot:path.join(root,'seed')});return file;};
for(const [what,change] of Object.entries(WAYS)){
 test(what+': the drawing goes along as it is with Save As, a copy without a password and a rename, and is reported',async t=>{
  const root=temp(t),file=await seed(root,drawingNote({a:{...sheet(.1,.2),backdrop:png}}));await change(root,file);const held=await inkEntries(file);assert.equal(held.length,1);
  const told=[],sessions=manager(root,'open',{onUnreadInk:value=>told.push(value)}),{doc}=await sessions.openDocument(file);
  assert.equal(doc.assets['assets/a.svg.json'],undefined);
  doc.text+='\ntyped\n';await sessions.save(structuredClone(doc),file,{pack:true});assert.deepEqual(await inkEntries(file),held,'its own file');
  const copy=path.join(root,'Copy.nm');await sessions.save(structuredClone(doc),copy,{pack:true});assert.deepEqual(await inkEntries(copy),held,'Save As');
  if(what!=='a damaged database')assert.ok([...(await entries(copy)).keys()].some(name=>/^img\/backdrop-/.test(name)),'with the picture under it');
  const over=path.join(root,'Over.nm');await nmdoc.write(drawingNote({z:sheet(.7)}),over,{workRoot:path.join(root,'seed')});await sessions.save(structuredClone(doc),over,{pack:true,replaceAll:true});assert.deepEqual(await inkEntries(over),held,'Save As over another file');
  assert.equal(told.length,1);assert.equal(told[0].problems[0].key,'assets/a.svg');assert.ok(told[0].problems[0].reason);
  for(const name of [file,copy,over])await sessions.get(name)?.close();
 });
 test(what+': what is drawn in its place gets a database of its own, once, and the old one stays',async t=>{
  const root=temp(t),file=await seed(root,drawingNote({a:sheet(.1)}));await change(root,file);const [[name,data]]=await inkEntries(file),sessions=manager(root),{doc}=await sessions.openDocument(file);
  for(const y of [.5,.6,.7]){doc.assets['assets/a.svg.json']=encoded(sheet(y));await sessions.save(structuredClone(doc),file,{pack:true});}
  const now=new Map(await inkEntries(file));assert.equal(now.size,2);assert.ok(now.get(name).equals(data),'the one that could not be read is as it was');
  assert.equal(strokesOf(await read(file),'assets/a.svg.json')[0].points[0].y,.7);await sessions.get(file).close();
 });
}
test('a copy that cannot get the ink is not made: nothing is written, and the message names the drawing',async t=>{
 const root=temp(t),file=await seed(root,drawingNote({a:sheet(.1)}));await WAYS['a newer schema'](root,file);
 const sessions=manager(root),{doc}=await sessions.openDocument(file);await sessions.get(file).close();
 const copy=path.join(root,'Copy.nm');await assert.rejects(sessions.save(structuredClone(doc),copy,{pack:true}),/a\.svg.*could not be read.*Nothing was saved/);assert.ok(!fs.existsSync(copy));
 await assert.rejects(nmdoc.write(structuredClone(doc),copy,{workRoot:path.join(root,'w')}),/could not be read/);assert.ok(!fs.existsSync(copy));
});
test('a drawing that never had strokes in the file is saved and copied without a word',async t=>{
 const root=temp(t),file=await seed(root,drawingNote({a:sheet(.1)})),text=(await entries(file)).get('document.md').toString();
 await changeEntry(root,file,name=>name==='document.md'?Buffer.from(text.replace(/ink=[\w-]+/,'ink=nothing-here')):null);
 const told=[],sessions=manager(root,'open',{onUnreadInk:value=>told.push(value)}),{doc}=await sessions.openDocument(file),copy=path.join(root,'Copy.nm');
 doc.text+='x\n';await sessions.save(structuredClone(doc),file,{pack:true});await sessions.save(structuredClone(doc),copy,{pack:true});assert.match((await read(copy)).text,/x\n$/);assert.equal(told.length,0);
 for(const name of [file,copy])await sessions.get(name).close();
});
test('the ink of a PDF that cannot be read goes along too, and new ink does not take its place',async t=>{
 const root=temp(t),file=await seed(root,pdfNote({1:[.1]}));await WAYS['a newer schema'](root,file);const held=await inkEntries(file);
 const sessions=manager(root),{doc}=await sessions.openDocument(file),copy=path.join(root,'Copy.nm');await sessions.save(structuredClone(doc),copy,{pack:true});assert.deepEqual(await inkEntries(copy),held);
 const inked=pdfNote({2:[.5]});inked.meta.attachments['assets/r.pdf'].inkId=doc.meta.attachments['assets/r.pdf'].inkId;
 for(const y of [.5,.6]){inked.assets[inked.meta.attachments['assets/r.pdf'].reference.pages[2].asset]=encoded(pageSheet(2,[y]));await sessions.save(structuredClone(inked),file,{pack:true});}
 const now=new Map(await inkEntries(file));assert.equal(now.size,2);assert.ok(now.get(held[0][0]).equals(held[0][1]));assert.deepEqual(ysOf(await read(file)),{2:[.6]});
 for(const name of [file,copy])await sessions.get(name).close();
});
// Page 2 has one stroke more, of a format this version does not know.
const newerPage=(root,file)=>changeInk(root,file,"INSERT INTO strokes(page_id,order_index,tool,color,width,format,point_count,points,x0,y0,x1,y1) SELECT id,50,4,'#123456',2,9,1,x'0102',0,0,1,1 FROM pages WHERE page=2");
const rows=async(root,file)=>{const [[,data]]=await inkEntries(file),at=path.join(root,'rows.sqlite');fs.writeFileSync(at,data);const db=new DatabaseSync(at,{readOnly:true});try{return db.prepare('SELECT p.page,s.order_index,s.tool,s.color,s.format,hex(s.points) AS points FROM strokes s JOIN pages p ON p.id=s.page_id ORDER BY p.page,s.order_index').all().map(row=>({...row}));}finally{db.close();fs.rmSync(at);}};
test('a PDF page with strokes of a newer version is reported, kept when another page changes, and not written on',async t=>{
 const root=temp(t),file=await seed(root,pdfNote({1:[.1],2:[.2]}));await newerPage(root,file);const before=(await rows(root,file)).filter(row=>row.page===2);assert.equal(before.length,2);
 const told=[],sessions=manager(root,'open',{onUnreadInk:value=>told.push(value)}),{doc}=await sessions.openDocument(file),reference=doc.meta.attachments['assets/r.pdf'].reference;
 assert.deepEqual(told[0]?.problems.map(item=>[item.key,item.page]),[['assets/r.pdf',2]]);assert.deepEqual(Object.keys(reference.pages),['1']);
 doc.assets[reference.pages[1].asset]=encoded(pageSheet(1,[.9]));await sessions.save(structuredClone(doc),file,{pack:true});
 assert.deepEqual((await rows(root,file)).filter(row=>row.page===2),before);assert.deepEqual(ysOf(await read(file)),{1:[.9]});
 const whole=fs.readFileSync(file);doc.assets['assets/pdf-ink-more.json']=encoded(pageSheet(2,[.4]));reference.pages[2]={asset:'assets/pdf-ink-more.json',revision:'m'};
 await assert.rejects(sessions.save(structuredClone(doc),file,{pack:true}),/Page 2 of "r\.pdf" has ink of a newer NoteMind/);assert.ok(fs.readFileSync(file).equals(whole));await sessions.get(file).close();
});
test('what a stroke and a drawing carry beyond this version stays with an edit',async t=>{
 const root=temp(t),file=await seed(root,drawingNote({a:sheet(.1,.2)}));await changeInk(root,file,"UPDATE strokes SET tool=5 WHERE order_index=0;INSERT INTO meta VALUES('extra','{\"keep\":1}'),('future','[2]')");
 const sessions=manager(root),{doc}=await sessions.openDocument(file);doc.assets['assets/a.svg.json']=encoded({...sheet(.1,.2),strokes:[stroke(.1),stroke(.2),stroke(.3)]});await sessions.save(doc,file,{pack:true});await sessions.get(file).close();
 const [[,data]]=await inkEntries(file),at=path.join(root,'x.sqlite');fs.writeFileSync(at,data);const db=new DatabaseSync(at,{readOnly:true});
 try{assert.deepEqual(db.prepare('SELECT tool FROM strokes ORDER BY order_index').all().map(row=>row.tool),[5,0,0]);assert.equal(db.prepare("SELECT value FROM meta WHERE key='extra'").get().value,'{"keep":1}');assert.equal(db.prepare("SELECT value FROM meta WHERE key='future'").get().value,'[2]');}finally{db.close();}
});
