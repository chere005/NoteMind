const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const main=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8'),start=main.indexOf('let quitFailurePrompt'),end=main.indexOf('\n});\n',start)+4;
assert.ok(start>0&&end>start);
function harness({windows=[],choice=0}={}){
 const app=new EventEmitter(),dialogs=[],calls=[],logged=[],queue=[];
 app.getPath=()=>'/profile';app.exit=code=>calls.push(['exit',code]);app.quit=()=>calls.push(['quit']);
 const scope={app,BrowserWindow:{getAllWindows:()=>windows},dialog:{showMessageBoxSync:options=>{dialogs.push(options);return choice;}},fs:{appendFile:(file,text)=>{logged.push([file,text]);return Promise.resolve();}},path:require('node:path'),setImmediate:fn=>queue.push(fn),String,Date};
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
