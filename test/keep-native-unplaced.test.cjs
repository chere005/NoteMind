// What a note knows of a file that its text has no inline link to: the ink on a PDF, a title, a drawing's strokes, a width.
const {test}=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {b64,temp,sheet,pageSheet,encoded,pdfNote,strokesOf,ysOf,read,entries,manager,changeEntry,inkEntries}=require('./helpers/keep-ink.cjs'),nmdoc=require('../src/archive/nm-document.cjs');
const PDF='assets/a.pdf',hash=createHash('sha256').update('%PDF-1.4 '+PDF).digest('hex');
const texts={reference:'[r][p] and more\n\n[p]: assets/a.pdf\n',none:'No link\n'},inked=text=>({...pdfNote({1:[.1,.4],3:[.3]},{name:PDF,id:PDF,hash}),text});
const oldManifest=(root,file)=>changeEntry(root,file,(name,data)=>{if(name!=='manifest.json')return null;const {unplaced:_unplaced,...rest}=JSON.parse(data);return Buffer.from(JSON.stringify(rest));});

for(const [kind,text] of Object.entries(texts))test('ink of a PDF with '+kind+' link: written, saved, typed in, saved under another name, and shown each time',async t=>{
 const root=temp(t),want={1:[.1,.4],3:[.3]};
 const direct=path.join(root,'direct.nm');await nmdoc.write(inked(text),direct,{workRoot:path.join(root,'w')});assert.deepEqual(ysOf(await read(direct),PDF),want,'written');
 const file=path.join(root,'N.nm'),sessions=manager(root);await sessions.save(inked(text),file,{pack:true});assert.deepEqual(ysOf(await read(file),PDF),want,'saved');await sessions.get(file).close();
 const again=manager(root,'again'),{doc,session}=await again.openDocument(file);assert.deepEqual(ysOf(doc,PDF),want,'opened');assert.equal(doc.text,text);
 const typed={...doc,text:doc.text+'typed\n'};await again.save(typed,file,{pack:true});assert.deepEqual(ysOf(await read(file),PDF),want,'typed in');assert.equal((await inkEntries(file)).length,1);
 const copy=path.join(root,'Copy.nm');await again.save({...typed,id:'copy'},copy,{pack:true,replaceAll:true});assert.deepEqual(ysOf(await read(copy),PDF),want,'Save As');await session.close();
 const {session:third,doc:held}=await manager(root,'third').openDocument(file),pages=held.meta.attachments[PDF].reference.pages;
 await third.applyDocument({...held,assets:{...held.assets,[pages[1].asset]:encoded(pageSheet(1,[],hash))}});await third.close();
 assert.deepEqual(ysOf(await read(file),PDF),{1:[],3:[.3]},'a page cleared on purpose stays cleared');
});
test('another PDF put under the name by an earlier version does not get the ink of the one before it',async t=>{
 const root=temp(t),file=path.join(root,'N.nm');await nmdoc.write(inked(texts.reference),file,{workRoot:path.join(root,'w')});const held=await inkEntries(file);
 await changeEntry(root,file,name=>name===PDF?Buffer.from('%PDF-1.4 another'):null);assert.ok(JSON.parse((await entries(file)).get('manifest.json')).unplaced.attachments[PDF].ink);
 const sessions=manager(root),{doc}=await sessions.openDocument(file);assert.equal(doc.meta.attachments[PDF].inkId,undefined);assert.equal(doc.meta.attachments[PDF].reference,undefined);
 doc.text+='typed\n';await sessions.save(doc,file,{pack:true});await sessions.get(file).close();assert.deepEqual(await inkEntries(file),held,'it stays in the file');assert.equal(JSON.parse((await entries(file)).get('manifest.json')).unplaced.attachments[PDF].ink,undefined);
});
test('a file an earlier version wrote without the name of the PDF: the ink goes back to the PDF it was made on, and to no other',async t=>{
 const root=temp(t),file=path.join(root,'N.nm'),note=inked(texts.reference);note.assets['assets/b.pdf']=b64('%PDF-1.4 other');await nmdoc.write(note,file,{workRoot:path.join(root,'w')});
 await oldManifest(root,file);assert.equal(JSON.parse((await entries(file)).get('manifest.json')).unplaced,undefined);
 const {session,doc}=await manager(root).openDocument(file);assert.deepEqual(ysOf(doc,PDF),{1:[.1,.4],3:[.3]});assert.equal(doc.meta.attachments['assets/b.pdf']?.reference,undefined);
 const plain={...doc,meta:{...doc.meta,attachments:{[PDF]:{title:'a.pdf'}}},assets:Object.fromEntries(Object.entries(doc.assets).filter(([name])=>!name.endsWith('.json')))};
 await session.applyDocument({...doc,text:doc.text+'x\n'});await session.pack();assert.deepEqual(ysOf(await read(file),PDF),{1:[.1,.4],3:[.3]});
 await session.applyDocument(plain);await session.close();for(let i=0;i<2;i++){const {session:next,doc:left}=await manager(root,'next'+i).openDocument(file);assert.equal(left.meta.attachments?.[PDF]?.reference,undefined,'taken off by this version, it does not come back');await next.applyDocument({...left,text:left.text+'y\n'});await next.close();}
 const twice=path.join(root,'Twice.nm'),two=inked(texts.none);two.assets['assets/c.pdf']=two.assets[PDF];await nmdoc.write(two,twice,{workRoot:path.join(root,'w')});await oldManifest(root,twice);
 const back=await read(twice);assert.equal(back.meta.attachments?.[PDF]?.reference,undefined,'two PDFs could have it');assert.equal((await inkEntries(twice)).length,1,'and it stays in the file');
});
test('the title, picture, strokes and width of a file nothing links to are there after reopening',async t=>{
 const root=temp(t),file=path.join(root,'N.nm'),title='A file (with) its own name.txt',drawing='assets/d.svg',linked='assets/r.pdf';
 const note={id:'note',text:'[r.pdf]('+linked+')\n',meta:{attachments:{'assets/x.txt':{title,bytes:3,text:'found'},[linked]:{title:'r.pdf',thumbnail:linked+'.preview.png',pages:4}},graphicsPanes:{[drawing]:{version:1,docked:true}},imageWidths:{'assets/p.png':240}},
  assets:{'assets/x.txt':b64('x'),[linked]:b64('%PDF'),[linked+'.preview.png']:b64('preview'),'assets/p.png':b64('png'),[drawing]:b64('<svg/>'),[drawing+'.json']:encoded(sheet(.2,.5))}};
 const check=async(at,what)=>{const back=await read(at);assert.equal(back.meta.attachments['assets/x.txt'].title,title,what);assert.equal(back.meta.attachments[linked].thumbnail,linked+'.preview.png',what);assert.equal(back.meta.imageWidths['assets/p.png'],240,what);
  assert.equal(back.meta.graphicsPanes[drawing].docked,true,what);assert.deepEqual(strokesOf(back,drawing+'.json').map(item=>item.points[0].y),[.2,.5],what);};
 await nmdoc.write(note,file,{workRoot:path.join(root,'w')});await check(file,'written');
 const sessions=manager(root),{doc}=await sessions.openDocument(file);await sessions.save({...doc,text:doc.text+'typed\n'},file,{pack:true});await check(file,'saved');
 const copy=path.join(root,'Copy.nm');await sessions.save({...doc,id:'copy'},copy,{pack:true,replaceAll:true});await check(copy,'Save As');
 const manifest=(await entries(file)).get('manifest.json').toString();assert.doesNotMatch(manifest,/found|"bytes"|"pages"/,'caches are not stored (section 2.3)');
 const moved={...doc,text:doc.text+'\n![p](assets/p.png)\n[x](assets/x.txt)\n![d]('+drawing+')\n'};await sessions.save(moved,file,{pack:true});await check(file,'linked again');assert.equal(JSON.parse((await entries(file)).get('manifest.json')).unplaced,undefined);
 await sessions.get(file).close();
});
test('more of this than a manifest can hold stops the save',async t=>{
 const root=temp(t),file=path.join(root,'N.nm'),assets={},attachments={};for(let i=0;i<500;i++){assets['assets/f'+i+'.txt']=b64('x');attachments['assets/f'+i+'.txt']={title:'T'.repeat(100)+i};}
 await assert.rejects(nmdoc.write({id:'note',text:'x',meta:{attachments},assets},file,{workRoot:path.join(root,'w')}),/does not link to/);assert.ok(!fs.existsSync(file));
});
