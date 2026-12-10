const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),{randomUUID}=require('node:crypto'),{DocumentAssetSessions}=require('../src/document/document-asset-sessions.cjs'),tick=()=>new Promise(setImmediate);
const owner=()=>Object.assign(new EventEmitter(),{isDestroyed:()=>false}),descriptor=()=>({rawAssetToken:randomUUID(),bytes:4,chars:8,epoch:1}),deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{promise,resolve}};
test('closing an image-heavy document releases its assets in one batch before retiring the owner', async () => {
 const who=owner(),gate=deferred(),calls=[];
 const raw={releaseRawAssets:async (_owner,tokens)=>{calls.push(tokens);if(tokens)await gate.promise;}};
 const assets=new DocumentAssetSessions({raw}),state=assets.session(who);
 const photos=Array.from({length:24},descriptor);
 for(const photo of photos)assets.remember(state,randomUUID(),photo);
 const quit=assets.dispose();
 await tick();
 assert.deepEqual(calls,[photos.map(photo=>photo.rawAssetToken)]);
 assert.equal(assets.total().bytes,24*8);
 gate.resolve();
 await quit;
 assert.deepEqual(calls,[photos.map(photo=>photo.rawAssetToken),undefined]);
 assert.equal(assets.total().bytes,0);
});
test('global asset disposal closes new owners and joins an accepted raw consumer before owner release',async()=>{
 const entered=deferred(),gate=deferred(),who=owner(),released=[],raw={preflightRawAssets:async()=>({run:fn=>fn(),release:async()=>{}}),releaseRawAssets:async(...args)=>released.push(args)},assets=new DocumentAssetSessions({raw}),packet={version:1,operation:'autosave',document:{text:'Ink'},assets:{},added:{}};const work=assets.run(who,packet,async()=>{entered.resolve();await gate.promise;return null});await entered.promise;let disposed=false;const disposing=Promise.resolve(assets.dispose()).then(()=>disposed=true);await tick();assert.equal(disposed,false);assert.equal(released.length,0);assert.throws(()=>assets.session(owner()),/closed/);gate.resolve();await work;await disposing;assert.equal(assets.states.size,0);assert.equal(released.length,1);
});
test('asset disposal joins a pending upload start and its backend cancellation ACK',async()=>{
 const started=deferred(),gate=deferred(),cancelled=deferred(),ack=deferred(),who=owner(),assets=new DocumentAssetSessions({raw:{beginRawAsset:async()=>{started.resolve();await gate.promise;return{upload:'backend',epoch:1}},cancelRawAsset:async()=>{cancelled.resolve();await ack.promise},releaseRawAssets:async()=>{}}}),opening=assets.beginUpload(who,{name:'assets/a.bin',bytes:4,chars:8}),rejected=assert.rejects(opening,/closed/);await started.promise;let disposed=false;const disposing=Promise.resolve(assets.dispose()).then(()=>disposed=true);await tick();assert.equal(disposed,false);assert.equal(assets.total().bytes,8);gate.resolve();await cancelled.promise;assert.equal(disposed,false);assert.equal(assets.total().bytes,8);ack.resolve();await rejected;await disposing;assert.equal(assets.total().bytes,0);assert.equal(assets.uploads.size,0);
});
test('failed upload cancellation keeps quota and backend authority until a retry succeeds',async()=>{
 let fail=true,cancels=0;const who=owner(),assets=new DocumentAssetSessions({raw:{beginRawAsset:async()=>({upload:'backend',epoch:1}),cancelRawAsset:async()=>{cancels++;if(fail)throw Error('backend cancel failed')},releaseRawAssets:async()=>{}}});await assets.beginUpload(who,{name:'assets/a.bin',bytes:4,chars:8});await assert.rejects(assets.dispose(),/cancel failed|cleanup could not finish/);assert.equal(assets.uploads.size,1);assert.equal(assets.total().bytes,8);fail=false;await assets.dispose();assert.equal(cancels,2);assert.equal(assets.uploads.size,0);assert.equal(assets.total().bytes,0);
});
test('failed transfer lease release remains retryable and keeps its owned bytes charged',async()=>{
 let fail=true,releases=0;const who=owner(),value=descriptor(),assets=new DocumentAssetSessions({raw:{preflightRawAssets:async()=>({run:fn=>fn(),release:async()=>{releases++;if(fail)throw Error('lease release failed')}}),releaseRawAssets:async()=>{}}});await assets.load(who,async()=>({text:'Ink',assets:{'assets/a.bin':value}}));await assert.rejects(assets.dispose(),/lease release failed|cleanup could not finish/);assert.equal(assets.readers.size,1);assert.equal(assets.total().bytes,8);fail=false;await assets.dispose();assert.equal(releases,2);assert.equal(assets.readers.size,0);assert.equal(assets.total().bytes,0);
});
test('raw asset and owner release acknowledgements remain joined and retryable after entry invalidation',async()=>{
 const who=owner(),value=descriptor(),gate=deferred();let fail=true,entered=false;const raw={releaseRawAssets:async(_owner,tokens)=>{if(tokens){entered=true;await gate.promise;if(fail)throw Error('raw release failed')}}},assets=new DocumentAssetSessions({raw}),state=assets.session(who);assets.remember(state,randomUUID(),value);let disposed=false;const disposing=assets.dispose().then(()=>disposed=true),rejected=assert.rejects(disposing,/raw release failed|cleanup could not finish/);await tick();assert.equal(entered,true);assert.equal(disposed,false);assert.equal(assets.total().bytes,8);gate.resolve();await rejected;assert.equal(assets.states.size,1);assert.equal(assets.total().bytes,8);fail=false;await assets.dispose();assert.equal(assets.states.size,0);assert.equal(assets.total().bytes,0);
});
test('failed accepted consumer lease release retains a retry receipt before final owner cleanup',async()=>{
 let fail=true,releases=0,owners=0;const who=owner(),assets=new DocumentAssetSessions({raw:{preflightRawAssets:async()=>({run:fn=>fn(),release:async()=>{releases++;if(fail)throw Error('consumer lease release failed')}}),releaseRawAssets:async(_owner,tokens)=>{if(!tokens)owners++;}}}),packet={version:1,operation:'autosave',document:{text:'Ink'},assets:{},added:{}};await assert.rejects(assets.run(who,packet,async()=>null),/consumer lease release failed/);await assert.rejects(assets.dispose(),/cleanup could not finish/);assert.equal(owners,0);fail=false;await assets.dispose();assert.ok(releases>=2);assert.equal(owners,1);assert.equal(assets.states.size,0);
});
test('stopping admission rejects a queued consumer without retiring live source transfers or late cleanup receipts',async()=>{
 const who=owner(),value=descriptor();let pins=0,owners=0;const assets=new DocumentAssetSessions({raw:{preflightRawAssets:async()=>{pins++;return{run:fn=>fn(),release:async()=>{pins--}}},releaseRawAssets:async(_owner,tokens)=>{if(!tokens)owners++;}}}),opened=await assets.load(who,async()=>({text:'Ink',assets:{'assets/a.bin':value}})),transfer=opened.__notemindAssetTokens.transfer,packet={version:1,operation:'autosave',document:{text:'Queued'},assets:{},added:{}};let entered=false;const waiting=assets.run(who,packet,async()=>{entered=true;return null}),rejected=assert.rejects(waiting,/closed/);await tick();assert.equal(assets.waiters.length,1);assets.stop();await rejected;assert.equal(entered,false);assert.equal(assets.readers.size,1);assert.equal(pins,1);assert.equal(owners,0);await assert.rejects(assets.run(owner(),packet,async()=>null),/closed/);await assets.releaseRead(who,transfer);assert.equal(pins,0);await assets.dispose();assert.equal(owners,1);
});
