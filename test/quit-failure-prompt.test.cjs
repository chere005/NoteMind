const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const main=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),start=main.indexOf('let quitFailurePrompt'),end=main.indexOf('\n});\n',start)+4;
assert.ok(start>0&&end>start);
function harness({windows=[],choice=0}={}){
 const app=new EventEmitter(),dialogs=[],calls=[],logged=[],queue=[];
 app.getPath=()=>'/profile';app.exit=code=>calls.push(['exit',code]);app.quit=()=>calls.push(['quit']);
 const scope={app,BrowserWindow:{getAllWindows:()=>windows},dialog:{showMessageBoxSync:options=>{dialogs.push(options);return choice;}},appendFileSync:(file,text)=>{logged.push([file,text]);},path:require('node:path'),setImmediate:fn=>queue.push(fn),String,Date};
 vm.runInNewContext(main.slice(start,end),scope);
 return{app,dialogs,calls,logged,flush(){while(queue.length)queue.shift()();}};
}
test('a failed Quit cleanup with no window on screen asks once; Quit Anyway exits and Try Again quits again',()=>{
 for(const [choice,expected] of [[1,[['exit',0]]],[0,[['quit']]]]){
  const h=harness({choice});
  h.app.emit('notemind-quit-failed','Core cleanup',Error('archive busy'));
  h.app.emit('notemind-quit-failed','Document cleanup',Error('second failure'));
  h.flush();
  assert.equal(h.dialogs.length,1,'one prompt for concurrent failures');
  assert.match(h.dialogs[0].detail,/Core cleanup: archive busy/);
  assert.equal(JSON.stringify(h.dialogs[0].buttons),'["Try Again","Quit Anyway"]');
  assert.deepEqual(h.calls,expected);
  assert.equal(h.logged.length,2,'every failure is written to startup.log');
 }
});
test('a failed cleanup while a window is still visible is only logged; the window remains to retry from',()=>{
 const h=harness({windows:[{isDestroyed:()=>false,isVisible:()=>true}]});
 h.app.emit('notemind-quit-failed','Feature output cleanup',Error('busy'));h.flush();
 assert.equal(h.dialogs.length,0);assert.deepEqual(h.calls,[]);assert.equal(h.logged.length,1);
});
test('Quit cleanup that never settles is reported after a minute, once per attempt, and not after it finishes',()=>{
 const start=main.indexOf('let quitSlowTimer'),end=main.indexOf('\n',main.indexOf("app.on('will-quit',()=>{if(coreQuitReady||quitSlowTimer)",start))+1;
 for(const finished of [false,true]){
  const app=new EventEmitter(),timers=[],reported=[];app.on('notemind-quit-failed',(label,error)=>reported.push([label,error.message]));
  const scope={app,coreQuitReady:false,quitPending:new Set(['notesIPC.stop()']),Error,setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length;}};
  vm.runInNewContext(main.slice(start,end),scope);
  app.emit('will-quit');app.emit('will-quit');
  assert.equal(timers.length,1,'repeated will-quit keeps one deadline');assert.equal(timers[0].ms,60000);
  if(finished)scope.coreQuitReady=true;
  timers[0].fn();
  assert.equal(reported.length,finished?0:1);
  if(!finished){assert.equal(reported[0][0],'Quit');assert.match(reported[0][1],/Still waiting for: notesIPC\.stop\(\)/);app.emit('will-quit');assert.equal(timers.length,2,'Try Again starts a new deadline');}
 }
});
