'use strict';
// Picture facts (type, width, height) kept between sessions, by the archive entry's CRC-32 and size, so a note opened again lists
// its pictures without reading any of them (on a cloud drive each read is a network round trip). One small JSON file under
// userData; nothing is ever written to a note. A wrong entry would only reserve a wrong space until the picture loads, and the
// CRC-32 and size together identify a picture's bytes.
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');
const MAX_ENTRIES=50000,SAVE_DELAY_MS=2000;
function createPictureSizes(file){
 let map=null,timer=null,dirty=false,writing=null,again=false,flushes=0,parts=0;
 const load=()=>{if(map)return map;map=new Map();try{const data=JSON.parse(fs.readFileSync(file,'utf8'));if(data?.version===1&&Array.isArray(data.sizes))for(const row of data.sizes)if(Array.isArray(row)&&typeof row[0]==='string'&&Number.isSafeInteger(row[2])&&Number.isSafeInteger(row[3]))map.set(row[0],row);}catch{}return map;};
 const keyOf=(crc,size,name)=>(crc>>>0)+':'+size+':'+String(name).split('.').pop().toLowerCase();
 const body=()=>JSON.stringify({version:1,sizes:[...map.values()]});
 // The timed save is asynchronous and one at a time: a save due while another runs makes the running one go round again.
 // A synchronous flush that happens meanwhile wins: the older snapshot is dropped, never renamed over the newer file.
 function save(){
  timer=null;if(writing){again=true;return writing;}
  return writing=(async()=>{do{again=false;if(!dirty)break;dirty=false;const seen=flushes,temp=file+'.'+process.pid+'.'+(++parts)+'.part';
   try{await fsp.mkdir(path.dirname(file),{recursive:true});await fsp.writeFile(temp,body());if(seen===flushes)await fsp.rename(temp,file);else await fsp.rm(temp,{force:true});}catch{await fsp.rm(temp,{force:true}).catch(()=>{});}
  }while(again);})().finally(()=>{writing=null;});
 }
 // Synchronous write, for the will-quit path only.
 function flush(){if(timer){clearTimeout(timer);timer=null;}if(!dirty)return;dirty=false;flushes++;try{fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+'.'+process.pid+'.part';fs.writeFileSync(temp,body());fs.renameSync(temp,file);}catch{}}
 return{
  get(crc,size,name){const row=load().get(keyOf(crc,size,name));if(!row)return null;map.delete(row[0]);map.set(row[0],row);return{mime:row[1],binaryGraphics:!!row[4],width:row[2],height:row[3]};},
  set(crc,size,name,facts){if(!(facts?.width>0&&facts?.height>0)||require('../archive/nm-seal.cjs').anyKeys())return;const key=keyOf(crc,size,name),m=load();m.delete(key);m.set(key,[key,facts.mime||'',facts.width,facts.height,facts.binaryGraphics?1:0]);while(m.size>MAX_ENTRIES)m.delete(m.keys().next().value);dirty=true;if(!timer){timer=setTimeout(save,SAVE_DELAY_MS);timer.unref?.();}},
  flush,save,
 };
}
// The app's store (userData/picture-sizes.json), written at quit too; null where there is no Electron app (unit tests).
let sharedStore;
function shared(){
 if(sharedStore!==undefined)return sharedStore;
 try{const {app,BrowserWindow}=require('electron');if(!app?.getPath)return sharedStore=null;sharedStore=createPictureSizes(path.join(app.getPath('userData'),'picture-sizes.json'));app.once('will-quit',()=>sharedStore.flush());
  // Sizes learned after a note was shown go to its window at once (image-previews.js learnSizes): only sizes, matched there by
  // the lazy reference's hash, never bytes or names.
  require('../archive/lazy-assets.cjs').onLearnedSizes(list=>{for(const win of BrowserWindow.getAllWindows())if(!win.isDestroyed())win.webContents.send('picture-sizes',list);});}catch{sharedStore=null;}
 return sharedStore;
}
module.exports={createPictureSizes,shared};
