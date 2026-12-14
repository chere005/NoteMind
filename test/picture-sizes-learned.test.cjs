'use strict';
// Sizes of pictures listed without one (a note first opened from a slow drive lists only its first pictures' sizes) are learned
// right after the note is shown and given to its window, so every picture keeps one height while the scroll bar is dragged.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const lazyAssets=require('../src/archive/lazy-assets.cjs'),{openLazy}=require('../src/archive/nm-v1-lazy.cjs'),{createPictureSizes}=require('../src/main/picture-sizes.cjs');
const {DocumentAssetReferences}=require('../src/document/document-asset-references.cjs'),{create}=require('../src/renderer/image-previews.js');
const {writeVersion1}=require('./helpers/nm-version1.cjs');

function jpeg(width,height,bytes,seed){const head=Buffer.from([0xff,0xd8,0xff,0xe0,0,16,0x4a,0x46,0x49,0x46,0,1,1,0,0,1,0,1,0,0,0xff,0xc0,0,17,8,height>>8,height&255,width>>8,width&255,3,1,0x22,0,2,0x11,1,3,0x11,1]);const body=Buffer.alloc(bytes-head.length-2,seed);return Buffer.concat([head,body,Buffer.from([0xff,0xd9])]);}
const placeholderSize=url=>{const svg=decodeURIComponent(url.split(',')[1].split('#')[0]);return{width:+/width="(\d+)"/.exec(svg)[1],height:+/height="(\d+)"/.exec(svg)[1]};};

test('the sizes of the pictures not listed with one are learned after opening, in the order of the text, and sent with the reference hash',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nm-sizes-learned-'));const sent=[];
 try{
  const pictures={};let text='# Photos\n';
  for(let n=0;n<40;n++){const name='assets/p'+n+'.jpg';pictures[name]=jpeg(n%2?600:800,n%2?800:600,50000,n);text+='\n![P'+n+']('+name+')\n';}
  const file=path.join(dir,'Photos.nm');fs.writeFileSync(file,writeVersion1(text,pictures));
  lazyAssets.onLearnedSizes(list=>sent.push(...list));
  const opened=await openLazy(file,{sizes:createPictureSizes(path.join(dir,'sizes.json'))});
  const unsized=Object.values(opened.doc.assets).filter(asset=>lazyAssets.isLazy(asset)&&!asset.width);
  assert.equal(unsized.length,40-lazyAssets.SIZED_FIRST,'only the first pictures of the text are probed before the text is shown');
  for(const end=Date.now()+5000;sent.length<unsized.length&&Date.now()<end;)await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(sent.length,unsized.length,'every other picture has its size soon after');
  // The hash is the one the window knows the picture by: the lazy reference's sha256.
  const references=new DocumentAssetReferences({files:{},raw:{}}),owner={};
  for(const asset of unsized){const facts=references.registerLazy(owner,require('node:crypto').randomUUID(),asset),learned=sent.find(item=>item.sha256===facts.sha256);
   const n=+/p(\d+)/.exec(asset.entry)[1];assert.deepEqual([learned.width,learned.height],n%2?[600,800]:[800,600],asset.entry);}
  const order=sent.map(item=>+/p(\d+)/.exec(unsized.find(asset=>lazyAssets.referenceHash(asset)===item.sha256).entry)[1]);
  assert.deepEqual(order,[...order].sort((a,b)=>a-b),'in the order of the text');
 }finally{lazyAssets.onLearnedSizes(null);fs.rmSync(dir,{recursive:true,force:true});}
});

test('a learned size replaces the guessed room and the placeholder, so a picture given up out of view keeps its own height',()=>{
 let deliver=null;const refs=new Map();
 const ref=(id,info)=>{const value=Object.freeze({id});refs.set(value,info);return value;};
 const cache=create({lazy:true,isRef:value=>refs.has(value),info:(assets,name)=>refs.get(assets[name]),identity:(assets,name)=>refs.get(assets[name]).sha256,onSizes:fn=>{deliver=fn;}});
 const sha=c=>c.repeat(64);
 const first=ref('a',{bytes:3,chars:4,sha256:sha('a'),mime:'image/jpeg',binaryGraphics:false,width:800,height:600});
 const later=ref('b',{bytes:3,chars:4,sha256:sha('b'),mime:'image/jpeg',binaryGraphics:false});
 const assets={'assets/a.jpg':first,'assets/b.jpg':later};cache.mount({querySelectorAll:()=>[],contains:()=>false,parentElement:null},()=>assets);
 assert.deepEqual(cache.size('assets/a.jpg',first,'image/jpeg'),{width:800,height:600});
 assert.deepEqual(cache.size('assets/b.jpg',later,'image/jpeg'),{width:800,height:600},'an unsized photo takes the first photo\'s room');
 assert.equal(typeof deliver,'function','the window listens for learned sizes');
 assert.equal(deliver([{sha256:'not a hash',width:1,height:1},{sha256:sha('b'),width:-5,height:3}]),0,'invalid sizes are ignored');
 assert.equal(deliver([{sha256:sha('b'),width:600,height:800}]),1);
 assert.deepEqual(cache.size('assets/b.jpg',later,'image/jpeg'),{width:600,height:800});
 assert.deepEqual(placeholderSize(cache.url('assets/b.jpg',later,'image/jpeg')),{width:600,height:800},'its placeholder has its own size');
 assert.equal(deliver([{sha256:sha('b'),width:10,height:10}]),0,'a known size is never changed');
 // A picture first listed after its size was learned takes it at once.
 const again=ref('c',{bytes:3,chars:4,sha256:sha('c'),mime:'image/jpeg',binaryGraphics:false});deliver([{sha256:sha('c'),width:300,height:900}]);
 assets['assets/c.jpg']=again;assert.deepEqual(cache.size('assets/c.jpg',again,'image/jpeg'),{width:300,height:900});
 cache.clear();
});

