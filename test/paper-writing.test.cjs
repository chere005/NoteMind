const test=require('node:test'),assert=require('node:assert/strict'),esbuild=require('esbuild'),Module=require('node:module'),path=require('node:path');
const source=path.join(__dirname,'../src/tablet/renderer/paperWriting.ts'),output=esbuild.buildSync({entryPoints:[source],bundle:true,platform:'node',format:'cjs',write:false,logLevel:'silent'}).outputFiles[0].text;
const loaded=new Module(source,module);loaded.filename=source;loaded.paths=Module._nodeModulePaths(path.dirname(source));loaded._compile(output,source);const {paperWriting}=loaded.exports;

function page(){
 const width=180,height=120,pixels=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const at=(y*width+x)*4,base=229+Math.floor(x/60)+Math.floor(y/40);
  pixels[at]=Math.min(255,base+12);pixels[at+1]=Math.min(255,base+5);pixels[at+2]=base-10;pixels[at+3]=255;
 }
 const darken=(x,y,amount)=>{const at=(y*width+x)*4;for(let c=0;c<3;c++)pixels[at+c]=Math.max(0,pixels[at+c]-amount)};
 // Front-page strokes, including a lighter pencil stroke.
 for(let y=24;y<86;y++)for(let x=32;x<36;x++)darken(x,y,105);
 for(let y=24;y<86;y++)for(let x=55;x<58;x++)darken(x,y,43);
 // Faint mirror-side show-through and one isolated speck.
 for(let y=27;y<83;y++)for(let x=132;x<135;x++)darken(x,y,18);
 darken(96,17,210);
 return{width,height,pixels};
}

test('paper cleanup removes tinted paper and faint show-through while retaining front strokes',()=>{
 const sample=page(),cleaned=paperWriting(sample.pixels,sample.width,sample.height,'#1c1c1e'),pixels=cleaned.pixels;
 const alpha=(x,y)=>pixels[(y*sample.width+x)*4+3];
 assert.ok(cleaned.writingPixels>0);
 assert.ok(alpha(33,50)>220,'dark handwriting remains opaque');
 assert.ok(alpha(56,50)>0,'lighter pencil marks remain');
 assert.equal(alpha(133,50),0,'faint reverse-side writing is removed');
 assert.equal(alpha(96,17),0,'single-pixel noise is removed');
 assert.equal(alpha(10,10),0,'uneven paper colour becomes transparent');
 assert.deepEqual([...pixels.slice((50*sample.width+33)*4,(50*sample.width+33)*4+3)],[28,28,30]);
});

test('paper cleanup supports the light ink needed for dark tablet paper and rejects invalid data',()=>{
 const sample=page(),cleaned=paperWriting(sample.pixels,sample.width,sample.height,'#f2f2f7');
 assert.ok(cleaned.pixels.some((value,index)=>index%4===0&&value===242));
 assert.throws(()=>paperWriting(new Uint8ClampedArray(3),1,1,'#ffffff'),/Invalid/);
 assert.throws(()=>paperWriting(new Uint8ClampedArray(4),1,1,'white'),/Invalid/);
});

test('blank paper returns no writing so the worker can leave the original untouched',()=>{
 const width=80,height=60,pixels=new Uint8ClampedArray(width*height*4);
 for(let at=0;at<width*height;at++){pixels[at*4]=241;pixels[at*4+1]=232;pixels[at*4+2]=211;pixels[at*4+3]=255;}
 const result=paperWriting(pixels,width,height,'#1c1c1e');
 assert.equal(result.writingPixels,0);
 assert.equal(result.pixels.some((value,index)=>index%4===3&&value!==0),false);
});

test('background cleanup is monotonic and keeps the established Tablet midpoint',()=>{
 const {pixels,width,height}=page(),run=backgroundCleanup=>paperWriting(pixels,width,height,'#1c1c1e',{backgroundCleanup});
 const low=run(0),middle=run(50),high=run(100),alpha=({pixels},x,y)=>pixels[(y*width+x)*4+3];
 assert.ok(low.writingPixels>middle.writingPixels&&middle.writingPixels>high.writingPixels);
 assert.ok(alpha(low,133,50)>0,'low cleanup preserves faint marks');
 assert.equal(alpha(middle,133,50),0,'the midpoint removes show-through');
 assert.ok(alpha(middle,56,50)>0,'the midpoint retains the pencil mark');
 assert.equal(alpha(high,56,50),0,'high cleanup removes the faint pencil mark');
 assert.ok(alpha(high,33,50)>220,'strong writing stays opaque');
 assert.deepEqual(middle,paperWriting(pixels,width,height,'#1c1c1e'));
});

test('text lightness adjusts the output shade independently of the writing mask',()=>{
 const {pixels,width,height}=page(),run=textLightness=>paperWriting(pixels,width,height,'#f2f2f7',{textLightness});
 const dark=run(0),mid=run(50),light=run(100),stroke=(50*width+33)*4;
 assert.deepEqual([...dark.pixels.slice(stroke,stroke+3)],[0,0,0]);
 assert.deepEqual([...mid.pixels.slice(stroke,stroke+3)],[128,128,128]);
 assert.deepEqual([...light.pixels.slice(stroke,stroke+3)],[255,255,255]);
 assert.equal(dark.writingPixels,light.writingPixels);
 assert.deepEqual(dark.pixels.filter((_value,index)=>index%4===3),light.pixels.filter((_value,index)=>index%4===3));
 assert.throws(()=>run(101),/between 0 and 100/);
 assert.throws(()=>paperWriting(pixels,width,height,'#1c1c1e',{backgroundCleanup:NaN}),/between 0 and 100/);
});

test('the cleanup worker flattens onto the selected paper palette only when requested',async()=>{
 const vm=require('node:vm'),entry=path.join(__dirname,'../src/camera/paper-clean-worker.ts');
 const code=esbuild.buildSync({entryPoints:[entry],bundle:true,platform:'browser',format:'iife',write:false,logLevel:'silent'}).outputFiles[0].text;
 const {pixels,width,height}=page(),answers=[],fills=[],self={postMessage:value=>answers.push(value)};
 class Canvas {
  getContext(){return{
   drawImage(){},getImageData:()=>({data:pixels}),putImageData(){},
   fillRect(x,y,w,h){fills.push([this.globalCompositeOperation,this.fillStyle,x,y,w,h]);}
  };}
  async convertToBlob(){return new Blob(['png'],{type:'image/png'});}
 }
 vm.runInNewContext(code,{self,OffscreenCanvas:Canvas,ImageData:class{}});
 const colors={white:'#ffffff',cream:'#f7f0dc',dark:'#1e2025'};
 for(const [id,[paperColour,fill]] of Object.entries(colors).entries()){
  await self.onmessage({data:{id:2*id+1,bitmap:{width,height,close(){}},paperColour}});
  assert.equal(fills.length,id);
  await self.onmessage({data:{id:2*id+2,bitmap:{width,height,close(){}},paperColour,flattenPaper:true}});
  assert.deepEqual(fills.at(-1),['destination-over',fill,0,0,width,height]);
  assert.equal(answers.at(-1).writingPixels,answers.at(-2).writingPixels);
  assert.ok(answers.at(-1).writingPixels>0);
 }
});

test('paper cleanup keeps light and fluorescent highlights across tinted paper and shadows',()=>{
 const width=420,height=260,pixels=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const shade=30*(1-x/width)*(1-y/height),cool=(1-x/width)*(1-y/height);
  pixels.set([247-shade-cool*12,243-shade,227-shade+cool*27,255],(y*width+x)*4);
 }
 const marks=[
  {x:25,y:85,w:242,h:18,colour:[249,248,206,255]},
  {x:12,y:28,w:77,h:13,colour:[219,214,158,255]},
  {x:219,y:130,w:175,h:16,colour:[246,172,221,255]},
  {x:90,y:185,w:165,h:15,colour:[198,236,160,255]},
  {x:276,y:208,w:128,h:16,colour:[171,220,239,255]},
 ];
 const paint=({x,y,w,h,colour})=>{
  for(let row=y;row<y+h;row++)for(let column=x;column<x+w;column++)pixels.set(colour,(row*width+column)*4);
 };
 for(const mark of marks)paint(mark);
 paint({x:110,y:80,w:4,h:30,colour:[48,50,91,255]});
 paint({x:405,y:15,w:1,h:1,colour:[250,230,130,255]});

 const get=(result,x,y)=>[...result.pixels.slice((y*width+x)*4,(y*width+x)*4+4)];
 const dark=paperWriting(pixels,width,height,'#1c1c1e',{textLightness:0});
 const light=paperWriting(pixels,width,height,'#1c1c1e',{backgroundCleanup:100,textLightness:75});
 for(const {x,y,w,h,colour} of marks){
  assert.deepEqual(get(dark,x+Math.floor(w/2),y+Math.floor(h/2)),colour,'keep the highlight RGB');
  assert.deepEqual(get(light,x+Math.floor(w/2),y+Math.floor(h/2)),colour,'cleanup settings must not recolor highlights');
 }
 assert.deepEqual(get(dark,111,93),[0,0,0,255]);
 assert.deepEqual(get(light,111,93),[191,191,191,255]);
 for(const [x,y] of [[2,2],[50,20],[180,50],[290,112],[405,15],[408,240]])
  assert.equal(get(dark,x,y)[3],0,'paper, shadow and isolated chromatic noise should clear');
});

test('a highlight without handwriting is content, even at the highest background cleanup',()=>{
 const width=128,height=80,pixels=new Uint8ClampedArray(width*height*4),yellow=[251,250,206,255];
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)
  pixels.set(x>=16&&x<113&&y>=37&&y<44?yellow:[248,243,225,255],(y*width+x)*4);
 const result=paperWriting(pixels,width,height,'#1c1c1e',{backgroundCleanup:100});
 assert.equal(result.writingPixels,97*7);
 assert.deepEqual([...result.pixels.slice((40*width+64)*4,(40*width+64)*4+4)],yellow);
});

test('highlight pickup recovers shaded teal, lifts its color, and can keep dark purple pen',()=>{
 const width=240,height=160,pixels=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const base=x<120?[111,121,116,255]:[229,221,206,255];
  pixels.set(base,(y*width+x)*4);
 }
 const paint=(x,y,w,h,rgba)=>{
  for(let row=y;row<y+h;row++)for(let col=x;col<x+w;col++)pixels.set(rgba,(row*width+col)*4);
 };
 const shadedTeal=[68,103,95,255],darkPurple=[106,54,120,255];
 paint(22,50,78,11,shadedTeal);
 paint(149,32,9,73,darkPurple);
 paint(49,44,4,29,[33,36,34,255]);
 const run=highlightPickup=>paperWriting(pixels,width,height,'#1c1c1e',{backgroundCleanup:48,textLightness:12,highlightPickup});
 const pixel=(result,x,y)=>[...result.pixels.slice((y*width+x)*4,(y*width+x)*4+4)];
 const off=run(0),normal=run(50),high=run(85);
 assert.equal(pixel(off,72,55)[3],0);
 const [r,g,b,alpha]=pixel(normal,72,55);
 assert.ok(g>170&&b>r+30&&g>b&&alpha>200,'shade is lifted while the teal hue survives');
 const ink=pixel(high,50,55);
 assert.deepEqual(ink.slice(0,3),[31,31,31],'neutral ink on the highlight stays dark');
 assert.ok(ink[3]>240);
 assert.deepEqual(pixel(normal,153,60),[31,31,31,255]);
 const [purpleRed,purpleGreen,purpleBlue,purpleAlpha]=pixel(high,153,60);
 assert.ok(purpleBlue>purpleRed&&purpleRed>purpleGreen+40&&purpleAlpha===255,'strong pickup keeps the purple hue');
 assert.equal(pixel(high,77,100)[3],0,'the surrounding cool shadow clears');
 assert.throws(()=>run(-1),/between 0 and 100/);
});

test('shadow brightening retains blue when it reaches the brightest output shade',()=>{
 const width=128,height=80,pixels=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)
  pixels.set(x>=16&&x<107&&y>=37&&y<40?[128,155,195,255]:[104,104,104,255],(y*width+x)*4);
 const {pixels:cleaned}=paperWriting(pixels,width,height,'#1c1c1e',{highlightPickup:50});
 const at=(38*width+60)*4;
 assert.deepEqual([...cleaned.slice(at,at+4)],[167,203,255,255]);
});
