// A file that goes into a note never takes the place of another one: what was attached first is still there, byte for byte, after a save.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {fixture}=require('./helpers/insertion-page.cjs'),{AttachmentIO}=require('../src/archive/attachment-io.cjs'),{NmSessions}=require('../src/archive/nm-session.cjs'),nmdoc=require('../src/archive/nm-document.cjs');
const graphics=require('../src/shared/graphics-pane.js'),Document=require('../src/document/document-renderer.cjs');
const b64=value=>Buffer.from(value).toString('base64'),temp=t=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'nm-keep-attach-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;};
function page(){const h=fixture();vm.runInContext(fs.readFileSync(require.resolve('../src/renderer/notes-attachments.js'),'utf8'),h.c);h.attach=async items=>{h.api.attach=async()=>items;await h.c.window.NoteMindAttachments.attach();};return h;}
async function reopened(root,doc){const file=path.join(root,'N.nm'),sessions=new NmSessions({workRoot:path.join(root,'open')});await sessions.save(structuredClone(doc),file,{pack:true});await sessions.get(file)?.close();return nmdoc.read(file,{assets:'inline'});}
// What each link of the text gives when it is followed.
const linked=doc=>[...Document.md.parse(doc.text,{}).flatMap(token=>token.children||[])].filter(token=>token.type==='link_open').map(token=>{const name=Document.resolveAssetName(token.attrGet('href'),doc.assets);return name===null?null:Buffer.from(doc.assets[name],'base64').toString();});

test('files with one name, or names that become one, are all kept: each link gives its own bytes after a save',async t=>{
 const root=temp(t),io=new AttachmentIO({documentIO:{},dialog:{}});t.after(()=>io.dispose());
 const files=[['a','report.txt'],['b','report.txt'],['c','Report.TXT'],['d','my report.txt'],['e','my-report.txt'],['f','my_report.txt'],['g','日本.txt'],['h','日木.txt']].map(([folder,name],i)=>{fs.mkdirSync(path.join(root,folder));const file=path.join(root,folder,name);fs.writeFileSync(file,'content '+i);return file;});
 const items=[];for(const file of files)items.push(await io.import(file));
 for(const together of [true,false]){
  const h=page();if(together)await h.attach(items);else for(const item of items)await h.attach([item]);
  const back=await reopened(path.join(root,'out-'+together),h.a.doc);
  assert.deepEqual(linked(back).sort(),files.map((_,i)=>'content '+i),together?'attached in one go':'attached one after the other');
  assert.equal(new Set(Object.keys(back.assets).map(name=>name.toLowerCase())).size,files.length,'no two names a disk takes for one');
 }
});
test('a second PDF of the same name leaves the first its preview and the ink on its pages',async t=>{
 const root=temp(t),h=page(),hash='a'.repeat(64),ink='assets/pdf-ink-1.json',sheet={name:'p',aspect:1,paper:{kind:'blank',spacing:'medium',colour:'white',pdfReference:{version:1,sourceHash:hash,page:1,aspect:.75}},backdrop:null,strokes:[{colorHex:'#ffaa00',width:3,points:[{x:.1,y:.25},{x:.3,y:.25}]}]};
 const pdf=n=>({name:'assets/r.pdf',assets:{'assets/r.pdf':b64('%PDF '+n),'assets/r.pdf.preview.png':b64('PREVIEW '+n)},info:{title:'r.pdf',pages:n,thumbnail:'assets/r.pdf.preview.png'}});
 await h.attach([pdf(1)]);h.a.doc.assets[ink]=b64(graphics.encode(sheet));h.a.doc.meta.attachments['assets/r.pdf'].reference={version:1,id:'ref',sourceHash:hash,pages:{1:{asset:ink,revision:'x'}}};
 await h.attach([pdf(2)]);
 const [first,second]=Object.entries(h.a.doc.meta.attachments);assert.equal(first[1].pages,1);assert.equal(second[1].pages,2);assert.equal(second[1].reference,undefined);
 assert.equal(h.a.doc.assets[second[1].thumbnail],b64('PREVIEW 2'));assert.equal(h.a.doc.assets[first[1].thumbnail],b64('PREVIEW 1'));
 const back=await reopened(root,h.a.doc);assert.deepEqual(linked(back).sort(),['%PDF 1','%PDF 2']);
 const kept=back.meta.attachments['assets/r.pdf'].reference.pages[1].asset;assert.equal(graphics.decode(Buffer.from(back.assets[kept],'base64')).strokes[0].points[0].y.toFixed(2),'0.25');
});
test('an attached .json is never taken for the sheet of a drawing',async t=>{
 const root=temp(t),h=page(),sheet={name:'d',aspect:1,paper:{kind:'blank',spacing:'medium',colour:'white'},backdrop:null,strokes:[{colorHex:'#ffaa00',width:3,points:[{x:.1,y:.5},{x:.3,y:.5}]}]};
 Object.assign(h.a.doc,{text:'![D](assets/d.svg)\n',assets:{'assets/d.svg':b64('<svg/>'),'assets/d.svg.json':b64(graphics.encode(sheet))},meta:{graphicsPanes:{'assets/d.svg':{version:1}}}});h.source.value=h.a.doc.text;h.source.setSelectionRange(h.source.value.length,h.source.value.length);
 await h.attach([{name:'assets/d.svg.json',assets:{'assets/d.svg.json':b64('{"mine":1}')},info:{title:'d.svg.json'}}]);
 const back=await reopened(root,h.a.doc);assert.deepEqual(linked(back),['{"mine":1}']);
 assert.equal(graphics.decode(Buffer.from(back.assets['assets/d.svg.json'],'base64')).strokes.length,1);
});
test('a picture put into a Notepad behind another one gets a free name with its sheet, and the text names it',()=>{
 const h=fixture(),target=h.notes.captureInsertion();h.a.doc.assets={'assets/p.svg':'OLD','assets/p.svg.json':'OLDSHEET'};h.a.doc.meta={graphicsPanes:{'assets/p.svg':{version:1,ink:'one'}}};h.c.activateTab(h.b);
 assert.equal(h.notes.insertAssetFor(target,'assets/P.svg','NEW',null,'NEWSHEET',null,null,true,undefined,320),true);
 assert.deepEqual({...h.a.doc.assets},{'assets/p.svg':'OLD','assets/p.svg.json':'OLDSHEET','assets/P-2.svg':'NEW','assets/P-2.svg.json':'NEWSHEET'});
 assert.match(h.a.doc.text,/!\[Drawing\]\(assets\/P-2\.svg\)/);assert.equal(h.a.doc.meta.graphicsPanes['assets/p.svg'].ink,'one');assert.equal(h.a.doc.meta.graphicsPanes['assets/P-2.svg'].inkOnly,true);assert.equal(h.a.doc.meta.imageWidths['assets/P-2.svg'],320);
});
// insertAsset of renderer.js in the same page, with the caret in the source.
function direct(h){const code=fs.readFileSync(require.resolve('../src/renderer/renderer.js'),'utf8'),start=code.indexOf('function insertAsset(');Object.assign(h.c,{NoteMindGraphics:graphics,markDirty(){},alert(message){throw Error(message);}});vm.runInContext(code.slice(start,code.indexOf("$('insertImage')",start)),h.c);return h.c.insertAsset;}
test('a picture or drawing put in directly does not take the place of a file with its name; one the note has is shown again as it is',()=>{
 const h=page(),insert=direct(h),doc=h.a.doc,pane={version:1,docked:true,ink:'own-ink'};doc.assets={'assets/d.svg':b64('one'),'assets/d.svg.json':b64('ink'),'assets/p.png':b64('first')};doc.meta={graphicsPanes:{'assets/d.svg':pane}};
 insert('assets/P.png',b64('second'));insert('assets/d.svg',b64('two'),{name:'d',aspect:1,strokes:[]});
 assert.equal(doc.assets['assets/p.png'],b64('first'));assert.equal(doc.assets['assets/P-2.png'],b64('second'));assert.equal(doc.assets['assets/d.svg'],b64('one'));assert.equal(doc.assets['assets/d.svg.json'],b64('ink'));assert.equal(doc.assets['assets/d-2.svg'],b64('two'));assert.ok(doc.assets['assets/d-2.svg.json']);
 assert.match(h.source.value,/\(assets\/P-2\.png\)/);assert.match(h.source.value,/\(assets\/d-2\.svg\)/);
 const names=Object.keys(doc.assets).length;insert('assets/d.svg',b64('one'));assert.equal(Object.keys(doc.assets).length,names);assert.deepEqual({...doc.meta.graphicsPanes['assets/d.svg']},pane);assert.match(h.source.value,/\(assets\/d\.svg\)/);
});
