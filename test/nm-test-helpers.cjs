// Decode a saved .nm of either format version (version 2 is read through the working-copy reader).
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const format=require('../src/archive/notepad-format.cjs'),nmdoc=require('../src/archive/nm-document.cjs');
async function decodeAny(bytes){
 try{return format.decode(bytes);}catch{}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nm-decode-')),file=path.join(dir,'x.nm');
 try{fs.writeFileSync(file,bytes);return await nmdoc.read(file,{assets:'inline'});}finally{fs.rmSync(dir,{recursive:true,force:true});}
}
module.exports={decodeAny};
