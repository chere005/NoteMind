// When a note's pictures are shown from display copies, and the copies kept on disk between sessions (image-previews.js
// PICTURE_POLICY, src/main/picture-cache.cjs). A note with few pictures shows a picture's original unless it is large and much
// wider than it is drawn; a heavy note (many pictures, or many megabytes of them) shows a kept copy of nearly every picture, and
// shows the original while that copy is first made. A kept copy is used without reading the original or making it again.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {create}=require('../src/renderer/image-previews.js'),{createPictureCache}=require('../src/main/picture-cache.cjs');
const turn=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setImmediate(r));};
const jpegBytes=n=>{const b=new Uint8Array(n).fill(1);b.set([0xff,0xd8,0xff]);b.set([0xff,0xd9],n-2);return b;};
const webpBytes=(n,size=n-8)=>{const b=Buffer.alloc(n,1);b.write('RIFF',0,'latin1');b.writeUInt32LE(size,4);b.write('WEBP',8,'latin1');return new Uint8Array(b);};
const digest=n=>(n.toString(16)+'a'.repeat(64)).slice(0,64);

// A note view over immutable picture references, its display worker, URL owners and the main-process picture cache all stubbed.
function scene({pictures,bytes=300*1024,width=1050,height=1400,store=new Map(),onDrop=null,failOwner=false,head=null,copyDigest}){
 const refs=new Set(),reads=[],made=[],shown=[],assets={};let id=0;
 const facts=new Map();
 const ref=n=>{const value=Object.freeze({n});refs.add(value);facts.set(value,{bytes,chars:4*Math.ceil(bytes/3),width,height,sha256:digest(n),...(copyDigest?{copyDigest}:{})});return value;};
 const cache={get:async key=>store.has(key)?{bytes:store.get(key),type:'image/jpeg'}:null,put:async(key,value)=>{store.set(key,Uint8Array.from(value));return true;},drop:async key=>{onDrop?.(key);}};
 const display={make:async(source,request)=>{const blob=await source(new AbortController().signal);made.push({...request,input:blob.size});return{bytes:new Uint8Array(5000+made.length),type:request.output};},stats:()=>({})};
 const owners={async create(chunks,settings){if(failOwner&&settings.type&&chunks&&settings.bytes<300*1024)throw Error('The copy does not decode.');let size=0;for await(const piece of chunks)size+=piece.byteLength;const lease={url:'blob:owned-'+(++id),bytes:size,type:settings.type,alive:true,release:async()=>{lease.alive=false;}};shown.push(lease);return lease;},trim(){},stats:()=>({historicalBytes:0})};
 const previews=create({lazy:true,isRef:value=>refs.has(value),info:(set,name)=>facts.get(set[name]),identity:(set,name)=>set[name],ownedSourceChunks:false,
  readChunks:async function*(set,name){reads.push(name);const total=facts.get(set[name]).bytes;for(let at=0;at<total;at+=196608){const piece=new Uint8Array(Math.min(196608,total-at));if(at===0&&head)piece.set(head);yield piece;}},
  urlOwners:owners,display,cache,pixelRatio:()=>1,schedule:()=>{},margin:0,viewport:()=>({top:0,bottom:400}),urls:{createObjectURL:()=>'blob:main-'+(++id),revokeObjectURL(){}}});
 const images=[];
 for(let n=0;n<pictures;n++){const name='assets/word-image-'+n+'.jpg';assets[name]=ref(n);}
 const host={hidden:false,querySelectorAll:()=>images,contains:img=>images.includes(img)};previews.mount(host,()=>assets);
 // Only the first picture is laid out in view (drawn 800 pixels wide); the rest are far below.
 for(let n=0;n<pictures;n++){const name='assets/word-image-'+n+'.jpg',attrs={src:previews.url(name,assets[name],'image/jpeg')},top=n===0?0:100000+n*2000;const img={dataset:{asset:name},getAttribute:key=>attrs[key]??null,removeAttribute:key=>delete attrs[key],getBoundingClientRect:()=>({top,bottom:top+1000,width:800,height:1000}),decode:async()=>{}};Object.defineProperty(img,'src',{get:()=>attrs.src,set:value=>attrs.src=value});images.push(img);}
 const settle=async()=>{for(let i=0;i<4;i++){previews.refresh();await turn();}};
 return{previews,images,reads,made,shown,store,settle,byUrl:url=>shown.find(lease=>lease.url===url)};
}

test('a note with few pictures shows a medium photo from its original, as before',async()=>{
 const s=scene({pictures:3});await s.settle();
 assert.equal(s.made.length,0,'no copy is made: the photo is only 1.09 times wider than drawn');
 assert.equal(s.byUrl(s.images[0].src)?.bytes,300*1024,'the original is shown');
});

test('a heavy note shows the original at once, keeps a copy for next time, and the next session shows only the kept copy',async()=>{
 const store=new Map(),first=scene({pictures:60,store});await first.settle();
 assert.equal(first.byUrl(first.images[0].src)?.bytes,300*1024,'the first visit shows the original without waiting for a copy');
 assert.equal(first.made.length,1,'a copy is made in the background');
 assert.deepEqual({width:first.made[0].width,height:first.made[0].height,output:first.made[0].output,quality:first.made[0].quality},{width:960,height:1280,output:'image/jpeg',quality:0.82});
 assert.deepEqual([...store.keys()],[digest(0)+'-960x1280-jpeg-q82-p3'],'and kept under the source digest, size and encoding');
 const next=scene({pictures:60,store});await next.settle();
 assert.equal(next.byUrl(next.images[0].src)?.bytes,5001,'the next session shows the kept copy');
 assert.equal(next.made.length,0,'without making it again');
 assert.deepEqual(next.reads,[],'and without reading the original');
 // The picture's own bytes are still the original for every reader of them.
 let full;await next.previews.withImage(next.images[0],image=>{full=next.byUrl(image.src)?.bytes;});
 assert.equal(full,300*1024);
});

test('a large photo much wider than drawn is copied first in any note, and the copy is kept',async()=>{
 const store=new Map(),first=scene({pictures:2,bytes:2*1024*1024,width:4032,height:3024,store});await first.settle();
 assert.equal(first.made.length,1);assert.equal(first.made[0].quality,0.9);
 assert.equal(first.byUrl(first.images[0].src)?.bytes,5001,'the copy is what is shown');
 assert.equal(store.size,1);
 const next=scene({pictures:2,bytes:2*1024*1024,width:4032,height:3024,store});await next.settle();
 assert.equal(next.made.length,0);assert.deepEqual(next.reads,[]);
});

test('the picture cache keeps copies by name, refuses anything else, and stays under its size',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nm-picture-cache-')),cache=createPictureCache(root,{maxBytes:25000}),key=n=>digest(n)+'-960x1280-jpeg-q82-p3';
 try{
  assert.equal(await cache.get(key(1)),null);
  assert.equal(await cache.put(key(1),jpegBytes(10000)),true);
  const got=await cache.get(key(1));assert.equal(got.type,'image/jpeg');assert.equal(got.bytes.byteLength,10000);
  assert.equal(await cache.put('../escape',new Uint8Array(4)),false);assert.equal(await cache.put(digest(2)+'-1x1-png-q1',new Uint8Array(4)),false);assert.equal(await cache.put(digest(2)+'-960x1280-jpeg-q82',new Uint8Array(4)),false,'a name without its colour space');assert.equal(await cache.get('../../x'),null);
  for(let n=2;n<6;n++){await cache.put(key(n),jpegBytes(10000));const at=cache.file(key(n)),when=new Date(Date.now()+n*1000);fs.utimesSync(at,when,when);}
  await cache.prune();
  const left=[1,2,3,4,5].filter(n=>fs.existsSync(cache.file(key(n))));
  assert.deepEqual(left,[4,5],'the least recently used copies went first');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('a kept copy is checked when read: a truncated JPEG or a WebP of the wrong size is removed and not returned; put leaves no part file',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nm-picture-cache-')),cache=createPictureCache(root),jk=n=>digest(n)+'-960x1280-jpeg-q82-p3',wk=n=>digest(n)+'-960x1280-webp-q82-p3';
 try{
  assert.equal(await cache.put(jk(1),jpegBytes(5000)),true);assert.equal(await cache.put(wk(1),webpBytes(5000)),true);
  assert.equal((await cache.get(jk(1))).bytes.byteLength,5000);assert.equal((await cache.get(wk(1))).type,'image/webp');
  assert.deepEqual(fs.readdirSync(path.dirname(cache.file(jk(1)))).filter(name=>name.endsWith('.part')),[],'no part file stays');
  await cache.put(jk(2),jpegBytes(5000).subarray(0,3000));await cache.put(wk(2),webpBytes(5000,1234));
  assert.equal(await cache.get(jk(2)),null);assert.equal(await cache.get(wk(2)),null);
  assert.equal(fs.existsSync(cache.file(jk(2))),false);assert.equal(fs.existsSync(cache.file(wk(2))),false);
  assert.equal(await cache.drop(jk(1)),true);assert.equal(fs.existsSync(cache.file(jk(1))),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('a kept copy that fails to display is dropped from the cache',async()=>{
 const store=new Map(),first=scene({pictures:60,store});await first.settle();
 const dropped=[],next=scene({pictures:60,store,onDrop:key=>dropped.push(key),failOwner:true});await next.settle();
 assert.deepEqual(dropped,[digest(0)+'-960x1280-jpeg-q82-p3']);
});

test('a photo listed without a size learns it from its first bytes before its original is shown, then follows the copy rules',async()=>{
 const png=Buffer.alloc(33);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.writeUInt32BE(13,8);png.write('IHDR',12,'latin1');png.writeUInt32BE(1050,16);png.writeUInt32BE(1400,20);
 const sized=scene({pictures:60,width:null,height:null,head:png});await sized.settle();
 assert.equal(sized.reads.filter(name=>name==='assets/word-image-0.jpg').length>=1,true,'its first bytes were read');
 assert.equal(sized.made.length,1,'the copy path ran on the size read from the header');
 assert.deepEqual(sized.made[0].width,960);
 // A header that tells nothing falls back to showing the original, once.
 const blind=scene({pictures:60,width:null,height:null});await blind.settle();
 assert.equal(blind.byUrl(blind.images[0].src)?.bytes,300*1024,'the original is shown');
 assert.equal(blind.reads.filter(name=>name==='assets/word-image-0.jpg').length,2,'one probe read, then the original');
});
test('a display copy is kept under the info copyDigest when there is one, else the reference digest',async()=>{
 const store=new Map(),s=scene({pictures:60,store,copyDigest:'c'.repeat(64)});await s.settle();
 assert.deepEqual([...store.keys()],['c'.repeat(64)+'-960x1280-jpeg-q82-p3']);
});
