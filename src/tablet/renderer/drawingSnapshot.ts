import type { InkStroke } from './tabletPage'
import { pressureScale } from '@notemind/core'
import { smoothLine, strokeOutline } from './strokeOutline'
import { colourOfPaper, inkOn, inkOnNote, paintPaper, parsePaper, shownPaper, type Paper } from './tabletPaper'
import {knownImmutableInk} from '../../ink/drawing-history.js'
import {inkBox} from '../../ink/stroke-bounds.js'
import {DRAWING_WIDTH} from '../../ink/precision-view.cjs'

type Region = { x: number; y: number; width: number; height: number }
type Source = { name: string; aspect: number; strokes: InkStroke[]; backdrop?: string | null; paper: Paper; target?: any; viewport?: Region }

export const drawingDisplayWidth=(region:Region)=>Math.max(16,Math.min(8192,Math.round(region.width*DRAWING_WIDTH)))

/** Committed strokes are immutable; retain their identities while freezing the export's sheet and selection. */
export function snapshotDrawing(source: Source, selection: Region | null = null) {
  return { ...source, strokes: knownImmutableInk(source.strokes)?source.strokes:source.strokes.slice(), paper: { ...source.paper }, selection: selection ? { ...selection } : null, region: { ...(selection || source.viewport || { x: 0, y: 0, width: 1, height: 1 }) }, target: source.target ? { ...source.target } : null }
}

/**
 * What "Writing" brings in when nothing is boxed: the page's full width, from the first line of ink to the last with a
 * small margin, not the whole sheet. The width stays the page's so the writing keeps its size and place in the note;
 * only the blank paper above and below goes. Null with no ink.
 */
export function writingRegion(strokes: InkStroke[], aspect: number): Region | null {
  const box = inkBox(strokes)
  if (!box.count || !(aspect > 0)) return null
  // The same margin on the page in both directions: 2% of its width.
  const padX = .02, padY = .02 * aspect
  const left = Math.min(0, box.x - padX), right = Math.max(1, box.right + padX)
  const top = box.y - padY, bottom = box.bottom + padY
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null
}

const attribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** Use the screen's paper painter, including its pixel alignment, for the inserted SVG's background. */
function paperSvg(paper: Paper, sheet: {width:number;height:number}, region: Region): string {
  const area = {x:region.x*sheet.width,y:region.y*sheet.height,width:region.width*sheet.width,height:region.height*sheet.height}
  const size = {width:Math.max(1,Math.round(area.width)),height:Math.max(1,Math.round(area.height))}
  const pieces:string[] = [], circles:string[] = []
  const context = {
    fillStyle: colourOfPaper(paper.colour).paper,
    setTransform() {},
    fillRect(x:number,y:number,width:number,height:number) {pieces.push(`<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${this.fillStyle}"${role(this.fillStyle)}/>`)},
    beginPath() {circles.length=0},
    moveTo() {},
    arc(x:number,y:number,radius:number) {circles.push(`<circle cx="${x}" cy="${y}" r="${radius}"/>`)},
    fill() {if(circles.length)pieces.push(`<g fill="${this.fillStyle}"${role(this.fillStyle)}>${circles.join('')}</g>`)},
  }
  // The preview is written as the LIGHT paper; each fill carries its role so the dark style can switch it.
  const light = colourOfPaper(paper.colour), classes: Record<string,string> = {[light.paper]:'pp',[light.mark]:'pm',[light.strong]:'ps'}
  const role = (fill:string) => classes[fill] ? ` class="${classes[fill]}"` : ''
  paintPaper(context as unknown as CanvasRenderingContext2D,paper,sheet,area,size,1,false)
  return `<g transform="translate(${area.x} ${area.y}) scale(${area.width/size.width} ${area.height/size.height})">${pieces.join('')}</g>`
}

/** The preview and editable payload describe the same sheet; paper is included unless explicitly omitted. */
export function svgDrawing(snapshot: ReturnType<typeof snapshotDrawing>, withPaper = true): string | null {
  const {region,aspect,backdrop,strokes} = snapshot
  if(!withPaper&&!strokes.length&&!backdrop)return null
  const w=1000,h=1000/aspect,paper=parsePaper(snapshot.paper),darkRules:string[]=[],classOf=new Map<string,string>()
  // The file always holds the LIGHT look as literal colours (other viewers, print, Word); a style switches it for a dark scheme.
  // A page with a backdrop picture keeps its look: ink on a photo is not adapted.
  const adapting=!backdrop
  const paths=strokes.map(stroke=>{
    const runs=new Map<number,string[]>(),colour=withPaper?inkOn(paper,stroke.colorHex,false):stroke.colorHex,shown=withPaper?inkOn(paper,stroke.colorHex,true):inkOnNote(stroke.colorHex,true)
    let cls=''
    if(adapting&&shown.toLowerCase()!==colour.toLowerCase()){let name=classOf.get(colour+'>'+shown);if(!name){name='c'+classOf.size;classOf.set(colour+'>'+shown,name);darkRules.push(`.${name}{stroke:${shown}}.f.${name}{fill:${shown}}`)}cls=` class="${name}"`}
    if(!stroke.points.length)return ''
    const at=(point:any)=>`${point.x*w} ${point.y*h}`
    if(stroke.points.length===1){const point=stroke.points[0]!;runs.set(Math.max(.5,stroke.width),[`M${at(point)} L${point.x*w+.01} ${point.y*h}`])}
    else if(stroke.pressures?.length===stroke.points.length){
      // One smooth filled outline (strokeOutline.ts) and a thin spine under it, not a chain of short pieces.
      const pts=stroke.points.map((point:any)=>({x:point.x*w,y:point.y*h})),widths=stroke.pressures.map((pressure:number)=>Math.max(.25,stroke.width*pressureScale(pressure)))
      const spine=Math.max(.25,Math.min(...widths)*.6)
      return `<path d="${strokeOutline(pts,widths)}" fill="${attribute(colour)}"${cls.replace('class="','class="f ')} stroke="none"/><path d="${smoothLine(pts)}" fill="none" stroke="${attribute(colour)}"${cls} stroke-width="${Math.round(spine*100)/100}" stroke-linecap="round" stroke-linejoin="round"/>`
    }
    else runs.set(Math.max(.5,stroke.width),[smoothLine(stroke.points.map((point:any)=>({x:point.x*w,y:point.y*h})))])
    return [...runs].map(([thickness,segments])=>`<path d="${segments.join(' ')}" fill="none" stroke="${attribute(colour)}"${cls} stroke-width="${thickness}" stroke-linecap="round" stroke-linejoin="round"/>`).join('')
  }).join('')
  if(adapting&&withPaper&&shownPaper(paper.colour,true)!==paper.colour){const dark=colourOfPaper(shownPaper(paper.colour,true));darkRules.unshift(`.pp{fill:${dark.paper}}.pm{fill:${dark.mark}}.ps{fill:${dark.strong}}`)}
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${region.x*w} ${region.y*h} ${region.width*w} ${region.height*h}">${darkStyle(darkRules)}${withPaper?paperSvg(paper,{width:w,height:h},region):''}${backdrop?`<image href="${attribute(backdrop)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>`:''}${paths}</svg>`
}

/** The embedded dark appearance. Its id marks a preview that carries its own dark look (the editor recolours older ones). */
export const DARK_STYLE_ID='nm-dark'
const darkStyle=(rules:string[])=>`<style id="${DARK_STYLE_ID}">${rules.length?`@media (prefers-color-scheme: dark){${rules.join('')}}`:''}</style>`

export const denseDrawing = (snapshot: ReturnType<typeof snapshotDrawing>): boolean =>
  (snapshot.backdrop?.length || 0) > 8*1024*1024 || (knownImmutableInk(snapshot.strokes)?.points??snapshot.strokes.reduce((count,stroke)=>count+stroke.points.length,0))>=50000

/** A bounded display preview; the independent sidecar always retains exact editable geometry. */
export function pngDrawingSvg(snapshot: ReturnType<typeof snapshotDrawing>, png: string, pngDark?: string): string {
  for(const value of [png,pngDark])if(value!==undefined&&!/^data:image\/png;base64,[a-z0-9+/=\r\n]+$/i.test(value))throw Error('Invalid drawing preview.')
  const {region,aspect}=snapshot,w=1000,h=1000/aspect,x=region.x*w,y=region.y*h,width=region.width*w,height=region.height*h
  if(![x,y,width,height].every(Number.isFinite)||!(width>0&&height>0))throw Error('The drawing area exceeds the supported numeric range.')
  const image=(href:string,cls='')=>`<image${cls} href="${href}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="none"/>`
  // A light picture, and a dark one that replaces it under a dark scheme.
  if(pngDark)return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}"><style id="${DARK_STYLE_ID}">.nd{display:none}@media (prefers-color-scheme: dark){.nl{display:none}.nd{display:inline}}</style>${image(png,' class="nl"')}${image(pngDark,' class="nd"')}</svg>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}">${image(png)}</svg>`
}

export async function canvasPng(canvas: HTMLCanvasElement): Promise<string> {
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('Could not encode the drawing preview.')),'image/png'))
  const bytes=new Uint8Array(await blob.arrayBuffer())
  if(typeof (bytes as any).toBase64==='function')return 'data:image/png;base64,'+(bytes as any).toBase64()
  const pieces:string[]=[];for(let i=0;i<bytes.length;i+=32768)pieces.push(String.fromCharCode(...bytes.subarray(i,i+32768)))
  return 'data:image/png;base64,'+btoa(pieces.join(''))
}

export async function rasterDrawing(snapshot: ReturnType<typeof snapshotDrawing>, withPaper: boolean, deps: any) {
  const { region, aspect, backdrop, strokes, paper } = snapshot, w = 1000, h = 1000 / aspect
  const rawWidth = region.width * w, rawHeight = region.height * h
  if (!(rawWidth > 0 && rawHeight > 0) || ![rawWidth, rawHeight, region.x * w, region.y * h].every(Number.isFinite)) throw Error('The drawing area exceeds the supported numeric range.')
  // Bound raster allocation independently of how far the paper has expanded. A uniform
  // scale retains every stroke/backdrop coordinate and only changes export resolution.
  const maxPixels=Math.min(16*1024*1024,deps.maxPixels||16*1024*1024),maxDimension=Math.min(8192,deps.maxDimension||8192)
  const scale = Math.min(1, maxDimension / Math.max(rawWidth, rawHeight), Math.sqrt(maxPixels) / Math.sqrt(rawWidth) / Math.sqrt(rawHeight))
  const canvas = deps.canvas();canvas.width = Math.max(1, Math.floor(rawWidth * scale));canvas.height = Math.max(1, Math.floor(rawHeight * scale))
  const ctx = canvas.getContext('2d'), sheet = { width: w, height: h }, area = { x: region.x * w, y: region.y * h, width: region.width * w, height: region.height * h }, size = { width: canvas.width, height: canvas.height }
  const dark = !!deps.dark && !backdrop
  if (withPaper) deps.paintPaper(ctx, paper, sheet, area, size, 1, dark)
  if (backdrop) { const image = await deps.backdropReady(backdrop);if (!image) throw Error('Could not load the drawing background.');deps.paintBackdrop(ctx, image, sheet, area, size) }
  ctx.save();ctx.scale(canvas.width / area.width, canvas.height / area.height);ctx.translate(-area.x, -area.y)
  await deps.paintStrokes(ctx, strokes, (point: any) => ({ x: point.x * w, y: point.y * h }), 1, undefined, 0, withPaper ? (colour: string) => deps.inkOn(paper, colour, dark) : dark ? (colour: string) => inkOnNote(colour, true) : undefined)
  ctx.restore();return canvas
}
