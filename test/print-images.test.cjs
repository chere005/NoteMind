const {test}=require('node:test'),assert=require('node:assert/strict');
const {preparePrint}=require('../src/print/print-images.cjs');
test('clean preview uses temporary pictures without changing the source document',async()=>{
 const source={text:'![A](assets/a.png) ![B](assets/print-clean-1.png)',assets:{'assets/a.png':'first','assets/print-clean-1.png':'second','assets/other.pdf':'attachment'}};
 const copy=await preparePrint(source,true,async(data,type,clean)=>{assert.equal(type,'image/png');assert.equal(clean,true);return {data:'clean-'+data};});
 assert.equal(source.assets['assets/a.png'],'first');assert.equal(source.assets['assets/print-clean-1.png'],'second');assert.match(source.text,/assets\/a.png/);
 assert.doesNotMatch(copy.text,/\(assets\/a.png\)/);assert.doesNotMatch(copy.text,/\(assets\/print-clean-1.png\)/);
 assert.equal(Object.values(copy.assets).filter(x=>x.startsWith('clean-')).length,2);assert.equal(copy.assets['assets/other.pdf'],'attachment');
 assert.equal(await preparePrint(source,false,()=>{throw Error('not called')}),source);
});
test('clean PDF keeps picture widths, drawing ownership and attachment thumbnails on the converted assets',async t=>{
 const {ArchiveCodec}=require('../src/archive/archive-codec.cjs');
 const {withInput}=require('../src/document/document-worker-bytes.cjs');
 const {referencedImages}=require('../src/print/print-asset-files.cjs');
 const {printHtml}=require('../src/main/documents.cjs');
 const codec=new ArchiveCodec(),owner=require('node:crypto').randomUUID();
 t.after(()=>codec.dispose());
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
 const upload=await codec.beginRawAsset({owner,bytes:png.length,chars:png.toString('base64').length});
 await codec.appendRawAsset(upload.upload,png,{owner,epoch:upload.epoch,offset:0});
 const raw=await codec.finishRawAsset(upload.upload,{owner,epoch:upload.epoch});
 const lease=await codec.preflightRawAssets([raw],{owner});
 const name='assets/ink panel.png',thumb='assets/scan thumb.png',pdf='assets/scan.pdf';
 const doc={
  text:'![Ink](assets/ink%20panel.png)\n\n![Again][panel]\n\n[Scan](assets/scan.pdf)\n\n[panel]: assets/ink%20panel.png',
  assets:{[name]:raw,[name+'.json']:'ink',[thumb]:png.toString('base64'),'assets/unused.png':'unused'},
  meta:{imageWidths:{[name]:240},graphicsPanes:{[name]:{docked:true}},attachments:{[pdf]:{thumbnail:encodeURI(thumb),pages:3}}}
 };
 const original=structuredClone(doc),seen=[];
 try{
  const copy=await lease.run(()=>preparePrint(doc,true,async data=>{
   seen.push(data);
   return withInput(data,bytes=>{
    assert.deepEqual(Buffer.from(bytes,'base64'),png);
    return {data:Buffer.from(png)};
   },codec);
  }));
  assert.deepEqual(seen,[raw,doc.assets[thumb]]);
  assert.equal(seen[0],raw);
  assert.deepEqual(doc,original);
  const [panel]=Object.keys(copy.meta.imageWidths),preview=copy.meta.attachments[pdf].thumbnail;
  assert.notEqual(panel,name);
  assert.notEqual(preview,thumb);
  assert.deepEqual([...referencedImages(copy)],[panel,preview]);
  assert.deepEqual(copy.meta.graphicsPanes[panel],{docked:true});
  assert.equal(copy.assets[panel+'.json'],'ink');
  const html=printHtml(copy,{files:true,imageUrl:key=>'file:///'+key});
  assert.equal(html.match(/data-image-width style="width:240px"/g)?.length,2);
  assert.ok(html.includes('data-asset="'+preview+'"'));
  assert.ok(!html.includes(raw.rawAssetToken));
 }finally{await lease.release();}
});
