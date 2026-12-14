// Real-file open bench (not a test): NOTEMIND_BENCH_PROJECT=<project folder> electron C:\GIT\NoteMind\test\real-note-open-bench.cjs
// (always the full path of this file, never the test folder).
// Copies the given project folder (a .nmpr and its notes) into a throwaway folder, opens the project in the real window, and clicks
// notes in the sidebar the way a user does. Per note it reports, from the click: first visible feedback (the row marked open), the
// note's text painted, the pictures in the first screen shown, every picture loaded (scrolled through), the longest renderer tasks,
// and how long the main process's event loop was blocked. Then it switches between two big notes and back. The source folder is
// only read. NOTEMIND_BENCH_NOTES picks notes by file name (comma separated); run it twice with the same NOTEMIND_BENCH_DATA
// for a cold and a warm (picture cache filled) measurement. Writes test-results/real-note-open-bench.json.
// Every read of the copied notes is counted (test/helpers/read-meter.cjs): the bytes, reads and opens from the click to the text
// and to the first screen of pictures. NOTEMIND_SLOW_FS="40,15" (MB per second, ms per open or seek) makes those reads as slow
// as a cloud drive's (Google Drive for desktop); the app's own data (its picture cache) stays local, as it is on that machine.
// NOTEMIND_BENCH_SCROLL=1 measures scrolling instead of the open-and-scroll-through: right after the first screen, the scroll bar's
// thumb is dragged (real mouse events) to 60 % and held, then 3 s of wheel scrolling, then 4 s later a drag to the end. Per phase:
// frame times, long tasks, input latency, how often the scroll height changed and how far that moved the thumb, and Chromium's
// layout and style counts.
const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),{monitorEventLoopDelay,performance:nodePerf}=require('node:perf_hooks');
const sourceRoot=process.env.NOTEMIND_TEST_APP||path.resolve(__dirname,'..','src');
const source=process.env.NOTEMIND_BENCH_PROJECT;
if(!source){console.error('Give the project folder to copy.');process.exit(2);}
// NOTEMIND_BENCH_DATA keeps the app's data (and its picture cache) and the copied project in one place between runs: run twice with
// the same folder for a cold and then a warm measurement.
const root=path.resolve('test-results','real-bench-'+Date.now()),data=process.env.NOTEMIND_BENCH_DATA?path.resolve(process.env.NOTEMIND_BENCH_DATA,'data'):path.join(root,'data'),copy=process.env.NOTEMIND_BENCH_DATA?path.resolve(process.env.NOTEMIND_BENCH_DATA,'project'):path.join(root,'project');
fs.mkdirSync(path.join(data,'workspaces'),{recursive:true});process.env.NOTEMIND_DATA=data;process.env.NOTEMIND_HOME=data;delete process.env.NOTEMIND_UPDATE_API;delete process.env.NOTEMIND_PAD_OWNER;
// Nothing on screen: no Welcome hand-off process at exit (it would start Electron with this folder as the app), hidden
// helper windows, and the bench window placed off screen (it must stay shown so frames are painted and timed).
process.env.NOTEMIND_NO_WELCOME_HANDOFF='1';process.env.NOTEMIND_TEST_HIDE_WINDOWS='1';
app.setPath('documents',root);
for(const flag of ['disable-renderer-backgrounding','disable-background-timer-throttling','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
dialog.showMessageBox=async(owner,options)=>({response:(options||owner).cancelId??0});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const report={source:path.basename(source),notes:{},switch:null};
fs.rmSync(copy,{recursive:true,force:true});fs.cpSync(source,copy,{recursive:true,preserveTimestamps:true});
const readLog=path.resolve('test-results','real-note-open-reads.log');fs.mkdirSync(path.dirname(readLog),{recursive:true});fs.rmSync(readLog,{force:true});process.env.NOTEMIND_READ_ROOT=copy;process.env.NOTEMIND_READ_LOG=readLog;
const meter=require('./helpers/read-meter.cjs');
const projectFile=fs.readdirSync(copy).map(name=>path.join(copy,name)).find(file=>/\.(nmpr|wmpr)$/i.test(file));
// Main-process blocking: the longest gap between 5 ms timer ticks, and the event-loop delay histogram, between two marks.
const loop={histogram:monitorEventLoopDelay({resolution:5}),longest:0,last:0,timer:null,
 start(){this.histogram.reset();this.histogram.enable();this.longest=0;this.last=nodePerf.now();this.timer=setInterval(()=>{const now=nodePerf.now();this.longest=Math.max(this.longest,now-this.last-5);this.last=now;},5);},
 stop(){clearInterval(this.timer);this.histogram.disable();return{longestBlockMs:Math.round(Math.max(this.longest,nodePerf.now()-this.last-5)),p99DelayMs:Math.round(this.histogram.percentile(99)/1e6),maxDelayMs:Math.round(this.histogram.max/1e6)};}};
(async()=>{
 await app.whenReady();
 const workspaces=require(path.join(sourceRoot,'main','workspaces.cjs'));
 const seed=await workspaces.readProject(projectFile,{id:workspaces.idFor(projectFile)});
 fs.writeFileSync(path.join(data,'workspace.json'),JSON.stringify(seed));fs.writeFileSync(path.join(data,'workspaces','index.json'),JSON.stringify([seed]));
 app.once('browser-window-created',(_,win)=>{
  win.setContentSize(1280,900);win.setPosition(-6000,0);win.webContents.on('console-message',(...a)=>{const m=typeof a[0]==='object'&&a[0].message?a[0].message:a[2];if(/\[trace\]/.test(m))console.log(m);});win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
   const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')('+args.map(value=>JSON.stringify(value)).join(',')+')');
   const until=async(read,ms=120000)=>{const end=Date.now()+ms;while(Date.now()<end){const value=await read();if(value)return value;await pause(50);}throw Error('timed out');};
   try{
    await pause(1500);
    await js(()=>window.dispatchEvent(new Event('notemind-workspace-changed')));
    // Every note row (a folder project lists folders; open them so their notes are rows).
    await until(()=>js(()=>document.querySelectorAll('#sidebarTree .tree-row').length>0),30000);
    for(let round=0;round<4;round++){await js(()=>{for(const row of document.querySelectorAll('#sidebarTree .tree-row[aria-expanded="false"]'))row.click();});await pause(700);}
    report.rows=await js(()=>[...document.querySelectorAll('#sidebarTree .tree-row')].map(row=>({cls:row.className,path:row.dataset.path||null,text:row.textContent.trim().slice(0,60)})));
    // In the page: the click-to-paint recorder. Records, from a click on a row: the first frame where that row shows as selected,
    // the first frame where the note text is in the editor, the first frame where every picture in view has real pixels, then
    // all pictures loaded while scrolling to the bottom; long tasks over that time.
    await js(()=>{
     window.__long=[];try{new PerformanceObserver(list=>{for(const entry of list.getEntries())window.__long.push({start:entry.startTime,ms:entry.duration});}).observe({type:'longtask',buffered:false});}catch{}
     const next=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
     const inView=()=>{const wrap=rich.parentElement,box=wrap.getBoundingClientRect();return[...rich.querySelectorAll('img[data-asset]')].filter(img=>{const r=img.getBoundingClientRect();return r.bottom>=box.top&&r.top<=box.bottom&&r.height>0;});};
     const shown=img=>img.complete&&img.naturalWidth>0&&!img.src.startsWith('data:');
     window.__measure=async(file,phrase,{scroll=true}={})=>{
      const row=[...document.querySelectorAll('#sidebarTree .tree-row')].find(r=>r.dataset.path===file);if(!row)throw Error('no row for '+file);
      window.__long.length=0;const t0=performance.now(),out={},epoch=ms=>Math.round(performance.timeOrigin+t0+ms);
      const selected=()=>{const now=[...document.querySelectorAll('#sidebarTree .tree-row')].find(r=>r.dataset.path===file);return !!now&&(now.classList.contains('open')||now.classList.contains('active')||now.classList.contains('selected')||now.getAttribute('aria-current')==='true'||now.classList.contains('opening'));};
      const texted=()=>rich.isConnected&&rich.textContent.includes(phrase);
      row.click();
      // Each check runs in an animation frame callback, so a state is counted when the frame that paints it starts.
      for(;;){await new Promise(r=>requestAnimationFrame(r));
       if(out.feedbackMs===undefined&&selected())out.feedbackMs=performance.now()-t0;
       if(out.textMs===undefined&&texted())out.textMs=performance.now()-t0;
       if(out.textMs!==undefined&&out.firstScreenMs===undefined){const view=inView();if(view.length&&view.every(shown)){await Promise.all(view.map(img=>img.decode().catch(()=>{})));out.firstScreenMs=performance.now()-t0;out.firstScreenPictures=view.length;}}
       if(out.feedbackMs!==undefined&&out.firstScreenMs!==undefined)break;
       if(performance.now()-t0>180000)throw Error('timed out: '+JSON.stringify(out));
      }
      out.clickAt=epoch(0);out.textAt=epoch(out.textMs);out.firstScreenAt=epoch(out.firstScreenMs);
      out.pictures=rich.querySelectorAll('img[data-asset]').length;
      if(scroll){
       // Jumps (a scrollbar drag) to 12 fixed places in the note before anything else is loaded: how long the pictures there stay
       // blank. This is what a slow picture costs most.
       {const wrap=rich.parentElement,jumps=[];let seed=11;for(let i=0;i<12;i++){seed=(seed*1103515245+12345)%2147483648;wrap.scrollTop=Math.floor(seed/2147483648*(wrap.scrollHeight-wrap.clientHeight));const s=performance.now();for(;;){await new Promise(r=>requestAnimationFrame(r));const view=inView();if(view.every(shown))break;if(performance.now()-s>30000){out.stalls=(out.stalls||0)+1;break;}}jumps.push(performance.now()-s);}jumps.sort((a,b)=>a-b);out.jumpP50Ms=jumps[6];out.jumpMaxMs=jumps[11];out.jumpTotalMs=jumps.reduce((a,b)=>a+b,0);wrap.scrollTop=0;await new Promise(r=>setTimeout(r,50));}
       // Scroll page by page to the bottom, waiting at each stop for the pictures in view: total time to every picture seen.
       const wrap=rich.parentElement;const t1=performance.now();let stops=0,worst=0;
       for(let top=0;;top+=wrap.clientHeight){wrap.scrollTop=top;const s=performance.now();for(;;){const view=inView();if(view.every(shown))break;if(performance.now()-s>30000){out.stalls=(out.stalls||0)+1;break;}await next();}worst=Math.max(worst,performance.now()-s);stops++;if(top+wrap.clientHeight>=wrap.scrollHeight)break;}
       out.allPicturesMs=performance.now()-t0;out.scrollThroughMs=performance.now()-t1;out.scrollStops=stops;out.worstStopMs=worst;wrap.scrollTop=0;
      }
      const longs=window.__long.slice().sort((a,b)=>b.ms-a.ms);out.longTasks=longs.length;out.longestTaskMs=longs[0]?.ms||0;out.longTasksTop=longs.slice(0,5).map(l=>Math.round(l.ms)+'@'+Math.round(l.start-t0));
      out.longTaskTotalMs=longs.reduce((s,l)=>s+l.ms,0);
      try{const d=NoteMindImagePreviews.stats().display;if(d)out.display={copies:d.copies,made:d.made,cacheHits:d.cacheHits,cacheMisses:d.cacheMisses};}catch{}
      for(const key of Object.keys(out))if(typeof out[key]==='number'&&!key.endsWith('At'))out[key]=Math.round(out[key]);
      return out;
     };
     // Scroll recorder: every animation frame, its time and the scroll box's scrollTop, scrollHeight and clientHeight.
     window.__rec={start(){const wrap=rich.parentElement,frames=[];this.bar=wrap.offsetWidth-wrap.clientWidth;this.frames=frames;this.on=true;window.__long.length=0;this.t0=performance.now();// The block at the top of the view and its place in the note: when that place changes, what is above it changed height and the
      // page moved under the reader.
      const anchor=()=>{const box=wrap.getBoundingClientRect();let el=document.elementFromPoint(box.left+box.width/2,box.top+30);while(el&&el.parentElement&&el.parentElement!==rich)el=el.parentElement;return el&&el.parentElement===rich?el:null;};
      const tick=t=>{if(!this.on)return;const el=anchor();frames.push([t,wrap.scrollTop,wrap.scrollHeight,wrap.clientHeight,el,el?el.getBoundingClientRect().top-wrap.getBoundingClientRect().top+wrap.scrollTop:0]);requestAnimationFrame(tick);};requestAnimationFrame(tick);},
      stop(){this.on=false;const f=this.frames,gaps=[];for(let i=1;i<f.length;i++)gaps.push(f[i][0]-f[i-1][0]);gaps.sort((a,b)=>a-b);const q=p=>gaps.length?gaps[Math.min(gaps.length-1,Math.floor(p*gaps.length))]:0;
       // The thumb's top in pixels of its track (between the arrow buttons) for a scrollTop and scrollHeight.
       const bar=this.bar,thumb=(top,height,client)=>{const track=client-2*bar,length=Math.max(bar,track*client/height),range=height-client;return range>0?top/range*(track-length):0;};
       let heightChanges=0,thumbJump=0,maxJump=0;for(let i=1;i<f.length;i++)if(f[i][2]!==f[i-1][2]){heightChanges++;const jump=Math.abs(thumb(f[i][1],f[i][2],f[i][3])-thumb(f[i][1],f[i-1][2],f[i][3]));thumbJump+=jump;maxJump=Math.max(maxJump,jump);}
       let shift=0,shifts=0;for(let i=1;i<f.length;i++)if(f[i][4]&&f[i][4]===f[i-1][4]&&Math.abs(f[i][5]-f[i-1][5])>=1){shift+=Math.abs(f[i][5]-f[i-1][5]);shifts++;}
       let still=0,moving=0;for(let i=2;i<f.length;i++){if(f[i-1][1]!==f[i-2][1]){moving++;if(f[i][1]===f[i-1][1])still++;}}
       const longs=window.__long.filter(l=>l.start>=this.t0);
       return{frames:f.length,p50:Math.round(q(.5)*10)/10,p95:Math.round(q(.95)*10)/10,max:Math.round(q(1)),over50:gaps.filter(g=>g>50).length,longTasks:longs.length,longTaskMs:Math.round(longs.reduce((s,l)=>s+l.ms,0)),longestTask:Math.round(Math.max(0,...longs.map(l=>l.ms))),heightChanges,contentShifts:shifts,contentShiftPx:Math.round(shift),stillFrames:still,movingFrames:moving,thumbJumpPx:Math.round(thumbJump),maxThumbJumpPx:Math.round(maxJump),heightFrom:f[0]?.[2],heightTo:f.at(-1)?.[2],endTop:f.at(-1)?.[1]};}};
     // Scroll bar geometry, for a drag by real input: the scroll box's right edge in the window and the thumb's centre (a Windows
     // scroll bar has an arrow button, as tall as the bar is wide, at each end of its track).
     window.__bar=()=>{const wrap=rich.parentElement,box=wrap.getBoundingClientRect(),bar=wrap.offsetWidth-wrap.clientWidth,track=wrap.clientHeight-2*bar,length=Math.max(bar,track*wrap.clientHeight/wrap.scrollHeight),range=wrap.scrollHeight-wrap.clientHeight;const hit=document.elementFromPoint(Math.round(box.right-Math.max(1,bar/2)),Math.round(box.top+40)),name=el=>el?(el.id||el.tagName)+'.'+String(el.className).slice(0,30):'none';return{hit:name(hit),wrap:name(wrap),height:wrap.scrollHeight,bar,x:Math.round(box.right-Math.max(1,bar/2)),top:Math.round(box.top),client:wrap.clientHeight,thumbY:Math.round(box.top+bar+(range>0?wrap.scrollTop/range*(track-length):0)+length/2),scrollTop:wrap.scrollTop};};
    });
    // Let the first-launch folder indexing finish (it reads every note once, then only changed ones), so a click is measured on
    // its own: wait until the archive worker has been idle for two seconds.
    {const codec=require(path.join(sourceRoot,'archive','archive-codec.cjs'));let idleSince=Date.now();const end=Date.now()+120000;while(Date.now()<end){if(codec.active||codec.queue?.length)idleSince=Date.now();if(Date.now()-idleSince>2000)break;await pause(50);}}
    // A note left open by an earlier run (its tab restored at launch) is closed, so every note is measured opening from its file.
    await js(async()=>{for(const tab of [...tabs])if(tab.doc?.path)await closeTab(tab,{confirmed:true});});await pause(500);
    report.slowFs=process.env.NOTEMIND_SLOW_FS||null;
    const notes=report.rows.filter(r=>r.path&&/\.nm$/i.test(r.path)).map(r=>r.path);
    const wanted=(process.env.NOTEMIND_BENCH_NOTES||'fall-2025-photo-plants,spring-2026-photos,harvest').split(',').map(s=>s.trim()).filter(Boolean);
    const pick=name=>notes.find(file=>path.basename(file,'.nm')===name);
    const phraseOf=async file=>{const text=require('node:child_process').execFileSync('C:\\Windows\\System32\\tar.exe',['-xOf',file,'document.md'],{maxBuffer:64<<20}).toString('utf8');const line=text.split(/\r?\n/).map(l=>l.replace(/[#*_`>\[\]!()-]/g,'').trim()).filter(l=>l.length>20&&!/assets\//.test(l))[3]||'';return line.slice(0,24);};
    const dbg=win.webContents.debugger;if(process.env.NOTEMIND_BENCH_PROFILE){dbg.attach('1.3');await dbg.sendCommand('Profiler.enable');await dbg.sendCommand('Profiler.setSamplingInterval',{interval:500});}
    // Chromium's own counters (layouts, style recalculations and their time) around each scroll phase.
    if(process.env.NOTEMIND_BENCH_SCROLL&&!dbg.isAttached()){dbg.attach('1.3');await dbg.sendCommand('Performance.enable');}
    const metrics=async()=>Object.fromEntries((await dbg.sendCommand('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
    // Input latency: how long each mouse or wheel event took to be handled by the page (its main thread busy = a laggy bar).
    let inputLag=[];const lagStats=()=>{const v=inputLag.slice().sort((a,b)=>a-b),q=p=>v.length?Math.round(v[Math.min(v.length-1,Math.floor(p*v.length))]*10)/10:0;return{inputP50:q(.5),inputP95:q(.95),inputMax:q(1),inputOver50:v.filter(x=>x>50).length};};
    const phase=async(run)=>{inputLag=[];const before=await metrics();await js(()=>window.__rec.start());const how=await run();const out=await js(()=>window.__rec.stop());const after=await metrics();
     return{how,...out,...lagStats(),layouts:after.LayoutCount-before.LayoutCount,styles:after.RecalcStyleCount-before.RecalcStyleCount,layoutMs:Math.round((after.LayoutDuration-before.LayoutDuration)*1000),styleMs:Math.round((after.RecalcStyleDuration-before.RecalcStyleDuration)*1000),scriptMs:Math.round((after.ScriptDuration-before.ScriptDuration)*1000)};};
    // A thumb drag by real mouse events: pressed on the thumb, moved to the place a fraction of the way down the track over `ms`,
    // then held still (pressed) for `hold` ms, the way a user drags to a place and looks.
    const drag=(to,ms,hold)=>async()=>{const bar=await js(()=>window.__bar());if(bar.bar<4)throw Error('no scroll bar to drag');
      const track=bar.client-2*bar.bar,length=Math.max(bar.bar,track*bar.client/bar.height),target=Math.round(bar.top+bar.bar+to*(track-length)+length/2),steps=Math.max(1,Math.round(ms/(1000/60)));
      const mouse=async(type,y,extra={})=>{const t=nodePerf.now();await dbg.sendCommand('Input.dispatchMouseEvent',{type,x:bar.x,y,button:'left',...extra});inputLag.push(nodePerf.now()-t);};
      await mouse('mouseMoved',bar.thumbY,{button:'none'});await mouse('mousePressed',bar.thumbY,{buttons:1,clickCount:1});
      for(let i=1;i<=steps;i++){await pause(1000/60);await mouse('mouseMoved',Math.round(bar.thumbY+(target-bar.thumbY)*i/steps),{buttons:1});}
      for(const end=Date.now()+hold;Date.now()<end;){await pause(1000/60);await mouse('mouseMoved',target,{buttons:1});}
      await mouse('mouseReleased',target,{buttons:0,clickCount:1});await pause(200);return 'pointer to '+to;};
    const wheel=async()=>{const bar=await js(()=>window.__bar());for(let i=0;i<180;i++){const t=nodePerf.now();await dbg.sendCommand('Input.dispatchMouseEvent',{type:'mouseWheel',x:bar.x-300,y:bar.top+200,deltaX:0,deltaY:100});inputLag.push(nodePerf.now()-t);await pause(1000/60);}await pause(300);return 'wheel';};
    const top=()=>js(()=>{rich.parentElement.scrollTop=0;});
    // Right after the first screen: drag to 60 % and hold 2 s; wheel down 3 s from there; 4 s later drag to the end and hold 1 s.
    const scrollPhases=async()=>{const out={};out.dragToMiddle=await phase(drag(.6,1500,2000));out.wheel=await phase(wheel);await pause(4000);out.dragToEnd=await phase(drag(1,2000,1000));await top();return out;};
    const once=async(file,label)=>{const phrase=await phraseOf(file);if(process.env.NOTEMIND_BENCH_PROFILE)await dbg.sendCommand('Profiler.start');loop.start();const result=await js((file,phrase,scroll)=>window.__measure(file,phrase,{scroll}),file,phrase,!process.env.NOTEMIND_BENCH_PROFILE&&!process.env.NOTEMIND_BENCH_SCROLL);if(process.env.NOTEMIND_BENCH_SCROLL)result.scroll=await scrollPhases();result.main=loop.stop();result.phrase=phrase;result.read=meter.totals(readLog,result.clickAt,{text:result.textAt,firstScreen:result.firstScreenAt,end:Date.now()});if(process.env.NOTEMIND_BENCH_PROFILE){const {profile}=await dbg.sendCommand('Profiler.stop');const out=path.resolve('test-results','real-bench-'+path.basename(file,'.nm')+'.cpuprofile');fs.writeFileSync(out,JSON.stringify(profile));result.profile=out;}return result;};
    for(const name of wanted){const file=pick(name);if(!file){report.notes[name]={missing:true};continue;}
     report.notes[name]={sizeMB:+(fs.statSync(file).size/1048576).toFixed(1),cold:await once(file)};
     console.log(name,JSON.stringify(report.notes[name]));await pause(1000);
    }
    // Switch: two big notes, A -> B -> A -> B, text and first screen each time (tabs may be reused or cached).
    const a=pick(wanted[0]),b=pick(wanted[1]);
    if(a&&b&&!process.env.NOTEMIND_BENCH_SCROLL){report.switch=[];for(const file of [b,a,b,a]){const phrase=await phraseOf(file);loop.start();const r=await js((file,phrase)=>window.__measure(file,phrase,{scroll:false}),file,phrase);r.main=loop.stop();r.read=meter.totals(readLog,r.clickAt,{text:r.textAt,firstScreen:r.firstScreenAt});report.switch.push({note:path.basename(file),...r});await pause(500);}}
    report.ok=true;
   }catch(error){report.ok=false;report.error=error.stack;}
   fs.writeFileSync(path.resolve('test-results','real-note-open-bench.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,rows:report.rows?.length},null,2));
   app.exit(report.ok?0:1);
  });
 });
 app.on('quit',()=>{if(!process.env.NOTEMIND_BENCH_KEEP)try{fs.rmSync(root,{recursive:true,force:true});}catch{}});
 require(path.join(sourceRoot,'main','main.cjs'));
 setTimeout(()=>app.exit(1),1200000).unref();
})().catch(error=>{console.error(error);app.exit(1);});
