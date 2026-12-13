// Picture performance bench (not a test): `npx electron test/image-performance-bench.cjs`.
// Opens a large note (NOTEMIND_BENCH_PICTURES pictures, default 200: a share of multi-megabyte phone photos, medium JPEGs and small PNGs,
// with text between them) in the real window, then scrolls it from top to bottom and back. Reports open time, how long the pictures in view
// stay blank after each stop, frame times while scrolling, how often picture bytes are read from the file (a second read of the same picture
// is cache churn) and the renderer's memory. Writes test-results/image-performance-bench.json.
const {app,dialog,nativeImage}=require('electron'),fs=require('node:fs'),path=require('node:path');
const sourceRoot=process.env.NOTEMIND_TEST_APP||path.resolve(__dirname,'..','src');
const nmdoc=require(path.join(sourceRoot,'archive','nm-document.cjs')),lazyAssets=require(path.join(sourceRoot,'archive','lazy-assets.cjs'));
const root=path.resolve('test-results','image-bench-'+Date.now()),data=path.join(root,'data');
fs.mkdirSync(path.join(data,'workspaces'),{recursive:true});process.env.NOTEMIND_DATA=data;process.env.NOTEMIND_HOME=data;delete process.env.NOTEMIND_UPDATE_API;delete process.env.NOTEMIND_PAD_OWNER;
// Nothing on screen: no Welcome hand-off process at exit (it would start Electron with this folder as the app), hidden
// helper windows, and the bench window placed off screen (it must stay shown so frames are painted and timed).
process.env.NOTEMIND_NO_WELCOME_HANDOFF='1';process.env.NOTEMIND_TEST_HIDE_WINDOWS='1';
app.setPath('documents',root);
for(const flag of ['disable-renderer-backgrounding','disable-background-timer-throttling','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
dialog.showMessageBox=async(owner,options)=>({response:(options||owner).cancelId??0});
const COUNT=Number(process.env.NOTEMIND_BENCH_PICTURES)||200,file=path.join(root,'Big note.nm'),report={count:COUNT,reads:[],metrics:{}};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// A photo-like picture: smooth gradients plus fine noise, so a JPEG of it is the size of a real phone photo.
function photo(width,height,seed,quality){
 const bgra=Buffer.alloc(width*height*4);let r=seed*2654435761>>>0;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){r=(r*1664525+1013904223)>>>0;const n=(r>>>24)&31,at=(y*width+x)*4;bgra[at]=(x*255/width+seed*37+n)&255;bgra[at+1]=(y*255/height+seed*11+n)&255;bgra[at+2]=((x+y)*128/(width+height)+seed*5+n)&255;bgra[at+3]=255;}
 return nativeImage.createFromBitmap(bgra,{width,height}).toJPEG(quality);
}
(async()=>{
 await app.whenReady();
 const assets={},kinds={};const exif=Buffer.alloc(32);exif.write('Exif',0);exif.write('II',6);exif.writeUInt16LE(42,8);exif.writeUInt32LE(8,10);exif.writeUInt16LE(1,14);exif.writeUInt16LE(274,16);exif.writeUInt16LE(3,18);exif.writeUInt32LE(1,20);exif.writeUInt16LE(6,24);let text='# Big note\n';const t0=Date.now();
 const big=photo(4032,3024,1,85),rotated=Buffer.concat([Buffer.from([255,216,255,225,0,34]),exif,big.subarray(2)]),mid=photo(1600,1200,2,85),small=nativeImage.createFromBitmap(Buffer.alloc(800*500*4,200),{width:800,height:500}).toPNG();
 for(let n=0;n<COUNT;n++){
  // Every picture is distinct bytes (one appended trailer byte pattern keeps JPEG/PNG decoders happy), so nothing is shared by identity.
  const kind=n%10===3?'photo':n%10===0||n%10===6?'medium':'small',base=kind==='photo'?big:kind==='medium'?mid:small,ext=kind==='small'?'png':'jpg';
  const name='assets/pic'+n+'.'+ext;assets[name]=Buffer.concat([n===13?rotated:base,Buffer.from('nm'+n)]).toString('base64');kinds[name]=kind;
  text+='\nParagraph '+n+'. '+'Some words about this picture, long enough to wrap onto a second line in the window. '.repeat(2)+'\n\n!['+kind+' '+n+']('+name+')\n';
 }
 report.metrics.fixture={seconds:(Date.now()-t0)/1000,photoBytes:big.length,mediumBytes:mid.length,smallBytes:small.length,totalMB:+(Object.values(assets).reduce((s,v)=>s+v.length*3/4,0)/1048576).toFixed(1)};
 await nmdoc.write({id:'image-bench-1',text,meta:{},assets},file,{workRoot:path.join(root,'seed')});
 report.metrics.fixture.fileMB=+(fs.statSync(file).size/1048576).toFixed(1);
 const original=lazyAssets.stream;lazyAssets.stream=function(asset,...rest){if(!rest[0]?.offset)report.reads.push(asset.entry);return original.call(this,asset,...rest);};
 app.once('browser-window-created',(_,win)=>{
  win.setContentSize(1280,900);win.setPosition(-6000,0);win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
   const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')('+args.map(value=>JSON.stringify(value)).join(',')+')');
   const until=async(read,ms=60000)=>{const end=Date.now()+ms;while(Date.now()<end){const value=await read();if(value)return value;await pause(20);}throw Error('timed out');};
   const memory=async()=>{const all=app.getAppMetrics(),metrics=all.find(m=>m.pid===win.webContents.getOSProcessId()),gpu=all.find(m=>m.type==='GPU');const js_heap=await js(()=>performance.memory?.usedJSHeapSize||0);return{rendererWorkingSetMB:Math.round((metrics?.memory?.workingSetSize||0)/1024),rendererPrivateMB:Math.round((metrics?.memory?.privateBytes||0)/1024),jsHeapMB:Math.round(js_heap/1048576),gpuWorkingSetMB:Math.round((gpu?.memory?.workingSetSize||0)/1024),allProcessesWorkingSetMB:Math.round(all.reduce((s,m)=>s+(m.memory?.workingSetSize||0),0)/1024)};};
   try{
    await pause(800);
    const opened=Date.now();
    await js(file=>window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:file})),file);
    await until(()=>js(n=>rich.querySelectorAll('img[data-asset]').length===n,COUNT));
    const placeholdersMs=Date.now()-opened;
    // In the page: wait until every picture in view shows its real pixels (decoded), return the milliseconds that took.
    await js(()=>{window.__ready=async(limit=30000)=>{const t=performance.now(),wrap=rich.parentElement,next=()=>new Promise(r=>requestAnimationFrame(r));for(;;){const box=wrap.getBoundingClientRect(),view=[...rich.querySelectorAll('img[data-asset]')].filter(img=>{const r=img.getBoundingClientRect();return r.bottom>=box.top&&r.top<=box.bottom;});if(view.every(img=>img.src.startsWith('blob:')&&img.complete&&img.naturalWidth>0)){const before=view.map(img=>img.src);await Promise.all(view.map(img=>img.decode().catch(()=>{})));if(view.every((img,i)=>img.src===before[i]))return performance.now()-t;}if(performance.now()-t>limit)throw Error('pictures in view never loaded');await next();}};});
    await until(()=>js(()=>!!rich.parentElement));
    const firstView=await js(()=>window.__ready());
    report.metrics.open={placeholdersMs,firstViewMs:Math.round(placeholdersMs+firstView),readsAtOpen:report.reads.length};
    await pause(1500);
    report.metrics.memoryAfterOpen=await memory();
    // Install a frame recorder in the page.
    await js(()=>{window.__frames=[];let last=performance.now();const tick=now=>{window.__frames.push(now-last);last=now;window.__raf=requestAnimationFrame(tick);};window.__raf=requestAnimationFrame(tick);});
    const height=await js(()=>rich.parentElement.scrollHeight),view=await js(()=>rich.parentElement.clientHeight);
    const pct=(list,p)=>+list[Math.min(list.length-1,Math.floor(list.length*p))].toFixed(1);
    // 1. Fling: 60 px per frame through a share of the note and back; frames where a picture in view is still a placeholder are blank frames.
    const smooth=await js(async(steps)=>{const wrap=rich.parentElement,next=()=>new Promise(r=>requestAnimationFrame(r));window.__frames.length=0;const box=wrap.getBoundingClientRect();let blank=0;const look=()=>{for(const img of rich.querySelectorAll('img[data-asset]')){const r=img.getBoundingClientRect();if(r.bottom<box.top||r.top>box.bottom)continue;if(img.src.startsWith('data:')||!img.complete){blank++;return;}}};const start=performance.now();for(let i=0;i<steps;i++){wrap.scrollTop+=60;await next();look();}for(let i=0;i<steps;i++){wrap.scrollTop-=60;await next();look();}const frames=window.__frames.slice().sort((a,b)=>a-b);return{ms:Math.round(performance.now()-start),frames:frames.length,p50:+frames[Math.floor(frames.length*.5)].toFixed(1),p95:+frames[Math.floor(frames.length*.95)].toFixed(1),max:+frames.at(-1).toFixed(1),janky:frames.filter(f=>f>50).length,framesWithBlankPicture:blank};},400);
    report.metrics.fling=smooth;
    const readsBefore=report.reads.length;
    // 2. Page by page to the bottom and back to the top, a short pause at each stop.
    const stops=[],pages=Math.ceil(height/view);
    for(const dir of [1,-1])for(let i=0;i<pages;i++){
     const top=dir>0?i*view:(pages-1-i)*view;
     stops.push(await js(async top=>{rich.parentElement.scrollTop=top;return window.__ready();},top));
     await pause(60);
    }
    stops.sort((a,b)=>a-b);
    report.metrics.pageStops={stops:stops.length,readyP50:pct(stops,.5),readyP95:pct(stops,.95),readyMax:pct(stops,1),totalMs:Math.round(stops.reduce((a,b)=>a+b,0))};
    // 3. Jumps (scrollbar drags) to 40 fixed pseudo-random places, no pause: how long the pictures there stay blank.
    const jumps=[];let seed=7;
    for(let i=0;i<40;i++){seed=(seed*1103515245+12345)%2147483648;const top=Math.floor(seed/2147483648*(height-view));jumps.push(await js(async top=>{rich.parentElement.scrollTop=top;return window.__ready();},top));}
    jumps.sort((a,b)=>a-b);
    report.metrics.jumps={count:jumps.length,readyP50:pct(jumps,.5),readyP95:pct(jumps,.95),readyMax:pct(jumps,1),totalMs:Math.round(jumps.reduce((a,b)=>a+b,0))};
    const frames=await js(()=>{cancelAnimationFrame(window.__raf);return window.__frames.slice().sort((a,b)=>a-b);});
    report.metrics.pagingFrames={p95:pct(frames,.95),max:pct(frames,1),janky:frames.filter(f=>f>50).length};
    const unique=new Set(report.reads);
    report.metrics.reads={total:report.reads.length,unique:unique.size,rereads:report.reads.length-unique.size,afterFling:report.reads.length-readsBefore};const byKind={};for(const entry of report.reads){const kind=kinds['assets/'+entry.split('/').pop()]||'other';byKind[kind]=(byKind[kind]||0)+1;}report.metrics.reads.byKind=byKind;
    report.metrics.memoryAfterScroll=await memory();
    report.metrics.previewStats=await js(()=>{try{const s=NoteMindImagePreviews.stats();return{entries:s.entries,blobMB:+(s.blobBytes/1048576).toFixed(1),decodedMB:+(s.estimatedDecodedBytes/1048576).toFixed(1),display:s.display||null};}catch(e){return String(e);}});
    // 3. Typing in a big note: time per keystroke.
    const typing=await js(async()=>{rich.parentElement.scrollTop=0;const p=rich.querySelector('p');const range=document.createRange();range.selectNodeContents(p);range.collapse(false);const sel=getSelection();sel.removeAllRanges();sel.addRange(range);rich.focus();const costs=[];const next=()=>new Promise(r=>requestAnimationFrame(r));for(let i=0;i<20;i++){const t=performance.now();document.execCommand('insertText',false,'x');await next();costs.push(performance.now()-t);}costs.sort((a,b)=>a-b);return{p50:+costs[10].toFixed(1),max:+costs.at(-1).toFixed(1)};});
    report.metrics.typing=typing;
    // Correctness: a photo in the view shows a display copy, the picture readers (editor, copy, rotate) get the original, and an
    // EXIF-rotated photo's copy has the rotated shape.
    const check=async(name)=>js(async name=>{const img=rich.querySelector('img[data-asset$="/'+name+'"]');img.scrollIntoView();await window.__ready();const shown={w:img.naturalWidth,h:img.naturalHeight,reserved:[Number(img.getAttribute('width')),Number(img.getAttribute('height'))]};const full=await NoteMindImagePreviews.withImage(img,image=>({w:image.naturalWidth,h:image.naturalHeight}));await new Promise(r=>setTimeout(r,300));await window.__ready();return{shown,full,after:{w:img.naturalWidth,h:img.naturalHeight}};},name);
    report.checks={photo:await check('pic3.jpg'),rotated:await check('pic13.jpg')};
    const copies=typeof report.metrics.previewStats?.display==='object'&&!!report.metrics.previewStats.display,ok=c=>(copies?c.shown.w<c.shown.reserved[0]:c.shown.w===c.shown.reserved[0])&&c.full.w===c.shown.reserved[0]&&c.full.h===c.shown.reserved[1]&&Math.abs(c.shown.w/c.shown.h-c.shown.reserved[0]/c.shown.reserved[1])<.01&&c.after.w===c.shown.w;
    if(!ok(report.checks.photo)||!ok(report.checks.rotated)||report.checks.rotated.shown.reserved[0]!==3024)throw Error('display copy checks failed: '+JSON.stringify(report.checks));
    report.ok=true;
   }catch(error){report.ok=false;report.error=error.stack;}
   const out={...report,reads:undefined};fs.writeFileSync(path.resolve('test-results','image-performance-bench.json'),JSON.stringify(out,null,2));console.log(JSON.stringify(out,null,2));
   app.exit(report.ok?0:1);
  });
 });
 app.on('quit',()=>{try{fs.rmSync(root,{recursive:true,force:true});}catch{}});
 require(path.join(sourceRoot,'main','main.cjs'));
 setTimeout(()=>app.exit(1),600000).unref();
})().catch(error=>{console.error(error);app.exit(1);});
