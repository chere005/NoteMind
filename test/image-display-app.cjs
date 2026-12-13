// Hidden app check of the picture display worker (src/renderer/image-display-worker.js) in Chromium: it starts under the note
// window's Content Security Policy from a file page, a display copy keeps a Display P3 picture's colours (JPEG and WebP copies)
// and an sRGB picture's, and an EXIF-rotated photo is turned once. Writes test-results/image-display-app.json.
// Run: node_modules/.bin/electron test/hidden-runner.cjs image-display-app
const {app,BrowserWindow,nativeImage}=require('electron'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const sourceRoot=process.env.NOTEMIND_TEST_APP||path.resolve(__dirname,'../src'),results=path.resolve('test-results'),report=path.join(results,'image-display-app.json');
const page=path.join(results,'image-display-app-'+Date.now()+'.html');
// A 400x200 JPEG, top half red and bottom half blue, marked EXIF orientation 6 (turn 90 degrees clockwise to show).
function rotatedJpeg(){
 const width=400,height=200,bgra=Buffer.alloc(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const at=(y*width+x)*4;if(y<height/2){bgra[at+2]=255;}else{bgra[at]=255;}bgra[at+3]=255;}
 const jpeg=nativeImage.createFromBitmap(bgra,{width,height}).toJPEG(95),exif=Buffer.alloc(32);
 exif.write('Exif',0);exif.write('II',6);exif.writeUInt16LE(42,8);exif.writeUInt32LE(8,10);exif.writeUInt16LE(1,14);exif.writeUInt16LE(274,16);exif.writeUInt16LE(3,18);exif.writeUInt32LE(1,20);exif.writeUInt16LE(6,24);
 return Buffer.concat([Buffer.from([255,216,255,225,0,34]),exif,jpeg.subarray(2)]);
}
app.whenReady().then(async()=>{
 if(process.platform==='darwin')app.dock?.hide();
 const result={ok:false,checks:{}};
 try{
  fs.mkdirSync(results,{recursive:true});
  const csp=/<meta http-equiv="Content-Security-Policy"[^>]*>/.exec(fs.readFileSync(path.join(sourceRoot,'renderer','index.html'),'utf8'))?.[0];
  if(!csp)throw Error('The note window has no Content Security Policy.');
  fs.writeFileSync(page,'<!doctype html><html><head><meta charset="utf-8">'+csp+'</head><body><script src="'+pathToFileURL(path.join(sourceRoot,'renderer','image-display.js')).href+'"></script></body></html>');
  const window=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true}});
  await window.loadFile(page);
  result.checks=await window.webContents.executeJavaScript(`(async()=>{
   const display=NoteMindPictureDisplay.create({workerURL:${JSON.stringify(pathToFileURL(path.join(sourceRoot,'renderer','image-display-worker.js')).href)}});
   const picture=async(space,type)=>{const canvas=new OffscreenCanvas(600,400),context=canvas.getContext('2d',{colorSpace:space});context.fillStyle=space==='display-p3'?'color(display-p3 1 0 0)':'rgb(255,0,0)';context.fillRect(0,0,300,400);context.fillStyle=space==='display-p3'?'color(display-p3 0 1 0)':'rgb(0,255,0)';context.fillRect(300,0,300,400);return canvas.convertToBlob({type,quality:.95});};
   const read=async(bytes,type,space,points)=>{const bitmap=await createImageBitmap(new Blob([bytes],{type})),canvas=new OffscreenCanvas(bitmap.width,bitmap.height),context=canvas.getContext('2d',{colorSpace:space});context.drawImage(bitmap,0,0);const size=[bitmap.width,bitmap.height];bitmap.close();return{size,pixels:points.map(([x,y])=>[...context.getImageData(x,y,1,1,{colorSpace:space}).data].slice(0,3))};};
   const copy=(blob,type,output,width,height)=>display.make(blob,{width,height,type,output});
   const checks={};
   for(const [space,type,output] of [['display-p3','image/jpeg','image/jpeg'],['display-p3','image/png','image/webp'],['srgb','image/jpeg','image/jpeg']]){
    const made=await copy(await picture(space,type),type,output,150,100);
    checks[space+' '+type]={type:made.type,...await read(made.bytes,made.type,space,[[30,50],[120,50]])};
   }
   const rotated=Uint8Array.from(atob(${JSON.stringify(rotatedJpeg().toString('base64'))}),c=>c.charCodeAt(0)),made=await copy(new Blob([rotated],{type:'image/jpeg'}),'image/jpeg','image/jpeg',100,200);
   checks.rotated={type:made.type,...await read(made.bytes,made.type,'srgb',[[25,100],[75,100]])};
   checks.stats=display.stats();display.dispose();
   return checks;})()`);
  const near=(seen,want)=>seen.every((value,index)=>Math.abs(value-want[index])<=16);
  const expect=(name,pixels,size)=>{const check=result.checks[name];if(!check||check.size.join('x')!==size||!pixels.every((want,index)=>near(check.pixels[index],want)))throw Error(name+': '+JSON.stringify(check));};
  expect('display-p3 image/jpeg',[[255,0,0],[0,255,0]],'150x100');
  expect('display-p3 image/png',[[255,0,0],[0,255,0]],'150x100');
  expect('srgb image/jpeg',[[255,0,0],[0,255,0]],'150x100');
  expect('rotated',[[0,0,255],[255,0,0]],'100x200');
  if(result.checks['display-p3 image/png'].type!=='image/webp')throw Error('A PNG picture\'s copy is not WebP: '+result.checks['display-p3 image/png'].type);
  result.ok=true;
 }catch(error){result.error=String(error?.stack||error);}
 try{fs.rmSync(page,{force:true});}catch{}
 fs.writeFileSync(report,JSON.stringify(result,null,1));
 app.exit(result.ok?0:1);
}).catch(error=>{console.error(error);app.exit(1);});
