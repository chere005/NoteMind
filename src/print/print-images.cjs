const crypto=require('node:crypto');
const {mime,resolveAssetName}=require('../document/document-renderer.cjs');
const {rewriteAll,remapMeta}=require('../archive/markdown-files.cjs');
const {referencedImages}=require('./print-asset-files.cjs');
// Build a temporary document for print; never alter the source or replace an existing asset.
async function preparePrint(doc,clean,convert){
 if(!clean)return doc;
 const names=referencedImages(doc);
 if(!names.size)return doc;
 const assets={...doc.assets},mapping=Object.create(null);
 for(const name of names){
  const image=await convert(doc.assets[name],mime(name),true);
  const next='assets/print-clean-'+crypto.randomUUID()+'.png';
  mapping[name]=next;
  assets[next]=image.data;
  if(Object.hasOwn(doc.assets,name+'.json'))assets[next+'.json']=doc.assets[name+'.json'];
 }
 // The renderer looks up display widths, drawings and attachment thumbnails by asset name.
 for(const info of Object.values(doc.meta?.attachments||{})){
  const name=resolveAssetName(info?.thumbnail,doc.assets);
  if(name&&mapping[name])mapping[info.thumbnail]=mapping[name];
 }
 return {...doc,assets,text:rewriteAll(doc.text,mapping),meta:remapMeta(doc.meta,mapping)};
}
module.exports={preparePrint};
