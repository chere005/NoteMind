// Sync with iCloud in the app (Mac and Windows alike): src/icloud-sync.cjs over the NoteMind folder (src/icloud-sync-host.cjs) and
// the signed-in Apple ID's private CloudKit database, reached through the Sync with iCloud window (src/icloud-web-bridge.cjs).
// Nothing happens until an Apple ID signs in there; from then on it syncs soon after launch, a few seconds after a save settles,
// every few minutes, and again after a failure until it catches up. Signing out stops it; what each Apple ID last agreed with iCloud
// is kept, so signing back in carries on without sending or fetching anything twice. A computer that published "Notepads on the web"
// with 1.6.0 was signed in: it syncs from launch, and the records 1.6.0 published from it are removed once sync's are in.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createSync,createSyncScheduler}=require('./icloud-sync.cjs');
const {createSyncHost,digest,jsonStore,deviceName}=require('./icloud-sync-host.cjs');
const {legacyRecords}=require('./icloud-web.cjs');

const START_MS=20000;

function readCurrent(file){try{const value=JSON.parse(fs.readFileSync(file,'utf8'));return typeof value?.current==='string'?value.current:null;}catch{return null;}}

/**
 * `host` options go to createSyncHost (lock, openState, trash, deletedItems, readFacts, onPulled). `onChanged(what)` after a pass
 * changed Notepads here; `onStatus()` whenever what the sidebar shows may have changed; `onSignedIn(on)` when sync turns on or off
 * (the iCloud Drive copy pauses while it is on). `cloud` replaces the window (tests).
 */
function createSyncService({notesFolder,dataDirectory,config,icon,host:hostOptions={},log=()=>{},onChanged=()=>{},onStatus=()=>{},onSignedIn=()=>{},openReader=()=>{},
 cloud:givenCloud=null,platform=process.platform,startMs=START_MS,settleMs,intervalMs,retryMs,createBridge=null}){
 const stateFile=path.join(dataDirectory,'icloud-sync-state.json'),legacyFile=path.join(dataDirectory,'icloud-web-state.json');
 const store=jsonStore(stateFile),legacy=legacyRecords(legacyFile);
 let bridge=null,lastResult=null,disposed=false,cache=[];
 let on=Boolean(readCurrent(stateFile)||legacy.appleId);
 const say=line=>log('iCloud sync: '+line);
 const status=()=>{try{onStatus();}catch{}};
 const turn=value=>{if(on===value)return;on=value;try{onSignedIn(on);}catch(error){say(error?.message??String(error));}status();};

 const getBridge=()=>bridge??=(createBridge||require('./icloud-web-bridge.cjs').createWebBridge)({
  config,icon,log,openReader,summary,
  syncNow:()=>{if(!disposed)scheduler.start(0);},
  onState:(state,before)=>{
   if(disposed)return;
   if(state.signedIn)turn(true);else if(!before)turn(false);   // a sign-in that lapsed: the iCloud Drive copy carries on
   if(!before){if(state.signedIn&&!scheduler.active())scheduler.start(0);return;}
   if(state.signedIn&&!before.signedIn)scheduler.start(0);
   else if(!state.signedIn&&before.signedIn)void signOut();
  },
 });
 const cloud=givenCloud??require('./icloud-web-bridge.cjs').cloudFromBridge({appleId:()=>getBridge().appleId(),call:(...args)=>getBridge().call(...args),remove:(...args)=>getBridge().remove(...args)});
 const host=createSyncHost({notesFolder,platform,log:say,...hostOptions,onNotify:what=>{try{onChanged(what);}catch(error){say(error?.message??String(error));}}});
 const engine=createSync({host,cloud,store,digest,device:deviceName(),log:say,legacyRemove:legacy.names});
 async function refreshFiles(){try{cache=await engine.files();}catch{cache=[];}status();}
 const scheduler=createSyncScheduler({
  run:()=>engine.run(),startMs,...(settleMs?{settleMs}:{}),...(intervalMs?{intervalMs}:{}),...(retryMs?{retryMs}:{}),log:say,onBusy:status,
  onResult:async result=>{
   lastResult=result;
   if(result?.signedIn===false)turn(false);
   if(result?.signedIn){turn(true);if(!result.errors?.length&&legacy.names.length){fs.rmSync(legacyFile,{force:true});legacy.names=[];legacy.appleId=null;}}
   if(result?.sent||result?.received||result?.removed)say(result.sent+' sent, '+result.received+' received, '+result.removed+' removed'+(result.conflicts?.length?', '+result.conflicts.length+' kept both':''));
   await refreshFiles();
   bridge?.sendSummary();
  },
 });
 void refreshFiles();

 async function summary(){
  const value=await engine.summary();
  const errors=lastResult?.errors||[];
  return {...value,error:lastResult?.signedIn===false?null:errors.length?(errors.length===1?errors[0]:errors[0]+' (and '+(errors.length-1)+' more)'):null};
 }
 async function signOut(){
  await scheduler.stop();
  await engine.signOut();
  lastResult=null;
  turn(false);
  await refreshFiles();
  bridge?.sendSummary();
 }

 /** The sidebar's marks: each synced Notepad by its path here. */
 function files(){
  const out=Object.create(null);
  if(!on)return out;
  for(const item of cache){
   const file=path.join(notesFolder,...item.name.split('/'));
   out[file]=item.error?{state:'error',message:'Could not sync with iCloud: '+item.error}:item.synced?{state:'synced',message:'In sync with iCloud.'}:{state:'syncing',message:'Sending to iCloud'};
  }
  return out;
 }

 return {
  /** Launch: sync soon if this computer was signed in (or, with 1.6.0, published Notepads on the web). */
  async startup(){if(!disposed&&(givenCloud||await engine.wasSignedIn()||legacy.appleId))scheduler.start();},
  /** A Notepad changed here: sync once it settles. */
  changed(){if(scheduler.active())scheduler.changed();},
  /** Sync now (tests, and Sync now in the window). */
  now(){if(!scheduler.active())scheduler.start(startMs);return scheduler.now();},
  /** The Sync with iCloud window: sign in or out, see what synced. */
  show(){if(givenCloud){void this.now();return;}getBridge().show();},
  isOn:()=>on,
  status:()=>({signedIn:on,busy:scheduler.busy(),error:Boolean(on&&lastResult?.errors?.length),schema:Boolean(lastResult?.schema),root:notesFolder,files:files()}),
  summary,
  signOut,
  async dispose(){disposed=true;await scheduler.stop();bridge?.dispose();bridge=null;},
 };
}

module.exports={createSyncService};
