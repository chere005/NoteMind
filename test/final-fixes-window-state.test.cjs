'use strict';
// window.json keeps whether the window was maximized. A minimized window says it is not, and a window kept hidden behind Welcome has
// not taken its saved state yet: closed like that, both still open maximized the next time.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{EventEmitter}=require('node:events');
const {trackMaximized}=require('../src/main/window-state.cjs');
// A window with the states Windows and macOS report: while it is minimized it is never maximized.
function fake(){
 const win=new EventEmitter(),state={maximized:false,minimized:false,full:false};
 Object.assign(win,{isMaximized:()=>state.maximized&&!state.minimized&&!state.full,isMinimized:()=>state.minimized,isFullScreen:()=>state.full,set:(next,...events)=>{Object.assign(state,next);for(const event of events)win.emit(event);}});
 return win;
}
test('a maximized window closed while minimized is saved as maximized',()=>{
 const win=fake(),state=trackMaximized(win);assert.equal(state.maximized(),false);
 win.set({maximized:true},'resize','maximize');assert.equal(state.maximized(),true);
 win.set({minimized:true},'minimize');assert.equal(state.maximized(),true);
 win.set({minimized:false},'restore','maximize');win.set({minimized:true},'minimize');assert.equal(state.maximized(),true);
 // Made smaller first, it is not.
 win.set({minimized:false},'restore');win.set({maximized:false},'resize','unmaximize');win.set({minimized:true},'minimize');assert.equal(state.maximized(),false);
});
test('a window that reached that size without a word about it counts as well',()=>{
 // A Mac announces neither the zoom of a window that opens at its saved state nor one dragged to the full screen: only its size changes.
 const win=fake(),state=trackMaximized(win);
 win.set({maximized:true},'resize');win.set({minimized:true},'minimize');assert.equal(state.maximized(),true);
 win.set({minimized:false},'restore');win.set({maximized:false},'resize');win.set({minimized:true},'minimize');assert.equal(state.maximized(),false);
 // A size reported while it is minimized says nothing, and the full screen keeps what the window was before it.
 win.set({},'resize');assert.equal(state.maximized(),false);
 win.set({minimized:false,maximized:true},'restore','maximize');win.set({full:true},'resize');win.set({minimized:true},'minimize');assert.equal(state.maximized(),true);
});
test('a window closed behind Welcome before it was ever shown keeps its saved state',()=>{
 const win=fake(),state=trackMaximized(win);let applied=0;
 state.atFirstShow(()=>{applied++;win.set({maximized:true},'resize','maximize');});
 assert.equal(state.maximized(),true);assert.equal(applied,0);
 win.emit('show');assert.equal(applied,1);assert.equal(state.maximized(),true);
 // Shown, it is the window that counts again, and a later show applies nothing.
 win.set({maximized:false},'resize','unmaximize');assert.equal(state.maximized(),false);win.emit('show');assert.equal(applied,1);assert.equal(state.maximized(),false);
 // Without a saved state nothing is owed.
 assert.equal(trackMaximized(fake()).maximized(),false);
});
test('the main window saves and takes its state through it',()=>{
 const main=fs.readFileSync(path.join(__dirname,'..','src','main','main.cjs'),'utf8');
 assert.match(main,/const windowState=require\('\.\/window-state\.cjs'\)\.trackMaximized\(win\);/);
 assert.match(main,/'window\.json'\),JSON\.stringify\(\{\.\.\.win\.getNormalBounds\(\),maximized:windowState\.maximized\(\)\}\)/);
 assert.match(main,/if\(win\.isVisible\(\)\)win\.maximize\(\);else windowState\.atFirstShow\(/);
});
