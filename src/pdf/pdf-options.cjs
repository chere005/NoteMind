// The options of File > Export as PDF…: paper, orientation, margins, page numbers and pictures. One value gives the page
// the same size in the preview and in the file.
const SIZES={Letter:{width:8.5,height:11},A4:{width:8.27,height:11.69}};
const MARGINS={normal:0.75,narrow:0.5,none:0};
const FOOT_CLEAR=0.5;
// A PDF stores JPEG data as it is and unpacks everything else (WebP, GIF, PNG) into lossless pixels, so a note of photos
// grows many times over. A compression level saves each picture as a JPEG of this quality, with no more pixels than
// `dpi` needs at the size the picture has on the page.
const COMPRESSION={light:{quality:0.82,dpi:180},medium:{quality:0.65,dpi:130},strong:{quality:0.5,dpi:96}};
// The longest side of a picture on the page, in inches. 'original' keeps the sizes the note gives them.
const PICTURE_SIZES={small:2,medium:3.25,large:5};
const CUSTOM_SIZE={min:1,max:11,initial:3};
function customSize(value){const inches=Number(value);return Number.isFinite(inches)&&inches>0?Math.min(CUSTOM_SIZE.max,Math.max(CUSTOM_SIZE.min,inches)):CUSTOM_SIZE.initial;}
function pictureInches(o){return o.imageSize==='custom'?o.customImageSize:PICTURE_SIZES[o.imageSize];}
function normalize(options={}){
 return {
  pageSize:options.pageSize==='Letter'?'Letter':'A4',
  landscape:!!options.landscape,
  margin:Object.hasOwn(MARGINS,options.margin)?options.margin:'normal',
  pageNumbers:!!options.pageNumbers,
  clean:!!options.clean,
  open:!!options.open,
  compression:Object.hasOwn(COMPRESSION,options.compression)?options.compression:'none',
  imageSize:options.imageSize==='custom'||Object.hasOwn(PICTURE_SIZES,options.imageSize)?options.imageSize:'original',
  customImageSize:customSize(options.customImageSize)
 };
}
// The page in inches, and the margins around its text. A page number needs a foot clear of the text even with no margin.
function geometry(options){
 const o=normalize(options),size=SIZES[o.pageSize],margin=MARGINS[o.margin],foot=o.pageNumbers?Math.max(margin,FOOT_CLEAR):margin;
 const inches=pictureInches(o);
 return {width:o.landscape?size.height:size.width,height:o.landscape?size.width:size.height,margins:{top:margin,bottom:foot,left:margin,right:margin},...(inches?{picture:Math.round(inches*96)}:{})};
}
// How compressed pictures are saved: the JPEG quality and the pixels each one may keep, as [width, height]. A picture
// the export resizes gets a square of that side; the rest keep their size in the note, so the printable page and a set
// width bound them. Returns nothing when pictures go into the PDF as they are.
function pictureCompression(options){
 const o=normalize(options),level=COMPRESSION[o.compression];
 if(!level)return null;
 const {width,height,margins:m,picture}=geometry(o),page=[(width-m.left-m.right)*96,(height-m.top-m.bottom)*96],scale=level.dpi/96;
 const pixels=box=>box.map(side=>Math.max(16,Math.ceil(side*scale)));
 return {quality:level.quality,pixels(setWidth,resized){
  if(resized&&picture&&!(setWidth<96))return pixels(page.map(side=>Math.min(side,picture)));
  return pixels([setWidth?Math.min(setWidth,page[0]):page[0],page[1]]);
 }};
}
// What `webContents.printToPDF` is given.
function printOptions(options){
 const o=normalize(options),{margins}=geometry(o);
 return {
  pageSize:o.pageSize,landscape:o.landscape,printBackground:true,preferCSSPageSize:false,margins,
  displayHeaderFooter:o.pageNumbers,
  headerTemplate:'<span></span>',
  footerTemplate:o.pageNumbers?'<div style="width:100%;font-size:8px;text-align:center;color:#666;font-family:Arial,sans-serif"><span class="pageNumber"></span> / <span class="totalPages"></span></div>':'<span></span>'
 };
}
module.exports={SIZES,MARGINS,COMPRESSION,PICTURE_SIZES,normalize,geometry,pictureCompression,printOptions};
