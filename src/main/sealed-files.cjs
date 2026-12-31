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
// For the library's clean-up (notes-store.cjs sealLeftovers), which deletes by the answer: true or false, null for a file that is missing, that nobody here
// may read or that is only in the cloud (opening it would download it), and an error for one that cannot be read just now. Windows keeps a very small
// file without blocks of its own.
async function sureSealed(file,{stat=at=>fsp.stat(at),read=at=>require('../archive/nm-seal.cjs').sealedId(at,{sure:true}),platform=process.platform}={}){
 try{
  const info=await stat(file);if(!info.isFile()||info.blocks===0&&info.size>(platform==='win32'?1024:0))return null;
  return !!await read(file);
 }catch(error){if(/^(ENOENT|ENOTDIR)$/.test(error.code)||platform!=='win32'&&/^(EPERM|EACCES)$/.test(error.code))return null;throw error;}
}
const shared=createSealedFiles();
module.exports={createSealedFiles,sureSealed,isSealed:shared.isSealed,LIMIT};
