// Everything a person sets on a Notepad lives in its Markdown (FORMAT.md, "Metadata in the Markdown").
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const metadata=require('../src/markdown-metadata.cjs'),format=require('../src/notepad-format.cjs'),markdown=require('../src/markdown-files.cjs'),zip=require('../src/zip.cjs'),renderer=require('../src/document-renderer.cjs');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const b64=text=>Buffer.from(text).toString('base64');

// One Notepad carrying every kind of value an older NoteMind kept outside the Markdown.
const SVG='<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>',PNG=Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000','hex');
const assets={'assets/photo.png':PNG.toString('base64'),'assets/drawing.svg':b64(SVG),'assets/drawing.svg.json':b64('{"name":"Drawing","aspect":2,"strokes":[]}'),'assets/report.pdf':b64('%PDF fixture'),'assets/report.pdf.preview.png':PNG.toString('base64'),'assets/pdf-ink-1.json':b64('{"ink":1}')};
const body='# Setup\n\nIntro with a photo.\n\n![Photo](assets/photo.png)\n\n## Old notes\n\n![Drawing](assets/drawing.svg)\n\n[Report.pdf](assets/report.pdf)\n\n```\n![Photo](assets/photo.png){width=99}\n```\n';
const reference={version:1,id:'assets/report.pdf',sourceHash:'a'.repeat(64),ownerId:'note-1',recoveryOwnerId:'note-1',pages:{'2':{asset:'assets/pdf-ink-1.json',revision:'b'.repeat(64),generation:3}}};
const legacyMeta={tags:['work','ideas'],pinned:true,collapsed:['Setup#0','Old notes#0'],imageWidths:{'assets/photo.png':320},graphicsPanes:{'assets/drawing.svg':{version:1,inkOnly:true,docked:false}},attachments:{'assets/report.pdf':{title:'Report.pdf',bytes:12,pages:2,thumbnail:'assets/report.pdf.preview.png',text:'Extracted search text',reference}},quickReference:4};
const expectedMarkdown='---\ntags: [work, ideas]\npinned: true\ncollapsed: ["Setup#0", "Old notes#0"]\nquickReference: 4\n---\n'+
 '# Setup\n\nIntro with a photo.\n\n![Photo](assets/photo.png){width=320}\n\n## Old notes\n\n![Drawing](assets/drawing.svg){.drawing strokes=assets/drawing.svg.json docked=false ink-only=true}\n\n'+
 "[Report.pdf](assets/report.pdf){ink='"+JSON.stringify(reference)+"'}\n\n```\n![Photo](assets/photo.png){width=99}\n```\n";
const cacheOnly={attachments:{'assets/report.pdf':{bytes:12,pages:2,thumbnail:'assets/report.pdf.preview.png',text:'Extracted search text'}}};

function legacyArchive(){
 // Written the way NoteMind 1.10 wrote it: the person's values in manifest.meta, document.md plain Markdown.
 const files={'document.md':Buffer.from(body)};for(const [name,value] of Object.entries(assets))files[name]=Buffer.from(value,'base64');
 const manifest={format:'notemind',version:1,kind:'notepad',id:'note-1',title:'Setup',created:'2026-01-01T00:00:00.000Z',meta:legacyMeta,modified:'2026-01-02T00:00:00.000Z',content:'document.md',files:Object.fromEntries(Object.entries(files).map(([name,data])=>[name,{bytes:data.length,sha256:sha(data)}]))};
 return zip.pack({'manifest.json':Buffer.from(JSON.stringify(manifest,null,2)),...files});
}
const temp=async t=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-meta-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;};

test('front matter and attributes round trip exactly, and only what NoteMind recognises is read as metadata',()=>{
 const meta={tags:['work','a b','#x','true'],pinned:true,collapsed:['Setup#0'],imageWidths:{'assets/my pic.png':200},graphicsPanes:{'assets/d.svg':{version:1}}};
 const text='![P](assets/my%20pic.png)\n\n![D](assets/d.svg)\n\n![Other](https://example.com/x.png){width=40}\n\n`![P](assets/my%20pic.png){width=50}` {width=50}\n\n    ![code](assets/d.svg){width=60}\n\n![P](assets/my%20pic.png){.unknown} and [link](https://x){width=20}\n';
 const written=metadata.serialize(text,meta,{id:'3f2c-id'});
 assert.equal(written.text.split('---\n')[1],'id: 3f2c-id\ntags: [work, a b, "#x", "true"]\npinned: true\ncollapsed: ["Setup#0"]\n');
 assert.match(written.text,/!\[P\]\(assets\/my%20pic\.png\)\{width=200\}\n/);
 assert.match(written.text,/!\[D\]\(assets\/d\.svg\)\{\.drawing strokes=assets\/d\.svg\.json\}/);
 // A literal block that would read as metadata is escaped; other braces, code spans and indented code stay as they are.
 assert.match(written.text,/!\[Other\]\(https:\/\/example\.com\/x\.png\)\\\{width=40\}/);
 assert.match(written.text,/`!\[P\]\(assets\/my%20pic\.png\)\{width=50\}` \{width=50\}/);
 assert.match(written.text,/ {4}!\[code\]\(assets\/d\.svg\)\{width=60\}/);
 assert.match(written.text,/\{width=200\}\{\.unknown\} and \[link\]\(https:\/\/x\)\{width=20\}/);
 assert.deepEqual(written.cache,{});
 const read=metadata.read(written.text,{},{assetNames:['assets/my pic.png','assets/d.svg']});
 assert.equal(read.text,text);assert.equal(read.id,'3f2c-id');assert.deepEqual(read.meta,meta);
 assert.equal(metadata.serialize(read.text,read.meta,{id:read.id}).text,written.text);
 // Widths outside 16..8192, or with units other than px, stay literal.
 for(const literal of ['{width=8}','{width=9000}','{width=20em}','{width=1.5}'])assert.equal(metadata.parse('![a](a.png)'+literal).text,'![a](a.png)'+literal);
 assert.deepEqual(metadata.parse('![a](a.png){width=320px}').meta.imageWidths,{'a.png':320});
 assert.deepEqual(metadata.parse('![a](a.png){width="48"}').meta.imageWidths,{'a.png':48});
});

test('unknown front matter is kept verbatim, known keys are rewritten in place, and a leading rule never turns into metadata',()=>{
 const source='---\ntitle: "Trip: day one"\ndate: 2026-05-01\ntags:\n  - travel\n  - notes\ndraft: true\n---\nBody text\n';
 const read=metadata.read(source,{});
 assert.deepEqual(read.meta.tags,['travel','notes']);assert.equal(read.text,'Body text\n');
 assert.equal(metadata.serialize(read.text,read.meta).text,source,'an untouched file writes back byte for byte');
 const pinned=metadata.serialize(read.text,{...read.meta,pinned:true,tags:['travel']}).text;
 assert.equal(pinned,'---\npinned: true\ntitle: "Trip: day one"\ndate: 2026-05-01\ntags: [travel]\ndraft: true\n---\nBody text\n');
 const untagged=metadata.serialize(read.text,{...read.meta,tags:[]}).text;assert.equal(untagged,'---\ntitle: "Trip: day one"\ndate: 2026-05-01\ndraft: true\n---\nBody text\n');
 // A body that itself starts like front matter gets an empty block in front, so it reads back unchanged.
 const ruled='---\nNote: a setext heading\n---\nrest';
 const saved=metadata.serialize(ruled,{}).text;assert.equal(saved,'---\n---\n'+ruled);assert.equal(metadata.read(saved,{}).text,ruled);
 for(const plain of ['---\n\nA rule then text','---\nNot: closed','- a: b\n---'])assert.equal(metadata.read(plain,{}).text,plain);
 assert.equal(metadata.body('---\ntags: [a]\n---\n![x](x.png){width=40} text'),'![x](x.png) text');
});

test('an older .nm opens with every value, saves them into document.md, and reopens unchanged',async t=>{
 const dir=await temp(t),file=path.join(dir,'Legacy.nm'),bytes=legacyArchive();await fs.writeFile(file,bytes);
 const opened=format.decode(await fs.readFile(file));
 assert.deepEqual(await fs.readFile(file),bytes,'opening never rewrites the file');
 assert.equal(opened.text,body);assert.equal(opened.id,'note-1');
 assert.deepEqual(opened.meta,legacyMeta);
 const saved=format.encode(opened),files=zip.unpack(saved),manifest=JSON.parse(files['manifest.json']);
 assert.equal(files['document.md'].toString('utf8'),expectedMarkdown);
 assert.deepEqual(manifest.meta,cacheOnly,'the manifest keeps only rebuildable caches');
 assert.equal(manifest.id,'note-1');
 const reopened=format.decode(saved);assert.equal(reopened.text,body);assert.deepEqual(reopened.meta,legacyMeta);
 for(const [name,value] of Object.entries(assets))assert.equal(reopened.assets[name],value,name);
 assert.deepEqual(zip.unpack(format.encode(reopened))['document.md'],files['document.md'],'a second save writes the same Markdown');
 // The renderer sees the reopened values: sized picture, editable floating ink-only drawing, attachment card.
 const html=renderer.render(reopened.text,reopened.assets,reopened.meta);
 assert.match(html,/data-image-width style="width:320px"/);assert.match(html,/class="graphics-pane ink-only floating-graphics"/);assert.match(html,/data-attachment="assets\/report.pdf"/);assert.match(html,/2 pages/);
 assert.doesNotMatch(html,/tags:|\{width=320|\{\.drawing|ink=/);
});

test('the Markdown wins over an older manifest, and a manifest written now cannot resurrect cleared values',()=>{
 const doc=format.decode(legacyArchive()),cleared={...doc,meta:{...doc.meta,tags:[],pinned:false,collapsed:[],imageWidths:{},graphicsPanes:{},quickReference:undefined}};
 const files=zip.unpack(format.encode(cleared)),manifest=JSON.parse(files['manifest.json']);
 assert.equal(files['document.md'].toString('utf8').startsWith('# Setup'),true);
 const back=format.decode(format.encode(cleared));
 assert.deepEqual(back.meta.tags,[]);assert.equal(back.meta.pinned,false);assert.deepEqual(back.meta.collapsed,[]);assert.deepEqual(back.meta.imageWidths,{});assert.equal(back.meta.quickReference,undefined);
 for(const key of ['quickReference','frontMatter'])assert.equal(Object.hasOwn(manifest.meta,key),false);
 // A file edited by hand: the Markdown's values replace the manifest's.
 const edited=Buffer.from('---\ntags: [hand]\n---\n![Photo](assets/photo.png){width=100}\n'),rebuilt={...files,'document.md':edited},index=JSON.parse(files['manifest.json']);index.meta={...legacyMeta};index.files['document.md']={bytes:edited.length,sha256:sha(edited)};rebuilt['manifest.json']=Buffer.from(JSON.stringify(index));
 const merged=format.decode(zip.pack(rebuilt));assert.deepEqual(merged.meta.tags,['hand']);assert.equal(merged.meta.imageWidths['assets/photo.png'],100);assert.equal(merged.meta.pinned,true,'values the Markdown does not mention still come from the older manifest');
});

test('an older Markdown Notepad with notemind.json migrates into front matter and attributes without losing anything',async t=>{
 const dir=await temp(t),file=path.join(dir,'Notes.md'),folder=markdown.sidecarFolder(file),meta=structuredClone(legacyMeta);
 await fs.mkdir(path.join(dir,folder));
 const names={};for(const [name,value] of Object.entries(assets)){const target=folder+'/'+path.basename(name);names[name]=target;await fs.writeFile(path.join(dir,target),Buffer.from(value,'base64'));}
 const text=markdown.rewriteAll(body,names),oldMeta=markdown.remapMeta(meta,names);
 await fs.writeFile(file,text);await fs.writeFile(path.join(dir,folder,'notemind.json'),JSON.stringify({sourceName:'Notes.md',id:'md-note',title:'Notes',created:'2026-01-01T00:00:00.000Z',meta:oldMeta,extraAssets:[folder+'/drawing.svg.json',folder+'/pdf-ink-1.json']}));
 const before=await fs.readFile(file),beforeJson=await fs.readFile(path.join(dir,folder,'notemind.json'));
 const opened=await markdown.read(file,before.toString('utf8'));
 assert.deepEqual(await fs.readFile(file),before);assert.deepEqual(await fs.readFile(path.join(dir,folder,'notemind.json')),beforeJson,'opening rewrites nothing');
 assert.equal(opened.id,'md-note');assert.equal(opened.text,text);assert.deepEqual(opened.meta,oldMeta);
 // Save the way main.cjs does: prepare, write the file text, then the cache.
 const prepared=await markdown.prepare(opened,file,{metadata:false});await fs.writeFile(file,markdown.fileText(prepared));await markdown.writeMetadata(prepared,file);
 const written=await fs.readFile(file,'utf8'),cache=JSON.parse(await fs.readFile(path.join(dir,folder,'notemind.json'),'utf8'));
 assert.ok(written.startsWith('---\nid: md-note\ntags: [work, ideas]\npinned: true\n'),written);
 assert.match(written,/\{width=320\}/);assert.match(written,/\{\.drawing strokes=[^}]*\.svg\.json docked=false ink-only=true\}/);assert.match(written,/\{ink='[^']*"asset":"Notes-[^"]*\.json"/);
 for(const key of ['tags','pinned','collapsed','imageWidths','graphicsPanes','quickReference'])assert.equal(Object.hasOwn(cache.meta,key),false,key);
 for(const info of Object.values(cache.meta.attachments)){assert.equal(info.title,undefined);assert.equal(info.reference,undefined);assert.equal(info.pages,2);}
 const reopened=await markdown.read(file,written);
 assert.equal(reopened.id,'md-note');assert.equal(reopened.text,prepared.text);assert.deepEqual(reopened.meta,prepared.meta);
 for(const name of Object.keys(prepared.assets))assert.equal(reopened.assets[name],prepared.assets[name],name);
 // Without the cache file the person's values all survive; only rebuildable caches go.
 await fs.rm(path.join(dir,folder,'notemind.json'));
 const bare=await markdown.read(file,written),pdf=Object.keys(bare.meta.attachments)[0];
 assert.deepEqual(bare.meta.tags,['work','ideas']);assert.equal(bare.meta.pinned,true);assert.deepEqual(bare.meta.collapsed,['Setup#0','Old notes#0']);assert.equal(bare.meta.quickReference,4);
 assert.deepEqual(Object.values(bare.meta.imageWidths),[320]);assert.deepEqual(Object.values(bare.meta.graphicsPanes),[{version:1,inkOnly:true,docked:false}]);
 assert.equal(bare.meta.attachments[pdf].title,'Report.pdf');const ink=bare.meta.attachments[pdf].reference.pages[2].asset;assert.equal(bare.assets[ink],assets['assets/pdf-ink-1.json'],'PDF ink strokes are found from the Markdown alone');
 const drawing=Object.keys(bare.meta.graphicsPanes)[0];assert.equal(bare.assets[drawing+'.json'],assets['assets/drawing.svg.json'],'drawing strokes are found from the Markdown alone');
});

test('the library keeps the full document metadata on open and save, and indexes tags and pins from the Markdown',async t=>{
 const dir=await temp(t),{NotesStore}=require('../src/notes-store.cjs'),store=new NotesStore(path.join(dir,'library')),file=path.join(dir,'Legacy.nm');await fs.writeFile(file,legacyArchive());
 const parsed=format.decode(await fs.readFile(file)),opened=await store.register({path:file,text:parsed.text,assets:parsed.assets,id:parsed.id,meta:parsed.meta});
 assert.equal(opened.meta.imageWidths['assets/photo.png'],320,'picture widths are not dropped when a Notepad opens');
 assert.deepEqual(opened.meta.graphicsPanes['assets/drawing.svg'],{version:1,inkOnly:true,docked:false});assert.equal(opened.meta.quickReference,4);
 const [pinned]=await store.list({pinned:true});assert.equal(pinned.id,opened.id);
 assert.deepEqual((await store.list({tags:['ideas']})).map(record=>record.id),[opened.id]);
 assert.deepEqual((await store.list({query:'Intro with'})).map(record=>record.id),[opened.id]);
 assert.equal((await store.list({query:'pinned: true'})).length,0,'search reads the body, not the front matter');
});
