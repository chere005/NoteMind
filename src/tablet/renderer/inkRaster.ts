import {smoothLine,strokeOutline} from './strokeOutline'
import graphics from '../../shared/graphics-pane.js'
import { pressureScale } from '@notemind/core'
import { inkOn,parsePaper } from './tabletPaper'
import { InkRecordTable,emptyRecord,type InkRecord } from './inkRecords'

type Config={width:number;height:number;paintWidth:number;paintHeight:number;ratio:number;region:{x:number;y:number;width:number;height:number};paper:any;dark:boolean}
const EDGE=128,MAX_PIXELS=16*1024*1024,MAX_REFS=1000000,MAX_CELLS=64,MAX_BINARY=192*1024*1024,FULL_TILE_POINTS=50000
function configuration(raw:any):Config{
 const {width,height,ratio,region}=raw||{},paintWidth=raw?.paintWidth??width,paintHeight=raw?.paintHeight??height
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0||width>8192||height>8192||width*height>MAX_PIXELS||!Number.isFinite(ratio)||ratio<=0||!region||![region.x,region.y,region.width,region.height,region.x+region.width,region.y+region.height].every(Number.isFinite)||region.width<=0||region.height<=0)throw Error('Invalid ink raster size.')
 if(!Number.isFinite(paintWidth)||!Number.isFinite(paintHeight)||paintWidth<width||paintHeight<height||paintWidth>width+1||paintHeight>height+1)throw Error('Invalid ink pixel mapping.')
 return {width,height,paintWidth,paintHeight,ratio,region:{...region},paper:parsePaper(raw.paper),dark:raw.dark===true}
}
function frameRect(config:Config,id:number){const columns=Math.ceil(config.width/EDGE),x=id%columns*EDGE,y=Math.floor(id/columns)*EDGE;return{x,y,width:Math.min(EDGE,config.width-x),height:Math.min(EDGE,config.height-y)}}
const intersects=(ax:number,ay:number,bx:number,by:number,reach:number,rect:any)=>Math.max(ax,bx)+reach>=rect.x&&Math.min(ax,bx)-reach<=rect.x+rect.width&&Math.max(ay,by)+reach>=rect.y&&Math.min(ay,by)-reach<=rect.y+rect.height
const pixelsOf=(stroke:InkRecord,config:Config,out:any={})=>{const {paintWidth,paintHeight,region,ratio}=config,box=stroke.box,unit=paintWidth/(region.width*1000),reach=Math.max(ratio*.5,stroke.width*unit*1.8)/2+2;out.x=(box.x-region.x)/region.width*paintWidth-reach;out.y=(box.y-region.y)/region.height*paintHeight-reach;out.right=(box.right-region.x)/region.width*paintWidth+reach;out.bottom=(box.bottom-region.y)/region.height*paintHeight+reach;out.reach=reach;return out}
function eachCell(bounds:{x:number;y:number;right:number;bottom:number},config:Config,visit?:(id:number)=>void){const {width,height}=config;if(bounds.right<0||bounds.bottom<0||bounds.x>width||bounds.y>height||bounds.x>bounds.right||bounds.y>bounds.bottom)return 0;const columns=Math.ceil(width/EDGE),x0=Math.max(0,Math.floor(bounds.x/EDGE)),x1=Math.min(columns-1,Math.floor(bounds.right/EDGE)),y0=Math.max(0,Math.floor(bounds.y/EDGE)),y1=Math.min(Math.ceil(height/EDGE)-1,Math.floor(bounds.bottom/EDGE)),count=(x1-x0+1)*(y1-y0+1);if(visit)for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)visit(y*columns+x);return count}
const validateRect=(rect:any)=>{if(!rect||![rect.x,rect.y,rect.width,rect.height,rect.x+rect.width,rect.y+rect.height].every(Number.isFinite)||rect.width<0||rect.height<0)throw Error('Invalid ink dirty area.')}

/** One immutable binary owner and a bounded ordered block index; never one JS object per stroke. */
export class InkRaster{
 session:string|null=null;records=new InkRecordTable();revision=0;refs=0;overflow=0;bytes=0;points=0;config:Config|null=null;configKey='';dirty=new Set<number>();lastFrame=0;lastAck=0
 maxIndexRefs:number;maxBinaryBytes:number
 constructor({maxIndexRefs=MAX_REFS,maxBinaryBytes=MAX_BINARY}={}){if(!Number.isSafeInteger(maxIndexRefs)||maxIndexRefs<0||maxIndexRefs>MAX_REFS||!Number.isSafeInteger(maxBinaryBytes)||maxBinaryBytes<=0||maxBinaryBytes>MAX_BINARY)throw Error('Invalid ink cache budget.');this.maxIndexRefs=maxIndexRefs;this.maxBinaryBytes=maxBinaryBytes}
 private markAll(config=this.config!,dirty=this.dirty){const count=Math.ceil(config.width/EDGE)*Math.ceil(config.height/EDGE);for(let i=0;i<count;i++)dirty.add(i)}
 private mark(stroke:InkRecord,config:Config,dirty:Set<number>){if(!stroke.count)return;const bounds=pixelsOf(stroke,config);if(eachCell(bounds,config)>MAX_CELLS)this.markAll(config,dirty);else eachCell(bounds,config,id=>dirty.add(id))}
 private markRect(rect:any,config=this.config!,dirty=this.dirty){eachCell({x:rect.x,y:rect.y,right:rect.x+rect.width,bottom:rect.y+rect.height},config,id=>dirty.add(id))}
 async sync(request:any,cancelled:()=>boolean=()=>false){
  if(typeof request.session!=='string'||!request.session||request.session.length>128)throw Error('Invalid ink session.');if(request.session!==this.session&&!request.full)return{resync:true}
  if(request.patches!==undefined){if(!Array.isArray(request.patches)||request.patches.length>128||request.order!==undefined)throw Error('Invalid ink order patches.');if(request.full||request.session!==this.session||request.base!==this.revision)return{resync:true};let edits=0;for(const patch of request.patches){if(!ArrayBuffer.isView(patch?.insert)||patch.insert.byteLength%8||!Number.isSafeInteger(patch?.deleteCount)||patch.deleteCount<0)throw Error('Invalid ink order patch.');edits+=patch.deleteCount+patch.insert.byteLength/8}if(edits>16384)return{resync:true}}
  const revision=request.revision??this.revision+1;if(!Number.isSafeInteger(revision)||revision<=0)throw Error('Invalid ink raster revision.');const config=configuration(request.config);if(request.extraDirty){if(!Array.isArray(request.extraDirty)||request.extraDirty.length>32)throw Error('Too many ink dirty areas.');for(const rect of request.extraDirty)validateRect(rect)}
  if(request.selection){validateRect(request.selection);if(request.selection.width<=0||request.selection.height<=0)throw Error('Invalid ink selection.')}
  const pause=async()=>{if(cancelled())throw Error('Ink raster cancelled.');await graphics.yieldTask();if(cancelled())throw Error('Ink raster cancelled.')},previous=request.full?null:this.records,key=JSON.stringify([config.width,config.height,config.paintWidth,config.paintHeight,config.ratio,config.region,config.paper.colour,config.dark]),viewKey=JSON.stringify([config.width,config.height,config.paintWidth,config.paintHeight,config.ratio,config.region]),next=await InkRecordTable.prepare(previous,request,this.maxBinaryBytes,pause,table=>{const stroke=emptyRecord(),box:any={},empty={x:Infinity,y:Infinity,right:-Infinity,bottom:-Infinity};return{viewKey,maxIndexRefs:this.maxIndexRefs,boundsOf:(value:number)=>{table.read(value,stroke,false);return stroke.count?pixelsOf(stroke,config,box):empty},costOfBounds:(bounds:any)=>eachCell(bounds,config)}}),reset=request.session!==this.session||key!==this.configKey||!!request.full,acknowledged=!reset&&request.ack===this.lastFrame&&request.ack!==this.lastAck,dirty=reset||acknowledged?new Set<number>():new Set(this.dirty),stroke=emptyRecord()
  if(reset||next.fullChange||request.forceFull||next.changedAdded.length+next.changedRemoved.length>1024)this.markAll(config,dirty)
  else{for(const value of next.changedRemoved){const batch=Math.floor(value/2000001);if(previous?.batches[batch]){previous.read(value,stroke,false);this.mark(stroke,config,dirty)}}for(const value of next.changedAdded){const batch=Math.floor(value/2000001);if(next.batches[batch]){next.read(value,stroke,false);if(next.lookup.count(stroke.id))this.mark(stroke,config,dirty)}}}
  for(const rect of request.extraDirty||[])this.markRect(rect,config,dirty);if(cancelled())throw Error('Ink raster cancelled.')
  this.session=request.session;this.revision=revision;this.records=next;this.refs=next.order.stats.indexRefs;this.overflow=next.order.stats.overflow;this.config=config;this.configKey=key;this.bytes=next.bytes;this.points=next.points;this.dirty=dirty;if(acknowledged)this.lastAck=request.ack;return{resync:false,revision}
 }
 private async paint(ctx:any,rect:any,cancelled:()=>boolean,selected?:Uint8Array,selectMode=false,deviceGlobal=false){
  const config=this.config!,{paintWidth:width,paintHeight:height,region,ratio}=config,unit=width/(region.width*1000);let work=0
  // Keep absolute path coordinates identical for full and dirty-tile paints.
  // Subtracting tile origins in JS changes native float32 path rounding.
  ctx.lineCap='round';ctx.lineJoin='round';ctx.translate(deviceGlobal?0:-rect.x,deviceGlobal?0:-rect.y);if(deviceGlobal){ctx.beginPath();ctx.rect(rect.x,rect.y,rect.width,rect.height);ctx.clip()}
  const x=(n:number)=>(n-region.x)/region.width*width,y=(n:number)=>(n-region.y)/region.height*height
  const stroke=emptyRecord(),order=this.records.order
  for(const leaf of order.leafEntries(rect))for(let local=0;local<leaf.values.length;local++){const position=leaf.start+local;if(cancelled())return false;if(selected&&!!(selected[position>>>3]!&(1<<(position&7)))!==selectMode){if(++work%2048===0)await graphics.yieldTask();continue}this.records.read(leaf.values[local]!,stroke);if(!stroke.count){if(++work%2048===0)await graphics.yieldTask();continue;}const {view,stride}=stroke;let at=stroke.at,px=x(view.getFloat64(at,true)),py=y(view.getFloat64(at+8,true)),pressure=stroke.pressure?view.getFloat64(at+16,true):.5
   ctx.strokeStyle=inkOn(config.paper,stroke.colour,config.dark)
   if(stroke.count===1){const line=Math.max(.5*ratio,stroke.width*unit);if(intersects(px,py,px,py,line/2+2,rect)){ctx.lineWidth=line;ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(px+.01*ratio,py);ctx.stroke()}if(++work%2048===0){await graphics.yieldTask();if(cancelled())return false}continue}
   const line=Math.max(.5*ratio,stroke.width*unit);let running=false,made=false;if(!stroke.pressure){ctx.lineWidth=line;ctx.beginPath()}
   // Smooth: a stroke this tile touches is one outline (pressure) or one curve (plain), the same geometry as the note's pictures.
   if(typeof Path2D==='function'){ // leafEntries(rect) already gives only the strokes near this tile
    const pts=[{x:px,y:py}],widths=[stroke.pressure?Math.max(.25*ratio,stroke.width*unit*pressureScale(pressure)):line];let cursor=at
    for(let i=1;i<stroke.count;i++){cursor+=stride;const p=stroke.pressure?view.getFloat64(cursor+16,true):.5;pts.push({x:x(view.getFloat64(cursor,true)),y:y(view.getFloat64(cursor+8,true))});widths.push(stroke.pressure?Math.max(.25*ratio,stroke.width*unit*pressureScale(p)):line)}
    if(stroke.pressure){ctx.fillStyle=ctx.strokeStyle;ctx.fill(new Path2D(strokeOutline(pts,widths)));ctx.lineWidth=Math.max(.25*ratio,Math.min(...widths)*.6)}else ctx.lineWidth=line
    ctx.stroke(new Path2D(smoothLine(pts)))
    if(++work%256===0){await graphics.yieldTask();if(cancelled())return false}
    continue
   }
   for(let i=1;i<stroke.count;i++){at+=stride;const nx=x(view.getFloat64(at,true)),ny=y(view.getFloat64(at+8,true)),nextPressure=stroke.pressure?view.getFloat64(at+16,true):.5,thickness=stroke.pressure?Math.max(.25*ratio,stroke.width*unit*pressureScale((pressure+nextPressure)/2)):line
    if(intersects(px,py,nx,ny,thickness/2+2,rect)){if(stroke.pressure){ctx.lineWidth=thickness;ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(nx,ny);ctx.stroke()}else{if(!running)ctx.moveTo(px,py);ctx.lineTo(nx,ny);running=true;made=true}}else running=false
    px=nx;py=ny;pressure=nextPressure
    if(++work%2048===0){await graphics.yieldTask();if(cancelled())return false}
   }
   if(!stroke.pressure&&made)ctx.stroke()
   if(++work%2048===0){await graphics.yieldTask();if(cancelled())return false}
  }
  return !cancelled()
 }
 // Native anti-aliasing depends on device coordinates, including integer origins.
 // Paint in the original full-frame device space; retain only the bounded crop.
 private cropTile(canvas:any,rect:any,canvasFactory:any){
  let full:any=null,crop:any=null;try{full=canvas.transferToImageBitmap();crop=canvasFactory(rect.width,rect.height);const target=crop.getContext('2d');if(!target)throw Error('Could not copy drawing ink.');target.globalCompositeOperation='copy';target.drawImage(full,rect.x,rect.y,rect.width,rect.height,0,0,rect.width,rect.height);return crop.transferToImageBitmap()}finally{full?.close();if(crop)crop.width=crop.height=1}
 }
 private async preview(request:any,cancelled:()=>boolean,canvasFactory:any){
  const selection=request.selection,config=this.config!,selected=new Uint8Array(Math.ceil(this.records.order.length/8)),affected=new Set<number>(),stroke=emptyRecord();let selectedCount=0,left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity,padding=0,allCells=false,work=0
  try{
  const pixelSelection={x:(selection.x-config.region.x)/config.region.width*config.paintWidth,y:(selection.y-config.region.y)/config.region.height*config.paintHeight,width:selection.width/config.region.width*config.paintWidth,height:selection.height/config.region.height*config.paintHeight},query=[pixelSelection.x,pixelSelection.y,pixelSelection.width,pixelSelection.height,pixelSelection.x+pixelSelection.width,pixelSelection.y+pixelSelection.height].every(Number.isFinite)?pixelSelection:undefined;
  for(const leaf of this.records.order.leafEntries(query))for(let local=0;local<leaf.values.length;local++){const position=leaf.start+local;this.records.read(leaf.values[local]!,stroke,false);const box=stroke.box;if(stroke.count&&box.x>=selection.x&&box.y>=selection.y&&box.right<=selection.x+selection.width&&box.bottom<=selection.y+selection.height){selected[position>>>3]!|=1<<(position&7);selectedCount++;const bounds=pixelsOf(stroke,config);padding=Math.max(padding,bounds.reach);left=Math.min(left,bounds.x);top=Math.min(top,bounds.y);right=Math.max(right,bounds.right);bottom=Math.max(bottom,bounds.bottom);if(eachCell(bounds,config)>MAX_CELLS)allCells=true;else eachCell(bounds,config,id=>affected.add(id))}if(++work%4096===0){await graphics.yieldTask();if(cancelled())return{cancelled:true,accepted:true}}}
  const allSelected=selectedCount===this.records.order.length,whole={x:0,y:0,width:config.width,height:config.height},tileCount=Math.ceil(config.width/EDGE)*Math.ceil(config.height/EDGE),fixedRects=allSelected?[]:!request.previewBase||allCells||affected.size>Math.max(4,tileCount*.3)?[whole]:[...affected].map(id=>frameRect(config,id)),x=Math.max(0,Math.floor(left)),y=Math.max(0,Math.floor(top)),inkRect=selectedCount?{x,y,width:Math.max(0,Math.min(config.width,Math.ceil(right))-x),height:Math.max(0,Math.min(config.height,Math.ceil(bottom))-y)}:null
  const pixels=fixedRects.reduce((n,rect)=>n+rect.width*rect.height,0)+(inkRect?inkRect.width*inkRect.height:0),scale=Math.min(1,Math.sqrt(MAX_PIXELS/Math.max(1,pixels))),fixed:any[]=[];let ink:any=null
  const paint=async(rect:any,mode:boolean)=>{if(rect.width<=0||rect.height<=0)return null;const canvas=canvasFactory(Math.max(1,Math.floor(rect.width*scale)),Math.max(1,Math.floor(rect.height*scale)));try{const ctx=canvas.getContext('2d');if(!ctx)throw Error('Could not paint the selected ink.');if(scale!==1)ctx.scale(scale,scale);if(!await this.paint(ctx,rect,cancelled,selected,mode))return null;return{...rect,bitmap:canvas.transferToImageBitmap()}}finally{canvas.width=1;canvas.height=1}}
  try{for(const rect of fixedRects){if(cancelled())break;const layer=await paint(rect,false);if(layer)fixed.push(layer)}if(inkRect&&!cancelled())ink=await paint(inkRect,true);if(cancelled()){for(const layer of fixed)layer.bitmap.close();ink?.bitmap.close();return{cancelled:true,accepted:true}}return{frame:this.lastFrame,tiles:[],preview:{fixed,ink,clear:!request.previewBase||allSelected,padding}}}catch(error){for(const layer of fixed)layer.bitmap.close();ink?.bitmap.close();throw error}
  }finally{if(selected.buffer.byteLength&&typeof selected.buffer.transfer==='function')selected.buffer.transfer(0)}
 }
 async render(request:any,cancelled:()=>boolean=()=>false,canvasFactory=(w:number,h:number)=>new OffscreenCanvas(w,h),prepared?:()=>void){
  const started=globalThis.performance?.now()??Date.now();let sync:any;try{sync=await this.sync(request,cancelled)}catch(error){if(cancelled())return{cancelled:true,accepted:false};throw error}if(sync.resync)return sync;const synced=globalThis.performance?.now()??Date.now();prepared?.();if(request.selection)return this.preview(request,cancelled,canvasFactory)
  const config=this.config!,tileCount=Math.ceil(config.width/EDGE)*Math.ceil(config.height/EDGE),full=this.dirty.size>Math.max(4,tileCount*.3),dense=this.points>=FULL_TILE_POINTS||this.records.length>=FULL_TILE_POINTS,rects=full?dense?Array.from({length:tileCount},(_,id)=>frameRect(config,id)):[{x:0,y:0,width:config.width,height:config.height}]:[...this.dirty].map(id=>frameRect(config,id)),globalTiles=rects.some(rect=>rect.x!==0||rect.y!==0||rect.width!==config.width||rect.height!==config.height),tiles:any[]=[];let sharedCanvas:any=null
  try{for(const rect of rects){if(cancelled())break;const canvas=globalTiles?(sharedCanvas||=(canvasFactory(config.width,config.height))):canvasFactory(rect.width,rect.height);try{if(globalTiles){canvas.width=config.width;canvas.height=config.height}const ctx=canvas.getContext('2d');if(!ctx)throw Error('Could not paint drawing ink.');const complete=await this.paint(ctx,rect,cancelled,undefined,false,globalTiles);if(!complete)break;tiles.push({...rect,bitmap:globalTiles?this.cropTile(canvas,rect,canvasFactory):canvas.transferToImageBitmap()})}finally{canvas.width=1;canvas.height=1}}}catch(error){for(const tile of tiles)tile.bitmap.close();throw error}
  if(cancelled()){for(const tile of tiles)tile.bitmap.close();return{cancelled:true,accepted:true}}
  return{frame:++this.lastFrame,revision:this.revision,tiles,stats:{syncMs:synced-started,paintMs:(globalThis.performance?.now()??Date.now())-synced,typedBytes:this.records.typedBytes,indexRefs:this.refs,overflow:this.overflow,binaryBytes:this.bytes,strokeRecords:this.records.size,storedRecords:this.records.storedRecords,points:this.points,tileCount,paintedTiles:rects.length}}
 }
}
