import graphics from '../../shared/graphics-pane.js'
import {renderInk,cancelInk,holdDrawingWorker} from '../../ink/drawing-export.js'
import {createInkSceneJournal} from '../../ink/ink-scene-deltas.js'
import {NumericInkSet} from '../../ink/numeric-ink-set.js'
import {ownedInkId,allocateInkId} from '../../ink/owned-ink-metadata.js'

type Scene={page:object;strokes:any[];aspect:number;config:any;forceFull?:boolean;selection?:any;previewBase?:boolean;extraDirty?:any[];session?:string;generation?:number}
const closeFrame=(frame:any)=>{for(const tile of [...(frame?.tiles||[]),...(frame?.preview?.fixed||[]),...(frame?.preview?.ink?[frame.preview.ink]:[])])tile.bitmap?.close()}

/** One in-flight scene and one latest replacement; source points are never cloned or mutated. */
export class InkRenderer{
 ids=new WeakMap<object,number>();nextId=1;known=new NumericInkSet();duplicates=new Map<number,number>();acceptedSource:any[]|null=null;acceptedRevision=0;journal:any=null;session='';page:object|null=null;generation=0;ack=0;full=true;pending:any=null;active:any=null;running=false;disposed=false;waiters:(()=>void)[]=[];life=new AbortController();release:()=>void
 constructor(private options:{render?:typeof renderInk;cancel?:typeof cancelInk;hold?:typeof holdDrawingWorker;pack?:typeof graphics.encodeBytesAsync;id?:()=>string}={}){this.release=(options.hold||holdDrawingWorker)()}
 private freshId(){return (this.options.id||(()=>crypto.randomUUID()))()}
 private strokeId(stroke:object){const owned=ownedInkId(stroke);let id=owned??this.ids.get(stroke);if(!id){id=allocateInkId();this.ids.set(stroke,id)}this.nextId=Math.max(this.nextId,id+1);return id}
 private knownStrokeId(stroke:object){return ownedInkId(stroke)??this.ids.get(stroke)}
 request(source:Scene,onFrame:(frame:any,scene:Scene)=>boolean,onError?:(error:any,scene:Scene,current:()=>boolean)=>any,onDispose?:()=>void){
  if(this.disposed)return
  if(source.page!==this.page){if(this.session)(this.options.cancel||cancelInk)(this.session);this.journal?.dispose();this.journal=createInkSceneJournal(source.page);this.page=source.page;this.session=this.freshId();this.known.clear();this.duplicates.clear();this.acceptedSource=null;this.acceptedRevision=0;this.ack=0;this.full=true}
  const scene={...source,selection:source.selection?{...source.selection}:null,extraDirty:source.extraDirty?.map(rect=>({...rect})),config:{...source.config,region:{...source.config.region},paper:{...source.config.paper}},session:this.session,generation:++this.generation}
  this.pending?.onDispose?.();this.pending={scene,onFrame,onError,onDispose,retries:0}
  if(this.active){this.active.controller.abort();if(this.active.posted)(this.options.cancel||cancelInk)(this.active.item.scene.session)}
  if(!this.running){this.running=true;void Promise.resolve().then(()=>this.pump())}
 }
 current(scene:Scene){return !this.disposed&&scene.session===this.session&&scene.generation===this.generation}
 private async incremental(scene:Scene,signal:AbortSignal){
  if(this.full||!this.acceptedSource)return null;const changes=this.journal?.path(this.acceptedSource,scene.strokes);if(!changes)return null;const patches:any[]=[],added:any[]=[],addIds:number[]=[],newIds=new Set<number>(),counts=new Map<number,number>()
  const idOf=(stroke:object)=>this.strokeId(stroke),update=(id:number,delta:number)=>{const count=(counts.get(id)??this.duplicates.get(id)??(this.known.has(id)?1:0))+delta;if(count<0||count>2000000)throw Error('Drawing paint occurrence count is invalid.');counts.set(id,count)}
  for(const change of changes){if(signal.aborted||!this.current(scene))return null;for(const stroke of change.remove){const id=this.knownStrokeId(stroke);if(!id)return null;update(id,-1)}const insert=new Float64Array(change.insert.length);for(let at=0;at<change.insert.length;at++){const stroke=change.insert[at],id=idOf(stroke);insert[at]=id;update(id,1);if(!this.known.has(id)&&!newIds.has(id)){newIds.add(id);added.push(stroke);addIds.push(id)}}patches.push({index:change.index,deleteCount:change.remove.length,insert})}
  let addedPoints=0;for(const id of newIds)if(!counts.get(id))return null;for(const stroke of added){addedPoints+=stroke.points.length;if(addedPoints>2000000)return null}
  const additions=added.length?await(this.options.pack||graphics.encodeBytesAsync)({name:'Ink',aspect:scene.aspect,strokes:added,paper:scene.config.paper,backdrop:null},{signal}):null;if(signal.aborted||!this.current(scene))return null
  return{incremental:true,counts,request:{session:scene.session,full:false,base:this.acceptedRevision,revision:this.acceptedRevision+1,ack:this.ack,patches,additions,addIds:Float64Array.from(addIds),config:scene.config,forceFull:!!scene.forceFull,selection:scene.selection,previewBase:scene.previewBase,extraDirty:scene.extraDirty}}
 }
 private async build(scene:Scene,signal:AbortSignal){
  const delta=await this.incremental(scene,signal);if(signal.aborted||!this.current(scene))return null;if(delta)return delta;
  const order=new Float64Array(scene.strokes.length),used=new NumericInkSet(),duplicates=new Map<number,number>(),full=this.full;let added:any[]|null=null,addIds:number[]|null=null
  for(let i=0;i<scene.strokes.length;i++){
   if(signal.aborted||!this.current(scene))return null
   const stroke=scene.strokes[i]!,id=this.strokeId(stroke);order[i]=id
   const seen=used.has(id),include=!seen&&(full||!this.known.has(id));if(seen)duplicates.set(id,(duplicates.get(id)||1)+1)
   // Until the first cached/duplicate occurrence, every source item is needed
   // exactly once. Keep that immutable source instead of copying two big arrays.
   if(added===null&&!include){added=[];addIds=[];for(let at=0;at<i;at++){added.push(scene.strokes[at]);addIds.push(order[at]!);if((at+1)%8192===0){await graphics.yieldTask();if(signal.aborted||!this.current(scene))return null}}}
   if(added!==null&&include){added.push(stroke);addIds!.push(id)}used.add(id)
   if((i+1)%8192===0)await graphics.yieldTask()
  }
  const selected=added??scene.strokes,additions=selected.length?await (this.options.pack||graphics.encodeBytesAsync)({name:'Ink',aspect:scene.aspect,strokes:selected,paper:scene.config.paper,backdrop:null},{signal}):null
  if(signal.aborted||!this.current(scene))return null
  return{used,duplicates,request:{session:scene.session,full,revision:this.acceptedRevision+1,ack:this.ack,order,additions,addIds:added===null?order:Float64Array.from(addIds!),config:scene.config,forceFull:!!scene.forceFull,selection:scene.selection,previewBase:scene.previewBase,extraDirty:scene.extraDirty}}
 }
 private async pump(){
  while(this.pending&&!this.disposed){const item=this.pending;this.pending=null;const active=this.active={item,controller:new AbortController(),posted:false};let built:any
   try{
    built=await this.build(item.scene,active.controller.signal);if(!built)continue;active.posted=true
    const frame=await (this.options.render||renderInk)(built.request,{signal:this.life.signal})
    if(frame.resync){if(item.scene.session===this.session){this.known.clear();this.duplicates.clear();this.acceptedSource=null;this.full=true;if(this.current(item.scene)&&item.retries++<2)this.pending=item;else if(this.current(item.scene))throw Error('Drawing paint could not resynchronize.')}continue}
    if(item.scene.session===this.session&&frame.accepted!==false){if(built.incremental){for(const[id,count]of built.counts){if(count)this.known.add(id);else this.known.delete(id);if(count>1)this.duplicates.set(id,count);else this.duplicates.delete(id)}}else{this.known=built.used;this.duplicates=built.duplicates}this.acceptedSource=item.scene.strokes;this.acceptedRevision=built.request.revision;this.full=false}
    if(frame.cancelled){if(this.current(item.scene)&&!this.pending){if(item.retries++<2)this.pending=item;else throw Error('Drawing paint was repeatedly interrupted.')}continue}
    try{if(this.current(item.scene)&&item.onFrame(frame,item.scene))this.ack=frame.frame}finally{closeFrame(frame)}
   }catch(error){if(this.disposed)break;if(this.current(item.scene)){this.full=true;this.known.clear();this.duplicates.clear();this.acceptedSource=null;await item.onError?.(error,item.scene,()=>this.current(item.scene))}}
   finally{if(this.pending!==item)item.onDispose?.();this.active=null}
  }
  this.running=false;for(const resolve of this.waiters.splice(0))resolve()
 }
 whenIdle(){return !this.disposed&&(this.running||this.pending)?new Promise<void>(resolve=>this.waiters.push(resolve)):Promise.resolve()}
 dispose(){if(this.disposed)return;this.disposed=true;this.pending?.onDispose?.();this.pending=null;this.active?.controller.abort();this.life.abort();this.journal?.dispose();this.journal=null;this.acceptedSource=null;this.known.clear();this.duplicates.clear();if(this.session)(this.options.cancel||cancelInk)(this.session);this.release();for(const resolve of this.waiters.splice(0))resolve()}
}
