// Makes a display-size copy of a large picture for the note view (image-display.js). The original bytes are never changed:
// saving, export, print, copy and the picture editor read the full picture. An animated PNG or WebP is refused, so it keeps
// playing from its original. Answers {id, buffer, type} with the encoded copy, or {id, error}.
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports={animated:factory().animated};else{const worker=factory();root.onmessage=event=>worker.receive(event.data).then(answer=>root.postMessage(answer,answer.buffer?[answer.buffer]:[]));}})(typeof self==='undefined'?this:self,function(){
 const MAX_EDGE=8192;
 // APNG: an acTL chunk before the first IDAT. Animated WebP: a VP8X header with the animation flag.
 function animated(type,head){
  if(type==='image/png'){for(let at=8;at+8<=head.length;){const length=(head[at]<<24|head[at+1]<<16|head[at+2]<<8|head[at+3])>>>0,name=String.fromCharCode(head[at+4],head[at+5],head[at+6],head[at+7]);if(name==='acTL')return true;if(name==='IDAT')return false;at+=12+length;}return false;}
  if(type==='image/webp')return head.length>=21&&String.fromCharCode(...head.subarray(12,16))==='VP8X'&&(head[20]&2)===2;
  return false;
 }
 async function receive(packet){
  const id=packet?.id;
  try{
   const {blob,width,height,type,output,quality}=packet||{},level=Number.isFinite(quality)&&quality>0&&quality<=1?quality:null;
   if(!(blob instanceof Blob)||!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>MAX_EDGE||height>MAX_EDGE)throw Error('Invalid display picture request.');
   if(animated(type,new Uint8Array(await blob.slice(0,65536).arrayBuffer())))throw Error('An animated picture keeps its original.');
   const bitmap=await createImageBitmap(blob,{resizeWidth:width,resizeHeight:height,resizeQuality:'high',imageOrientation:'from-image'});
   try{
    // A Display P3 canvas, so a wide-colour photo (most phone photos) keeps its saturated colours; the encoded copy carries the
    // canvas's colour profile, so an sRGB picture still looks the same.
    const canvas=new OffscreenCanvas(width,height);let context=null;try{context=canvas.getContext('2d',{colorSpace:'display-p3'});}catch{}context||=canvas.getContext('2d');
    context.drawImage(bitmap,0,0,width,height);
    const encoded=await canvas.convertToBlob(output==='image/jpeg'?{type:'image/jpeg',quality:level??.9}:{type:'image/webp',quality:level??.92});
    canvas.width=canvas.height=0;
    return{id,buffer:await encoded.arrayBuffer(),type:encoded.type};
   }finally{bitmap.close();}
  }catch(error){return{id,error:String(error?.message||error)};}
 }
 return{receive,animated};
});
