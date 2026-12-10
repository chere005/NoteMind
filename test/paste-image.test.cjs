const {test}=require('node:test'),assert=require('node:assert/strict');
const paste=require('../src/renderer/paste-image.js');
const blob=(type,size)=>({type,size});
function environment({width=4000,height=2000,alpha=false,encoded={}}={}){
 const calls={surface:null,encode:[],closed:0,released:0};
 return {calls,env:{createBitmap:async()=>({width,height,close(){calls.closed++}}),
  surface(w,h){calls.surface=[w,h];return{draw(){},hasAlpha:()=>alpha,encode:async(type,quality)=>{calls.encode.push([type,quality]);return blob(type,encoded[type]??1000)},release(){calls.released++}}}}};
}
test('a large opaque PNG screenshot is stored as JPEG at quality 0.85',async()=>{
 const f=environment({width:2000,height:1200}),file=blob('image/png',6e6),out=await paste.prepare(file,f.env);
 assert.equal(out.type,'image/jpeg');assert.deepEqual(f.calls.encode,[['image/jpeg',0.85]]);assert.deepEqual(f.calls.surface,[2000,1200]);assert.equal(f.calls.closed,1);assert.equal(f.calls.released,1);
});
test('pictures past 3000 px on the long edge are scaled down proportionally',async()=>{
 const f=environment({width:6000,height:3000}),out=await paste.prepare(blob('image/png',9e6),f.env);
 assert.deepEqual(f.calls.surface,[3000,1500]);assert.equal(out.type,'image/jpeg');
});
test('transparent PNGs stay PNG: untouched when small enough, re-encoded as PNG only when scaled',async()=>{
 const small=environment({width:1000,height:1000,alpha:true}),file=blob('image/png',2e6);
 assert.equal(await paste.prepare(file,small.env),file);assert.deepEqual(small.calls.encode,[]);
 const large=environment({width:6000,height:3000,alpha:true}),out=await paste.prepare(file,large.env);
 assert.equal(out.type,'image/png');assert.deepEqual(large.calls.surface,[3000,1500]);
});
test('small pictures, GIFs and SVGs are never re-encoded',async()=>{
 const f=environment();
 for(const file of [blob('image/png',1000),blob('image/gif',9e6),blob('image/svg+xml',9e6),blob('image/avif',9e6)])assert.equal(await paste.prepare(file,f.env),file);
 assert.equal(f.calls.surface,null);
});
test('JPEG and WebP are only touched when they must be scaled',async()=>{
 const f=environment({width:2000,height:1000}),jpeg=blob('image/jpeg',5e6);
 assert.equal(await paste.prepare(jpeg,f.env),jpeg);
 const big=environment({width:5000,height:4000}),out=await paste.prepare(jpeg,big.env);assert.equal(out.type,'image/jpeg');assert.deepEqual(big.calls.surface,[3000,2400]);
});
test('the original bytes are kept when re-encoding is no smaller or the picture cannot be decoded',async()=>{
 const file=blob('image/png',300000),f=environment({width:800,height:600,encoded:{'image/jpeg':400000}});
 assert.equal(await paste.prepare(file,f.env),file);
 const broken={createBitmap:async()=>{throw Error('bad')},surface(){assert.fail('unreachable')}};
 assert.equal(await paste.prepare(file,broken),file);
 const empty=environment({width:0,height:0});assert.equal(await paste.prepare(file,empty.env),file);
});
