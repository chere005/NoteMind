const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),raw=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{EventEmitter}=require('node:events');
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'notemind-workspace-spawn-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const handlers=new Map(),calls=[],child=Object.assign(new EventEmitter(),{pid:12345,unrefs:0,unref(){this.unrefs++}});
 let entered,profile=root;
 const spawned=new Promise(resolve=>entered=resolve),app={isPackaged:true,on(){},whenReady:()=>new Promise(()=>{}),getPath:()=>profile};
 const loaded={exports:{}},base=path.dirname(require.resolve('../src/main/features.cjs'));
 vm.runInNewContext(raw.readFileSync(path.join(base,'features.cjs'),'utf8'),{module:loaded,exports:loaded.exports,require:id=>
  id==='electron'?{app,ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on(){}}}:
  id==='node:child_process'?{spawn:(...args)=>{calls.push(args);entered();return child}}:
  id==='../ink/drawing-save-transport.cjs'?{installDrawingSaveTransport:()=>({dispose(){}})}:
  require(require.resolve(id,{paths:[base]})),process,Buffer,setTimeout,clearTimeout,console});
 const service=require('../src/main/projects.cjs')(root,path.join(root,'Workspaces'));
 loaded.exports(()=>null,service);
 return {root,child,calls,spawned,service,open:(workspace={id:'default',name:'Workspace',folders:[]})=>handlers.get('workspace-window')({},workspace),
  loadSeed:next=>{profile=next;return handlers.get('workspace-seed')({});}};
}
test('workspace child spawn failure rejects its request without an uncaught Main error',async t=>{const h=await fixture(t),opening=h.open(),rejected=assert.rejects(opening,/workspace spawn failed/);await h.spawned;assert.doesNotThrow(()=>h.child.emit('error',Object.assign(Error('workspace spawn failed'),{code:'EAGAIN'})));await rejected;assert.equal(h.child.unrefs,0);});
test('workspace opening returns its validated PID only after successful spawn acknowledgement',async t=>{const h=await fixture(t);let settled=false;const opening=h.open().then(value=>(settled=true,value));await h.spawned;await new Promise(setImmediate);assert.equal(settled,false);assert.equal(h.child.unrefs,0);h.child.emit('spawn');assert.equal(await opening,12345);assert.equal(h.child.unrefs,1);assert.doesNotThrow(()=>h.child.emit('error',Error('late child error')));});
test('workspace spawn acknowledgement with invalid PID rejects instead of claiming a window opened',async t=>{const h=await fixture(t);h.child.pid=undefined;const opening=h.open(),rejected=assert.rejects(opening,/could not start/);await h.spawned;h.child.emit('spawn');await rejected;assert.equal(h.child.unrefs,0);});

test('opening a stale project window and reading its seed only load the latest saved project',async t=>{
 const h=await fixture(t),file=path.join(h.root,'Edited.nmpr');
 const first='{"version":2,"folders":["First"],"extra":{"keep":true}}\n';
 await fs.writeFile(file,first);
 const stale=await h.service.open(file);
 assert.equal(await fs.readFile(file,'utf8'),first,'ordinary open preserves the original project bytes');
 const changed='{"version":2,"folders":["Externally updated"],"extra":{"keep":true}}\n';
 await fs.writeFile(file,changed);
 const opening=h.open(stale);
 await h.spawned;
 const profile=path.join(h.service.root,stale.id);
 const seed=JSON.parse(await fs.readFile(path.join(profile,'workspace.json'),'utf8'));
 assert.deepEqual(seed.folders,[path.join(h.root,'Externally updated')]);
 assert.equal(await fs.readFile(file,'utf8'),changed,'launch does not save the stale workspace or rewrite external edits');
 h.child.emit('spawn');
 assert.equal(await opening,h.child.pid);
 const later='{"version":2,"folders":["Later"]}\n';
 await fs.writeFile(file,later);
 assert.deepEqual((await h.loadSeed(profile)).folders,[path.join(h.root,'Later')]);
 assert.equal(await fs.readFile(file,'utf8'),later,'the next window opens the current disk file without rewriting it');
});

// Windows applies a STARTUPINFO hide (windowsHide) to a process's first ShowWindow, so a hidden start kept every project window
// invisible until the project was opened a second time. Only the test flag, inherited by the window process, starts it hidden.
for(const flag of[undefined,'1'])test('a project window process starts '+(flag?'hidden under the test flag':'visible'),async t=>{
 const saved=process.env.NOTEMIND_TEST_HIDE_WINDOWS;
 if(flag)process.env.NOTEMIND_TEST_HIDE_WINDOWS=flag;else delete process.env.NOTEMIND_TEST_HIDE_WINDOWS;
 t.after(()=>{if(saved===undefined)delete process.env.NOTEMIND_TEST_HIDE_WINDOWS;else process.env.NOTEMIND_TEST_HIDE_WINDOWS=saved;});
 const h=await fixture(t),opening=h.open();await h.spawned;h.child.emit('spawn');await opening;
 assert.equal(h.calls.length,1);
 const[cmd,args,opts]=h.calls[0];
 assert.equal(cmd,process.execPath);assert.deepEqual([...args],[]);
 assert.equal(opts.windowsHide,!!flag,flag?'test windows stay off screen':'the window process is not started hidden');
 assert.equal(opts.detached,true);assert.equal(opts.stdio,'ignore');
 assert.equal(opts.env.NOTEMIND_TEST_HIDE_WINDOWS,flag,'the flag reaches the window process only when a test set it');
});

test('a project window that loaded but is not visible is logged',()=>{
 const source=raw.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),line=source.split('\n').find(text=>text.includes('project window loaded but is not visible')),logged=[];let loaded;
 vm.runInNewContext(line,{process:{env:{NOTEMIND_WORKSPACE_STARTED:'1'}},require:()=>({windowProcessHidden:()=>false}),logLine:message=>logged.push(message),
  win:{isDestroyed:()=>false,isVisible:()=>false,isMinimized:()=>false,webContents:{once:(name,run)=>{assert.equal(name,'did-finish-load');loaded=run;}}}});
 loaded();assert.deepEqual(logged,['[window] project window loaded but is not visible']);
});
