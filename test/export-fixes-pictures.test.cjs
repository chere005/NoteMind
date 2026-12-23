// Word export finishes when a picture cannot go into the file: its description and address stand in, nothing is fetched, and the person is told.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {ArchiveCodec}=require('../src/archive/archive-codec.cjs'),{exportWordWithMedia}=require('../src/word/word-export-media.cjs'),{exportWord}=require('../src/main/documents.cjs'),zip=require('../src/archive/zip.cjs');
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64').toString('base64');
const words=xml=>xml.split('</w:p>').map(p=>[...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m=>m[1]).join('')).filter(Boolean);
async function run(t,doc,{convertImageFile=()=>assert.fail('no conversion expected'),...options}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-export-pictures-')),storage=new ArchiveCodec({idleMs:1}),file=path.join(root,'export.docx');
 t.after(async()=>{await storage.dispose();await fs.rm(root,{recursive:true,force:true});});
 const receipt=await exportWordWithMedia({title:'Pictures',meta:{},assets:{},...doc},file,options,{storage,tempRoot:root,convertImageFile}),files=zip.unpack(await fs.readFile(file));
 assert.deepEqual(await fs.readdir(root),['export.docx'],'no spool is left behind');
 return{receipt,files,xml:files['word/document.xml'].toString(),rels:files['word/_rels/document.xml.rels'].toString()};
}
test('a web picture and a missing picture leave their description and address, and the warning names both',async t=>{
 const {receipt,files,xml,rels}=await run(t,{text:'Before ![logo](https://a.b/logo.png?x=1&y=2) after\n\n![](img/gone%20file.png)\n\n[![badge](https://a.b/badge.svg)](https://a.b/build)\n\n![kept](img/kept.png)',assets:{'img/kept.png':pixel}});
 assert.equal(receipt.committed,true);
 assert.deepEqual(words(xml),['Before logo (https://a.b/logo.png?x=1&amp;y=2) after','Image (img/gone file.png)','badge (https://a.b/badge.svg)']);
 assert.equal((xml.match(/<w:drawing>/g)||[]).length,1,'the picture that exists is still a picture');
 assert.equal(Object.keys(files).filter(name=>name.startsWith('word/media/')).length,1);
 // Word loads external image relationships itself, so none may exist; the only outside target is the link the person wrote.
 assert.deepEqual([...rels.matchAll(/Target="([^"]*)" TargetMode="External"/g)].map(m=>m[1]),['https://a.b/build']);
 assert.equal(receipt.warnings.length,1);
 for(const part of ['logo (https://a.b/logo.png?x=1&y=2)','Image (img/gone file.png)','badge (https://a.b/badge.svg)'])assert.ok(receipt.warnings[0].includes(part),part);
 assert.doesNotMatch(receipt.warnings[0],/kept/);
});
test('a document whose pictures all export gives no warning',async t=>{
 const {receipt}=await run(t,{text:'![kept](img/kept.png)',assets:{'img/kept.png':pixel}});assert.deepEqual(receipt.warnings||[],[]);
});
test('embedded picture data is never written out as text, and a long list of pictures stays short in the warning',async t=>{
 const {receipt,xml}=await run(t,{text:'![inline](data:image/png;base64,'+pixel+')\n\n'+Array.from({length:30},(_,i)=>'![p'+i+'](https://a.b/'+i+'.png)').join('\n\n')});
 assert.equal(words(xml)[0],'inline (data:image/png)');assert.equal(words(xml).length,31);
 assert.match(receipt.warnings[0],/and 21 more\.$/);assert.ok(receipt.warnings[0].length<1000);
});
test('empty, damaged and unconvertible pictures are left out; a cancelled export still stops',async t=>{
 const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>').toString('base64'),damaged=Buffer.from('not a picture at all').toString('base64');
 const doc={text:'![empty](img/empty.png)\n\n![damaged](img/damaged.png)\n\n![vector](img/a.svg) ![again](img/a.svg)\n\n![kept](img/kept.png)',assets:{'img/empty.png':'','img/damaged.png':damaged,'img/a.svg':svg,'img/kept.png':pixel}};
 let calls=0;const {receipt,xml}=await run(t,doc,{convertImageFile:async()=>{calls++;throw Error('Image conversion timed out.');}});
 assert.deepEqual(words(xml),['empty (img/empty.png)','damaged (img/damaged.png)','vector (img/a.svg) again (img/a.svg)']);
 assert.equal((xml.match(/<w:drawing>/g)||[]).length,1);assert.equal(receipt.warnings.length,1);assert.ok(calls>=1);
 const controller=new AbortController();
 await assert.rejects(run(t,doc,{signal:controller.signal,convertImageFile:async()=>{controller.abort();throw Error('stopped');}}),{name:'AbortError'});
});
test('the buffered Word writer leaves the same text for a missing picture',async()=>{
 const xml=zip.unpack(await exportWord({text:'Before ![logo](https://a.b/logo.png) after',assets:{}}))['word/document.xml'].toString();
 assert.deepEqual(words(xml),['Before logo (https://a.b/logo.png) after']);
});
// A picture of 400 by 300, to be resized.
function picture(width,height){
 const zlib=require('node:zlib'),chunk=(type,data)=>{const body=Buffer.concat([Buffer.from(type),data]),out=Buffer.alloc(body.length+8);out.writeUInt32BE(data.length,0);body.copy(out,4);out.writeUInt32BE(zlib.crc32(body)>>>0,body.length+4);return out;};
 const head=Buffer.alloc(13),rows=Buffer.alloc((width*3+1)*height,200);head.writeUInt32BE(width,0);head.writeUInt32BE(height,4);head[8]=8;head[9]=2;for(let y=0;y<height;y++)rows[y*(width*3+1)]=0;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',zlib.deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
const sizes=xml=>[...xml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)].map(m=>[m[1]/9525,m[2]/9525]);
test('a picture that was resized has that width in the Word file, and one that was not keeps its own',async t=>{
 const wide=picture(400,300),assets={'img/a.png':wide,'img/b c.png':wide,'img/d.png':wide,'img/e.png':wide};
 const {xml}=await run(t,{text:'![a](img/a.png)\n\n![b](img/b%20c.png)\n\n![d](img/d.png)\n\n- item\n\n  ![a](img/a.png)\n\n| x | y |\n| --- | --- |\n| ![e](img/e.png) | z |',assets,meta:{imageWidths:{'img/a.png':200,'img/b c.png':520,'img/e.png':100,'img/gone.png':300}}});
 assert.deepEqual(sizes(xml),[[200,150],[520,390],[400,300],[200,150],[100,75]]);
 // A width that is no width, and one wider than the page, leave the picture inside the page.
 const odd=await run(t,{text:'![a](img/a.png)\n\n![d](img/d.png)',assets,meta:{imageWidths:{'img/a.png':'200','img/d.png':4000}}});
 assert.deepEqual(sizes(odd.xml),[[400,300],[560,420]]);
});
