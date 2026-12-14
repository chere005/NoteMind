(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = { create: options => factory(require('../document/document-renderer.cjs').imageDimensions, options) };
  else root.NoteMindImagePreviews = factory(root.NoteMindDocument.imageDimensions, {lazy:true,identity:(assets,name)=>root.NoteMindDocumentSync?.assetIdentity?.(assets,name),chunks:(assets,name)=>root.NoteMindDocumentSync?.assetChunks?.(assets,name),isRef:value=>!!root.NoteMindDocumentSync?.isRef?.(value),info:(assets,name)=>root.NoteMindDocumentSync?.info?.(assets,name),readChunks:(assets,name,options)=>root.NoteMindDocumentSync.readChunks(assets,name,options),ownedSourceChunks:true,cache:root.notemind?.pictureCache||null,onSizes:fn=>root.notemind?.pictureCache?.onSizes?.(fn)});
})(typeof window === 'undefined' ? this : window, function createPreviews(dimensions, options = {}) {
  const cache = new Map(), placeholders = new Map(), bound = new Map(), pins = new Map();
  const urls = options.urls || URL, makeBlob = options.makeBlob || ((bytes, type) => new Blob([bytes], { type }));
  const decode = options.decode || (data => typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(data) : Uint8Array.from(atob(data), c => c.charCodeAt(0)));
  const urlOwners=options.urlOwners||(options.lazy&&typeof window!=='undefined'&&window.NoteMindPreviewURLs?window.NoteMindPreviewURLs.create({spareWorker:true}):null);
  // Display-size copies (image-display.js): a large raster picture is shown from a copy scaled to the width it is drawn at
  // (rounded up to a step of DISPLAY_WIDTHS, times the device pixel ratio). Its original stays the full picture: pin, ensure,
  // withImage, lease and leaseAsync, and so the picture editor, copy, print and export, always use the original bytes.
  const display=options.display!==undefined?options.display:(options.lazy&&typeof window!=='undefined'&&window.NoteMindPictureDisplay&&typeof OffscreenCanvas==='function'?(()=>{try{return window.NoteMindPictureDisplay.create();}catch{return null;}})():null);
  // When a picture is shown from a display copy rather than its original: every number in one place, chosen from measurements on
  // real photo notes (test/real-note-open-bench.cjs). In any note a picture is copied when it is large (minCopyBytes) and at least
  // minShrink times wider than it is drawn. A heavy note (heavyPictures raster pictures, or heavyBytes of them) copies nearly every
  // picture (from heavyMinCopyBytes, when wider than drawn at all, at heavyQuality): there it is reading and decoding hundreds of
  // originals that makes pictures late, and each copy is kept on disk (picture-cache.cjs), so a later visit reads only the copy.
  // A copy is never the picture itself: pin, ensure, withImage, lease and leaseAsync always give the original's bytes.
  // With copies kept on disk, a picture of up to originalFirstMaxPixels whose copy is not kept yet shows its original at once (its
  // copy is made after the pictures in view, for next time); a larger one (a 12-megapixel photo) still waits for its copy, as
  // decoding the original would cost more than making the copy.
  const PICTURE_POLICY=Object.freeze({minCopyBytes:options.minDisplayBytes??256*1024,minShrink:1.25,quality:0.9,heavyPictures:options.heavyPictures??40,heavyBytes:24*1024*1024,heavyMinCopyBytes:96*1024,heavyMinShrink:1.05,heavyQuality:0.82,originalFirstMaxPixels:options.originalFirstMaxPixels??4*1024*1024});
  const DISPLAY_TYPES=new Set(['image/jpeg','image/png','image/webp','image/bmp']),DISPLAY_WIDTHS=[480,640,960,1280,1600,1920,2560],maxCopyBytes=options.maxCopyBytes??64*1024*1024;
  const weights=new WeakMap(),originalKept=new WeakSet(),RASTER=/\.(jpe?g|png|webp|bmp)$/i;
  // {pictures, bytes} of the raster pictures in a note's assets, worked out once per assets object.
  function noteWeight(assets){if(!assets||typeof assets!=='object')return{pictures:0,bytes:0};let weight=weights.get(assets);if(weight)return weight;weight={pictures:0,bytes:0};for(const [name,value] of Object.entries(assets)){if(!RASTER.test(name))continue;weight.pictures++;const info=options.isRef?.(value)?options.info?.(assets,name):null;weight.bytes+=info?.bytes??(typeof value==='string'?Math.floor(value.length*3/4):0);}weights.set(assets,weight);return weight;}
  const heavy=assets=>{const weight=noteWeight(assets);return weight.pictures>=PICTURE_POLICY.heavyPictures||weight.bytes>=PICTURE_POLICY.heavyBytes;};
  // A kept copy is named by its source's digest, size, encoding and colour space (image-display-worker.js draws copies in Display
  // P3, so a copy kept from an sRGB canvas is never taken for one).
  const COPY_COLOUR='p3';
  const cacheKey=(entry,output,quality)=>{if(!options.cache||!entry.reference)return null;const facts=options.info?.(entry.sourceAssets,entry.name),digest=typeof facts?.copyDigest==='string'&&/^[a-f0-9]{64}$/.test(facts.copyDigest)?facts.copyDigest:facts?.sha256;   // a lazy picture's copyDigest names its content, not its place in the file
    return typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest)?digest+'-'+entry.display.width+'x'+entry.display.height+'-'+(output==='image/jpeg'?'jpeg':'webp')+'-q'+Math.round(quality*100)+'-'+COPY_COLOUR:null;};
  const shown=new Map(),SizeObserver=options.ResizeObserver!==undefined?options.ResizeObserver:typeof ResizeObserver==='function'?ResizeObserver:null;
  let workerFallbacks=0,copyBytes=0,sizes=null,cacheHits=0,cacheMisses=0;
  const discard = bytes => { if (ArrayBuffer.isView(bytes) && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && typeof bytes.buffer.transfer === 'function') try { bytes.buffer.transfer(0); } catch {} };
  function measure(data) { const bytes = decode(data); try { return dimensions(bytes); } finally { if (!options.decode) discard(bytes); } }
  function blob(entry) {
    if(entry.reference)throw Error('Use asynchronous loading for this picture.');
    if (entry.chunks && !options.decode && !options.makeBlob) {
      const parts = [];
      for (const chunk of entry.chunks) { const bytes = decode(chunk); try { parts.push(new Blob([bytes])); } finally { discard(bytes); } }
      return new Blob(parts, { type: entry.type });
    }
    const bytes = decode(entry.data);
    try { return makeBlob(bytes, entry.type); } finally { if (!options.decode && !options.makeBlob) discard(bytes); }
  }
  const maxBytes = options.maxBytes ?? 32 * 1024 * 1024, maxDecodedBytes = options.maxDecodedBytes ?? 32 * 1024 * 1024, maxEntries = options.maxEntries ?? 2048;
  let clock = 0, serial = 0, blobBytes = 0, decodedBytes = 0, host = null, assetsFor = null, observer = null, scheduled = false, retained = null, retentionInputs = null, viewController = null; let lastPhoto = null;
  const entries = () => Array.from(cache.values()).flatMap(types => Array.from(types.values()));
  function cancelLoading(entry){const loading=entry.loading;if(loading){entry.loading=null;loading.controller.abort();}}
  function revoke(entry) { cancelLoading(entry);if(!entry.url)return;const owner=entry.urlOwner;entry.urlOwner=null;if(owner)void owner.release().catch(()=>{});else urls.revokeObjectURL(entry.url);blobBytes-=entry.bytes;decodedBytes-=entry.decodedBytes;entry.url=null; }
  function dropCopy(entry){entry.copyFromCache=null;if(entry.copy){copyBytes-=entry.copy.byteLength;entry.copy=null;}}
  function forget(entry) {entry.retired=true;entry.probeAbort?.abort();cancelLoading(entry);entry.backgroundCopy?.abort();if(!entry.active)revoke(entry);dropCopy(entry);if(!entry.parent){placeholders.delete(entry.placeholder);for(const former of entry.formerPlaceholders||[])placeholders.delete(former);}const types=cache.get(entry.key);types?.delete(entry.slot||entry.type);if(!types?.size)cache.delete(entry.key);}
  const historicalBytes=()=>urlOwners?.stats().historicalBytes||0;
  function exceeds(extraBytes=0,extraDecoded=0){return blobBytes+extraBytes>maxBytes||decodedBytes+extraDecoded>maxDecodedBytes||historicalBytes()+extraBytes>maxBytes;}
  function beforeMaterialize(entry){for(const prior of entries().filter(value=>value!==entry&&value.url&&!value.active).sort((a,b)=>a.used-b.used)){if(!exceeds(entry.bytes,entry.decodedBytes))break;revoke(prior);}if(historicalBytes()+entry.bytes>maxBytes)urlOwners?.trim();}

  function trim() {
    const attached = new Set(bound.values());
    for (const entry of entries()) if (retained && !retained.has(entry.key) && !entry.active && !attached.has(entry)) forget(entry);
    const values = entries().sort((a, b) => a.used - b.used);
    for (const entry of values) if (exceeds() && !entry.active) revoke(entry);
    if(historicalBytes()>maxBytes)urlOwners?.trim();
    let count = values.length;
    for (const entry of values) if (count > maxEntries && !entry.active && !attached.has(entry)) { forget(entry); count--; }
    // Display copies kept for pictures whose URL was given up: the least recently shown go first.
    if(copyBytes>maxCopyBytes)for(const entry of entries().filter(value=>value.copy&&!value.url&&!value.loading).sort((a,b)=>a.used-b.used)){if(copyBytes<=maxCopyBytes)break;dropCopy(entry);}
  }
  // The size of the first photo of a note that has one, for the room of its photos listed without a size.
  const PHOTO=/^image\/(jpeg|png|webp|gif|bmp|avif)$/,rooms=new WeakMap();
  function photoRoom(owned){if(!owned||typeof owned!=='object')return null;if(rooms.has(owned))return rooms.get(owned);let room=null;for(const name of Object.keys(owned)){const value=owned[name];if(!options.isRef?.(value))continue;let info=null;try{info=options.info?.(owned,name);}catch{}if(info&&PHOTO.test(info.mime||'')&&info.width>0&&info.height>0&&info.width<=1000000&&info.height<=1000000){room={width:info.width,height:info.height};break;}}rooms.set(owned,room);return room;}
  // Sizes of pictures listed without one, learned after the note was shown (lazy-assets fillSizes), by reference hash.
  const hints=new Map();
  const validSize=size=>Number.isFinite(size?.width)&&size.width>0&&size.width<=1000000&&Number.isFinite(size?.height)&&size.height>0&&size.height<=1000000;
  const placeholderFor=room=>'data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+(room?.width||1)+'" height="'+(room?.height||1)+'"/>')+'#notemind-preview-'+(++serial);
  // A picture's own size, once known: its placeholder is made again at that size (a picture given up out of view shows its
  // placeholder again, and a placeholder's own size decides the height under height:auto), and every image showing it takes it.
  function setEntrySize(entry,size){
    if(entry.size||!validSize(size)||entry.parent)return false;
    const old=entry.placeholder;(entry.formerPlaceholders||=[]).push(old);entry.size={width:size.width,height:size.height};entry.guess=null;entry.placeholder=placeholderFor(entry.size);placeholders.set(entry.placeholder,entry);
    const decoded=entry.size.width*entry.size.height*4;if(entry.url)decodedBytes+=decoded-entry.decodedBytes;entry.decodedBytes=decoded;
    for(const [img,value] of bound)if(value===entry){setSize(img,entry);if(img.getAttribute('src')===old)img.src=entry.placeholder;}
    return true;
  }
  // Applied in one go, so the page is laid out once for a whole batch.
  function learnSizes(list){if(!Array.isArray(list))return 0;let changed=0;const fresh=new Map();for(const item of list.slice(0,100000))if(typeof item?.sha256==='string'&&/^[a-f0-9]{64}$/.test(item.sha256)&&validSize(item)){hints.set(item.sha256,{width:item.width,height:item.height});fresh.set(item.sha256,hints.get(item.sha256));}
    for(const entry of entries())if(!entry.size&&entry.sha256&&fresh.has(entry.sha256)&&setEntrySize(entry,fresh.get(entry.sha256)))changed++;
    if(changed)schedule();return changed;}
  options.onSizes?.(learnSizes);
  function get(name, data, type) {
    const reference=!!options.isRef?.(data);if(!reference&&typeof data!=='string')throw Error('Invalid picture source.');
    const owned=assetsFor?.(),snapshot=reference?Object.freeze({[name]:data}):owned,key=reference?(options.identity?.(snapshot,name)||data):data.length>=1024*1024&&owned?.[name]===data&&options.identity?options.identity(owned,name)||data:data;let types=cache.get(key),entry=types?.get(type);
    if(!entry){let chunks=null,size,bytes;
      if(reference){const info=options.info?.(snapshot,name);if(!info||!Number.isSafeInteger(info.bytes)||info.bytes<0||info.chars!==4*Math.ceil(info.bytes/3))throw Error('Invalid immutable picture metadata.');if(Number.isFinite(info.width)&&info.width>0&&info.width<=1000000&&Number.isFinite(info.height)&&info.height>0&&info.height<=1000000)size={width:info.width,height:info.height};bytes=info.bytes;if(!size&&typeof info.sha256==='string'&&hints.has(info.sha256))size={...hints.get(info.sha256)};if(size&&PHOTO.test(info.mime||''))lastPhoto=size;}
      else{chunks=owned?.[name]===data?options.chunks?.(owned,name):null;const prefix=(chunks?.[0]||data).slice(0,Math.ceil(65536/3)*4);size=measure(prefix);if(!size&&prefix.length!==data.length)size=measure(data);bytes=Math.floor(data.length*3/4)-((chunks?.at(-1)||data).endsWith('==')?2:(chunks?.at(-1)||data).endsWith('=')?1:0);}
      // A photo listed without its size (lazy-assets probeNow) keeps the room of the photo before it until its own size is known.
      const guess=!size&&reference&&PHOTO.test(options.info?.(snapshot,name)?.mime||'')?photoRoom(owned)||lastPhoto:null,room=size||guess;
      // An unsized picture is charged what its guessed room would decode to (or a quarter of the budget), not the whole budget:
      // charging the whole budget made every other picture's URL be given up whenever one was shown.
      const placeholder=placeholderFor(room),pixels=(room?.width)*(room?.height)*4,decodedEstimate=Number.isFinite(pixels)&&pixels>0?pixels:Math.max(1,Math.floor(maxDecodedBytes/4));
      entry={key,data,chunks,type,size,guess,placeholder,sha256:reference?options.info?.(snapshot,name)?.sha256||null:null,reference,sourceAssets:snapshot,name,decodedBytes:decodedEstimate,bytes,url:null,active:0,used:++clock};if(!types)cache.set(key,types=new Map());types.set(type,entry);placeholders.set(placeholder,entry);
    }
    entry.used=++clock;return entry;
  }

  function materialize(entry) {
    if(entry.reference)throw Error('Use asynchronous loading for this picture.');
    if (!entry.url) {
      cancelLoading(entry);beforeMaterialize(entry);
      entry.url = urls.createObjectURL(blob(entry)); blobBytes += entry.bytes; decodedBytes += entry.decodedBytes;
    }
    entry.used = ++clock; return entry.url;
  }
  const abortError=()=>Object.assign(Error('Picture source loading cancelled.'),{name:'AbortError'});
  function waitForSignal(promise,signal){if(!signal)return promise;if(signal.aborted)return Promise.reject(abortError());return new Promise((resolve,reject)=>{const abort=()=>{signal.removeEventListener('abort',abort);reject(abortError());};signal.addEventListener('abort',abort,{once:true});Promise.resolve(promise).then(value=>{signal.removeEventListener('abort',abort);resolve(value);},error=>{signal.removeEventListener('abort',abort);reject(error);});});}
  function canOwn(entry){return !!urlOwners&&(entry.reference||!options.decode&&!options.makeBlob)&&!entry.workerFallback;}
  function* privateChunks(entry){for(const part of entry.chunks||[entry.data])for(let at=0;at<part.length;at+=262144)yield decode(part.slice(at,at+262144));}
  function* copyChunks(entry){const copy=entry.copy;for(let at=0;at<copy.byteLength;at+=196608)yield copy.slice(at,at+196608);}
  const sourceChunks=(entry,signal)=>entry.parent?copyChunks(entry):entry.reference?options.readChunks(entry.sourceAssets,entry.name,{signal}):privateChunks(entry);
  // The display copy of a large picture: its original is read once, scaled in the display worker, and kept (maxCopyBytes in all)
  // so showing it again needs no read of the file and no decode of the original.
  // A copy made for the picture cache while the original is shown, after the copies the view is waiting for.
  function backgroundCopy(entry,key,output,quality){if(!key||entry.backgroundCopy)return;const controller=new AbortController();entry.backgroundCopy=controller;void display.make(()=>referenceBlob(entry.parent,controller.signal),{width:entry.display.width,height:entry.display.height,type:entry.type,output,quality},{signal:controller.signal,rank:()=>1e9+(entry.distance??0)}).then(made=>{if(entry.retired)return;cacheMisses++;void Promise.resolve().then(()=>options.cache.put(key,made.bytes)).catch(()=>{});if(!entry.copy){entry.copy=made.bytes;entry.copyType=made.type;entry.bytes=made.bytes.byteLength;copyBytes+=entry.bytes;trim();}},()=>{}).finally(()=>{if(entry.backgroundCopy===controller)entry.backgroundCopy=null;});}
  async function makeCopy(entry,signal){const output=entry.type==='image/jpeg'?'image/jpeg':'image/webp',quality=entry.display.quality,key=cacheKey(entry,output,quality);let made=null;if(key){try{const kept=await options.cache.get(key);if(kept?.bytes instanceof Uint8Array&&kept.bytes.byteLength&&kept.type===output){made={bytes:kept.bytes,type:kept.type,fromCache:true};cacheHits++;}}catch{}if(signal.aborted||entry.retired)throw abortError();}if(!made&&entry.lean){entry.missed=true;backgroundCopy(entry,key,output,quality);throw Object.assign(Error('No kept display copy yet.'),{name:'LeanMiss'});}
    if(!made){made=await display.make(()=>referenceBlob(entry.parent,signal),{width:entry.display.width,height:entry.display.height,type:entry.type,output,quality},{signal,rank:()=>entry.distance??Infinity});if(key&&!signal.aborted){cacheMisses++;const bytes=made.bytes;void Promise.resolve().then(()=>options.cache.put(key,bytes)).catch(()=>{});}}if(signal.aborted||entry.retired)throw abortError();dropCopy(entry);entry.copy=made.bytes;entry.copyType=made.type;entry.copyFromCache=made.fromCache?key:null;entry.bytes=made.bytes.byteLength;copyBytes+=entry.bytes;}
  async function referenceBlob(entry,signal){const parts=[];let count=0;for await(const bytes of sourceChunks(entry,signal)){try{if(signal.aborted)throw abortError();if(!(bytes instanceof Uint8Array)||!bytes.byteLength||bytes.byteLength>196608||count+bytes.byteLength>entry.bytes)throw Error('Invalid picture source chunk.');count+=bytes.byteLength;parts.push(new Blob([bytes]));}finally{if(options.ownedSourceChunks)discard(bytes);}}if(count!==entry.bytes)throw Error('Incomplete picture source.');return new Blob(parts,{type:entry.type});}
  function materializeAsync(entry){
    if(entry.url&&(!entry.urlOwner||entry.urlOwner.alive)){entry.used=++clock;return Promise.resolve(entry.url);}
    if(entry.url)revoke(entry);if(!canOwn(entry)&&!entry.reference)return Promise.resolve(materialize(entry));if(entry.loading)return entry.loading.promise;
    beforeMaterialize(entry);const controller=new AbortController(),loading={controller,promise:null};entry.loading=loading;
    loading.promise=(async()=>{let owner;try{
      if(entry.parent&&!entry.copy)await makeCopy(entry,controller.signal);
      let source;if(canOwn(entry))owner=await urlOwners.create(sourceChunks(entry,controller.signal),{bytes:entry.bytes,type:entry.copyType||entry.type,signal:controller.signal,ownedChunks:!!entry.parent||!entry.reference||!!options.ownedSourceChunks,onLost:()=>{if(entry.urlOwner===owner){revoke(entry);schedule();}}});else source=await referenceBlob(entry,controller.signal);
      if(controller.signal.aborted||entry.retired||entry.loading!==loading){await owner?.release();throw Object.assign(Error('Picture source loading cancelled.'),{name:'AbortError'});}
      entry.urlOwner=owner||null;entry.url=owner?owner.url:urls.createObjectURL(source);blobBytes+=entry.bytes;decodedBytes+=entry.decodedBytes;entry.used=++clock;return entry.url;
    }finally{if(entry.loading===loading)entry.loading=null;}})();return loading.promise;
  }
  const displayed=img=>!!host&&!host.hidden&&img.isConnected!==false&&(typeof img.getClientRects!=='function'||img.getClientRects().length>0);
  // A drawing preview from before previews carried a dark look (no nm-dark style) is shown recoloured under a dark theme (notes.css, data-legacy-light),
  // but only when it is a LIGHT sheet: a paper rect that is light, an ink-only drawing whose strokes are mostly dark, a PNG that is light paper or dark ink.
  const LEGACY=/^\s*<svg[^>]*>(?:<g transform="translate\(|<path d=|<image href="data:image\/png;base64,)/,DARK_LUMINANCE=0.18;
  const luminance=hex=>{const c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];};
  const svgText=bytes=>{try{return new TextDecoder().decode(bytes);}catch{return '';}};
  function legacyVerdict(text){
    if(text.includes('nm-dark')||!LEGACY.test(text))return false;
    const paper=/^\s*<svg[^>]*><g transform="translate\([^"]*"[^>]*><rect [^>]*fill="(#[0-9a-fA-F]{6})"/.exec(text);
    if(paper)return luminance(paper[1])>=DARK_LUMINANCE;
    if(/^\s*<svg[^>]*><path d=/.test(text)){let dark=0,light=0;for(const m of text.matchAll(/stroke="(#[0-9a-fA-F]{6})"/g))luminance(m[1])<DARK_LUMINANCE?dark++:light++;return dark>light;}
    return null; // a PNG picture: look at its pixels
  }
  async function pngVerdict(text){
    const href=/<image href="data:image\/png;base64,([a-zA-Z0-9+/=\r\n]+)"/.exec(text);if(!href||typeof createImageBitmap!=='function'||typeof document==='undefined')return false;
    const bitmap=await createImageBitmap(new Blob([decode(href[1].replace(/[\r\n]/g,''))],{type:'image/png'})),canvas=document.createElement('canvas');canvas.width=canvas.height=24;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0,24,24);bitmap.close?.();
    const pixels=ctx.getImageData(0,0,24,24).data;let opaque=0,sum=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>128){opaque++;sum+=luminance('#'+[pixels[i],pixels[i+1],pixels[i+2]].map(v=>v.toString(16).padStart(2,'0')).join(''));}
    if(!opaque)return false;const mean=sum/opaque;return opaque>0.9*576?mean>=DARK_LUMINANCE:mean<DARK_LUMINANCE;
  }
  function markLegacy(img,entry){
    if(entry.type!=='image/svg+xml'||!img.closest?.('.graphics-pane'))return;
    const set=value=>{entry.legacy=value;if(value)img.dataset.legacyLight='1';else delete img.dataset.legacyLight;};
    if(entry.legacy!==undefined){set(entry.legacy);return;}
    const settle=text=>{const verdict=legacyVerdict(text);if(verdict!==null){set(verdict);return;}if(entry.reference||entry.bytes>8*1024*1024){set(false);return;}void pngVerdict(text).then(set,()=>set(false));};
    try{
      if(!entry.reference){settle(svgText(decode(entry.data.length>8*1024*1024?entry.data.slice(0,65536):entry.data)));return;}
      void(async()=>{const controller=new AbortController();let text='';for await(const bytes of options.readChunks(entry.sourceAssets,entry.name,{signal:controller.signal})){text+=svgText(bytes);if(options.ownedSourceChunks)discard(bytes);if(text.length>=65536)break;}controller.abort();set(legacyVerdict(text)===true);})().catch(()=>{});
    }catch{}
  }
  // The display copy for a picture drawn rect.width CSS pixels wide, or null to show the original: no display worker, a pinned
  // picture (its full pixels are being read), a drawing (the drawing pane reads its size), a vector, GIF or small picture, a copy
  // that could not be made, or one no smaller.
  function variantFor(img,entry,rect){
    const busy=!display||pins.get(img)||img.closest?.('.graphics-pane')||entry.displayFailed||!entry.size||!DISPLAY_TYPES.has(entry.type)||!canOwn(entry);if(busy)return null;const many=heavy(assetsFor?.()),minBytes=many?Math.min(PICTURE_POLICY.heavyMinCopyBytes,PICTURE_POLICY.minCopyBytes):PICTURE_POLICY.minCopyBytes,shrink=many?Math.min(PICTURE_POLICY.heavyMinShrink,PICTURE_POLICY.minShrink):PICTURE_POLICY.minShrink,quality=many?PICTURE_POLICY.heavyQuality:PICTURE_POLICY.quality;if(entry.bytes<minBytes)return null;
    const ratio=Number(options.pixelRatio?options.pixelRatio():typeof devicePixelRatio==='number'?devicePixelRatio:1)||1,need=Math.ceil((rect?.width||0)*Math.max(1,ratio));
    const width=need>0?DISPLAY_WIDTHS.find(value=>value>=need):undefined;if(!width||entry.size.width<width*shrink)return null;
    const slot=entry.type+'@'+width+'@'+quality,types=cache.get(entry.key);if(!types)return null;let variant=types.get(slot);
    if(!variant){const height=Math.max(1,Math.round(entry.size.height*width/entry.size.width));variant={key:entry.key,slot,parent:entry,display:{width,height,quality},data:entry.data,chunks:null,type:entry.type,size:entry.size,placeholder:entry.placeholder,reference:entry.reference,sourceAssets:entry.sourceAssets,name:entry.name,decodedBytes:width*height*4,bytes:Math.max(1,Math.round(width*height/5)),copy:null,copyType:null,url:null,active:0,used:++clock};types.set(slot,variant);}
    // Copied only by the heavy-note rule, or not too large to show its original first (originalFirstMaxPixels): shown from a kept
    // copy when there is one, otherwise from its original while a copy is
    // made in the background for next time (making it first would show the picture later than its original does).
    variant.lean=!!options.cache&&entry.size.width*entry.size.height<=PICTURE_POLICY.originalFirstMaxPixels||!(entry.bytes>=PICTURE_POLICY.minCopyBytes&&entry.size.width>=width*PICTURE_POLICY.minShrink);
    if(variant.lean&&(variant.missed&&!variant.copy||originalKept.has(img)))return null;   // a picture shown from its original stays so
    variant.used=++clock;return variant;
  }
  // A picture shown from its copy keeps the copy in use, not its original: the original's URL (made for a pinned reader such as
  // the picture editor, or before the copy was ready) is then given up under the budget like any picture out of view.
  // A picture listed without its size (one far down a note first opened from a slow drive, lazy-assets probeNow) learns it from its
  // decoded original, so it can be shown from a display copy and that copy kept, as a picture listed with its size is.
  function learnSize(img,entry){if(entry.size||typeof img.decode!=='function')return;img.decode().then(()=>{if(!entry.size&&img.naturalWidth>0&&img.naturalHeight>0&&img.naturalWidth<=1000000&&img.naturalHeight<=1000000){if(setEntrySize(entry,{width:img.naturalWidth,height:img.naturalHeight}))schedule();}}).catch(()=>{});}
  function showVariant(img,variant){
    const old=shown.get(img);if(old===variant)return;
    if(old){old.active=Math.max(0,old.active-1);if(!old.active)cancelLoading(old);old.parent.active++;}
    if(variant){variant.active++;shown.set(img,variant);const parent=variant.parent;parent.active=Math.max(0,parent.active-1);if(!parent.active)cancelLoading(parent);}else shown.delete(img);
  }
  // A raster picture listed without a size (not probed at open, none kept, no hint yet) learns it from the first 64 KiB of its
  // bytes, one read per picture, before its original is shown, so the copy decision below sees its size and a large photo is not
  // decoded whole just to learn it. Any failure leaves it as it was: the original is shown and learnSize reads the size from it.
  const PROBE_BYTES=64*1024;
  function needsProbe(entry){
    if(entry.size||entry.probed||entry.parent||entry.retired||!entry.reference||!display||!options.readChunks||!RASTER.test(entry.name)||!DISPLAY_TYPES.has(entry.type))return false;
    const many=heavy(assetsFor?.());return entry.bytes>=(many?Math.min(PICTURE_POLICY.heavyMinCopyBytes,PICTURE_POLICY.minCopyBytes):PICTURE_POLICY.minCopyBytes);
  }
  function probeSize(entry){
    if(entry.probe)return entry.probe;
    const controller=entry.probeAbort=new AbortController();
    return entry.probe=(async()=>{try{
      for await(const bytes of options.readChunks(entry.sourceAssets,entry.name,{signal:controller.signal})){let size=null;try{size=bytes instanceof Uint8Array?dimensions(bytes.slice(0,PROBE_BYTES)):null;}finally{if(options.ownedSourceChunks)discard(bytes);}if(size&&!entry.retired)setEntrySize(entry,size);break;}
    }catch{}finally{controller.abort();entry.probed=true;if(!entry.retired)schedule();}})();
  }
  function sourceForVisible(img,entry,rect,distance=0){
    markLegacy(img,entry);
    if(needsProbe(entry)){void probeSize(entry);return;}
    const variant=variantFor(img,entry,rect);showVariant(img,variant);if(variant)variant.distance=distance;
    const current=()=>displayed(img)&&bound.get(img)===entry&&entry.visible?.has(img)&&(shown.get(img)||null)===variant&&host?.contains(img)&&assetsFor?.()?.[img.dataset.asset]===entry.data;
    if(variant){void materializeAsync(variant).then(src=>{if(current()){img.loading='eager';if(img.getAttribute('src')!==src)img.src=src;}}).catch(error=>{if(error.name==='AbortError'||variant.retired)return;if(error.name==='LeanMiss'){originalKept.add(img);if(shown.get(img)===variant)showVariant(img,null);schedule();return;}entry.displayFailed=true;if(variant.copyFromCache){const kept=variant.copyFromCache;variant.copyFromCache=null;void Promise.resolve().then(()=>options.cache?.drop?.(kept)).catch(()=>{});}   // a kept copy that does not display is removed, so it is made again
      if(shown.get(img)===variant)showVariant(img,null);schedule();});return;}
    if(!canOwn(entry)&&!entry.reference){const src=materialize(entry);img.loading='eager';if(img.getAttribute('src')!==src)img.src=src;return;}
    void materializeAsync(entry).then(src=>{if(current()){img.loading='eager';if(img.getAttribute('src')!==src)img.src=src;learnSize(img,entry);}}).catch(error=>{
      if(error.name==='AbortError')return;if(entry.retired||!current())return;if(!entry.workerFallback){entry.workerFallback=true;workerFallbacks++;}if(entry.reference){void materializeAsync(entry).then(src=>{if(current()){img.loading='eager';img.src=src;}}).catch(()=>{if(bound.get(img)===entry)img.title='The picture could not be loaded.'});}else{const src=materialize(entry);img.loading='eager';img.src=src;}
    });
  }
  function url(name, data, type) { const entry = get(name, data, type); return options.lazy ? entry.placeholder : materialize(entry); }
  function size(name, data, type) { const entry = get(name, data, type); return entry.size || entry.guess; }
  function setSize(img, entry) { const room = entry.size || entry.guess; if (room) { img.width = room.width; img.height = room.height; } else { img.removeAttribute('width'); img.removeAttribute('height'); } }
  function apply(img, name, data, type) { img.dataset.asset = name; const entry = get(name, data, type); setSize(img, entry); img.loading = 'lazy'; img.decoding = 'async'; img.src = options.lazy ? entry.placeholder : materialize(entry); schedule(); }
  function currentEntry(img) {
    const old = bound.get(img), data = assetsFor?.()?.[img.dataset.asset];
    if (!host?.contains(img) || !data) return null;
    if (old?.data === data) return old;
    const entry = placeholders.get(img.getAttribute('src'));
    return entry?.data === data ? entry : null;
  }
  function releaseImage(img,entry){if(!pins.get(img)&&img.getAttribute('src')===entry.url){img.loading='eager';img.src=entry.placeholder;}}
  // A picture that left the view stops its background copy (a drag across a long note would otherwise queue a read of every
  // original it passed); it is tried again the next time the picture is shown.
  function stopBackgroundCopies(img,entry){for(const value of cache.get(entry.key)?.values()||[])if(value.parent===entry&&value.backgroundCopy){value.backgroundCopy.abort();value.backgroundCopy=null;value.missed=false;originalKept.delete(img);}}
  function deactivate(img,entry){stopBackgroundCopies(img,entry);const variant=shown.get(img);if(variant){if(!pins.get(img)&&img.getAttribute('src')===variant.url){img.loading='eager';img.src=entry.placeholder;}showVariant(img,null);}releaseImage(img,entry);entry.active=Math.max(0,entry.active-1);if(!entry.active)cancelLoading(entry);}
  function refresh() {
    scheduled = false; if (!host) return;
    const images = new Set(host.querySelectorAll('img[data-asset]'));
    for (const [img, entry] of bound) if (!images.has(img) || assetsFor()?.[img.dataset.asset] !== entry.data) { if (entry.visible?.has(img)) { entry.visible.delete(img); deactivate(img, entry); } bound.delete(img); sizes?.unobserve(img); }
    for (const img of images) if (!bound.has(img)) { const entry = currentEntry(img); if (entry) { bound.set(img, entry); setSize(img, entry); watchSize(img); } }
    const viewport = options.viewport?.() || host.parentElement?.getBoundingClientRect() || { top: 0, bottom: typeof innerHeight === 'number' ? innerHeight : 800 };
    const margin = options.margin ?? Math.min(1200, Math.max(200, viewport.bottom - viewport.top)); // about one screen above and below
    const wanted = [];
    for (const [img, entry] of bound) {
      // A picture already shown is kept until it is twice as far away as the distance that loads one, so scrolling back and
      // forth near the edge does not drop and reload it.
      entry.visible ||= new Set();
      const rect = img.getBoundingClientRect(), keep = entry.visible.has(img) ? 2 * margin : margin, visible = !!pins.get(img) || !host.hidden && rect.width > 0 && rect.bottom >= viewport.top - keep && rect.top <= viewport.bottom + keep;
      if (visible) wanted.push([img, entry, rect]);
      else if (entry.visible.delete(img)) deactivate(img, entry);
    }
    // Pictures in view first, then by their distance from it.
    for(const item of wanted)item.push(item[2].bottom<viewport.top?viewport.top-item[2].bottom:item[2].top>viewport.bottom?item[2].top-viewport.bottom:0);wanted.sort((a,b)=>a[3]-b[3]);
    for(const[img,entry,rect,distance]of wanted){if(!entry.visible.has(img)){entry.visible.add(img);entry.active++;}sourceForVisible(img,entry,rect,distance);}
    trim();
  }
  function schedule() { if (!host || scheduled) return; scheduled = true; (options.schedule || (fn => typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : queueMicrotask(fn)))(refresh); }
  // A display copy is made for the size a picture is drawn at, in device pixels. A picture drawn larger without a scroll or a window
  // resize (the note zoomed, the column widened by the sidebar or drawing pane, the window moved to a sharper screen) is looked at
  // again, so it gets a larger copy instead of staying blurry until the next scroll.
  function watchSize(img){if(!sizes)return;try{sizes.observe(img,{box:'device-pixel-content-box'});}catch{try{sizes.observe(img);}catch{}}}
  function mount(element, getAssets) {
    unmount();host=element;assetsFor=getAssets;viewController=new AbortController();
    if(display&&SizeObserver)try{sizes=new SizeObserver(()=>schedule());}catch{sizes=null;}
    if (typeof MutationObserver === 'function') { observer = new MutationObserver(schedule); observer.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-asset', 'hidden'] }); }
    if (typeof window !== 'undefined') { window.addEventListener('scroll', schedule, true); window.addEventListener('resize', schedule); }
    schedule();
  }
  function unmount() {
    viewController?.abort();viewController=null;
    sizes?.disconnect();sizes=null;
    observer?.disconnect(); observer = null;
    if (typeof window !== 'undefined') { window.removeEventListener('scroll', schedule, true); window.removeEventListener('resize', schedule); }
    for (const [img, entry] of bound) if (entry.visible?.delete(img)) deactivate(img, entry);
    bound.clear(); host = null; assetsFor = null; scheduled = false; trim();
  }
  function pin(img) {
    refresh(); const entry = bound.get(img); if (!entry) throw Error('The original picture is no longer open.');
    pins.set(img,(pins.get(img)||0)+1);entry.active++;refresh();let released=false;
    return()=>{if(released)return;released=true;const count=(pins.get(img)||0)-1;if(count>0)pins.set(img,count);else pins.delete(img);entry.active=Math.max(0,entry.active-1);if(!entry.active)cancelLoading(entry);if(!entry.visible?.has(img))releaseImage(img,entry);if(entry.retired&&!entry.active)revoke(entry);trim();schedule();};
  }
  async function ensure(img) {
    const release=pin(img),entry=bound.get(img),name=img.dataset.asset,signal=viewController?.signal;let decoding;
    try{const src=canOwn(entry)||entry.reference?await waitForSignal(materializeAsync(entry),signal):materialize(entry);if(!displayed(img)||!host?.contains(img)||assetsFor()?.[name]!==entry.data||bound.get(img)!==entry)throw Error('The original picture is no longer open.');img.loading='eager';if(img.getAttribute('src')!==src)img.src=src;decoding=img.decode();await waitForSignal(decoding,signal);if(!displayed(img)||!host?.contains(img)||assetsFor()?.[name]!==entry.data||bound.get(img)!==entry||img.getAttribute('src')!==entry.url)throw Error('The original picture is no longer open.');return img;}
    finally{if(signal?.aborted&&decoding)void Promise.resolve(decoding).catch(()=>{}).then(release);else release();}
  }
  async function withImage(img, run) { const release = pin(img); try { await ensure(img); return await run(img); } finally { release(); } }
  function lease(name,data,type){const entry=get(name,data,type);entry.active++;let url;try{url=materialize(entry);trim();}catch(error){entry.active--;trim();throw error;}let released=false;return {url,release(){if(released)return;released=true;entry.active=Math.max(0,entry.active-1);if(entry.retired&&!entry.active)revoke(entry);trim();}};}
  async function leaseAsync(name,data,type,{signal}={}){
    const entry=get(name,data,type);entry.active++;
    try{if(signal?.aborted)throw abortError();let url;try{url=await waitForSignal(materializeAsync(entry),signal);}catch(error){if(error.name==='AbortError'||entry.retired)throw error;if(!entry.workerFallback){entry.workerFallback=true;workerFallbacks++;}url=entry.reference?await waitForSignal(materializeAsync(entry),signal):materialize(entry);}if(signal?.aborted)throw abortError();let released=false;trim();return{url,release(){if(released)return;released=true;entry.active=Math.max(0,entry.active-1);if(entry.retired&&!entry.active)revoke(entry);trim();}};}
    catch(error){entry.active=Math.max(0,entry.active-1);if(!entry.active)cancelLoading(entry);if(entry.retired&&!entry.active)revoke(entry);trim();throw error;}
  }
  function consumerPool(){
    const records=new Set();let retired=false,releaseErrors=0;
    const release=record=>{if(record.released)return;record.released=true;records.delete(record);try{record.lease.release();}catch{releaseErrors++;}};
    function hold(lease,run){
      if(retired){lease.release();return Promise.reject(abortError());}
      const record={lease,settled:false,released:false,done:null};records.add(record);let work;try{work=run();}catch(error){work=Promise.reject(error);}
      record.done=Promise.resolve(work).then(value=>{record.settled=true;if(retired)release(record);return value;},error=>{record.settled=true;if(retired)release(record);throw error;});record.done.catch(()=>{});return record.done;
    }
    function retire(){retired=true;for(const record of [...records])if(record.settled)release(record);return Promise.allSettled([...records].map(record=>record.done));}
    return{hold,retire,stats:()=>({leases:records.size,pending:[...records].filter(record=>!record.settled).length,releaseErrors})};
  }
  function retainMany(assetSets,{unchanged=false}={}) {
    const next=Array.from(assetSets||[]);if(unchanged&&retentionInputs&&next.length===retentionInputs.length&&next.every((assets,index)=>assets===retentionInputs[index]))return;
    const used=new Set();for(const assets of next)for(const[name,data]of Object.entries(assets||{}))if(options.isRef?.(data))used.add(options.identity?.(assets,name)||data);else if(typeof data==='string')used.add(data.length>=1024*1024&&options.identity?options.identity(assets,name)||data:data);
    retentionInputs=next;
    retained = used;
    trim();
  }
  function retain(assets) { retainMany([assets]); }
  function clear() {unmount();for(const entry of entries())forget(entry);urlOwners?.trim();}
  function stats() { return { entries: entries().length, blobBytes, estimatedDecodedBytes:decodedBytes, active: entries().filter(entry => entry.active).length,...(urlOwners?{urlOwners:urlOwners.stats(),workerFallbacks}: {}),...(display?{display:{...display.stats(),shown:shown.size,copies:entries().filter(entry=>entry.copy).length,copyBytes,cacheHits,cacheMisses}}:{}) }; }
  return { create: next=>createPreviews(dimensions,{...options,...next}),url, size, apply, retain, retainMany, clear, mount, refresh, pin, ensure, withImage, lease, leaseAsync, consumerPool, stats, learnSizes };
});
