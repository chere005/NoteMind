const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const code=fs.readFileSync(require.resolve('../src/document/document-io.cjs'),'utf8'),start=code.indexOf('function queueCall(name,args,signal)'),end=code.indexOf('\nasync function callCancelable',start);
test('document helper serial tail retains completion only while every caller receives its original result',async()=>{let resolve,active=0,peak=0;const first=new Promise(done=>resolve=done),bytes=new Uint8Array(100),c={helperQueue:Promise.resolve(),checkAbort:signal=>signal?.throwIfAborted(),worker:async()=>({}),invokeWorker:async(_,name)=>{active++;peak=Math.max(peak,active);try{if(name==='first'){await first;return{data:bytes}}if(name==='error')throw Error('conversion failed');return{name}}finally{active--}}};vm.createContext(c);vm.runInContext(code.slice(start,end),c);const a=c.call('first'),bad=c.call('error'),handled=assert.rejects(bad,/conversion failed/),b=c.call('last');resolve();assert.equal((await a).data,bytes);await handled;assert.equal((await b).name,'last');assert.equal(await c.helperQueue,undefined);assert.equal(peak,1);assert.equal(bytes.byteLength,100);});


test('a cancelled queued conversion does not call the worker or block the next image',async()=>{
 const calls=[],controller=new AbortController();
 const c={helperQueue:Promise.resolve(),checkAbort:signal=>signal?.throwIfAborted(),worker:async()=>({}),
  invokeWorker:async(_,name)=>{calls.push(name);return name;}};
 vm.createContext(c);vm.runInContext(code.slice(start,end),c);
 const cancelled=c.queueCall('cancelled',[],controller.signal),next=c.call('next');
 controller.abort();
 await assert.rejects(cancelled,{name:'AbortError'});
 assert.equal(await next,'next');
 assert.deepEqual(calls,['next']);
 assert.equal(await c.helperQueue,undefined);
});
