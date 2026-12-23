const fs=require('node:fs/promises');
const path=require('node:path');
let D,syntaxCSS,printCSS;const renderer=()=>require('../document/document-renderer.cjs');
async function importWord(bytes,{signal}={}){
 const check=()=>{if(signal?.aborted)throw Object.assign(Error('Conversion cancelled.'),{name:'AbortError'});};check();
 const mammoth=require('mammoth'),{toMarkdown}=renderer(),assets={};let count=0;
 const result=await mammoth.convertToHtml({buffer:bytes},{styleMap:['highlight => mark','u => u'],transformDocument:require('../word/word-import-file.cjs').linkNoteMarks,convertImage:mammoth.images.imgElement(async image=>{check();let ext=({'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/svg+xml':'svg','image/tiff':'tiff'})[image.contentType];if(!ext)throw Error('Unsupported Word image: '+image.contentType);let data=await image.read('base64');check();if(ext==='tiff'){data=require('../shared/tiff-images.cjs').tiffToPng(Buffer.from(data,'base64')).toString('base64');ext='png';}const name='assets/word-image-'+(++count)+'.'+ext;assets[name]=data;return {src:name};})});
 check();return {path:null,text:toMarkdown(result.value),assets,warnings:result.messages.map(m=>m.message)};
}
function inline(tokens,assets,layout,style={}){
 const {resolveAssetName,imageWidth}=renderer(),output=[];let props={...style},link=null,stack=[];
 const add=run=>{if(link)output.push(new D.ExternalHyperlink({link,children:[run]}));else output.push(run)};
 for(const t of tokens||[]){if(t.type==='task_check'){add(new D.CheckBox({checked:t.meta.checked}));add(new D.TextRun(' '))}else if(t.type==='mark_open'){stack.push(props);props={...props,highlight:'yellow'}}else if(t.type==='u_open'){stack.push(props);props={...props,underline:{}}}else if(t.type==='nm_color_open'){stack.push(props);props={...props,color:renderer().textColour.lightHex(t.meta?.name).slice(1).toUpperCase()}}else if(t.type==='strong_open'){stack.push(props);props={...props,bold:true}}else if(t.type==='em_open'){stack.push(props);props={...props,italics:true}}else if(t.type==='s_open'){stack.push(props);props={...props,strike:true}}else if(['strong_close','em_close','s_close','mark_close','u_close','nm_color_close'].includes(t.type)){props=stack.pop()||style}else if(t.type==='link_open'){link=t.attrGet('href');const attachmentName=resolveAssetName(link,assets.__attachments),attachment=attachmentName===null?undefined:assets.__attachments[attachmentName];if(attachment){const thumbnailName=resolveAssetName(attachment.thumbnail,assets),preview=thumbnailName===null?undefined:assets[thumbnailName];link=null;if(preview){const {width,height}=layout.fitImage(preview,imageWidth(assets.__imageWidths[thumbnailName]),300);add(new D.ImageRun({data:Buffer.isBuffer(preview.data)?preview.data:Buffer.from(preview.data,'base64'),type:preview.type||'png',transformation:{width,height}}));add(new D.TextRun({break:1}));}}}else if(t.type==='link_close'){link=null}else if(t.type==='text'||t.type==='code_inline'){add(new D.TextRun({...props,text:t.content,...(link?{style:'Hyperlink'}:{}),...(t.type==='code_inline'?{font:'Consolas',shading:{fill:'F3F3F3'}}:{})}))}else if(t.type==='softbreak'){add(new D.TextRun({...props,text:' ',...(link?{style:'Hyperlink'}:{})}))}else if(t.type==='hardbreak'){add(new D.TextRun({...props,break:1}))}else if(t.type==='footnote_ref'){
  // Word numbers notes in reading order and takes none inside another: there the mark is plain text.
  const notes=assets.__notes,label=t.meta.label,known=notes.numbers.get(label);if(known||notes.open)add(new D.TextRun({text:String(known||'['+label+']'),superScript:true}));else{notes.numbers.set(label,++notes.count);add(new D.FootnoteReferenceRun(notes.count));}
 }else if(t.type==='notemind_footnote_ref'){
  const notes=assets.__notes,content=inline(renderer().md.parseInline(t.meta.content,{references:notes.env.references,notemindFootnoteDepth:true})[0].children,assets,layout);if(notes.open){add(new D.TextRun({...props,text:' ('}));output.push(...content);add(new D.TextRun({...props,text:')'}));}else{const id=++notes.count;notes.bodies[id]={children:[new D.Paragraph({style:'FootnoteText',children:content})]};add(new D.FootnoteReferenceRun(id));}
 }else if(t.type==='image'){
  const imageName=resolveAssetName(t.attrGet('src'),assets),image=imageName===null?undefined:assets[imageName];if(!image){add(new D.TextRun({...props,text:require('../word/word-markdown.cjs').missingPicture(t),...(link?{style:'Hyperlink'}:{})}));continue;}const {width,height}=layout.fitImage(image,imageWidth(assets.__imageWidths[imageName]));add(new D.ImageRun({data:Buffer.isBuffer(image.data)?image.data:Buffer.from(image.data,'base64'),type:image.type||'png',transformation:{width,height},altText:{title:t.content,description:t.content,name:t.content}}));
 }}return output;
}
async function exportWord(doc,images={},options={}){
 D ||= require('docx');const {md}=renderer(),{wordLayout,listIndent}=require('../word/word-layout.cjs'),layout=wordLayout(options.pageSize);
 const plain=require('../document/plain-markdown.cjs').plainMarkdown(doc);doc=plain||doc;
 const env={markdownMode:!!(plain||options.markdownMode),notemindFootnotes:[]},notes={env,numbers:new Map(),bodies:{},count:0,open:null};
 images={...images,__attachments:doc.meta?.attachments||{},__imageWidths:doc.meta?.imageWidths||{},__notes:notes};const tokens=md.parse(doc.text,env),children=[],lists=[],quotes=[],numbering=[];let heading,listInstance=0;const {calloutTitle,UNMARKED}=require('../word/word-markdown.cjs');
 // Only an item's first paragraph takes the marker; what follows lines up under its text.
 const paragraph=(content,heading,extra)=>{const list=lists.at(-1),level=Math.min(8,lists.length-1),left=list?.marked?listIndent(list.quote,lists.length,quotes.length):480*quotes.length;
  children.push(new D.Paragraph({children:content,...(heading?{heading:D.HeadingLevel['HEADING_'+heading],keepNext:true,keepLines:true}:{}),...(left?{indent:{left}}:{}),...(quotes.length?{border:{left:{color:quotes.at(-1),size:12,style:D.BorderStyle.SINGLE,space:12}}}:{}),...(!list?{}:list.marked?heading?{}:{style:'ListParagraph'}:list.kind==='bullet'?{bullet:{level}}:{numbering:{reference:list.reference,instance:1,level}}),spacing:{after:120},...extra}));
  if(list)list.marked=true;};
 for(let i=0;i<tokens.length;i++){const t=tokens[i];
  if(lists.at(-1)?.marked===false&&UNMARKED.test(t.type))paragraph([]);
  if(t.type==='heading_open')heading=Number(t.tag.slice(1));
  else if(t.type==='heading_close')heading=null;
  else if(t.type==='blockquote_open')quotes.push('A0A0A0');
  else if(t.type==='blockquote_close')quotes.pop();
  else if(t.type==='list_item_open')lists.at(-1).marked=false;
  else if(t.type==='bullet_list_open')lists.push({kind:'bullet',quote:quotes.length});
  else if(t.type==='ordered_list_open'){const reference='ordered-'+(++listInstance),level=Math.min(8,lists.length),start=t.attrGet('start')===null?1:Number(t.attrGet('start'));numbering.push({reference,levels:Array.from({length:9},(_,index)=>({level:index,start:index===level?start:1,format:D.LevelFormat.DECIMAL,text:'%'+(index+1)+'.',alignment:D.AlignmentType.START,style:{paragraph:{indent:{left:720*(index+1),hanging:260}}}}))});lists.push({kind:'number',reference,quote:quotes.length});}
  else if(t.type==='bullet_list_close'||t.type==='ordered_list_close')lists.pop();
  else if(t.type==='inline'){
   const callout=calloutTitle(t.children);
   if(callout){quotes[quotes.length-1]=callout.colour;paragraph([new D.TextRun({text:callout.title,bold:true,color:callout.colour})],null,{keepNext:true});if(callout.alone)continue;}
   paragraph(inline(callout?t.children.slice(callout.from):t.children,images,layout),heading);
  }
  else if(t.type==='footnote_open')notes.open={at:children.length,label:t.meta.label};
  else if(t.type==='footnote_close'){
   // A note only other notes name stays at the end of the text.
   const {at,label}=notes.open,id=notes.numbers.get(label);notes.open=null;if(!id){children.splice(at,0,new D.Paragraph({children:[new D.TextRun({text:'['+label+']',superScript:true})]}));continue;}
   const body=children.splice(at);if(!(body[0] instanceof D.Paragraph))body.unshift(new D.Paragraph({}));notes.bodies[id]={children:body};
  }
  else if(t.type==='fence'||t.type==='code_block')for(const line of t.content.trimEnd().split('\n'))children.push(new D.Paragraph({children:[new D.TextRun({text:line,font:'Consolas',size:20})],shading:{fill:'F3F3F3'},spacing:{after:0}}));
  else if(t.type==='notemind_page_break')children.push(new D.Paragraph({children:[new D.PageBreak()]}));
  else if(t.type==='hr')children.push(new D.Paragraph({border:{bottom:{color:'AAAAAA',space:1,style:D.BorderStyle.SINGLE,size:4}}}));
  else if(t.type==='table_open'){
   const rows=[];let row=[],alignment;
   for(++i;i<tokens.length&&tokens[i].type!=='table_close';i++){const q=tokens[i];if(q.type==='tr_open')row=[];if(q.type==='th_open'||q.type==='td_open'){const style=q.attrGet('style')||'';alignment=/text-align:\s*right/i.test(style)?D.AlignmentType.RIGHT:/text-align:\s*center/i.test(style)?D.AlignmentType.CENTER:undefined;}if(q.type==='inline')row.push(new D.TableCell({children:[new D.Paragraph({children:inline(q.children,images,layout),...(alignment?{alignment}:{})})]}));if(q.type==='tr_close')rows.push(new D.TableRow({children:row,tableHeader:false}));}
   // Word joins two tables with nothing between them into one.
   if(rows.length&&children.at(-1) instanceof D.Table)children.push(new D.Paragraph(''));
   if(rows.length)children.push(new D.Table({rows,width:{size:100,type:D.WidthType.PERCENTAGE}}));
  }
 }
 // The title is written as XML, which has no place for control characters, U+FFFE or U+FFFF.
 const file=new D.Document({creator:'NoteMind',title:String(doc.title||'Notepad').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,' '),styles:{default:{document:{run:{font:'Calibri',size:22},paragraph:{spacing:{after:120}}}}},numbering:{config:numbering},...(notes.count?{footnotes:notes.bodies}:{}),sections:[{properties:{page:layout.page},footers:{default:new D.Footer({children:[new D.Paragraph({alignment:D.AlignmentType.CENTER,children:[new D.TextRun({children:[D.PageNumber.CURRENT]})]})]})},children:children.length?children:[new D.Paragraph('')]}]});
 return D.Packer.toBuffer(file);
}
// Print, PDF and Word use the light variant of the palette (docs/NM-FORMAT-v2.md §3, §4.17): headings, links, code, highlight and text colours.
const printRole=name=>require('../shared/palette-data.cjs').roles[name].light;
function printColours(){const {roles,colors}=require('../shared/palette-data.cjs'),light=name=>roles[name].light;return 'h1{color:'+light('heading-1')+'}h2{color:'+light('heading-2')+'}h3,h4,h5,h6{color:'+light('heading-3')+'}code,pre{color:'+light('code-text')+'}:not(pre)>code{background:'+light('code-background')+';padding:0 .25em;border-radius:3px}pre code{background:transparent}mark{background:'+light('highlight-background')+';color:inherit}blockquote{border-left-color:'+light('border')+'}'+Object.entries(colors).map(([name,value])=>'.nm-color-'+name+'{color:'+value.light+'}').join('')+'.nm-color :is(a,code,mark,u,strong,em,del,s){color:inherit}';}
function printHtml(doc,options={}){
 const plain=require('../document/plain-markdown.cjs').plainMarkdown(doc);doc=plain||doc;
 const {render}=renderer(),readCSS=(dir,name)=>require('node:fs').readFileSync(path.join(__dirname,'..',dir,name),'utf8');
 // The rest of the syntax sheet styles the editor toolbar and completion menu.
 syntaxCSS??=readCSS('renderer','syntax.css').split('#rich pre.code-block')[0];
 printCSS??=readCSS('print','print.css');
 const colours='body{color:'+printRole('text')+'}pre{background:'+printRole('code-background')+'}a{color:'+printRole('link')+'}'+printColours();
 return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:'+(options.preview?' blob:':'')+(options.files?' file:':'')+'; style-src \'unsafe-inline\'">'+(options.truncated?'<meta name="notemind-preview-truncated" content="1">':'')+'<meta name="color-scheme" content="light"><style>'+syntaxCSS+printCSS+colours+'</style><body class="syntax-light">'+
  render(doc.text,doc.assets,doc.meta,options.imageUrl,options.imageSize,{markdownMode:!!plain,eagerImages:options.eagerImages,metadataAttachments:true,graphicTheme:'light',graphicMaxWidth:renderer().graphics.PAGE_WIDTH}).replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi,'')+'</body>';}
module.exports={importWord,exportWord,printHtml};
