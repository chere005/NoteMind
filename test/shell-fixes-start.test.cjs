'use strict';
// Starting with files, the Welcome screen's shortcuts, Open Recent, the window's place and quitting (review of 3.6.0).
// The parts of main.cjs that are closures of the main process run here as they are written there, cut out by their first words.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const source=fs.readFileSync(path.join(__dirname,'..','src','main','main.cjs'),'utf8');
const cut=(from,to)=>{const a=source.indexOf(from),b=source.indexOf(to,a+from.length);assert.ok(a>=0&&b>a,'main.cjs moved: '+from);return source.slice(a,b);};
const line=start=>{const found=source.split('\n').find(text=>text.trimStart().startsWith(start));assert.ok(found,'main.cjs moved: '+start);return found;};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

// The main process from "which files were asked for" to the window that opens them. argv is the command line of the first NoteMind.
function mainProcess(argv=[]){
 const sent=[],relaunches=[],calls=[],app=Object.assign(new EventEmitter(),{relaunch:options=>relaunches.push(JSON.parse(JSON.stringify(options)))});
 const window=()=>{const contents=Object.assign(new EventEmitter(),{loading:true,isLoading(){return this.loading;},send:(...args)=>sent.push(args)});return {webContents:contents,isDestroyed:()=>false,isMinimized:()=>false,isVisible:()=>true,show(){calls.push('show');},focus(){},restore(){}};};
 const scope={app,path,executable:'NoteMind.exe',process:{argv:['NoteMind.exe',...argv],cwd:()=>path.resolve('here')},sent,calls,window,console,setImmediate,
  require:name=>name==='./welcome-handoff.cjs'?{launchArgs:()=>['.']}:name==='./window-process.cjs'?{selfExecutable:()=>scope.executable}:assert.fail('unexpected require '+name),
  keyPath:file=>file.toLowerCase(),projectService:{isProject:async()=>false},features:{},welcome:{dispose(){calls.push('welcome gone');},show(){calls.push('welcome');}},
  dialog:{showErrorBox(){},showMessageBoxSync:()=>0},closeFlush:{cancel(){}},updater:{quitGivenUp(){calls.push('quit given up');}},logLine(){}};
 vm.runInNewContext(`let win=null,rendererRecovering=false;
let quitHeard=false,quitSent=false;
${cut('const openAfterQuit=[];','\n// Command-Q asks')}
let quitting=false;
${line('function sheetSaveFailed(reason)')}
${cut('const documentExtension =','\nif (instance&&!closeOnly) app.whenReady()')}
async function start(){
  let projectRequested=false;
${cut('  const receivedFiles=new Set();','\n  startingUp=false;')}
  startingUp=false;
  win=window();
${line("win.webContents.on('did-finish-load', () => { rendererRecovering = false;")}
}
const loaded=()=>{win.webContents.loading=false;win.webContents.emit('did-finish-load');};
const quit=()=>{quitting=quitSent=quitHeard=true;};
const flags=()=>({quitting,quitSent,quitHeard});
const saveFailed=()=>sheetSaveFailed('Not everything could be saved.\\nNo room.');
const waiting=()=>openAfterQuit.length>0,closed=()=>{win.isDestroyed=()=>true;win.show=win.close=()=>{throw Error('Object has been destroyed');};};
this.run={start,loaded,quit,flags,saveFailed,waiting,closed};`,scope);
 const opened=()=>sent.filter(([channel])=>channel==='file:open-request').map(([,file])=>path.basename(file));
 return {...scope.run,scope,app,opened,relaunches,calls,second:(...files)=>app.emit('second-instance',{},['NoteMind.exe','--allow-file-access-from-files',...files],path.resolve('there'))};
}

test('several Notepads opened together while NoteMind starts all open, not only the last',async()=>{
 // Explorer starts NoteMind once per selected file; the first process is handed the others before its window is there.
 const main=mainProcess(['One.nm']);
 main.second('Two.nm');main.second('Three.nm');
 await main.start();main.loaded();
 assert.deepEqual(main.opened(),['One.nm','Two.nm','Three.nm']);
 // And while the window is loading.
 const loading=mainProcess();
 await loading.start();
 loading.second('One.nm');loading.second('Two.md');loading.second('Three.nm');
 await tick();await tick();
 assert.deepEqual(loading.opened(),[],'the page cannot take them yet');
 loading.loaded();
 assert.deepEqual(loading.opened(),['One.nm','Two.md','Three.nm']);
 assert.ok(loading.calls.includes('show')&&loading.calls.includes('welcome gone')&&!loading.calls.includes('welcome'));
 // A window that loads again later (back to Welcome) is not sent them a second time.
 loading.loaded();
 assert.equal(loading.opened().length,3);
});
test('several files on one command line all open',async()=>{
 const main=mainProcess(['--updated','One.nm','Two.md','notes.pdf','--tour']);
 await main.start();main.loaded();
 assert.deepEqual(main.opened(),['One.nm','Two.md','notes.pdf']);
 const running=mainProcess();
 await running.start();running.loaded();
 running.second('One.nm','Two.nm');
 await tick();await tick();
 assert.deepEqual(running.opened(),['One.nm','Two.nm']);
});
test('a Notepad double-clicked while NoteMind is quitting opens in the NoteMind started after it',async()=>{
 const main=mainProcess();
 await main.start();main.loaded();
 main.quit();main.second('Trip.nm');
 await tick();await tick();
 assert.deepEqual(main.opened(),[],'not in the window that is closing');
 main.app.emit('quit',{},0);
 assert.deepEqual(main.relaunches,[{execPath:'NoteMind.exe',args:['.',path.resolve('there','Trip.nm')]}]);
 // On Linux the updater puts the new AppImage in place at the same moment, perhaps under a new name: that one is started.
 const linux=mainProcess();
 await linux.start();linux.loaded();
 linux.app.on('quit',()=>{linux.scope.executable='NoteMind-1.2.0.AppImage';});
 linux.quit();linux.second('One.nm','Two.nm');linux.app.emit('quit',{},0);
 assert.deepEqual(linux.relaunches,[{execPath:'NoteMind-1.2.0.AppImage',args:['.',path.resolve('there','One.nm'),path.resolve('there','Two.nm')]}],'one NoteMind for all of them');
 // Nothing is started after a failed exit, or when no file waits.
 const failed=mainProcess();
 await failed.start();failed.loaded();failed.quit();failed.second('Trip.nm');failed.app.emit('quit',{},1);
 assert.deepEqual(failed.relaunches,[]);
 const plain=mainProcess();
 await plain.start();plain.loaded();plain.quit();plain.app.emit('quit',{},0);
 assert.deepEqual(plain.relaunches,[]);
});
test('and opens in this NoteMind when the quit is given up with Keep editing',async()=>{
 const main=mainProcess();
 await main.start();main.loaded();
 main.quit();main.second('Trip.nm');
 main.saveFailed();
 await tick();await tick();
 assert.deepEqual(main.opened(),['Trip.nm']);
 assert.ok(main.calls.includes('quit given up'),'a restart to install an update is given up with it');
 main.app.emit('quit',{},0);
 assert.deepEqual(main.relaunches,[],'it is not opened a second time');
 // Left over, they made the last window close without the Welcome screen, and kept the next Quit from the other windows of a Mac.
 assert.deepEqual({...main.flags()},{quitting:false,quitSent:false,quitHeard:false});
});

// The process of a project whose window is closed still packs it. Opening the project again starts a process without a file, which ends at once.
test('a project opened again while its closed window still saves opens in a NoteMind started after it',async()=>{
 const main=mainProcess();
 await main.start();main.loaded();
 main.quit();main.closed();
 assert.equal(main.waiting(),false);
 main.second();main.second();
 assert.equal(main.waiting(),true,'an update waits for it (othersRunning)');
 assert.deepEqual(main.relaunches,[],'not before everything is saved');
 main.app.emit('quit',{},0);
 assert.deepEqual(main.relaunches,[{execPath:'NoteMind.exe',args:['.']}],'once, with the data folder of this process');
 // Together with a file it is one NoteMind too.
 const both=mainProcess();
 await both.start();both.loaded();both.quit();both.closed();both.second();both.second('Trip.nm');both.app.emit('quit',{},0);
 assert.deepEqual(both.relaunches,[{execPath:'NoteMind.exe',args:['.',path.resolve('there','Trip.nm')]}]);
 // The Welcome guide asked for at that moment comes with it.
 const tour=mainProcess();
 await tour.start();tour.loaded();tour.quit();tour.closed();tour.second('--tour');tour.app.emit('quit',{},0);
 assert.deepEqual(tour.relaunches,[{execPath:'NoteMind.exe',args:['.','--tour']}]);
 // The Welcome screen of another window that closes does not bring back a NoteMind that is ending, nor does a failed exit.
 const other=mainProcess();
 await other.start();other.loaded();other.quit();other.closed();other.second('--welcome');other.app.emit('quit',{},0);
 assert.deepEqual(other.relaunches,[]);
 const failed=mainProcess();
 await failed.start();failed.loaded();failed.quit();failed.closed();failed.second();failed.app.emit('quit',{},1);
 assert.deepEqual(failed.relaunches,[]);
});
test('and is only the window that stays when the quit is given up with Keep editing',async()=>{
 const main=mainProcess();
 await main.start();main.loaded();
 main.quit();main.second();main.saveFailed();
 await tick();await tick();
 assert.equal(main.waiting(),false,'an update need not wait any more');
 assert.deepEqual(main.opened(),[]);
 main.quit();main.app.emit('quit',{},0);
 assert.deepEqual(main.relaunches,[],'the next Quit ends NoteMind');
 // While NoteMind runs, starting it again shows its window as before.
 const running=mainProcess();
 await running.start();running.loaded();running.calls.length=0;running.second();
 assert.deepEqual(running.calls,['show']);assert.equal(running.waiting(),false);
});

// Restart and Install on a Mac: Electron tells that an update is to be installed, closes every window, and asks to quit after that.
test('Restart and Install on a Mac closes the last window instead of going back to Welcome',()=>{
 const run=update=>{
  const calls=[],autoUpdater=new EventEmitter(),app=new EventEmitter(),contents={isDestroyed:()=>false,isCrashed:()=>false,reload(){calls.push('back to Welcome');},send(){scope.closeFlush.pending=false;win.confirmedClose=true;win.close();}};
  const win=Object.assign(new EventEmitter(),{webContents:contents,isDestroyed:()=>false,isVisible:()=>true,getNormalBounds:()=>({}),hide(){},close(){let kept=false;this.emit('close',{preventDefault(){kept=true;}});if(!kept)calls.push('closed');}});
  const scope={app,win,path,presence:{others:()=>0},syncPresence(){},windowState:{maximized:()=>false},stopPython(){},closeFlush:{pending:false,start(){this.pending=true;return {};}},process:{env:{}},setImmediate,JSON,
   require:name=>name==='electron'?{autoUpdater}:name==='node:fs'?{writeFileSync(){}}:assert.fail(name)};
  app.getPath=()=>'.';
  vm.runInNewContext('let showWelcomeAtStart=false;'+cut('let quitting=false','\n// What failed is the first line')+cut("  win.on('close', event => {",'\n  });')+'\n  });',scope);
  if(update)autoUpdater.emit('before-quit-for-update');
  win.close();
  return calls;
 };
 assert.deepEqual(run(true),['closed']);
 assert.deepEqual(run(false),['back to Welcome'],'an ordinary close still does');
});

// The process whose window was the last to close starts the Welcome screen as it ends.
test('with an update waiting on Windows the last window does not start a Welcome screen for the installer to end',()=>{
 const run=installs=>{
  const calls=[],scope={quitting:false,quitSent:false,presence:{set(){},others:()=>0},app:{releaseSingleInstanceLock(){},quit(){calls.push('quit');}},updater:{installsAtQuit:installs},console,
   require:name=>name==='./welcome-handoff.cjs'?{startWelcome(){calls.push('welcome');}}:assert.fail(name)};
  vm.runInNewContext(cut('function endWindowProcess(){','\nconst welcome=require')+'\nendWindowProcess();',scope);
  return calls;
 };
 assert.deepEqual(run(()=>true),['quit']);
 assert.deepEqual(run(()=>false),['welcome','quit']);
 assert.deepEqual(run(undefined),['welcome','quit'],'the Mac updater has no such question');
});
test('the updater is given one setting for all windows, who checks, and which other windows are open',()=>{
 const made=line('const updater=require(\'./updater.cjs\').createUpdater(');
 assert.match(made,/prefsFile:path\.join\(projectHome,'updates\.json'\)/);
 assert.match(made,/mayCheck:\(\)=>presence\.first\(\)/);
 assert.match(made,/othersRunning:\(\)=>presence\.running\(\)>0\|\|features\.windowStarted\(\)\|\|openAfterQuit\.length>0/);
 assert.match(source,/windowPresence\(\{dir:path\.join\(projectHome,'open-windows'\),kind:process\.env\.NOTEMIND_WORKSPACE_STARTED\?'project':'main'\}\)/);
 // A project window checks too: it can be the only NoteMind running, on a Mac once the main window is closed.
 assert.match(source,/applyMarkdownMenu\(\);updater\.start\(\);/);
 // A project window just started has not said yet that it is there: it still counts.
 const features=fs.readFileSync(path.join(__dirname,'..','src','main','features.cjs'),'utf8');
 assert.match(features,/started\.add\(child\);child\.once\('exit',\(\)=>started\.delete\(child\)\);/);
 assert.match(features,/windowStarted:\(\)=>started\.size>0/);
});

test('a menu shortcut pressed on the Welcome screen never acts on the hidden notes window',()=>{
 const {menuCommand}=require('../src/main/menu-command.cjs');
 const make=({visible=false,minimized=false,screen=true}={})=>{
  const calls=[],start={close(){calls.push('welcome closed');}},win={isDestroyed:()=>false,isVisible:()=>visible,isMinimized:()=>minimized,webContents:{send:(...args)=>calls.push(args)}};
  const menu=menuCommand({getWindow:()=>win,welcome:{show(){calls.push('welcome');},window:()=>screen?start:null,dispose(){calls.push('welcome gone');}},reveal(){visible=true;calls.push('shown');}});
  return {calls,win,start,...menu};
 };
 // Ctrl+W closed the hidden window's tabs one by one: it closes Welcome, as it closes any window.
 const closing=make();closing.command('closeTab')();
 assert.deepEqual(closing.calls,['welcome closed']);
 // Ctrl+N made Notepads nobody saw: the notes window comes up first.
 const making=make();making.command('new')();making.command('new')();
 assert.deepEqual(making.calls,['shown','welcome gone',['menu:command','new'],['menu:command','new']]);
 // File > Open Recent (a Mac has the menu bar on Welcome too) opened its file in the hidden window.
 const recent=make();recent.send('file:open-request','/x/Trip.nm');
 assert.deepEqual(recent.calls,['shown','welcome gone',['file:open-request','/x/Trip.nm']]);
 // Close Window, Minimize and Zoom Window are about the window on screen.
 assert.equal(closing.onScreen(),closing.start);
 assert.equal(making.onScreen(),making.win);
 // On a Mac NoteMind can also have no window open at all.
 const away=make({screen:false});away.command('closeTab')();
 assert.equal(away.onScreen(),null);
 assert.deepEqual(away.calls,[]);
 // A window on screen, or minimized, takes every command as before.
 for(const state of [{visible:true},{minimized:true}]){const shown=make(state);shown.command('closeTab')();shown.command('save')();assert.deepEqual(shown.calls,[['menu:command','closeTab'],['menu:command','save']]);}
 const help=make();help.command('welcome')();assert.deepEqual(help.calls,['welcome']);
 const none=menuCommand({getWindow:()=>null,welcome:{},reveal(){assert.fail();}});none.command('new')();none.command('closeTab')();assert.equal(none.onScreen(),null);
 assert.match(source,/const \{command,send,onScreen\} = require\('\.\/menu-command\.cjs'\)\.menuCommand\(\{getWindow:\(\)=>win,welcome,reveal:revealWorkspace\}\);/);
 assert.match(source,/recentMenu\(recentFiles,file=>openRecent\(file,file=>send\('file:open-request',file\)\)\)/);
 for(const item of ["'Close Window',click:()=>onScreen()?.close()","'Minimize',click:()=>onScreen()?.minimize()","'Zoom Window',click:()=>{const window=onScreen();"])assert.ok(source.includes(item),item);
});

test('Open Recent keeps files on a drive or share that is not attached, and still forgets deleted ones',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-recents-away-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const store=require('../src/main/recents.cjs')(path.join(root,'recent.json')),here=path.join(root,'Here.nm'),deleted=path.join(root,'Deleted.nm');
 // A volume that is not mounted (file-presence.cjs reads /Volumes/<name> as one on every system; no drive is touched).
 const away='/Volumes/NoteMind test volume that is not attached/Notes/Trip.nm',project='/Volumes/NoteMind test volume that is not attached/Plan.nmpr';
 fs.writeFileSync(here,'');
 for(const file of [deleted,away,here])await store.remember(file);
 await store.remember(project,'project');
 assert.equal(await store.pruneMissing(),1);
 const left=await store.read();
 assert.deepEqual(left.files.map(row=>row.path),[here,away]);
 assert.deepEqual(left.projects.map(row=>row.path),[project]);
});

test('a kept window place counts only where the title bar can be seen and held',()=>{
 const {reachable}=require('../src/main/window-state.cjs');
 const screen=(x,y,width=1920,height=1040)=>({workArea:{x,y,width,height}}),one=[screen(0,0)],size={width:1400,height:900};
 // Against the left edge of a second screen on the right, since taken away: 7 px of invisible border are left on this one.
 assert.equal(reachable({x:1913,y:100,...size},one),false);
 // On a screen that stood above: only the bottom of the window is on this one.
 assert.equal(reachable({x:200,y:-890,...size},one),false);
 assert.equal(reachable({x:200,y:1030,...size},one),false,'the title bar is below the screen');
 assert.equal(reachable({x:-100000,y:-100000,...size},one),false);
 assert.equal(reachable({...size},one),false,'no place kept');
 // The places a window is ordinarily left at stay.
 for(const place of [{x:-7,y:0},{x:300,y:200},{x:953,y:0},{x:1700,y:500},{x:-1200,y:40}])assert.equal(reachable({...place,...size},one),true,JSON.stringify(place));
 assert.equal(reachable({x:1913,y:100,...size},[...one,screen(1920,0)]),true,'the second screen is attached');
 assert.equal(reachable({x:200,y:-890,...size},[...one,screen(0,-1080)]),true);
 assert.equal(reachable({x:100,y:30,...size},[screen(0,25,1440,875)]),true,'below a Mac menu bar');
 assert.match(source,/if\(require\('\.\/window-state\.cjs'\)\.reachable\(kept,screen\.getAllDisplays\(\)\)\)\{bounds=kept;startMaximized=maximized===true;\}/);
});
