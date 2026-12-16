const {test}=require('node:test'),assert=require('node:assert/strict'),{html,images,TEXT_LIMIT}=require('../src/print/print-preview.cjs'),{printHtml}=require('../src/main/documents.cjs');
function fixture(){const assets={};for(let i=0;i<100;i++)assets['assets/page-'+i+'.svg']=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="2400"><rect width="1800" height="2400" fill="white"/>'+ ' '.repeat(100000)+i+'</svg>').toString('base64');return{text:Object.keys(assets).map((name,index)=>'# Page '+index+'\n\n![Page]('+name+')').join('\n\n'),assets,meta:{}};}
test('one hundred large page images produce a bounded layout preview while full output retains every original page',()=>{
 const doc=fixture(),preview=html(doc);assert.ok(preview.length<100000);assert.equal((preview.match(/data-asset=/g)||[]).length,100);assert.equal((preview.match(/width="1800" height="2400"/g)||[]).length,100);assert.ok(!preview.includes(doc.assets['assets/page-0.svg']));assert.match(preview,/img-src data: blob:/);const full=printHtml(doc);assert.equal((full.match(/data:image\/svg\+xml;base64,/g)||[]).length,100);assert.ok(full.includes(doc.assets['assets/page-99.svg']));assert.ok(!full.includes('notemind-preview-truncated'));assert.equal(Object.keys(doc.assets).length,100);
});
test('only the requested visible-page images are converted and thumbnail pixels stay bounded',async()=>{
 const doc=fixture(),subset={...doc,assets:Object.fromEntries(Object.entries(doc.assets).slice(0,2))},calls=[];const result=await images(subset,{clean:true},async(...args)=>{calls.push(args);return {data:Buffer.from('thumbnail').toString('base64')};});assert.equal(calls.length,2);assert.ok(calls.every(call=>call[2]===true&&call[3]<=512));assert.deepEqual(Object.keys(result.assets),Object.keys(subset.assets));assert.equal(doc.assets['assets/page-0.svg'],subset.assets['assets/page-0.svg']);assert.notEqual(result.assets['assets/page-0.svg'],doc.assets['assets/page-0.svg']);
 const many=[];await images(doc,{},async(...args)=>{many.push(args[3]);return {data:''};});assert.ok(100*many[0]**2<=4*1024*1024);
});
test('long text preview truncation never truncates full print output',()=>{
 const text='Start '+ 'x'.repeat(TEXT_LIMIT)+' Final preserved tail',doc={text,assets:{},meta:{}},preview=html(doc),full=printHtml(doc);assert.match(preview,/notemind-preview-truncated/);assert.ok(!preview.includes('Final preserved tail'));assert.ok(full.includes('Final preserved tail'));assert.equal(doc.text,text);
});
test('attachment thumbnails follow the bounded image callback instead of embedding base64',()=>{
 const data=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"/>').toString('base64'),doc={text:'[PDF](assets/document.pdf)',assets:{'assets/document.pdf':'cGRm','assets/thumbnail.png':data},meta:{attachments:{'assets/document.pdf':{thumbnail:'assets/thumbnail.png',title:'PDF'}}}};const preview=html(doc);assert.ok(!preview.includes(data));assert.match(preview,/data-asset="assets\/thumbnail.png"/);assert.match(preview,/width="600" height="900"/);
});
test('private raw assets reserve exact layout dimensions without reading, hashing or embedding source bytes',()=>{const {randomUUID}=require('node:crypto'),asset={rawAssetToken:randomUUID(),bytes:48*1024*1024,chars:64*1024*1024,epoch:1},doc={text:'![Scan](assets/scan.png)',assets:{'assets/scan.png':asset},meta:{}},preview=html(doc,{dimensions:new Map([['assets/scan.png',{width:3000,height:4000}]])});assert.match(preview,/width="3000" height="4000"/);assert.ok(preview.length<10000);assert.ok(!preview.includes(asset.rawAssetToken));assert.ok(!preview.includes('[object Object]'));assert.equal(doc.assets['assets/scan.png'],asset)});
test('image-only print documents preserve attachment cards using metadata and thumbnails without source PDF bytes',()=>{const doc={text:'[Source](assets/source.pdf)',assets:{'assets/thumb.png':'AQID'},meta:{attachments:{'assets/source.pdf':{title:'Source PDF',pages:3,thumbnail:'assets/thumb.png'}}}},preview=html(doc);assert.match(preview,/attachment-card/);assert.match(preview,/data-asset="assets\/thumb.png"/);assert.match(preview,/3 pages/);assert.ok(!preview.includes('[object Object]'))});

test('sizing a partial preview reads one header per visible reference and skips unreferenced and truncated images',async()=>{
 const raw=()=>({rawAssetToken:require('node:crypto').randomUUID(),bytes:90000,chars:120000,epoch:1});
 const first=raw(),unused=raw(),last=raw(),read=[];
 const doc={text:'![A](assets/one.svg)\n\n![B](assets/one.svg)\n\n'+'x'.repeat(TEXT_LIMIT)+'\n\n![Last](assets/last.svg)',
  assets:{'assets/one.svg':first,'assets/unused.svg':unused,'assets/last.svg':last}};
 const storage={async readRawAsset(data,{length}){
  read.push(data);assert.equal(length,65536);
  return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="240"/>');
 }};
 const markup=await require('../src/print/print-preview.cjs').layout(doc,{storage,measure:()=>assert.fail('decoded a complete picture')});
 assert.deepEqual(read,[first]);
 assert.equal(markup.match(/width="500" height="240"/g).length,2);
 assert.match(markup,/notemind-preview-truncated/);
});
