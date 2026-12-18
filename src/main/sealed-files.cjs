'use strict';
// Which listed files are password protected (docs/NM-FORMAT-v2.md section 11.1), for File and Projects › Open Recent and the
// Welcome window. A file's first bytes are read once and the answer is kept while its size, modification time and inode stay the
// same, so listing the same files again costs one stat each. A file whose contents are not on this Mac (an iCloud file kept only in
// the cloud has blocks but no data) is not opened, so listing it never downloads it; it shows no lock until it is downloaded.
const fsp=require('node:fs/promises');
const KINDS=/\.(nm|wm|nmpr)$/i,LIMIT=512;

function createSealedFiles({stat=file=>fsp.stat(file),read=file=>require('../archive/nm-seal.cjs').sealedId(file),platform=process.platform}={}){
 const known=new Map();
 const keep=(file,stamp,sealed)=>{known.delete(file);known.set(file,{stamp,sealed});if(known.size>LIMIT)known.delete(known.keys().next().value);return sealed;};
 async function isSealed(file){
  if(typeof file!=='string'||!KINDS.test(file))return false;
  let info;
  try{info=await stat(file);}catch{known.delete(file);return false;}
  if(!info.isFile())return false;
  const stamp=info.size+':'+info.mtimeMs+':'+info.ino,hit=known.get(file);
  if(hit&&hit.stamp===stamp)return hit.sealed;
  if(platform==='darwin'&&info.size>0&&info.blocks===0)return false;
  let id=null;try{id=await read(file);}catch{}
  return keep(file,stamp,!!id);
 }
 return {isSealed,forget:file=>known.delete(file),size:()=>known.size};
}
const shared=createSealedFiles();
module.exports={createSealedFiles,isSealed:shared.isSealed,LIMIT};
