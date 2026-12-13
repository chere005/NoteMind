const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const drain=require('../src/main/close-flush-drain.js'),source=fs.readFileSync(process.env.NOTEMIND_TEST_APP_SOURCE||require.resolve('../src/renderer/tablet-entry.tsx'),'utf8');
const gate=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return{promise,resolve,reject}},tick=()=>new Promise(setImmediate);
async function until(check){for(let n=0;n<50;n++){if(check())return;await tick()}assert.fail('Expected accepted file save stage')}
function fixture(){
 const fileSave=gate(),saveGates=[fileSave],done=[],writes=[],errors=[],commands=new Map(),actions=new drain.SheetActions(),page={strokes:[],aspect:1,viewport:{},retainGeometry:()=>()=>{}},rows={current:[{pageId:'sheet-1',name:'Drawing',page,paper:{kind:'blank'}}]};let callback,saving=0,released=0;const hooks={};page.retainGeometry=()=>()=>{released++};
 const context={...drain,blankSheet:()=>({name:'Sheet 1',page:{strokes:[]}}),liveSheets:rows,page:{current:page},pendingSheetActions:{current:actions},currentCapture:{current:{source:'off'}},persistence:{current:{loaded:true}},saveTimer:{current:null},cameraSession:{current:null},cameraSnapshot:value=>value,pdfViews:{current:null},surface:{current:{flush:async()=>{}}},paper:()=>({kind:'blank'}),sheetsSnapshot:()=>rows.current.map(row=>({...row,strokes:row.page.strokes})),snapshotSheet:row=>({pageId:row.pageId,name:row.name,strokes:row.page.strokes}),prepareSheetSignature:async()=>({signature:'saved'}),prepareSheetSave:data=>({data,svg:'AQID'}),projectInkSnapshot:(_,strokes)=>strokes,flushInkMutations:async()=>{},flushAllInkMutations:async()=>{},hasPendingInkMutations:()=>false,subscribeInkMutations:()=>()=>{},includeInk:value=>value,setSheets:change=>{rows.current=change(rows.current)},refresh(){},setSaveError:error=>errors.push(error),saveDrawingPane:async()=>{const index=saving++;await saveGates[index].promise;return{file:'/fixture/accepted.wm',revision:{path:'/fixture/accepted.wm',hash:'saved'}}},saveNow:async()=>{writes.push(rows.current.map(row=>({...row})));await hooks.checkpoint?.(writes.length);return{}},watchCloseChanges:()=>({revision:()=>0,dispose(){}}),useEffect:fn=>fn(),clearTimeout,CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail}},window:{addEventListener:(name,fn)=>commands.set(name,fn),removeEventListener(){},notemind:{closeSheetChoice:async()=>'save',onSheetsFlush:fn=>{callback=fn},sheetsFlushDone:(error,id)=>done.push({error,id})},dispatchEvent(){return true}},currentSheetSignature:async chosen=>({item:rows.current.find(row=>row.page===chosen),signature:'saved'}),setActive(){},setBox(){}};vm.createContext(context);
 const start=source.indexOf(' const saveSheet='),end=source.indexOf('\n const closeSheet=',start);vm.runInContext(source.slice(start,end),context);const closeSheetEnd=source.indexOf('\n\n',end);vm.runInContext(source.slice(end,closeSheetEnd),context);
 const closeStart=source.indexOf(' useEffect(()=>window.notemind.onSheetsFlush('),closeEnd=source.indexOf('\n\n',closeStart);vm.runInContext(source.slice(closeStart,closeEnd),context);
 return{done,writes,rows,actions,fileSave,saveGates,errors,hooks,context,commands,saving:()=>saving,released:()=>released,closeSheet:()=>vm.runInContext('closeSheet(page.current)',context),save:()=>vm.runInContext('saveSheet()',context),flush:()=>callback({requestId:'close',current:()=>true})};
}
function originalSave(h,prepare){
 Object.assign(h.context,{linkedDrawingWrites:{current:new WeakMap()},crypto:require('node:crypto'),captureReadyDrawing:prepare,denseDrawing:()=>false,editableSheet:()=>({}),selectionPng:async()=> 'data:image/png;base64,AQID'});
 h.context.window.NoteMindReplaceGraphics=(target,detail)=>h.context.window.dispatchEvent(new h.context.CustomEvent('tablet-replace',{detail:{...detail,target}}));
 h.context.window.NoteMindFlushGraphics=async()=>{};
 const start=source.indexOf(' const saveOriginal='),end=source.indexOf('\n\n',start);
 h.context.window.NoteMindAssetName=require('../src/shared/asset-name.js');
 vm.runInContext(source.slice(start,end).replace(/\(window as any\)/g,'window'),h.context);
 return()=>vm.runInContext('saveOriginal()',h.context);
}
test('actual close ACK joins an already accepted drawing file save and persists its resulting path',async()=>{
 const h=fixture(),save=h.save();await until(h.saving);assert.equal(h.actions.size,1);const closing=h.flush();await tick();assert.deepEqual(h.done,[],'An accepted Save must finish before successful close ACK');h.fileSave.resolve();await save;await closing;assert.deepEqual(h.done,[{error:null,id:'close'}]);assert.equal(h.writes.at(-1)[0].file,'/fixture/accepted.wm');
});

test('accepted file save failure prevents success ACK and retries only the close checkpoint',async()=>{
 const h=fixture(),save=h.save(),rejected=assert.rejects(save,/chosen file write failed/);await until(h.saving);const closing=h.flush();await tick();assert.deepEqual(h.done,[]);h.fileSave.reject(Error('chosen file write failed'));await rejected;await closing;assert.deepEqual(h.done,[{error:'chosen file write failed',id:'close'}]);assert.equal(h.actions.writePending.size,0);assert.equal(h.released(),1);await h.flush();assert.deepEqual(h.done.at(-1),{error:null,id:'close'});assert.equal(h.saving(),1,'A close retry must not replay the file write');
});
test('overlapping saves retain the same owner until both writes finish and do not wait a read-only hold',async()=>{
 const h=fixture();h.actions.add(h.rows.current[0].page);h.saveGates.push(gate());const first=h.save(),second=h.save();await until(()=>h.saving()===2);const closing=h.flush();h.fileSave.resolve();await first;assert.equal(h.actions.has(h.rows.current[0].page),true);await tick();assert.deepEqual(h.done,[]);h.saveGates[1].resolve();await second;await closing;assert.deepEqual(h.done,[{error:null,id:'close'}]);assert.equal(h.actions.size,1);assert.equal(h.actions.writePending.size,0);assert.equal(h.released(),2);h.actions.delete(h.rows.current[0].page);
});
test('a file save accepted during checkpoint forces another pass and publishes its resulting path',async()=>{
 const h=fixture(),checkpoint=gate();h.hooks.checkpoint=async count=>{if(count===1)await checkpoint.promise};const closing=h.flush();await until(()=>h.writes.length===1);const save=h.save();await until(h.saving);checkpoint.resolve();await tick();assert.deepEqual(h.done,[]);h.fileSave.resolve();await save;await closing;assert.deepEqual(h.done,[{error:null,id:'close'}]);assert.ok(h.writes.length>=2);assert.equal(h.writes.at(-1)[0].file,'/fixture/accepted.wm');
});
test('cancelling the last drawing close keeps the original sheet and unsaved strokes',async()=>{
 const h=fixture(),sheet=h.rows.current[0],strokes=[{points:[{x:0.2,y:0.3}]}];
 sheet.page.strokes=strokes;
 let prompts=0;
 h.context.window.notemind.closeSheetChoice=async()=>{prompts++;return 'cancel';};
 await h.closeSheet();
 assert.equal(prompts,1);
 assert.equal(h.saving(),0);
 assert.equal(h.rows.current.length,1);
 assert.equal(h.rows.current[0],sheet);
 assert.equal(sheet.page.strokes,strokes);
});
test('closing the last drawing waits for save and checkpoints a fresh sheet',async()=>{
 const h=fixture();h.rows.current[0].file='/fixture/open.wm';const closingSheet=h.closeSheet();await until(h.saving);const closingWindow=h.flush();await tick();assert.deepEqual(h.done,[]);h.fileSave.resolve();await closingSheet;await closingWindow;assert.equal(h.rows.current.length,1);assert.equal(h.rows.current[0].name,'Sheet 1');assert.equal(h.writes.at(-1).length,1);assert.equal(h.writes.at(-1)[0].page,h.rows.current[0].page);assert.equal(h.writes.at(-1)[0].file,undefined);assert.deepEqual(h.done,[{error:null,id:'close'}]);assert.equal(h.released(),1);
});
test('tracked write catches synchronous failure, exposes it to an active drain, and releases only its own refcount',async()=>{
 const actions=new drain.SheetActions(),owner={};actions.add(owner);const before=drain.closeFlushState({sheetActions:actions}),write=actions.write(owner,()=>{throw Error('prepare failed')});assert.notDeepEqual(drain.closeFlushState({sheetActions:actions}),before);await assert.rejects(write,/prepare failed/);assert.equal(actions.writePending.size,0);assert.equal(actions.has(owner),true);actions.delete(owner);assert.equal(actions.size,0);
});
test('actual Update Original stays owned through asynchronous preparation and final replace dispatch',async()=>{
 const h=fixture(),prepare=gate(),note=gate(),events=[],row=h.rows.current[0],binding={tabId:'note-a',assetName:'assets/original.png'};row.page.target=binding;
 const save=originalSave(h,()=>prepare.promise);
 h.context.window.dispatchEvent=event=>{events.push(event);if(event.type==='tablet-replace')event.detail.target.assetName=event.detail.name;return true};
 let flushing;h.context.window.NoteMindFlushGraphics=async target=>{flushing=target;await note.promise;};
 const update=save(),closing=h.flush();await tick();assert.deepEqual(h.done,[]);
 prepare.resolve({target:{...binding}});await until(()=>flushing);
 assert.equal(flushing.tabId,'note-a');assert.equal(row.page.target.assetName,events[0].detail.name);
 assert.equal(h.rows.current[0].saved,undefined,'the drawing stays dirty until its note reaches storage');assert.deepEqual(h.done,[]);
 note.resolve();await update;await closing;
 assert.equal(events.filter(event=>event.type==='tablet-replace').length,1);assert.equal(h.rows.current[0].saved,'saved');
 assert.equal(h.actions.writePending.size,0);assert.equal(h.released(),1);assert.deepEqual(h.done,[{error:null,id:'close'}]);
});
test('Save when closing a linked drawing publishes to the original Notepad without opening a file save',async()=>{
 const h=fixture(),row=h.rows.current[0],note=gate(),binding={tabId:'note-a',assetName:'assets/cell.png'};
 row.page.target=binding;row.page.strokes=[{}];
 originalSave(h,()=>({target:{...binding}}));
 let written;h.context.window.NoteMindFlushGraphics=async target=>{written=target;await note.promise;};
 const closing=h.closeSheet();await until(()=>written);
 assert.equal(written.tabId,'note-a');assert.equal(h.saving(),0);assert.equal(h.rows.current.length,1);
 note.resolve();await closing;
 assert.equal(h.saving(),0);assert.equal(h.rows.current.length,1);assert.notEqual(h.rows.current[0].page,row.page);assert.equal(h.rows.current[0].name,'Sheet 1');
});
test('actual Export Drawing is joined through the output result and an output error prevents success ACK',async t=>{
 for(const failure of [false,true])await t.test(failure?'write failure':'output receipt',async()=>{const h=fixture(),output=gate();let started=false;Object.assign(h.context,{source:'tablet',active:0,box:null,revision:0,captureReadyDrawing:async()=>({}),drawingPreview:async()=> 'AQID'});h.context.window.notemind.exportImage=async()=>{started=true;return output.promise};const start=source.indexOf(' useEffect(()=>{const hear=e=>'),end=source.indexOf('\n',start);assert.ok(start>=0);vm.runInContext(source.slice(start,end),h.context);h.commands.get('notemind-command')({detail:'exportDrawing'});await until(()=>started);const closing=h.flush();await tick();assert.deepEqual(h.done,[]);if(failure)output.reject(Error('export disk failed'));else output.resolve('/fixture/export.svg');await closing;assert.equal(h.actions.writePending.size,0);assert.deepEqual(h.done,[{error:failure?'export disk failed':null,id:'close'}]);if(failure)assert.deepEqual(h.errors,['export disk failed']);});
});
