// Display-size copies of large pictures (src/renderer/image-display.js, image-display-worker.js, image-previews.js): the note view
// shows a scaled copy, made once and kept, while every reader of the picture's pixels or bytes still gets the original.
const {test}=require('node:test'),assert=require('node:assert/strict'),zlib=require('node:zlib');
const {create:createPreviews}=require('../src/renderer/image-previews.js'),{create:createDisplay}=require('../src/renderer/image-display.js'),{animated}=require('../src/renderer/image-display-worker.js');
const turn=async(n=6)=>{for(let i=0;i<n;i++)await new Promise(r=>setImmediate(r));};

// A PNG with a real header of the given size, padded to `bytes` with a trailing private chunk.
function png(width,height,bytes=0,extra=[]){
 const chunk=(type,body)=>{const length=Buffer.alloc(4);length.writeUInt32BE(body.length);const all=Buffer.concat([Buffer.from(type),body]),crc=Buffer.alloc(4);crc.writeUInt32BE(zlib.crc32(all)>>>0);return Buffer.concat([length,all,crc]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
 const parts=[Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),...extra.map(([type,body])=>chunk(type,body)),chunk('IDAT',Buffer.alloc(8))];
 const used=parts.reduce((s,p)=>s+p.length,0)+12+12;if(bytes>used)parts.push(chunk('nmPd',Buffer.alloc(bytes-used,7)));
 parts.push(chunk('IEND',Buffer.alloc(0)));return Buffer.concat(parts);
}

function scene({display,pixelRatio=2,width=200,options={}}={}){
 const sources=[],copies=[],assets={};let images=[],id=0;
 const owners={async create(chunks,settings){const parts=[];for await(const bytes of chunks){parts.push(Buffer.from(bytes));}const lease={url:'blob:owned-'+(++id),bytes:settings.bytes,type:settings.type,data:Buffer.concat(parts),alive:true,release(){this.alive=false;return Promise.resolve();}};sources.push(lease);return lease;},trim(){},stats:()=>({historicalBytes:0,liveURLs:sources.filter(l=>l.alive).length})};
 const maker=display===null?null:display||{make:async(source,request)=>{const blob=await source(new AbortController().signal);copies.push({bytes:blob.size,...request});return{bytes:new Uint8Array(1000+copies.length),type:request.output};},stats:()=>({})};
 const cache=createPreviews({lazy:true,urlOwners:owners,display:maker,pixelRatio:()=>pixelRatio,schedule:()=>{},margin:0,viewport:()=>({top:0,bottom:400}),urls:{createObjectURL:()=>'blob:main-'+(++id),revokeObjectURL(){}},...options});
 const host={hidden:false,querySelectorAll:()=>images,contains:img=>images.includes(img)};cache.mount(host,()=>assets);
 function image(name,bytes,top=0){const data=bytes.toString('base64');assets[name]=data;const attrs={src:cache.url(name,data,name.endsWith('.svg')?'image/svg+xml':'image/png')},img={dataset:{asset:name},top,getAttribute:key=>attrs[key]??null,removeAttribute:key=>delete attrs[key],getBoundingClientRect(){return{top:this.top,bottom:this.top+300,width:this.drawn??width,height:300};},decode:async()=>{}};Object.defineProperty(img,'src',{get:()=>attrs.src,set:value=>attrs.src=value});Object.defineProperty(img,'width',{set:value=>attrs.width=String(value),get:()=>Number(attrs.width)});Object.defineProperty(img,'height',{set:value=>attrs.height=String(value),get:()=>Number(attrs.height)});images.push(img);return img;}
 return{cache,image,assets,sources,copies,set images(value){images=value;}};
}

test('a large picture is shown from a display-size copy, made once; its original is what pinned readers get',async()=>{
 const s=scene(),original=png(4000,3000,400*1024),img=s.image('img/photo.png',original);
 s.cache.refresh();await turn();
 assert.equal(s.copies.length,1,'one copy is made');
 assert.deepEqual({width:s.copies[0].width,height:s.copies[0].height,bytes:s.copies[0].bytes},{width:480,height:360,bytes:original.length},'scaled to the drawn width times the pixel ratio, from the whole original');
 assert.equal(s.sources.length,1);assert.equal(s.sources[0].data.length,1001,'the shown URL holds only the copy');assert.equal(s.sources[0].type,'image/webp');
 assert.equal(img.src,s.sources[0].url);
 assert.equal(img.getAttribute('width'),'4000','the picture still reserves the original size');
 // The picture editor, copy and rotate pin the picture and read its full pixels.
 let seen;await s.cache.withImage(img,image=>{seen=image.src;});
 const full=s.sources.find(source=>source.data.equals(original));
 assert.ok(full,'the original bytes become a URL for the pinned reader');assert.equal(seen,full.url);
 s.cache.refresh();await turn();
 assert.equal(s.sources.find(source=>source.url===img.src)?.data.length,1001,'after the reader is done the copy is shown again');
 assert.equal(s.copies.length,1,'the kept copy is reused');
 // Scrolled far away and back: no new copy and no new read of the original.
 const reads=s.sources.length;img.top=5000;s.cache.refresh();assert.match(img.src,/^data:/);img.top=0;s.cache.refresh();await turn();
 assert.equal(s.copies.length,1);assert.ok(s.sources.slice(reads).every(source=>source.data.length===1001));assert.match(img.src,/^blob:owned/);
 s.cache.clear();
});

test('after a pinned reader is done, a picture shown from its copy no longer holds its original',async()=>{
 // A 12-megapixel original is over the decoded budget on its own: once the copy is shown again it must not stay in use.
 const s=scene(),original=png(4000,3000,400*1024),img=s.image('img/photo.png',original);
 s.cache.refresh();await turn();
 await s.cache.withImage(img,image=>{assert.ok(s.sources.find(source=>source.url===image.src).data.equals(original));});
 s.cache.refresh();await turn();
 assert.equal(s.sources.find(source=>source.url===img.src)?.data.length,1001,'the kept copy is shown again');assert.equal(s.copies.length,1);
 assert.equal(s.sources.find(source=>source.data.equals(original)).alive,false,'the original URL made for the reader is given up');
 const stats=s.cache.stats();assert.equal(stats.active,1,'only the copy is in use');assert.equal(stats.blobBytes,1001);assert.equal(stats.estimatedDecodedBytes,480*360*4);
 img.top=5000;s.cache.refresh();assert.equal(s.cache.stats().active,0,'out of view: nothing is in use');
 img.top=0;s.cache.refresh();await turn();assert.equal(img.src.startsWith('blob:owned'),true);assert.equal(s.cache.stats().active,1);
 await s.cache.withImage(img,()=>{assert.equal(s.cache.stats().active,1,'while pinned the original is in use, not the copy');});
 s.cache.clear();
});

test('a picture drawn larger without a scroll (zoom, a wider column, a sharper screen) gets a larger copy',async()=>{
 const observed=[];let notify=null,pending=null;
 class Sizes{constructor(callback){notify=callback;}observe(img,settings){observed.push([img,settings?.box]);}unobserve(img){const at=observed.findIndex(([seen])=>seen===img);if(at>=0)observed.splice(at,1);}disconnect(){observed.length=0;}}
 const s=scene({options:{ResizeObserver:Sizes,schedule:fn=>{pending=fn;}}}),img=s.image('img/photo.png',png(4000,3000,400*1024));
 s.cache.refresh();await turn();
 assert.deepEqual(observed.map(([seen,box])=>[seen===img,box]),[[true,'device-pixel-content-box']],'its drawn size is watched in device pixels');
 assert.equal(s.copies.at(-1).width,480);const small=img.src;
 img.drawn=600;pending=null;notify([]);assert.equal(typeof pending,'function','a size change looks at the pictures again');pending();await turn();
 assert.equal(s.copies.at(-1).width,1280,'600 CSS pixels at 2x: the next step up');assert.notEqual(img.src,small);
 assert.equal(s.sources.find(source=>source.url===img.src)?.data.length,1000+s.copies.length,'the larger copy is shown');
 s.images=[];s.cache.refresh();assert.equal(observed.length,0,'a picture no longer in the note is not watched');
 s.cache.clear();
});

test('a lease (print, export) is always the original picture',async()=>{
 const s=scene(),original=png(4000,3000,400*1024);s.image('img/photo.png',original);s.cache.refresh();await turn();
 const lease=await s.cache.leaseAsync('img/photo.png',s.assets['img/photo.png'],'image/png');
 assert.ok(s.sources.find(source=>source.url===lease.url).data.equals(original));lease.release();s.cache.clear();
});

test('small, vector and already small enough pictures, and drawings, show their original',async()=>{
 const s=scene(),small=s.image('img/small.png',png(560,420,400*1024)),tiny=s.image('img/tiny.png',png(4000,3000,1000),10),vector=s.image('img/v.svg',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="3000"/>'+' '.repeat(300*1024)),20);
 const drawing=s.image('img/drawing.png',png(4000,3000,400*1024),30);drawing.closest=selector=>selector==='.graphics-pane'?{}:null;
 s.cache.refresh();await turn();
 assert.equal(s.copies.length,0);assert.equal(s.sources.length,4);for(const img of [small,tiny,vector,drawing])assert.match(img.src,/^blob:owned/);
 s.cache.clear();
});

test('the copy width follows the drawn width and the pixel ratio, in steps',async()=>{
 const s=scene({pixelRatio:1.5,width:640}),img=s.image('img/photo.png',png(4000,3000,400*1024));s.cache.refresh();await turn();
 assert.deepEqual([s.copies[0].width,s.copies[0].height],[960,720]);assert.equal(img.src,s.sources[0].url);s.cache.clear();
 const wide=scene({pixelRatio:2,width:1600});wide.image('img/photo.png',png(4000,3000,400*1024));wide.cache.refresh();await turn();
 assert.equal(wide.copies.length,0,'wider than the largest step: the original');wide.cache.clear();
});

test('a copy that cannot be made falls back to the original, once',async()=>{
 let calls=0;const s=scene({display:{make:async()=>{calls++;throw Error('animated');},stats:()=>({})}}),original=png(4000,3000,400*1024),img=s.image('img/photo.png',original);
 s.cache.refresh();await turn();s.cache.refresh();await turn();
 assert.equal(calls,1);assert.ok(s.sources.at(-1).data.equals(original));assert.equal(img.src,s.sources.at(-1).url);
 s.cache.refresh();await turn();assert.equal(calls,1);s.cache.clear();
});

test('without a display worker every picture shows its original',async()=>{
 const s=scene({display:null}),original=png(4000,3000,400*1024),img=s.image('img/photo.png',original);s.cache.refresh();await turn();
 assert.equal(s.sources.length,1);assert.ok(s.sources[0].data.equals(original));assert.equal(img.src,s.sources[0].url);s.cache.clear();
});

test('animated PNG and WebP keep their original',()=>{
 assert.equal(animated('image/png',png(10,10,0,[['acTL',Buffer.alloc(8)]])),true);
 assert.equal(animated('image/png',png(10,10)),false);
 const webp=Buffer.alloc(30);webp.write('RIFF',0);webp.write('WEBP',8);webp.write('VP8X',12);webp[20]=2;assert.equal(animated('image/webp',webp),true);webp[20]=0;assert.equal(animated('image/webp',webp),false);
 assert.equal(animated('image/jpeg',Buffer.alloc(10)),false);
});

function fakeWorkers(){
 const made=[];class FakeWorker{constructor(url){this.url=url;this.posted=[];this.terminated=false;made.push(this);}postMessage(packet){this.posted.push(packet);}terminate(){this.terminated=true;}answer(index,value){const packet=this.posted[index];this.onmessage({data:{id:packet.id,...value}});}}
 return{made,FakeWorker};
}
test('display copies run at most maxJobs at a time and the idle worker is ended',async()=>{
 const {made,FakeWorker}=fakeWorkers(),timers=[];const display=createDisplay({WorkerClass:FakeWorker,maxJobs:2,schedule:(fn,ms)=>{const t={fn,ms,live:true};timers.push(t);return t;},cancel:t=>{if(t)t.live=false;}});
 const blob={size:10},ask=()=>display.make(blob,{width:10,height:10,type:'image/png',output:'image/webp'});
 const a=ask(),b=ask(),c=ask();assert.equal(made.length,1);assert.equal(made[0].posted.length,2,'two at a time');
 made[0].answer(0,{buffer:new Uint8Array([1,2,3]).buffer,type:'image/webp'});const first=await a;assert.deepEqual([...first.bytes],[1,2,3]);assert.equal(first.type,'image/webp');
 assert.equal(made[0].posted.length,3,'the queued copy starts');
 made[0].answer(1,{error:'bad picture'});await assert.rejects(b,/bad picture/);
 made[0].answer(2,{buffer:new Uint8Array([9]).buffer,type:'image/jpeg'});await c;
 const idle=timers.filter(t=>t.live&&t.ms===4000);assert.equal(idle.length,1);idle[0].fn();assert.equal(made[0].terminated,true);assert.equal(display.stats().worker,false);
 const d=ask();assert.equal(made.length,2,'a new worker for new work');made[1].answer(0,{buffer:new Uint8Array([5]).buffer,type:'image/webp'});await d;
 display.dispose();
});

test('a cancelled copy is dropped from the queue or ignored when it finishes; a stopped worker fails its copies',async()=>{
 const {made,FakeWorker}=fakeWorkers();const display=createDisplay({WorkerClass:FakeWorker,maxJobs:1,schedule:()=>null,cancel:()=>{}});
 const running=new AbortController(),queued=new AbortController(),blob={size:1},request={width:1,height:1,type:'image/png',output:'image/webp'};
 const a=display.make(blob,request,{signal:running.signal}),b=display.make(blob,request,{signal:queued.signal}),c=display.make(blob,request);
 queued.abort();await assert.rejects(b,{name:'AbortError'});running.abort();
 assert.equal(made[0].posted.length,1,'the running copy keeps its slot until the worker answers');
 made[0].answer(0,{buffer:new Uint8Array([1]).buffer,type:'image/webp'});await assert.rejects(a,{name:'AbortError'});
 assert.equal(made[0].posted.length,2);made[0].onerror();await assert.rejects(c,/stopped/);assert.equal(made[0].terminated,true);
 display.dispose();await assert.rejects(display.make(blob,request),/closing/);
});

test('the waiting copy nearest the view goes first, and its original is read only when its turn comes',async()=>{
 const {made,FakeWorker}=fakeWorkers(),reads=[];const display=createDisplay({WorkerClass:FakeWorker,maxJobs:1,schedule:()=>null,cancel:()=>{}});
 const request={width:1,height:1,type:'image/png',output:'image/webp'},source=name=>async()=>{reads.push(name);return{size:1,name};};
 const ranks={far:900,near:10};
 const first=display.make(source('first'),request),far=display.make(source('far'),request,{rank:()=>ranks.far}),near=display.make(source('near'),request,{rank:()=>ranks.near});
 await turn();assert.deepEqual(reads,['first']);
 made[0].answer(0,{buffer:new Uint8Array([1]).buffer,type:'image/webp'});await first;await turn();
 assert.deepEqual(reads,['first','near']);assert.equal(made[0].posted[1].blob.name,'near');
 ranks.far=0;made[0].answer(1,{buffer:new Uint8Array([1]).buffer,type:'image/webp'});await near;await turn();
 assert.deepEqual(reads,['first','near','far']);made[0].answer(2,{buffer:new Uint8Array([1]).buffer,type:'image/webp'});await far;
 display.dispose();
});
