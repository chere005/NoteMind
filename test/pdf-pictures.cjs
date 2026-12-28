// Run through test/hidden-runner.cjs pdf-pictures. Exports real pictures and reads what the PDF holds.
const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-pdf-pictures-'));app.setPath('userData',path.join(root,'profile'));app.disableHardwareAcceleration();app.on('window-all-closed',()=>{});
const report={checks:[]},check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name);};
const finish=()=>{fs.mkdirSync('test-results',{recursive:true});fs.writeFileSync('test-results/pdf-pictures.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});app.exit(report.ok?0:1);};
setTimeout(()=>{report.ok=false;report.error='timed out';finish();},600000).unref();
async function pictures(file){
 const {PDFDocument,PDFName,PDFRawStream}=require('pdf-lib'),pdf=await PDFDocument.load(fs.readFileSync(file)),list=[];
 for(const [,object]of pdf.context.enumerateIndirectObjects())if(object instanceof PDFRawStream&&String(object.dict.get(PDFName.of('Subtype')))==='/Image'){const value=key=>String(object.dict.get(PDFName.of(key)));list.push({filter:value('Filter'),width:Number(value('Width')),height:Number(value('Height'))});}
 return {list:list.sort((a,b)=>b.width-a.width),pages:pdf.getPageCount(),bytes:fs.statSync(file).size};
}
app.whenReady().then(async()=>{
 try{
  const painter=new BrowserWindow({show:false});await painter.loadURL('data:text/html,<p>');
  // Noise on a gradient: a photograph's worst case for lossless storage.
  const [photo,shot]=await painter.webContents.executeJavaScript(`(()=>{const draw=(width,height,type)=>{const c=document.createElement('canvas');c.width=width;c.height=height;const x=c.getContext('2d'),g=x.createLinearGradient(0,0,width,height);g.addColorStop(0,'#a33');g.addColorStop(1,'#36b');x.fillStyle=g;x.fillRect(0,0,width,height);const d=x.getImageData(0,0,width,height);let seed=1;for(let i=0;i<d.data.length;i+=4){seed=(seed*48271)%2147483647;const n=seed%40-20;d.data[i]+=n;d.data[i+1]+=n;d.data[i+2]+=n;}x.putImageData(d,0,0);return c.toDataURL(type,0.9).split(',')[1];};return [draw(1400,1050,'image/webp'),draw(900,1200,'image/png')];})()`);
  painter.destroy();
  const io=require('../src/document/document-io.cjs');
  // Bytes, not strings: the path an opened note takes through the converter.
  const doc={title:'Pictures',path:null,text:'![Photo](assets/photo.webp)\\n\\n![Shot](assets/shot.png)',assets:{'assets/photo.webp':Buffer.from(photo,'base64'),'assets/shot.png':Buffer.from(shot,'base64')},meta:{}};
  const run=async(name,options)=>{const file=path.join(root,name+'.pdf');await io.exportFile(doc,file,options);return pictures(file);};
  const plain=await run('plain',{}),light=await run('light',{compression:'light'}),small=await run('small',{compression:'medium',imageSize:'small'}),cleaned=await run('clean',{compression:'strong',imageSize:'small',clean:true}),sized=await run('sized',{imageSize:'small'});
  report.sizes={plain:plain.bytes,light:light.bytes,small:small.bytes,clean:cleaned.bytes,sized:sized.bytes};
  check(plain.list.length===2&&plain.list.every(p=>p.filter==='/FlateDecode'),'Without compression WebP and PNG pictures are stored lossless');
  check(light.list.length===2&&light.list.every(p=>p.filter==='/DCTDecode'),'A compression level stores both as JPEG');
  check(light.bytes<plain.bytes/3,'The compressed file is less than a third of the size');
  check(light.list[0].width<=1400&&light.list[0].width>=1200,'Light keeps the pixels a full-width picture needs');
  check(small.list.map(p=>p.width+'x'+p.height).join()==='260x195,195x260','Small and medium keep 260 pixels on the longest side');
  check(small.pages===1&&plain.pages===2,'Smaller pictures share a page');
  check(cleaned.list.length===2&&cleaned.list.every(p=>p.filter==='/DCTDecode'),'Background removal and compression work together');
  check(sized.pages===1&&sized.list[0].width===1400&&sized.list[0].filter==='/FlateDecode','A picture size alone leaves the pixels as they are');
  // One picture that is no picture: the rest of the note still reaches the file, and the picture is named.
  const broken={title:'Broken',path:null,text:'Before\n\n![Shot](assets/shot.png)\n\n![Torn page](assets/torn.png)\n\nAfter',assets:{'assets/shot.png':doc.assets['assets/shot.png'],'assets/torn.png':Buffer.from('this is no picture')},meta:{}};
  for(const [name,options]of [['broken-plain',{}],['broken-light',{compression:'light'}],['broken-clean',{clean:true}]]){
   const file=path.join(root,name+'.pdf'),warned=[];await io.exportFile(broken,file,{...options,onWarning:receipt=>{warned.push(...receipt.warnings);}});const saved=await pictures(file);
   // Chromium draws its own small mark where the damaged picture stands.
   check(saved.list.filter(p=>p.width>32).length===1&&saved.pages>=1,name+': the good picture is in the PDF ('+JSON.stringify(saved.list)+')');
   check(warned.join('|')==='Damaged pictures, which the PDF cannot show: Torn page (assets/torn.png).',name+': the damaged picture is named ('+warned.join('|')+')');
  }
  report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;}
 finish();
});
