'use strict';
// What a PDF or Word export of a note leaves out, in plain lines. The export asks with them before it writes; an empty list asks nothing.
const shortList=(...args)=>require('../word/word-file.cjs').shortList(...args);
const plural=(count,one,many=one+'s')=>count===1?'1 '+one:count+' '+many;
const flat=text=>String(text).replace(/\s+/g,' ').trim();
// An attached file as a person knows it: its title, its pages and the pages written on.
function fileName(name,info){
 const marked=Object.keys(info?.reference?.pages||{}).length||((info?.inkId||info?.reference?.id)&&!info.reference?.pages?-1:0),details=[...(info?.pages?[plural(info.pages,'page')]:[]),...(marked?[marked>0?'with your marks on '+plural(marked,'page'):'with your marks']:[])];
 return (flat(info?.title||'')||name.split('/').pop())+(details.length?' ('+details.join(', ')+')':'');
}
// `shown(name)` says whether the export has that picture. `source` is the note's own text where `doc` is already prepared for Word: its
// graphics are pictures there. `damaged` names the pictures the export cannot show whole.
function leftOut(doc,format,{shown,damaged=[],source=doc,markdownMode=false}={}){
 const {md,mime,resolveAssetName,graphics}=require('./document-renderer.cjs'),{streamMarkdown,missingPicture}=require('../word/word-markdown.cjs');
 const assets=doc.assets||{},attachments=doc.meta?.attachments||{},env={markdownMode,notemindFootnotes:[]},files=new Map(),linked=new Set(),missing=new Set(),definitions=new Map();
 shown ||=name=>!!assets[name]&&!!mime(name);
 const read=(children,links)=>{for(const token of children||[]){
  if(token.type==='image'){const name=resolveAssetName(token.attrGet('src'),assets);if(name===null||!shown(name))missing.add(flat(missingPicture(token)));}
  else if(token.type==='link_open'&&links){
   const href=token.attrGet('href')||'',name=resolveAssetName(href,attachments,assets)??(/^(?:\.\/)?(?:[^/?#:]+\.)?assets\/./i.test(href)?decoded(href):null);if(name===null)continue;
   if(mime(name))linked.add(fileName(name,attachments[name]));else files.set(name,fileName(name,attachments[name]));
  }else if(token.type==='notemind_footnote_ref')read(md.parseInline(token.meta.content,{references:env.references,notemindFootnoteDepth:true})[0].children,links);
 }};
 streamMarkdown(doc.text,token=>{
  if(token.type==='footnote_reference_open')definitions.set(token.meta.label,(definitions.get(token.meta.label)||0)+1);
  if(token.children)read(token.children,true);
 },{env,maximumTextBytes:require('./document-text-limit.cjs').APP_TEXT_BYTES});
 const refs=env.footnotes?.refs||{},unused=[...definitions.keys()].filter(label=>refs[':'+label]===-1),twice=[...definitions].filter(([label,count])=>count>1&&refs[':'+label]!==-1).map(([label])=>label);
 const unread=markdownMode?[]:graphics.unreadLines(md,source.text,{printed:format==='pdf'}).map(flat),lines=[];
 if(files.size)lines.push('Attached files, only their names: '+shortList([...files.values()])+'.');
 if(linked.size)lines.push('Pictures attached as links, only their names: '+shortList([...linked])+'.');
 if(missing.size)lines.push('Pictures that are not in the note or cannot be shown, only their descriptions: '+shortList([...missing])+'.');
 const hidden=require('../shared/ink-not-shown.js'),ink=hidden.places(hidden.inkNotShown(source));if(ink)lines.push('Marks on PDFs that this version cannot show: '+ink+'.');
 if(damaged.length)lines.push((format==='pdf'?'Damaged pictures: ':'Damaged pictures, which may show only in part: ')+shortList(damaged)+'.');
 if(unread.length)lines.push('Timeline lines that could not be read: '+shortList(unread)+'.');
 if(unused.length)lines.push('Footnotes that nothing refers to: '+shortList(unused)+'.');
 if(twice.length)lines.push('The second text of footnotes written twice: '+shortList(twice)+'.');
 return lines;
}
// The same for a PDF, whose text is not prepared yet.
function pdfLeavesOut(doc,damaged){const plain=require('./plain-markdown.cjs').plainMarkdown(doc);return leftOut(plain||doc,'pdf',{damaged,markdownMode:!!plain});}
const decoded=value=>{try{return decodeURIComponent(value);}catch{return value;}};
// The exporters also report some of this in their result. Once the question named it, it is not said again.
const alreadyNamed=text=>/^(?:Not included as pictures, |Footnotes that nothing refers to |Damaged pictures, )/.test(text);
// The question itself; true to go on. Anything but the button that says so stops the export.
async function confirmLeftOut(dialog,parent,format,lines){
 const kind=format==='docx'?'Word document':'PDF',options={type:'warning',title:'Export',message:'The '+kind+' will not hold everything in this note.',detail:lines.join('\n\n')+'\n\nThe note itself keeps all of it.',buttons:['Export Anyway','Cancel'],defaultId:1,cancelId:1,noLink:true};
 const answer=await (parent?dialog.showMessageBox(parent,options):dialog.showMessageBox(options));
 return answer?.response===0;
}
module.exports={leftOut,pdfLeavesOut,confirmLeftOut,alreadyNamed,fileName};
