const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const main=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8');
const start=main.indexOf('let quitHeard'),end=main.indexOf('\n}\n',main.indexOf('function requestWorkspaceQuit'))+3;
assert.ok(start>0&&end>start);
function harness(){
 const app=new EventEmitter(),published=[];let quits=0;
 app.quit=()=>{quits++;app.emit('before-quit');};
 const quitNotice={publish:()=>{published.push(1);return Promise.resolve();}};
 const scope={app,quitNotice,console,Promise};
 vm.runInNewContext(main.slice(start,end)+';this.requestWorkspaceQuit=requestWorkspaceQuit;this.hear=()=>{quitHeard=true;};',scope);
 return {app,published,scope,quits:()=>quits};
}
test('a quit that bypasses the menu (Dock, AppleScript, logout) still tells the other project windows, once',()=>{
 const h=harness();
 h.app.emit('before-quit');h.app.emit('before-quit');
 assert.equal(h.published.length,1);
});
test('a quit received from another project window is not sent back out',()=>{
 const h=harness();h.scope.hear();
 h.app.emit('before-quit');
 assert.equal(h.published.length,0);
});
test('the Quit menu item publishes once even though it then runs app.quit',async()=>{
 const h=harness();h.scope.requestWorkspaceQuit();await new Promise(r=>setImmediate(r));
 assert.equal(h.published.length,1);assert.equal(h.quits(),1);
});
