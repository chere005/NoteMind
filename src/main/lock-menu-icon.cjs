'use strict';
// The lock of shared/lock-glyph.js for native menus (File › Open Recent, Projects › Open Recent), which cannot draw SVG: the same
// 16-unit outline (a 9 by 6.5 body with 1.5 corners, a 2.5 shackle, 1.5 strokes, round caps) rasterised here at twice the size.
// On macOS it is a template image, so the menu colours it for light and dark. Windows and Linux draw it as it is, so there it is a
// middle grey that reads on a light or a dark menu. In a list that has one, every other entry gets a clear image of the same size,
// so the names line up.
const SIZE=16,SCALE=2,HALF=0.75,SAMPLES=4,GREY=0x80,LABEL='Password protected';

function segment(px,py,ax,ay,bx,by){
 const dx=bx-ax,dy=by-ay,t=Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/(dx*dx+dy*dy)));
 return Math.hypot(px-ax-t*dx,py-ay-t*dy);
}
// Distance from (x, y) to the centre line of the outline, in icon units.
function distance(x,y){
 const qx=Math.abs(x-8)-4.5+1.5,qy=Math.abs(y-10.5)-3.25+1.5;
 const body=Math.abs(Math.hypot(Math.max(qx,0),Math.max(qy,0))+Math.min(Math.max(qx,qy),0)-1.5);
 const arc=y<=5.5?Math.abs(Math.hypot(x-8,y-5.5)-2.5):Infinity;
 return Math.min(body,arc,segment(x,y,5.5,7.25,5.5,5.5),segment(x,y,10.5,5.5,10.5,7.25));
}
// One grey level with coverage as alpha, four bytes a pixel (the order does not matter when the three colours are equal).
function bitmap(scale=SCALE,shade=0){
 const side=SIZE*scale,pixels=Buffer.alloc(side*side*4);
 for(let row=0;row<side;row++)for(let column=0;column<side;column++){
  let inside=0;
  for(let i=0;i<SAMPLES;i++)for(let j=0;j<SAMPLES;j++)if(distance((column+(j+0.5)/SAMPLES)/scale,(row+(i+0.5)/SAMPLES)/scale)<=HALF)inside++;
  const at=(row*side+column)*4;
  if(inside)pixels.fill(shade,at,at+3);
  pixels[at+3]=Math.round(255*inside/(SAMPLES*SAMPLES));
 }
 return {width:side,height:side,pixels};
}
const made=new WeakMap();
function image(nativeImage,platform,blank){
 const key=platform+(blank?':blank':'');
 if(!made.has(nativeImage))made.set(nativeImage,new Map());
 const images=made.get(nativeImage);
 if(images.has(key))return images.get(key);
 const side=SIZE*SCALE,pixels=blank?Buffer.alloc(side*side*4):bitmap(SCALE,platform==='darwin'?0:GREY).pixels;
 const result=nativeImage.createFromBitmap(pixels,{width:side,height:side,scaleFactor:SCALE});
 if(platform==='darwin')result.setTemplateImage(true);
 images.set(key,result);
 return result;
}
const lockMenuIcon=(nativeImage,platform=process.platform)=>image(nativeImage,platform,false);
const blankMenuIcon=(nativeImage,platform=process.platform)=>image(nativeImage,platform,true);
// The Open Recent entries of one list: `sealed(file)` says which are protected. Each protected entry has the lock and the tooltip;
// when any has, the others have the clear image.
function recentIcons(files,sealed,nativeImage,platform=process.platform){
 const any=files.some(sealed);
 return files.map(file=>!any?{}:sealed(file)?{icon:lockMenuIcon(nativeImage,platform),toolTip:LABEL}:{icon:blankMenuIcon(nativeImage,platform)});
}
module.exports={lockMenuIcon,blankMenuIcon,recentIcons,bitmap,distance,LABEL,GREY};
