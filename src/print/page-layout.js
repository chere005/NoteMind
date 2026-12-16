// This function runs inside both the preview frame and the hidden print window.
// It must be self-contained: the latter receives only its source and paper geometry.
function layoutPrintPages(doc, paper, preview) {
  const {width,height,margins:m}=paper;
  const w=Math.floor((width-m.left-m.right)*96);
  const h=Math.floor((height-m.top-m.bottom)*96);
  const {body,documentElement:root}=doc;
  body.style.width=w+'px';
  body.style.setProperty('--page-height',h+'px');
  const heading='h1,h2,h3,h4,h5,h6';
  const media=body.querySelectorAll('img,.notemind-graphic svg');
  // One longest side for every picture, when the export asks for it. Drawings, graphics and attachment thumbnails keep
  // their own size, and so does a picture that is under an inch or was set that small, such as an emoji.
  if(paper.picture)for(const image of body.querySelectorAll('img')){
    if(image.closest('.graphics-pane,.attachment-card'))continue;
    const x=Number(image.getAttribute('width'))||image.naturalWidth,y=Number(image.getAttribute('height'))||image.naturalHeight;
    const set=image.hasAttribute('data-image-width')?parseFloat(image.style.width):0;
    if(!(x>0&&y>0)||Math.max(x,y)<96||set&&set<96)continue;
    const side=Math.min(paper.picture,w,h);
    image.style.width=Math.round(x>=y?side:side*x/y)+'px';
    image.style.height='auto';
    image.style.aspectRatio=x+' / '+y;
  }
  // A thumbnail must occupy the same box as the original, including before decode.
  for(const image of media){
    const x=Number(image.getAttribute('width')),y=Number(image.getAttribute('height'));
    if(x>0&&y>0)image.style.aspectRatio=x+' / '+y;
    const block=image.closest('p');
    if(block&&!block.textContent.trim())block.classList.add('picture-line');
  }

  // Allow space for a run of headings above a picture. Read all heights before
  // changing any of them so a long illustrated document only lays out once here.
  const adjustments=[];
  for(const image of media){
    const block=image.closest('p,.notemind-graphic');
    if(!block)continue;
    let title=block.previousElementSibling;
    if(!title?.matches(heading))continue;
    const bottom=block.getBoundingClientRect().top;
    while(title.previousElementSibling?.matches(heading))title=title.previousElementSibling;
    const space=bottom-title.getBoundingClientRect().top;
    if(space>0&&space<h*0.75)adjustments.push([image,Math.floor(h-space-32)]);
  }
  for(const [image,limit] of adjustments)image.style.maxHeight=limit+'px';

  // A column has the same fragment size as the printable part of a sheet.
  // Chromium applies the same keep, widow and orphan rules to both fragment types.
  if(!preview)return;
  root.style.overflow='hidden';
  body.style.height=h+'px';
  body.classList.add('preview-columns');
  return {width:w,height:h,pages:Math.max(1,Math.round(body.scrollWidth/w))};
}
if(typeof module!=='undefined')module.exports=layoutPrintPages;
else window.NoteMindPageLayout=layoutPrintPages;
