// The Windows icon is the rounded cut of the mark (scripts/build-icon.cjs renders assets/logo.svg): every frame of
// src/assets/icon.ico and src/assets/icon.png must have transparent corners, or the desktop shortcut shows a square tile. The NM's
// M is the short M the Mind apps share.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const root=path.resolve(__dirname,'..'),STANDARD_M='M 58 70 L 58 40 L 68 54 L 78 40 L 78 70',CORNER_ALPHA_MAX=16;

function decodePng(bytes){
 assert.equal(bytes.readUInt32BE(0),0x89504e47,'not a PNG');
 let width=0,height=0,type=0;const data=[];
 for(let at=8;at<bytes.length;){const length=bytes.readUInt32BE(at),kind=bytes.toString('ascii',at+4,at+8),body=bytes.subarray(at+8,at+8+length);if(kind==='IHDR'){width=body.readUInt32BE(0);height=body.readUInt32BE(4);assert.equal(body[8],8,'8-bit PNG');type=body[9];}else if(kind==='IDAT')data.push(body);at+=12+length;}
 const channels={0:1,2:3,4:2,6:4}[type];assert.ok(channels,'PNG colour type '+type);
 const raw=zlib.inflateSync(Buffer.concat(data)),stride=width*channels,rows=[];let previous=Buffer.alloc(stride);
 for(let y=0,p=0;y<height;y++){const filter=raw[p++],line=Buffer.from(raw.subarray(p,p+stride));p+=stride;
  for(let i=0;i<stride;i++){const a=i>=channels?line[i-channels]:0,b=previous[i],c=i>=channels?previous[i-channels]:0;let add=0;
   if(filter===1)add=a;else if(filter===2)add=b;else if(filter===3)add=(a+b)>>1;else if(filter===4){const q=a+b-c,pa=Math.abs(q-a),pb=Math.abs(q-b),pc=Math.abs(q-c);add=pa<=pb&&pa<=pc?a:pb<=pc?b:c;}
   line[i]=(line[i]+add)&255;}
  rows.push(line);previous=line;}
 const alpha=(x,y)=>type===6?rows[y][x*4+3]:type===4?rows[y][x*2+1]:255;
 return{width,height,alpha};
}
function decodeIco(bytes){
 const frames=[];
 for(let i=0;i<bytes.readUInt16LE(4);i++){const entry=6+i*16,body=bytes.subarray(bytes.readUInt32LE(entry+12),bytes.readUInt32LE(entry+12)+bytes.readUInt32LE(entry+8));
  if(body.readUInt32BE(0)===0x89504e47){frames.push(decodePng(body));continue;}
  const header=body.readUInt32LE(0),width=body.readInt32LE(4),height=body.readInt32LE(8)/2,bits=body.readUInt16LE(14);
  frames.push({width,height,alpha:bits===32?(x,y)=>body[header+((height-1-y)*width+x)*4+3]:()=>255});}
 return frames;
}
const corners=image=>[[0,0],[image.width-1,0],[0,image.height-1],[image.width-1,image.height-1]].map(([x,y])=>image.alpha(x,y));

test('every frame of the Windows icon has transparent corners',()=>{
 const frames=decodeIco(fs.readFileSync(path.join(root,'src/assets/icon.ico')));
 assert.deepEqual([16,20,24,32,40,48,256].filter(size=>!frames.some(f=>f.width===size)),[],'missing ICO sizes');
 for(const frame of frames)assert.ok(corners(frame).every(a=>a<=CORNER_ALPHA_MAX),`the ${frame.width}px frame has opaque corners (${corners(frame)}); use the rounded cut`);
 const master=decodePng(fs.readFileSync(path.join(root,'src/assets/icon.png')));
 assert.ok(corners(master).every(a=>a<=CORNER_ALPHA_MAX),'src/assets/icon.png has opaque corners');
});

test('the Windows windows use the icon file, which has the size each display scale needs',()=>{
 for(const file of['main.cjs','welcome.cjs'])assert.match(fs.readFileSync(path.join(root,'src/main',file),'utf8'),/process\.platform==='win32'\?'icon\.ico':'icon\.png'/,file);
});

test('the mark is the rounded cut and draws the suite short M',()=>{
 const svg=fs.readFileSync(path.join(root,'assets/logo.svg'),'utf8');
 assert.match(svg,/<rect\b[^>]*\brx="20"/);
 const drawing=svg.match(/\bd="([^"]+)"/)[1].trim();
 assert.ok(drawing.endsWith(' '+STANDARD_M),drawing);
});
