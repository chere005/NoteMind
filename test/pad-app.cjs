// Simulate an extended pen display without showing windows or touching a real device.
require('./disable-native-pen.cjs');delete process.env.NOTEMIND_TEST_NO_PAD;
const electron=require('electron'),Module=require('node:module'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const startedAt=Date.now();let stage='startup';const checkpoint=value=>{stage=value;console.log('Pad check: '+value+' ('+(Date.now()-startedAt)+'ms)')};
const root=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-pad-'));process.env.NOTEMIND_DATA=root;electron.app.setPath('documents',root);electron.app.disableHardwareAcceleration();if(process.platform==='darwin')electron.app.dock.hide();
process.once('exit',()=>fs.rmSync(root,{recursive:true,force:true}));
// A lock left behind by a longer previous boot must not keep drawing in the main window.
fs.writeFileSync(path.join(root,'pad-owner.json'),JSON.stringify({id:'previous-boot',pid:process.pid,stamp:String(process.hrtime.bigint()+86400000000000n)}));
const realLoad=Module._load;let realScreen;
Module._load=function(request,parent,isMain){const result=realLoad.call(this,request,parent,isMain);if(request!=='electron')return result;
 return {...result,screen:new Proxy({},{get(_target,key){realScreen ||= result.screen;const primary=realScreen.getPrimaryDisplay();if(key==='getAllDisplays'){const bounds={x:primary.bounds.x+primary.bounds.width,y:primary.bounds.y,width:1080,height:1920};return ()=>[primary,{...primary,id:primary.id+100,label:'Wacom test',internal:false,rotation:90,bounds,workArea:bounds}];}const value=realScreen[key];return typeof value==='function'?value.bind(realScreen):value;}}),BrowserWindow:class extends result.BrowserWindow{constructor(options){super({...options,show:false});this.show=()=>{};this.focus=()=>{};this.isFocused=()=>true;this.isVisible=()=>true}}};};
const nativeVisible=electron.BrowserWindow.prototype.isVisible,nativeHide=electron.BrowserWindow.prototype.hide;
electron.BrowserWindow.prototype.showInactive=function(){this.__padVisible=true};electron.BrowserWindow.prototype.isVisible=function(){return this.__padVisible??nativeVisible.call(this)};electron.BrowserWindow.prototype.hide=function(){this.__padVisible=false;nativeHide.call(this)};
let tested=false;electron.app.on('browser-window-created',(_,w)=>{if(tested)return;tested=true;w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{let expectedTabletClose=false;const diagnostics={lastAction:null,lastMouse:null};try{
 const wait=ms=>new Promise(r=>setTimeout(r,ms)),snapshot=async(name,contents)=>{checkpoint('snapshot '+name);fs.mkdirSync('test-results',{recursive:true});fs.writeFileSync(path.join('test-results',name+'.png'),(await contents.capturePage()).toPNG())};let info;for(let i=0;i<60;i++){await wait(100);info=await w.webContents.executeJavaScript(`({placeholder:!!document.querySelector('.pad-placeholder'),state:!!window.notemind?.pad})`);if(info.placeholder)break;}
 if(!info?.placeholder)throw Error('Drawing did not move to the display window');const children=electron.BrowserWindow.getAllWindows().filter(x=>x!==w);if(children.length!==1)throw Error('Expected one pen-display window');
 const child=children[0];const found=await child.webContents.executeJavaScript(`!!document.querySelector('#notemind-pad-root .tablet-pane')`);if(!found)throw Error('Drawing pane not present on the display');
 await w.webContents.executeJavaScript(`window.__padStateHistory=[];window.notemind.pad.onState(state=>{window.__padStateHistory.push({at:performance.now(),...state});if(window.__padStateHistory.length>100)window.__padStateHistory.shift()});void 0`);
 const watchTablet=window=>window.on('closed',async()=>{if(expectedTabletClose||w.isDestroyed())return;const action={...diagnostics};let state;try{state=await w.webContents.executeJavaScript(`(async()=>({state:await window.notemind.pad.state(),history:window.__padStateHistory}))()`);}catch(error){state={error:error.message};}let setting=null;try{setting=JSON.parse(fs.readFileSync(path.join(root,'pad.json'),'utf8'));}catch{}const report={reason:'unexpected tablet closed event',...action,...state,setting};fs.mkdirSync('test-results',{recursive:true});fs.writeFileSync('test-results/pad-close-diagnostics.json',JSON.stringify(report,null,2));console.error('Unexpected tablet close: '+JSON.stringify(report));});watchTablet(child);
 child.webContents.setBackgroundThrottling(false);
 // A pen that hovers keeps reporting; one report alone is lost when the new window redraws its bars just then.
 const hoverButton=()=>child.webContents.executeJavaScript(`(()=>{const button=document.querySelector('[data-bar=pane-menu]'),r=button.getBoundingClientRect();button.dispatchEvent(new PointerEvent('pointerover',{pointerType:'pen',pointerId:4242,buttons:0,clientX:r.left+r.width/2,clientY:r.top+r.height/2,bubbles:true}));})()`);
 await hoverButton();
 let tooltipVisible=false;for(let i=0;i<25;i++){if(i===12)await hoverButton();await wait(100);tooltipVisible=await child.webContents.executeJavaScript(`(()=>{const tip=document.querySelector('[role=tooltip]'),r=tip?.getBoundingClientRect();return !!tip&&tip.textContent===document.querySelector('[data-bar=pane-menu]').title&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()`);if(tooltipVisible)break;}
 if(!tooltipVisible)throw Error('The Wacom pen did not receive a visible, bounded button tooltip');
 await child.webContents.executeJavaScript(`document.querySelector('[data-bar=pane-menu]').dispatchEvent(new PointerEvent('pointerout',{pointerType:'pen',relatedTarget:document.body,bubbles:true}));void 0`);
 if(await child.webContents.executeJavaScript(`!!document.querySelector('[role=tooltip]')`))throw Error('The pen tooltip remained after leaving its button');
 await w.webContents.executeJavaScript(`window.__menuEscape=0;window.addEventListener('keydown',event=>{if(event.key==='Escape')window.__menuEscape++});void 0`);
 await child.webContents.executeJavaScript(`document.querySelector('[data-bar=pane-menu]').click();void 0`);await wait(100);
 if(!await child.webContents.executeJavaScript(`(()=>{const menu=document.querySelector('.float-menu'),r=menu?.getBoundingClientRect();return menu?.parentElement===document.body&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()`))throw Error('The display menu did not use its own window');
 if(await w.webContents.executeJavaScript(`!!document.querySelector('.float-menu')`))throw Error('The display menu leaked into the main window');
 await child.webContents.executeJavaScript(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`);await wait(50);
 if(await child.webContents.executeJavaScript(`!!document.querySelector('.float-menu')`))throw Error('Display menu Escape did not close the popup');
 if(await w.webContents.executeJavaScript(`window.__menuEscape`))throw Error('Display menu Escape leaked into the editor');
 let mirrored=false;for(let i=0;i<50;i++){await wait(100);mirrored=await w.webContents.executeJavaScript(`!!document.querySelector('.pad-mirror img')`);if(mirrored)break;}if(!mirrored)throw Error('Main window did not receive the display mirror');
 let liveChrome=false;for(let i=0;i<30;i++){liveChrome=await w.webContents.executeJavaScript(`!!document.querySelector('.pad-placeholder [data-pane-slot="tabs"] [data-bar="pane-menu"]')`);if(liveChrome)break;await wait(100);}if(!liveChrome)throw Error('The sidebar did not receive live controls at normal size');
 await w.webContents.executeJavaScript(`window.__padMirrorFrames=0;window.notemind.pad.onFrame(()=>window.__padMirrorFrames++);void 0`);
 const settledMirror=async(turns,changed=true)=>{checkpoint('fresh mirror frame for turn '+turns);const start=await w.webContents.executeJavaScript(`window.__padMirrorFrames`);let prior=null,stable=0;for(let i=0;i<40;i++){await wait(100);const state=await w.webContents.executeJavaScript(`(()=>{const viewport=document.querySelector('.pad-mirror-viewport'),image=viewport?.querySelector('img');return {frames:window.__padMirrorFrames,changed:!!image&&image.src!==window.__orientationFrameBefore,loaded:!!image?.complete&&image.naturalWidth>0,viewport:viewport?.dataset.padViewport||null}})()`);stable=state.viewport&&state.viewport===prior?stable+1:0;prior=state.viewport;if(state.frames>=start+2&&(!changed||state.changed)&&state.loaded&&stable>=2&&JSON.parse(state.viewport).turns===turns)return;}throw Error('The mirror did not receive a fresh frame after its rotated viewport settled');};
 const ownerBounds=w.getBounds(),paneWidth=await w.webContents.executeJavaScript(`document.getElementById('pane').style.width`),videoWidth=await w.webContents.executeJavaScript(`document.querySelector('.workspace').style.getPropertyValue('--video-w')`);
 for(const [ownerWidth,pane] of [[900,280],[1440,640]]){
  checkpoint('fixed bars at '+pane+'px');
  w.setBounds({...ownerBounds,width:ownerWidth});await w.webContents.executeJavaScript(`document.getElementById('pane').style.width='${pane}px';document.querySelector('.workspace').style.setProperty('--video-w','${pane}px');window.dispatchEvent(new Event('resize'));void 0`);await wait(200);
  const bars=await w.webContents.executeJavaScript(`(()=>{const root=document.querySelector('.pad-placeholder'),rect=selector=>{const el=root.querySelector(selector),r=el?.getBoundingClientRect();return r?{width:r.width,height:r.height,top:r.top,bottom:r.bottom,font:parseFloat(getComputedStyle(el).fontSize)}:null};return {tabs:rect('[data-pane-slot="tabs"] .sheet-tabs'),pen:rect('[data-pane-slot="pen"] .pen-bar'),headerEmpty:!root.querySelector('[data-pane-slot="header"]').children.length,sheetActions:!!root.querySelector('[data-pane-slot="pen"] [data-camera-head="tablet"]'),button:rect('[data-pane-slot="tabs"] [data-bar="pane-menu"]'),swatches:rect('.pen-bar .pen-swatches'),duplicateSurface:!!root.querySelector('[data-tablet="surface"]')}})()`);
  for(const name of ['tabs','pen'])if(!bars[name]||Math.abs(bars[name].height-36)>.5)throw Error('The '+name+' bar scaled or wrapped at sidebar width '+pane+': '+JSON.stringify(bars));
  if(!bars.button||Math.abs(bars.button.height-28)>.5||bars.button.font<11||bars.duplicateSurface||!bars.headerEmpty||!bars.sheetActions)throw Error('The sidebar controls were scaled, or mounted a second drawing surface');
  if(!bars.swatches?.height||bars.swatches.top<bars.pen.top-.5||bars.swatches.bottom>bars.pen.bottom+.5)throw Error('The colour swatches are not contained by the pen bar');
  await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder .pen-swatches [aria-label="Blue"]').click();void 0`);await wait(50);
  if(!await child.webContents.executeJavaScript(`document.querySelector('.pen-swatches [aria-label="Blue"]').getAttribute('aria-pressed')==='true'`))throw Error('The narrow colour swatch did not update the shared pen colour');
  const crop=await child.webContents.executeJavaScript(`(()=>{const el=[...document.querySelectorAll('[data-pad-content]')].find(el=>el.getBoundingClientRect().width&&el.getBoundingClientRect().height),r=el?.getBoundingClientRect();return r?{x:r.left,y:r.top,width:r.width,height:r.height,displayWidth:innerWidth,displayHeight:innerHeight}:null})()`);
  if(!crop)throw Error('The pad did not mark its active page content');
  const geometryOf=()=>w.webContents.executeJavaScript(`(()=>{const el=document.querySelector('.pad-mirror-viewport'),viewport=el.getBoundingClientRect(),image=document.querySelector('.pad-mirror img').getBoundingClientRect(),stage=document.querySelector('.pad-mirror').getBoundingClientRect();return {x:viewport.left,y:viewport.top,width:viewport.width,height:viewport.height,imageX:image.left,imageY:image.top,imageWidth:image.width,imageHeight:image.height,availableWidth:stage.width,availableHeight:stage.height,metadata:el.dataset.padViewport?JSON.parse(el.dataset.padViewport):null}})()`);
  const fits=geometry=>{if(geometry.metadata){const metadata=geometry.metadata,turns=((metadata.turns||0)%4+4)%4,aspect=turns%2?crop.height/crop.width:crop.width/crop.height;return !['x','y','width','height','displayWidth','displayHeight'].some(key=>Math.abs(metadata[key]-crop[key])>1)&&Math.abs(geometry.width/geometry.height-aspect)<=.002&&Math.min(Math.abs(geometry.width-geometry.availableWidth),Math.abs(geometry.height-geometry.availableHeight))<=1;}const scale=geometry.imageWidth/crop.displayWidth;return scale>0&&Math.abs(geometry.x-(geometry.imageX+crop.x*scale))<=1&&Math.abs(geometry.y-(geometry.imageY+crop.y*scale))<=1&&Math.abs(geometry.width-crop.width*scale)<=1&&Math.abs(geometry.height-crop.height*scale)<=1;};
  let geometry;for(let i=0;i<20;i++){geometry=await geometryOf();if(fits(geometry))break;await wait(50);}if(!fits(geometry))throw Error('The sidebar did not fit only the upright page contents after layout settled: '+JSON.stringify({crop,geometry}));
  await settledMirror(geometry.metadata?.turns||0,false);
  await snapshot('pad-main-fixed-bars-'+pane,w.webContents);
 }
 w.setBounds(ownerBounds);await w.webContents.executeJavaScript(`document.getElementById('pane').style.width=${JSON.stringify(paneWidth)};document.querySelector('.workspace').style.setProperty('--video-w',${JSON.stringify(videoWidth)});window.dispatchEvent(new Event('resize'));void 0`);await wait(200);
 checkpoint('shared live menu controls');
 await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder [data-bar="pane-menu"]').click();void 0`);await wait(80);
 const mainMenu=await w.webContents.executeJavaScript(`(()=>{const menu=document.querySelector('.float-menu'),r=menu?.getBoundingClientRect(),button=menu?.querySelector('button');return {present:!!menu,inBody:menu?.parentElement===document.body,inside:!!r&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,font:button?parseFloat(getComputedStyle(button).fontSize):0}})()`);
 if(!mainMenu.present||!mainMenu.inBody||!mainMenu.inside||mainMenu.font<12)throw Error('The live sidebar menu did not open at normal size in its own window: '+JSON.stringify(mainMenu));
 if(await child.webContents.executeJavaScript(`!!document.querySelector('.float-menu')`))throw Error('The sidebar menu opened on the Wacom display');
 await w.webContents.executeJavaScript(`document.querySelector('.float-menu [data-bar="pane-paper"]').click();void 0`);await wait(80);
 await w.webContents.executeJavaScript(`document.querySelector('.float-menu.sub [data-bar="paper-lines"]').click();void 0`);await wait(80);
 if(await child.webContents.executeJavaScript(`document.querySelector('[data-tablet="surface"]').dataset.paper`)!=='lines')throw Error('A sidebar paper choice did not update the pad');
 const mainOptionsTitle=await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder [data-bar="pane-menu"]').title`),padOptionsTitle=await child.webContents.executeJavaScript(`document.querySelector('[data-bar="pane-menu"]').title`);if(mainOptionsTitle!==padOptionsTitle)throw Error('The sidebar and pad drawing options disagree');
 await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder [data-bar="pane-menu"]').click();void 0`);await wait(40);if(await w.webContents.executeJavaScript(`!!document.querySelector('.float-menu')`))throw Error('The live sidebar menu did not close on the second button press');
 await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder [data-bar="pane-menu"]').click();void 0`);await wait(40);if(!await w.webContents.executeJavaScript(`!!document.querySelector('.float-menu')`))throw Error('The live sidebar menu did not reopen immediately');
 await w.webContents.executeJavaScript(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`);await wait(40);if(await w.webContents.executeJavaScript(`!!document.querySelector('.float-menu')`))throw Error('Escape did not close the live sidebar menu');
 await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder .pen-swatches [aria-label="Blue"]').click();void 0`);await wait(40);
 for(const contents of [w.webContents,child.webContents])if(!await contents.executeJavaScript(`document.querySelector('.pen-swatches [aria-label="Blue"]').getAttribute('aria-pressed')==='true'`))throw Error('The sidebar colour choice was not synchronized');
 await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder [data-bar=pen-kinds]').click();void 0`);await wait(40);
 await w.webContents.executeJavaScript(`(()=>{const widths=[...document.querySelectorAll('.float-menu [data-pen-width]')],choice=widths.find(button=>button.dataset.penWidth==='4')||widths[1];window.__mirrorWidth=choice.dataset.penWidth;choice.click()})()`);await wait(40);
 if(await child.webContents.executeJavaScript(`document.querySelector('.pen-width-select').value`)!==await w.webContents.executeJavaScript(`window.__mirrorWidth`))throw Error('The sidebar pen-width choice did not update the pad');
 await w.webContents.executeJavaScript(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`);
 await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder .sheet-add').click();void 0`);await wait(80);
 const mainTabs=await w.webContents.executeJavaScript(`[...document.querySelectorAll('.pad-placeholder .sheet-scroll>.sheet-tab')].map(el=>({name:el.querySelector('.name')?.textContent||el.textContent,on:el.getAttribute('aria-selected')}))`),padTabs=await child.webContents.executeJavaScript(`[...document.querySelectorAll('.sheet-scroll>.sheet-tab')].map(el=>({name:el.querySelector('.name')?.textContent||el.textContent,on:el.getAttribute('aria-selected')}))`);
 if(mainTabs.length!==2||JSON.stringify(mainTabs)!==JSON.stringify(padTabs))throw Error('Adding a sheet in the sidebar did not synchronize the pad tabs');
 await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder .sheet-scroll>.sheet-tab').click();document.querySelectorAll('.pad-placeholder .sheet-scroll>.sheet-tab')[1].querySelector('.sheet-close').click();void 0`);await wait(100);
 if(await child.webContents.executeJavaScript(`document.querySelectorAll('.sheet-scroll>.sheet-tab').length`)!==1)throw Error('The sidebar tab controls did not keep the same sheet set');
 await child.webContents.executeJavaScript(`window.__mirrorEvents=[];window.__mirrorClicks=0;const probe=document.createElement('button');probe.id='mirror-probe';probe.style.cssText='position:fixed;left:45%;top:45%;width:10%;height:10%;z-index:99999';probe.onclick=()=>window.__mirrorClicks++;document.body.append(probe);for(const type of ['pointerdown','pointerup'])document.addEventListener(type,e=>{if(e.pointerId===4243)window.__mirrorEvents.push(e.type)},true);void 0`);
 const mirrorClick=()=>w.webContents.executeJavaScript(`(()=>{const target=document.querySelector('.pad-mirror-viewport'),image=target?.querySelector('img'),r=image?.getBoundingClientRect();if(!target||!r)throw Error('Missing cropped sidebar viewport');target.setPointerCapture=()=>{};for(const type of ['pointerdown','pointerup'])target.dispatchEvent(new PointerEvent(type,{pointerType:'mouse',pointerId:9,button:0,buttons:type==='pointerdown'?1:0,clientX:r.left+r.width/2,clientY:r.top+r.height/2,bubbles:true,cancelable:true}))})();void 0`);
 await mirrorClick();await wait(100);if(await child.webContents.executeJavaScript('window.__mirrorEvents.join()')!=='pointerdown,pointerup')throw Error('Mirror click did not reach the display');if(await child.webContents.executeJavaScript('window.__mirrorClicks')!==1)throw Error('Mirror click did not activate the display control');
 const capture=await w.webContents.executeJavaScript(`window.notemind.captureDocument({x:0,y:0,width:20,height:20},true)`);if(!Buffer.from(capture,'base64').subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('Display capture was not a PNG');
 await w.webContents.executeJavaScript(`window.__padEscape=0;window.addEventListener('keydown',e=>{if(e.key==='Escape')window.__padEscape++});void 0`);await child.webContents.executeJavaScript(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`);if(!await w.webContents.executeJavaScript('window.__padEscape'))throw Error('Display keyboard action was not forwarded');

 child.webContents.setBackgroundThrottling(false);await wait(500);const before=await child.webContents.executeJavaScript(`document.querySelector('[data-tablet=surface] canvas.ink').toDataURL()`),mirrorBefore=await w.webContents.executeJavaScript(`document.querySelector('.pad-mirror img').src`);
 await child.webContents.executeJavaScript(`(()=>{const target=document.querySelector('[data-tablet=surface]'),r=target.getBoundingClientRect(),fire=(type,x,y,buttons)=>target.dispatchEvent(new PointerEvent(type,{pointerId:41,pointerType:'pen',button:0,buttons,pressure:buttons?.5:0,clientX:r.left+x*r.width,clientY:r.top+y*r.height,bubbles:true,cancelable:true}));fire('pointerdown',.3,.3,1);fire('pointermove',.5,.5,1);fire('pointerup',.5,.5,0)})();void 0`);await wait(300);const after=await child.webContents.executeJavaScript(`document.querySelector('[data-tablet=surface] canvas.ink').toDataURL()`);if(after===before)throw Error('Pen input did not draw on the display');
 const samplePoints=await child.webContents.executeJavaScript(`(()=>{const r=document.querySelector('[data-tablet=surface]').getBoundingClientRect();return [.25,.65].map(v=>({x:(r.left+r.width*v)/innerWidth,y:1-(r.top+r.height*v)/innerHeight}))})()`);
 const sample=(p,tip,t)=>({t,x:p.x,y:p.y,p:tip?.7:0,tip,lower:false,upper:false,eraser:false,inRange:true,backend:'inject'});
 w.webContents.send('pad:pen-status',{state:'active',reason:null});w.webContents.send('pad:pen-samples',[sample(samplePoints[0],true,1),sample(samplePoints[1],true,2),sample(samplePoints[1],false,3)]);await wait(300);
 const afterNative=await child.webContents.executeJavaScript(`document.querySelector('[data-tablet=surface] canvas.ink').toDataURL()`);if(afterNative===after)throw Error('Native display samples did not draw');
 let samePageUpdated=false;for(let i=0;i<15;i++){samePageUpdated=await w.webContents.executeJavaScript(`document.querySelector('.pad-mirror img').src!==${JSON.stringify(mirrorBefore)}`);if(samePageUpdated)break;await wait(100);}if(!samePageUpdated)throw Error('The sidebar did not reflect changes to the same Wacom page');
 w.webContents.send('pad:pen-samples',[sample(samplePoints[0],true,4),sample(samplePoints[0],false,5)]);await wait(40);await mirrorClick();await wait(100);if(await child.webContents.executeJavaScript('window.__mirrorEvents.length')!==4)throw Error('Mirror input was blocked while native pen capture was active');if(await child.webContents.executeJavaScript('window.__mirrorClicks')!==2)throw Error('Mirror control was blocked during pen capture');await child.webContents.executeJavaScript(`document.getElementById('mirror-probe').remove();void 0`);
 const mirrorPoint=async(selector,x=.5,y=.5)=>{
  const turns=await w.webContents.executeJavaScript(`(()=>{const raw=document.querySelector('.pad-mirror-viewport')?.dataset.padViewport;return raw?((JSON.parse(raw).turns||0)%4+4)%4:0})()`),at=turns===1?{x:1-y,y:x}:turns===2?{x:1-x,y:1-y}:turns===3?{x:y,y:1-x}:{x,y};
  const point=await child.webContents.executeJavaScript(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:(r.left+r.width*${at.x})/innerWidth,y:(r.top+r.height*${at.y})/innerHeight}})()`);
  return w.webContents.executeJavaScript(`(()=>{const viewport=document.querySelector('.pad-mirror-viewport'),meta=viewport?.dataset.padViewport?JSON.parse(viewport.dataset.padViewport):null;if(meta){const r=viewport.getBoundingClientRect(),u=(${point.x}*meta.displayWidth-meta.x)/meta.width,v=(${point.y}*meta.displayHeight-meta.y)/meta.height,q=((meta.turns||0)%4+4)%4,p=q===1?{x:v,y:1-u}:q===2?{x:1-u,y:1-v}:q===3?{x:1-v,y:u}:{x:u,y:v};return {x:Math.round(r.left+r.width*p.x),y:Math.round(r.top+r.height*p.y)}}const r=document.querySelector('.pad-mirror img').getBoundingClientRect();return {x:Math.round(r.left+r.width*${point.x}),y:Math.round(r.top+r.height*${point.y})}})()`);
 };
 let hoverTime=10;
 const mouse=async(type,point,down=false,button='left')=>{diagnostics.lastMouse={type,point,down,button};w.webContents.sendInputEvent({type,...point,button,clickCount:1,modifiers:down?[button==='right'?'rightButtonDown':'leftButtonDown']:[]});await wait(30);w.webContents.send('pad:pen-samples',[sample(samplePoints[0],false,hoverTime++)]);await wait(30)};
 const hitAt=point=>w.webContents.executeJavaScript(`(()=>{const el=document.elementFromPoint(${point.x},${point.y}),button=el?.closest('button');return {tag:el?.tagName,button:button?.getAttribute('aria-label'),bar:button?.getAttribute('data-bar'),tablet:button?.getAttribute('data-tablet')}})()`);
 const mouseClick=async selector=>{stage='mouse click '+selector;const point=await w.webContents.executeJavaScript(`(()=>{const target=document.querySelector('.pad-placeholder')?.querySelector(${JSON.stringify(selector)}),r=target?.getBoundingClientRect();return r&&r.width&&r.height?{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}:null})()`);if(!point)throw Error('Missing live sidebar control: '+selector);diagnostics.lastAction={kind:'click',selector,point,hit:await hitAt(point)};await mouse('mouseMove',point);await mouse('mouseDown',point,true);await mouse('mouseUp',point);await wait(60)};
 const mouseDrag=async(from,to,button='left')=>{stage=button+' mouse drag';diagnostics.lastAction={kind:'drag',from,to,button,hit:await hitAt(from)};await mouse('mouseMove',from,false,button);await mouse('mouseDown',from,true,button);await mouse('mouseMove',to,true,button);await mouse('mouseUp',to,false,button);await wait(650)};
 const sheets=()=>w.webContents.executeJavaScript('window.notemind.loadSheets()');
 const strokes=async()=>(await sheets())[0].strokes;
 const shownStrokes=async()=>{const view=await child.webContents.executeJavaScript(`JSON.parse(document.querySelector('[data-tablet=surface]').dataset.sheetViewport)`);return (await strokes()).map(stroke=>({...stroke,points:stroke.points.map(point=>({x:(point.x-view.x)/view.width,y:(point.y-view.y)/view.height}))}))};
 const flushDrawing=()=>new Promise((resolve,reject)=>{
  const requestId=require('node:crypto').randomUUID();
  const finish=(event,reply)=>{
   if(event.sender!==w.webContents||reply?.requestId!==requestId)return;
   clearTimeout(timer);
   electron.ipcMain.removeListener('sheets:flush-done',finish);
   reply.error?reject(Error(reply.error)):resolve();
  };
  const timer=setTimeout(()=>{
   electron.ipcMain.removeListener('sheets:flush-done',finish);
   reject(Error('Drawing flush timed out'));
  },5000);
  electron.ipcMain.on('sheets:flush-done',finish);
  w.webContents.send('sheets:flush-request',{requestId});
 });
 checkpoint('full-stage margin ink persists and exports');
 await flushDrawing();const marginBefore=(await strokes()).length;
 // Native capture is already live: raw DOM pen probes would correctly be swallowed by its duplicate-input gate.
 const marginPoints=await child.webContents.executeJavaScript(`(()=>{const r=document.querySelector('[data-tablet=surface]').getBoundingClientRect();return [{x:.04,y:.005},{x:.08,y:.01},{x:.12,y:.015}].map(p=>({x:(r.left+r.width*p.x)/innerWidth,y:1-(r.top+r.height*p.y)/innerHeight}))})()`);
 w.webContents.send('pad:pen-samples',marginPoints.map((point,index)=>sample(point,index<2,hoverTime++)));
 await flushDrawing();const marginSheet=(await sheets())[0],marginInk=marginSheet.strokes.at(-1);
 if(marginSheet.strokes.length!==marginBefore+1||!marginInk?.points.some(point=>point.x<0||point.y<0||point.x>1||point.y>1)||!marginSheet.extent)throw Error('New tablet margins did not persist real editable ink: '+JSON.stringify({marginBefore,count:marginSheet.strokes.length,aspect:marginSheet.aspect,extent:marginSheet.extent,marginPoints,marginInk}));
 const marginExport=await w.webContents.executeJavaScript(`(()=>{window.__marginDrawing=null;window.addEventListener('tablet-insert',event=>{window.__marginDrawing=event.detail;event.stopImmediatePropagation()},{capture:true,once:true});document.querySelector('.pad-placeholder [data-capture=ink]').click();const detail=window.__marginDrawing;if(!detail)return null;const viewBox=atob(detail.data).match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);return {aspect:detail.sheet.aspect,svgAspect:viewBox[2]/viewBox[3],viewBox,point:detail.sheet.strokes.at(-1).points[0]}})()`);
 if(!marginExport)throw Error('The writing in the sheet margin was omitted from the export');
 const {viewBox,point}=marginExport,source=marginInk.points[0],sheetHeight=1000/marginSheet.aspect;
 const recovered={x:(viewBox[0]+point.x*viewBox[2])/1000,y:(viewBox[1]+point.y*viewBox[3])/sheetHeight};
 if(Math.abs(marginExport.aspect-marginExport.svgAspect)>1e-8||Math.abs(recovered.x-source.x)>1e-8||Math.abs(recovered.y-source.y)>1e-8)throw Error('The writing export or editable sidecar displaced margin ink: '+JSON.stringify({marginExport,recovered,source}));
 const clearSheet=async()=>{await mouseClick('[data-bar=pane-menu]');await w.webContents.executeJavaScript(`document.querySelector('.float-menu [data-bar=clear]').click();void 0`);await wait(60);};
 await clearSheet();await mouseClick('[data-bar=pen]');
 await mouseDrag(await mirrorPoint('[data-tablet=surface]',.2,.3),await mirrorPoint('[data-tablet=surface]',.3,.4));
 const firstMouseInk=await shownStrokes();if(firstMouseInk.length!==1||firstMouseInk[0].points.length<2||Math.abs(firstMouseInk[0].points[0].x-.2)>.01||Math.abs(firstMouseInk[0].points[0].y-.3)>.01)throw Error('Real mouse drawing in the sidebar mirror did not reach the pad at the same position');
 await mouseDrag(await mirrorPoint('[data-tablet=surface]',.1,.2),await mirrorPoint('[data-tablet=surface]',.4,.5),'right');
 // A right drag selects ink exactly as the pen's selection button does: an outline and one bar of actions, without colour or width.
 let selected=false;for(let i=0;i<30&&!selected;i++){selected=await child.webContents.executeJavaScript(`!!document.querySelector('[data-ink-selection=outline]')&&!!document.querySelector('[data-ink-selection=actions] [data-ink-action=delete]')`);if(!selected)await wait(50);}
 if(!selected)throw Error('Right mouse drag in the sidebar did not select drawing content');
 if((await strokes()).length!==1||!await child.webContents.executeJavaScript(`document.querySelector('[data-bar=pen]').getAttribute('aria-pressed')==='true'`))throw Error('Right mouse selection drew a stroke or changed the active Pen tool');
 await mouseDrag(await mirrorPoint('[data-tablet=surface]',.25,.35),await mirrorPoint('[data-tablet=surface]',.4,.35),'right');await flushDrawing();
 const movedMouseInk=await shownStrokes();if(Math.abs(movedMouseInk[0].points[0].x-.35)>.015||Math.abs(movedMouseInk[0].points[0].y-.3)>.015)throw Error('Dragging a sidebar selection did not move its ink');
 const drawingMenu=()=>w.webContents.executeJavaScript(`[...document.querySelectorAll('.float-menu')].map(menu=>menu.getAttribute('aria-label')+': '+menu.textContent.trim()).join()`);
 if(await drawingMenu())throw Error('A right drag opened a menu over the ink it moves: '+await drawingMenu());
 const inPlace=await mirrorPoint('[data-tablet=surface]',.6,.8);await mouseDrag(inPlace,inPlace,'right');
 const openMenus=[await drawingMenu(),await child.webContents.executeJavaScript(`[...document.querySelectorAll('.float-menu')].map(menu=>menu.textContent.trim()).join()`)].join('');
 if(!openMenus.includes('Paste'))throw Error('A right click on the sidebar mirror no longer opens its menu: '+openMenus);
 for(const view of [w,child])await view.webContents.executeJavaScript(`document.querySelector('.float-menu')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`);
 if(await drawingMenu())throw Error('The drawing menu did not close');
 await mouseDrag(await mirrorPoint('[data-tablet=surface]',.1,.2),await mirrorPoint('[data-tablet=surface]',.6,.5),'right');
 const bar=await w.webContents.executeJavaScript(`[...document.querySelectorAll('[data-ink-selection=actions] button,[data-ink-selection=actions] input')].map(item=>item.dataset.boxAction||item.dataset.inkAction||item.type)`);
 if(bar.join()!=='ink,picture,copy,duplicate,delete,clear')throw Error('The sidebar did not offer the actions of the selected ink: '+bar.join());
 const inkBeforeErase=await child.webContents.executeJavaScript(`document.querySelector('[data-tablet="surface"] canvas.ink').toDataURL()`);
 await mouseClick('[data-bar=eraser]');await mouseDrag(await mirrorPoint('[data-tablet=surface]',.4,.35),await mirrorPoint('[data-tablet=surface]',.55,.5));
 if((await strokes()).length)throw Error('The sidebar mouse could not erase the selected drawing');
 const undoEnabled=await w.webContents.executeJavaScript(`!document.querySelector('.pad-placeholder [data-tablet="undo"]').disabled`);if(!undoEnabled)throw Error('The mirrored Undo control was disabled after erasing ink');
 await mouseClick('[data-tablet=undo]');let restoredInk=false;for(let i=0;i<30;i++){restoredInk=await child.webContents.executeJavaScript(`document.querySelector('[data-tablet="surface"] canvas.ink').toDataURL()===${JSON.stringify(inkBeforeErase)}`);if(restoredInk)break;await wait(50);}if(!restoredInk)throw Error('The mirrored Undo handler did not restore the original ink canvas');
 let undoSaved=false;for(let i=0;i<30;i++){undoSaved=(await strokes()).length===1;if(undoSaved)break;await wait(100);}if(!undoSaved)throw Error('The mirrored Undo restored the canvas but did not persist its stroke');
 checkpoint('physical buttons through startup IPC and delayed HID contact');
 await mouseClick('[data-bar=pen]');
 w.webContents.send('pad:pen-status',{state:'raw-capture-blocked',reason:'The driver keeps coordinates; the physical button feed stays available.'});await wait(60);
 const physicalState=patch=>({present:true,range:true,tip:false,lower:false,upper:false,...patch});
 const physicalButtons=async patch=>{w.webContents.send('pen:buttons-push',physicalState(patch));await wait(40)};
 const physicalPoint=(await shownStrokes())[0].points[0],physicalInk=JSON.stringify((await strokes()));
 await child.webContents.executeJavaScript(`window.__physicalDowns=0;window.__physicalDownListener=event=>{if(event.pointerId===9091)window.__physicalDowns++};document.querySelector('[data-tablet=surface]').addEventListener('pointerdown',window.__physicalDownListener);void 0`);
 const physicalPointer=async(type,point,{button=0,buttons=0,pressure=0,pointerType='pen'}={})=>{await child.webContents.executeJavaScript(`(()=>{const surface=document.querySelector('[data-tablet=surface]'),r=surface.getBoundingClientRect();surface.dispatchEvent(new PointerEvent(${JSON.stringify(type)},{pointerType:${JSON.stringify(pointerType)},pointerId:9091,isPrimary:true,button:${button},buttons:${buttons},pressure:${pressure},clientX:r.left+r.width*${point.x},clientY:r.top+r.height*${point.y},bubbles:true,cancelable:true}))})()`);await wait(30)};
 const savedStrokeCount=async(count,label)=>{for(let n=0;n<40;n++){if((await strokes()).length===count)return;await wait(50)}throw Error(label)};
 const airDouble=async side=>{for(let n=0;n<2;n++){await physicalButtons({[side]:true});await physicalButtons({});}};
 // DOM contact can arrive before the HID tip report; both inputs keep the physical button slot.
 await physicalButtons({lower:true});await physicalPointer('pointerdown',physicalPoint,{buttons:3,pressure:.7});
 await physicalButtons({lower:true,tip:true});await physicalPointer('pointerdown',physicalPoint,{button:2,buttons:3,pressure:.7});
 await physicalPointer('pointermove',physicalPoint,{button:-1,buttons:3,pressure:.7});await physicalButtons({lower:true});await physicalPointer('pointerup',physicalPoint);await physicalButtons({});
 await savedStrokeCount(0,'Near physical button did not erase through the real startup IPC subscription before HID tip caught up');
 if(await child.webContents.executeJavaScript('window.__physicalDowns')!==1)throw Error('The delayed HID report started a duplicate near-button gesture');
 await airDouble('lower');await savedStrokeCount(1,'Near physical button double tap did not Undo through the real IPC feed');
 if(JSON.stringify((await strokes()))!==physicalInk)throw Error('Physical Undo did not restore every drawing point');
 await physicalButtons({upper:true});await physicalButtons({});
 await physicalButtons({range:false});await physicalButtons({});
 await physicalButtons({upper:true});await physicalButtons({});
 await savedStrokeCount(0,'Far physical button double tap across a brief hover gap did not Redo through the real IPC feed');
 await airDouble('lower');await savedStrokeCount(1,'Near physical button could not Undo again after Redo');
 await physicalButtons({upper:true});await physicalPointer('pointerdown',{x:.05,y:.05},{buttons:5,pressure:.7});
 await physicalButtons({upper:true,tip:true});await physicalPointer('pointerdown',{x:.05,y:.05},{button:1,buttons:5,pressure:.7});
 await physicalPointer('pointermove',{x:.9,y:.9},{button:-1,buttons:5,pressure:.7});await physicalButtons({upper:true});await physicalPointer('pointerup',{x:.9,y:.9});await physicalButtons({});
 if(!await child.webContents.executeJavaScript(`!!document.querySelector('[data-ink-selection="outline"]')`)||JSON.stringify((await strokes()))!==physicalInk)throw Error('Far physical button did not select through the IPC feed without changing ink');
 if(await child.webContents.executeJavaScript('window.__physicalDowns')!==2)throw Error('The delayed HID report started a duplicate far-button gesture');
 if(!await child.webContents.executeJavaScript(`document.querySelector('[data-bar=pen]').getAttribute('aria-pressed')==='true'`))throw Error('A physical button hold changed the active Pen tool');
 await child.webContents.executeJavaScript(`document.querySelector('[data-tablet=surface]').removeEventListener('pointerdown',window.__physicalDownListener);window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`);
 await physicalButtons({lower:true,tip:true});
 await physicalPointer('pointerdown',physicalPoint,{pointerType:'mouse',button:2,buttons:2});
 await physicalPointer('pointermove',physicalPoint,{pointerType:'mouse',button:-1,buttons:2});
 await physicalButtons({lower:true});
 await physicalPointer('pointerup',physicalPoint,{pointerType:'mouse',button:2});
 await physicalButtons({});
 await savedStrokeCount(0,'Mouse-form Wacom contact ignored the physical Erase button');
 await airDouble('lower');await savedStrokeCount(1,'Physical Undo did not restore ink after the driver fallback gesture');
	checkpoint('ordinary drawing and held-button gestures from passive HID coordinates');
	const contactPoint=async(x,y,buttons,start=false,pressure=.7)=>{
		const client=await child.webContents.executeJavaScript(`(()=>{const r=document.querySelector('[data-tablet="surface"]').getBoundingClientRect();return {clientX:r.left+r.width*${x},clientY:r.top+r.height*${y}};})()`);
		w.webContents.send('pen:contact-point',{...client,pad:true,start,buttons,pressure,tiltX:0,tiltY:0});await wait(30);
	};
	// Plain writing is the driver's: what the display reports of it places nothing, neither alone nor beside the driver's own stroke.
	await physicalButtons({tip:true,contactPosition:true});
	await contactPoint(.7,.25,1,true,.25);await contactPoint(.8,.35,1,false,.75);
	await physicalButtons({contactPosition:true});await flushDrawing();
	if((await strokes()).length!==1)throw Error('The display drew plain writing that belongs to the driver');
	await physicalButtons({tip:true,contactPosition:true});
	await contactPoint(.7,.25,1,true,.25);
	await physicalPointer('pointerdown',{x:.7,y:.25},{buttons:1,pressure:.25});
	await contactPoint(.8,.35,1,false,.75);
	await physicalPointer('pointermove',{x:.8,y:.35},{button:-1,buttons:1,pressure:.75});
	await physicalButtons({contactPosition:true});
	await physicalPointer('pointerup',{x:.8,y:.35});
	await savedStrokeCount(2,'A bare tip did not create exactly one stroke');
	const added=(await strokes()).at(-1);
	if(added.pressures?.[0]!==.25||!added.pressures.includes(.75))throw Error('Plain writing lost the pen pressure');
	await physicalButtons({lower:true,tip:true,contactPosition:true});
	await contactPoint(.7,.25,3,true);
	await physicalButtons({contactPosition:true});
	await savedStrokeCount(1,'The lower button did not erase the contacted stroke through HID alone');
	if(JSON.stringify((await strokes()))!==physicalInk)throw Error('The lower button erased unrelated ink');
	await physicalButtons({upper:true,tip:true,contactPosition:true});
	await contactPoint(physicalPoint.x,physicalPoint.y,5,true);
	await physicalButtons({contactPosition:true});
	if(!await child.webContents.executeJavaScript(`!!document.querySelector('[data-ink-action="delete"]')`))throw Error('The upper button did not pick a stroke on tip tap');
	await child.webContents.executeJavaScript(`document.querySelector('[data-tablet="surface"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`);
	await physicalButtons({upper:true,tip:true,contactPosition:true});
	await contactPoint(.05,.05,5,true);await contactPoint(.9,.9,5);
	if(!await child.webContents.executeJavaScript(`!!document.querySelector('[data-ink-selection="marquee"]')`))throw Error('No selection rectangle was drawn from the tablet coordinates');
	await physicalButtons({contactPosition:true});
	if(!await child.webContents.executeJavaScript(`!!document.querySelector('[data-ink-selection="outline"]')`)||JSON.stringify((await strokes()))!==physicalInk)throw Error('The upper-button drag did not finish as an ink selection');
	await child.webContents.executeJavaScript(`document.querySelector('[data-tablet="surface"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`);
 await physicalButtons({range:false});await wait(350);
 checkpoint('rotated page controls and pen/mouse coordinates');
 const openOrientation=async()=>{
  if(await w.webContents.executeJavaScript(`!!document.querySelector('.float-menu.sub [data-bar=orientation-0]')`))return;
  if(!await w.webContents.executeJavaScript(`!!document.querySelector('.float-menu [data-bar=pane-orientation]')`)){
   await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder [data-bar=pane-menu]').click();void 0`);await wait(60);
  }
  await w.webContents.executeJavaScript(`document.querySelector('.float-menu [data-bar=pane-orientation]').click();void 0`);await wait(60);
 };
 const chooseOrientation=async value=>{await openOrientation();await w.webContents.executeJavaScript(`document.querySelector('.float-menu.sub [data-bar="orientation-${value}"]').click();void 0`);await wait(120)};
 const rotateBars=async value=>{await openOrientation();const checked=await w.webContents.executeJavaScript(`document.querySelector('.float-menu.sub [data-bar="orientation-rotate-bars"]').getAttribute('aria-checked')==='true'`);if(checked!==value){await w.webContents.executeJavaScript(`document.querySelector('.float-menu.sub [data-bar="orientation-rotate-bars"]').click();void 0`);await wait(80);}await openOrientation();};
 if(await w.webContents.executeJavaScript(`localStorage.getItem('notemind.padChromeOrientation')==='true'`))throw Error('Menu-bar rotation should start disabled');
 await chooseOrientation(1);await rotateBars(true);
 if(await child.webContents.executeJavaScript(`document.getElementById('notemind-pad-root').dataset.padTurns`)!=='0')throw Error('Portrait bars were rotated twice on an OS-rotated portrait display');
 if(!await child.webContents.executeJavaScript(`(()=>{const surface=document.querySelector('[data-tablet="surface"]');return Math.abs(surface.clientWidth-surface.parentElement.clientWidth)<1&&Math.abs(surface.clientHeight-surface.parentElement.clientHeight)<1})()`))throw Error('The portrait paper did not fill both tablet-stage dimensions');
 await w.webContents.executeJavaScript(`window.__orientationFrameBefore=document.querySelector('.pad-mirror img').src;void 0`);await chooseOrientation(0);
 const rotated=await child.webContents.executeJavaScript(`(()=>{const root=document.getElementById('notemind-pad-root'),surface=document.querySelector('[data-tablet="surface"]');return {turns:root.dataset.padTurns,width:root.clientWidth,height:root.clientHeight,displayWidth:innerWidth,displayHeight:innerHeight,aspect:surface.clientWidth/surface.clientHeight,stageAspect:surface.parentElement.clientWidth/surface.parentElement.clientHeight}})()`);
 if(rotated.turns!=='3'||Math.abs(rotated.width-rotated.displayHeight)>1||Math.abs(rotated.height-rotated.displayWidth)>1||Math.abs(rotated.aspect-rotated.stageAspect)>.005)throw Error('Rotating bars did not fill the logical tablet stage: '+JSON.stringify(rotated));
 const rotatedMain=await w.webContents.executeJavaScript(`(()=>{const root=document.querySelector('.pad-placeholder'),button=root.querySelector('[data-bar="pane-menu"]').getBoundingClientRect(),header=root.querySelector('[data-pane-slot="header"]').getBoundingClientRect(),v=document.querySelector('.pad-mirror-viewport');return {button:button.height,header:header.height,turns:JSON.parse(v.dataset.padViewport).turns}})()`);
 if(Math.abs(rotatedMain.button-28)>.5||rotatedMain.header!==0||rotatedMain.turns!==3)throw Error('Rotating the physical menu bars also scaled or turned the main controls');
 await settledMirror(3);await snapshot('pad-main-rotated-page',w.webContents);await snapshot('pad-rotated-menu-bars',child.webContents);
 const savedRotation=await w.webContents.executeJavaScript(`(async()=>({local:localStorage.getItem('notemind.padChromeOrientation'),profile:await window.notemind.preferenceGet('padChromeOrientation')}))()`);if(savedRotation.local!=='true'||savedRotation.profile!==true)throw Error('The menu-bar rotation checkbox was not persisted');
 await clearSheet();await mouseClick('[data-bar=pen]');
 const rotatedNative=await child.webContents.executeJavaScript(`(()=>{const r=document.querySelector('[data-tablet="surface"]').getBoundingClientRect();return [{x:.2,y:.3},{x:.3,y:.4}].map(p=>({x:(r.left+r.width*p.y)/innerWidth,y:1-(r.top+r.height*(1-p.x))/innerHeight}))})()`);
 w.webContents.send('pad:pen-samples',[sample(rotatedNative[0],true,hoverTime++),sample(rotatedNative[1],true,hoverTime++),sample(rotatedNative[1],false,hoverTime++)]);await wait(650);
 const nativeInk=await shownStrokes();if(nativeInk.length!==1||Math.abs(nativeInk[0].points[0].x-.2)>.015||Math.abs(nativeInk[0].points[0].y-.3)>.015)throw Error('Native pen coordinates did not follow the rotated page');
 await mouseDrag(await mirrorPoint('[data-tablet=surface]',.6,.3),await mirrorPoint('[data-tablet=surface]',.7,.4));
 const rotatedMouseInk=await shownStrokes();if(rotatedMouseInk.length!==2||Math.abs(rotatedMouseInk[1].points[0].x-.6)>.015||Math.abs(rotatedMouseInk[1].points[0].y-.3)>.015)throw Error('The upright sidebar mouse did not map into the rotated page');
 await rotateBars(false);await wait(100);
 w.webContents.send('pad:pen-status',{state:'needs-input-monitoring',reason:'Enable Input Monitoring'});await wait(100);if(await w.webContents.executeJavaScript(`!!document.querySelector('.pad-status')||document.querySelector('.pad-placeholder').textContent.includes('Enable Input Monitoring')||[...document.querySelectorAll('.pad-placeholder button')].some(button=>/Open System Settings|Retry pen input/.test(button.textContent))`))throw Error('Pen permission details or actions appeared in the drawing pane');

 await rotateBars(true);await w.webContents.executeJavaScript('window.notemind.pad.set(true)');const inkBeforeClose=JSON.stringify((await strokes()));expectedTabletClose=true;
 checkpoint('tablet close and remembered settings');
 await child.webContents.executeJavaScript(`(()=>{const button=document.querySelector('button[aria-label="Close tablet window"]');if(!button)throw Error('The tablet close button is missing');button.click()})();void 0`);for(let i=0;i<30;i++){await wait(100);if(!await w.webContents.executeJavaScript(`!!document.querySelector('.pad-placeholder')`))break;}
 if(JSON.parse(fs.readFileSync(path.join(root,'pad.json'),'utf8')).enabled!==true)throw Error('Closing the tablet changed its remembered drawing location');
 if(!child.isDestroyed()||JSON.stringify((await strokes()))!==inkBeforeClose||await w.webContents.executeJavaScript(`document.getElementById('pane').hidden`))throw Error('Closing the tablet hid the capture pane or changed its drawing instead of only closing the tablet window');
 expectedTabletClose=false;
 if(!await w.webContents.executeJavaScript(`!!document.querySelector('#tablet-root .tablet-pane')`))throw Error('Drawing did not return to the main window');
 const openDrawingOptions=async()=>{
  for(let i=0;i<30;i++){
   if(await w.webContents.executeJavaScript(`(()=>{if(document.querySelector('.float-menu [data-bar=pane-wacom]'))return true;const menu=document.querySelector('.sheet-tabs [data-bar=pane-menu]');if(menu&&menu.getAttribute('aria-expanded')!=='true')menu.click();return false})()`))return;
   await wait(100);
  }
  throw Error('Drawing options did not open with Use Wacom Screen');
 };
 const toggleWacom=async()=>{await openDrawingOptions();await w.webContents.executeJavaScript(`document.querySelector('.float-menu [data-bar=pane-wacom]').click();void 0`);};
 await openDrawingOptions();
 const toggle=await w.webContents.executeJavaScript(`document.querySelector('.float-menu [data-bar=pane-wacom]')?.getAttribute('aria-checked')==='false'`);
 if(!toggle)throw Error('Drawing options did not offer Use Wacom Screen');
 await w.webContents.executeJavaScript(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`);
 await wait(650);const inkBefore=JSON.stringify((await sheets())[0].strokes);
 await toggleWacom();for(let i=0;i<30;i++){await wait(100);if(await w.webContents.executeJavaScript(`!!document.querySelector('.pad-placeholder')`))break;}
 if(!await w.webContents.executeJavaScript(`!!document.querySelector('.pad-placeholder')`))throw Error('Use Wacom Screen did not return drawing to the Wacom screen');
 if(JSON.stringify((await sheets())[0].strokes)!==inkBefore)throw Error('Switching drawing location changed the ink');
 let display=electron.BrowserWindow.getAllWindows().find(x=>x!==w);display.webContents.setBackgroundThrottling(false);watchTablet(display);
 if(await display.webContents.executeJavaScript(`document.getElementById('notemind-pad-root').dataset.padTurns`)!=='3')throw Error('The remembered menu-bar rotation was lost when the tablet window reopened');
 await openOrientation();if(!await w.webContents.executeJavaScript(`document.querySelector('.float-menu.sub [data-bar="orientation-rotate-bars"]').getAttribute('aria-checked')==='true'`))throw Error('The reopened tablet did not retain its checked menu-bar option');await openOrientation();await rotateBars(false);await wait(100);
 expectedTabletClose=true;await toggleWacom();for(let i=0;i<30;i++){await wait(100);if(!await w.webContents.executeJavaScript(`!!document.querySelector('.pad-placeholder')`))break;}
 if(JSON.parse(fs.readFileSync(path.join(root,'pad.json'),'utf8')).enabled!==false)throw Error('The drawing-location toggle did not remember the window location');
 if(!display.isDestroyed()||!await w.webContents.executeJavaScript(`!!document.querySelector('#tablet-root [data-tablet="surface"]')`))throw Error('The drawing-location toggle did not return the same page to the main window');
 expectedTabletClose=false;
 await toggleWacom();for(let i=0;i<30;i++){await wait(100);if(await w.webContents.executeJavaScript(`!!document.querySelector('.pad-placeholder')`))break;}
 display=electron.BrowserWindow.getAllWindows().find(x=>x!==w);if(!display)throw Error('The drawing-location toggle did not recreate the tablet window');display.webContents.setBackgroundThrottling(false);watchTablet(display);if(JSON.stringify((await strokes()))!==inkBefore)throw Error('The drawing-location off/on cycle changed existing ink');
 for(const aspect of [1/3,3,.125,8,.1,10]){
  stage='imported aspect '+aspect;
  const raw=aspect===1/3||aspect===3;
  const url='data:image/svg+xml;base64,'+Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${900*aspect}" height="900"><rect width="100%" height="100%" fill="white"/></svg>`).toString('base64');
  const detail=raw?{url}:{sheet:{name:'Restored drawing',aspect,strokes:aspect===10?[{colorHex:'#2D7DD2',width:3,points:[{x:.2,y:.3},{x:.5,y:.6}],pressures:[.25,.75]}]:[],backdrop:null},target:{tabId:'fixture',assetName:'fixture.svg'}};
  await w.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('tablet-edit-image',{detail:${JSON.stringify(detail)}}));void 0`);await wait(300);
  const fit=await display.webContents.executeJavaScript(`(()=>{const r=document.querySelector('[data-tablet=surface]').getBoundingClientRect(),stage=document.querySelector('.tablet-stage').getBoundingClientRect();return {aspect:r.width/r.height,width:r.width,height:r.height,availableWidth:stage.width,availableHeight:stage.height,inside:r.left>=stage.left-.5&&r.top>=stage.top-.5&&r.right<=stage.right+.5&&r.bottom<=stage.bottom+.5,onScreen:r.left>=-.5&&r.top>=-.5&&r.right<=innerWidth+.5&&r.bottom<=innerHeight+.5}})()`);
  if(!fit.inside||!fit.onScreen||Math.abs(fit.width-fit.availableWidth)>1||Math.abs(fit.height-fit.availableHeight)>1)throw Error('The edited picture paper did not fill both available display dimensions: '+JSON.stringify(fit));
 }
 await w.webContents.executeJavaScript(`window.__keyErrors=[];window.addEventListener('error',e=>window.__keyErrors.push(e.message));void 0`);
 await display.webContents.executeJavaScript(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}));void 0`);
 if((await w.webContents.executeJavaScript('window.__keyErrors')).length)throw Error('A drawing key forwarded from the display threw');
 const pdf=path.join(root,'sidebar-reference.pdf'),io=require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve(__dirname,'../src'),'document','document-io.cjs'));
 checkpoint('shared document and local Find focus');
 await io.exportFile({text:'# Shared page\n\nFind this sentence from either pane.',assets:{}},pdf);
 await w.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('notemind-preview',{detail:{path:${JSON.stringify(pdf)},name:'Shared page.pdf'}}));void 0`);
 let docReady=false;for(let i=0;i<40;i++){docReady=await w.webContents.executeJavaScript(`!!document.querySelector('.pad-placeholder [data-camera-head="document"] [aria-label="PDF actions"]')`)&&await display.webContents.executeJavaScript(`!!document.querySelector('.document-workspace:not([hidden]) canvas')`);if(docReady)break;await wait(100);}if(!docReady)throw Error('Document controls did not appear in the live sidebar');
 await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder [aria-label="PDF actions"]').click();void 0`);await wait(60);
 if(await display.webContents.executeJavaScript(`!!document.querySelector('.float-menu')`))throw Error('The sidebar document View menu leaked into the pad');
 await w.webContents.executeJavaScript(`document.querySelector('.float-menu [data-menu-label="Find in PDF…"]').click();void 0`);await wait(80);
 const findFocus=await w.webContents.executeJavaScript(`(()=>{const input=document.querySelector('.pad-placeholder [data-doc-find="input"]');return {present:!!input,focused:document.activeElement===input,height:input?.closest('.doc-find')?.getBoundingClientRect().height}})()`);
 if(!findFocus.present||!findFocus.focused||Math.abs(findFocus.height-36)>.5)throw Error('Find did not focus its normal-size input in the triggering sidebar: '+JSON.stringify(findFocus));
 if(await display.webContents.executeJavaScript(`document.activeElement===document.querySelector('[data-doc-find="input"]')`))throw Error('The duplicate pad Find input took focus away from the sidebar');
 await w.webContents.executeJavaScript(`document.querySelector('.pad-placeholder [data-doc-find="close"]').click();void 0`);await wait(60);
 if(await display.webContents.executeJavaScript(`!!document.querySelector('[data-doc-find="input"]')`))throw Error('Closing sidebar Find did not synchronize the pad');
 checkpoint('reloaded imported page shape and ink');
 let savedImports=null;for(let i=0;i<30;i++){const imported=(await sheets()).slice(1);if(imported.length===6&&imported.every(sheet=>sheet.fixedAspect===true)&&imported.at(-1).aspect===10&&imported.at(-1).strokes.length===1){savedImports=imported.map(({aspect,strokes,fixedAspect})=>({aspect,strokes,fixedAspect}));break;}await wait(100);}if(!savedImports)throw Error('Imported page shapes were not marked fixed and persisted before reload');
 expectedTabletClose=true;await w.webContents.executeJavaScript(`window.notemind.pad.set(false)`);for(let i=0;i<30&&!display.isDestroyed();i++)await wait(100);if(!display.isDestroyed())throw Error('The tablet window did not close before renderer reload');
 // Model a written sheet saved before imported page shapes were explicitly marked fixed.
 const legacySheets=await sheets();if(legacySheets.at(-1).aspect!==10||legacySheets.at(-1).strokes.length!==1)throw Error('The legacy reload fixture lost its imported page or pressure stroke');delete legacySheets.at(-1).fixedAspect;await w.webContents.executeJavaScript('window.notemind.saveSheets('+JSON.stringify(legacySheets)+')');
 if((await sheets()).at(-1).fixedAspect!==undefined)throw Error('The legacy reload fixture still had an explicit page shape flag');
 const reloaded=new Promise(resolve=>w.webContents.once('did-finish-load',resolve));w.webContents.reload();await reloaded;
 let restoredMain=false;for(let i=0;i<60;i++){restoredMain=await w.webContents.executeJavaScript(`(()=>{const surface=document.querySelector('#tablet-root [data-tablet="surface"]');return !!surface&&Math.abs(surface.clientWidth-surface.parentElement.clientWidth)<1&&Math.abs(surface.clientHeight-surface.parentElement.clientHeight)<1})()`);if(restoredMain)break;await wait(100);}if(!restoredMain)throw Error('Renderer reload did not fill the main drawing stage');
 await w.webContents.executeJavaScript(`window.notemind.pad.set(true)`);let reopened=null,reopenedReady=false;for(let i=0;i<60;i++){reopened=electron.BrowserWindow.getAllWindows().find(window=>window!==w&&!window.isDestroyed()&&window.webContents.getURL()==='about:blank');if(reopened)reopened.webContents.setBackgroundThrottling(false);reopenedReady=!!reopened&&await reopened.webContents.executeJavaScript(`(()=>{const surface=document.querySelector('[data-tablet="surface"]');return !!surface&&Math.abs(surface.clientWidth-surface.parentElement.clientWidth)<1&&Math.abs(surface.clientHeight-surface.parentElement.clientHeight)<1})()`).catch(()=>false);if(reopenedReady&&await w.webContents.executeJavaScript(`!!document.querySelector('.pad-placeholder [data-camera-head="tablet"]')`))break;await wait(100);}if(!reopenedReady||!reopened)throw Error('Reopening the tablet did not fill both tablet-stage dimensions');
 expectedTabletClose=false;watchTablet(reopened);await wait(700);
 const restoredImports=(await sheets()).slice(1).map(({aspect,strokes,fixedAspect})=>({aspect,strokes,fixedAspect}));if(JSON.stringify(restoredImports)!==JSON.stringify(savedImports))throw Error('Reloading reshaped imported pages, lost the legacy fixed-aspect migration, or changed editable stroke data');
 if(!await w.webContents.executeJavaScript(`localStorage.getItem('notemind.inputSource')==='tablet'`)||await reopened.webContents.executeJavaScript(`!!document.querySelector('.document-workspace:not([hidden])')`))throw Error('The reloaded capture pane did not return to its saved tablet source');
 console.log('Pen display: fixed-size live sidebar bars and local menus share the same page; mouse editing survives pen hover; display switching, picture fitting, document Find and imported-page reload pass');expectedTabletClose=true;w.destroy();electron.app.exit(0);
 }catch(e){console.error(e);expectedTabletClose=true;w.destroy();electron.app.exit(1);}});});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve(__dirname,'../src'),'main','main.cjs'));setTimeout(()=>{console.error('Pad test watchdog: '+(Date.now()-startedAt)+'ms at '+stage);electron.app.exit(1)},90000).unref();
