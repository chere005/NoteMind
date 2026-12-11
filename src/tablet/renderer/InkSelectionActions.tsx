import {createPortal} from 'react-dom'
import {useSelectionMirror,mirrorRowPlace,type MirrorAnchor} from './SelectionMirror'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import type {Rect} from '@notemind/core'
import {placeRow} from './boxRow'
import {Icon} from './icons'
import type {BoxButtons} from './BoxActions'
import './inkSelection.css'

export function InkSelectionActions({box,sheet,count,busy,colour,width,onColour,onWidth,onDuplicate,onDelete,onClear,capture,mirrored=false,mirrorAnchor}:{mirrored?:boolean;mirrorAnchor?:MirrorAnchor;box:Rect;sheet:{x:number;y:number;width:number;height:number};count:number;busy:boolean;colour:string|null;width:number|null;onColour:(value:string)=>void;onWidth:(value:number)=>void;onDuplicate:()=>void;onDelete:()=>void;onClear:()=>void;capture?:Pick<BoxButtons,'bring'|'picture'|'copy'|'bringOff'>}){
 const row=useRef<HTMLDivElement|null>(null),[size,setSize]=useState({width:0,height:0})
 const mirror=useSelectionMirror(row,sheet,mirrored)
 const capturing=useRef(false),[pending,setPending]=useState(false)
 const runCapture=async(action:()=>void|Promise<void>)=>{if(capturing.current)return;capturing.current=true;setPending(true);try{await action()}finally{capturing.current=false;setPending(false)}}
 useLayoutEffect(()=>{const element=row.current;if(!element)return;const measure=()=>setSize({width:element.offsetWidth,height:element.offsetHeight});measure();const observer=new ResizeObserver(measure);observer.observe(element);return()=>observer.disconnect()},[])
 const place=placeRow(box,sheet,size),mirrorPlace=mirrorAnchor&&size.width?mirrorRowPlace(mirrorAnchor,size):null
 return <>{mirror&&createPortal(<InkSelectionActions box={box} sheet={mirror.sheet} count={count} busy={busy||pending} colour={colour} width={width} onColour={onColour} onWidth={onWidth} onDuplicate={onDuplicate} onDelete={onDelete} onClear={onClear} capture={capture&&{...capture,bring:()=>runCapture(capture.bring),picture:()=>runCapture(capture.picture),copy:()=>runCapture(capture.copy)}} mirrorAnchor={mirror.anchor} mirrored/>,mirror.target)}<div ref={row} className="ink-selection-actions" data-ink-selection="actions" data-side={place.side} role="toolbar" aria-label="Drawing selection" aria-busy={busy||pending} style={{left:mirrorPlace?.left??sheet.x+place.left,top:mirrorPlace?.top??sheet.y+place.top,visibility:size.width?'visible':'hidden'}} onPointerDown={event=>event.stopPropagation()} onPointerUp={event=>event.stopPropagation()} onContextMenu={event=>event.preventDefault()}>
   {capture&&<div className="ink-selection-capture">
     <button type="button" className="primary" data-box-action="ink" disabled={busy||pending||!count||capture.bringOff!==null} title={capture.bringOff??'Insert the writing inside the selection'} onClick={()=>void runCapture(capture.bring)}>Writing</button>
     <button type="button" data-box-action="picture" disabled={busy||pending||capture.bringOff!==null} title={capture.bringOff??'Insert the selected area as a picture with paper'} onClick={()=>void runCapture(capture.picture)}>Picture</button>
     <button type="button" data-box-action="copy" disabled={busy||pending} title="Copy the selected area as an image" onClick={()=>void runCapture(capture.copy)}>Copy</button>
   </div>}
   {!!count&&<>
   <button type="button" title="Duplicate selected ink" aria-label="Duplicate selected ink" data-ink-action="duplicate" disabled={busy} onClick={onDuplicate}><Icon name="copy"/></button>
   <button type="button" title="Delete selected ink" aria-label="Delete selected ink" data-ink-action="delete" disabled={busy} onClick={onDelete}><Icon name="trash"/></button></>}
   <button type="button" title="Clear selection" aria-label="Clear selection" data-ink-action="clear" disabled={busy} onClick={onClear}><Icon name="close"/></button>
 </div></>
}
