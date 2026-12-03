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
