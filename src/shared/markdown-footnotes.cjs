'use strict';
// GitHub Flavored Markdown footnotes (docs/NM-FORMAT-v2.md §3): a reference [^label] and a definition "[^label]: text" at the
// start of a line, continued by lines indented four spaces. A reference without a definition stays literal text; notes are
// numbered in order of first reference and listed at the end of the rendered document. The source is never changed.
const SPACE=ch=>ch===0x20||ch===0x09;
function definition(state,startLine,endLine,silent){
 const start=state.bMarks[startLine]+state.tShift[startLine],max=state.eMarks[startLine];
 if(state.sCount[startLine]-state.blkIndent>=4)return false;
 if(start+4>max||state.src.charCodeAt(start)!==0x5B||state.src.charCodeAt(start+1)!==0x5E)return false;
 let pos;
 for(pos=start+2;pos<max;pos++){const ch=state.src.charCodeAt(pos);if(ch===0x20||ch===0x09)return false;if(ch===0x5D)break;}
 if(pos===start+2||pos>=max)return false;
 if(pos+1>=max||state.src.charCodeAt(++pos)!==0x3A)return false;
 if(silent)return true;
 pos++;
 const env=state.env;env.footnotes??={};env.footnotes.refs??={};
 const label=state.src.slice(start+2,pos-2);
 // The first definition of a label wins, as GitHub shows it.
 if(env.footnotes.refs[':'+label]===undefined)env.footnotes.refs[':'+label]=-1;
 const open=new state.Token('footnote_reference_open','',1);open.meta={label};open.level=state.level++;state.tokens.push(open);
 const oldBMark=state.bMarks[startLine],oldTShift=state.tShift[startLine],oldSCount=state.sCount[startLine],oldParent=state.parentType;
 const afterColon=pos,initial=state.sCount[startLine]+pos-(state.bMarks[startLine]+state.tShift[startLine]);let offset=initial;
 while(pos<max){const ch=state.src.charCodeAt(pos);if(!SPACE(ch))break;offset+=ch===0x09?4-offset%4:1;pos++;}
 state.tShift[startLine]=pos-afterColon;state.sCount[startLine]=offset-initial;state.bMarks[startLine]=afterColon;
 state.blkIndent+=4;state.parentType='footnote';
 if(state.sCount[startLine]<state.blkIndent)state.sCount[startLine]+=state.blkIndent;
 state.md.block.tokenize(state,startLine,endLine,true);
 state.parentType=oldParent;state.blkIndent-=4;
 state.tShift[startLine]=oldTShift;state.sCount[startLine]=oldSCount;state.bMarks[startLine]=oldBMark;
 // The definition as written, for a page that is saved back.
 open.meta.source=state.getLines(startLine,state.line,state.blkIndent,false).trim();open.map=[startLine,startLine+open.meta.source.split('\n').length];
 const close=new state.Token('footnote_reference_close','',-1);close.level=--state.level;state.tokens.push(close);
 return true;
}
function reference(state,silent){
 const max=state.posMax,start=state.pos;
 if(start+3>max||!state.env.footnotes?.refs)return false;
 if(state.src.charCodeAt(start)!==0x5B||state.src.charCodeAt(start+1)!==0x5E)return false;
 let pos;
 for(pos=start+2;pos<max;pos++){const ch=state.src.charCodeAt(pos);if(ch===0x20||ch===0x0A||ch===0x09)return false;if(ch===0x5D)break;}
 if(pos===start+2||pos>=max)return false;
 pos++;
 const label=state.src.slice(start+2,pos-1);
 if(state.env.footnotes.refs[':'+label]===undefined)return false;
 if(!silent){
  const notes=state.env.footnotes;notes.list??=[];
  let id=notes.refs[':'+label];
  if(id<0){id=notes.list.length;notes.list[id]={label,count:0};notes.refs[':'+label]=id;}
  const sub=notes.list[id].count++;
  const token=state.push('footnote_ref','',0);token.meta={id,subId:sub,label};
 }
 state.pos=pos;state.posMax=max;return true;
}
function tail(state){
 const notes=state.env.footnotes;if(!notes)return;
 let inside=false,current,label;const bodies={},sources={};
 state.tokens=state.tokens.filter(token=>{
  if(token.type==='footnote_reference_open'){inside=true;current=[];label=token.meta.label;sources[':'+label]??=token.meta.source;return false;}
  if(token.type==='footnote_reference_close'){inside=false;if(bodies[':'+label]===undefined)bodies[':'+label]=current;return false;}
  if(inside)current.push(token);
  return !inside;
 });
 if(!notes.list?.length||state.env.footnoteMarksOnly)return;
 state.tokens.push(new state.Token('footnote_block_open','',1));
 notes.list.forEach((note,id)=>{
  const open=new state.Token('footnote_open','',1);open.meta={id,label:note.label,source:sources[':'+note.label]};state.tokens.push(open);
  state.tokens=state.tokens.concat(bodies[':'+note.label]||[]);
  const last=state.tokens.at(-1)?.type==='paragraph_close'?state.tokens.pop():null;
  for(let sub=0;sub<Math.max(1,note.count);sub++){const anchor=new state.Token('footnote_anchor','',0);anchor.meta={id,subId:sub,label:note.label};state.tokens.push(anchor);}
  if(last)state.tokens.push(last);
  state.tokens.push(new state.Token('footnote_close','',-1));
 });
 state.tokens.push(new state.Token('footnote_block_close','',-1));
}
function footnotes(md){
 const escape=md.utils.escapeHtml,number=id=>String(id+1),suffix=sub=>sub>0?':'+sub:'';
 md.block.ruler.before('reference','footnote_def',definition,{alt:['paragraph','reference']});
 md.inline.ruler.after('image','footnote_ref',reference);
 md.core.ruler.after('inline','footnote_tail',tail);
 const rules=md.renderer.rules;
 rules.footnote_ref=(tokens,index)=>{const {id,subId,label}=tokens[index].meta;return '<sup class="footnote-ref" data-footnote-label="'+escape(label)+'" contenteditable="false"><a href="#fn'+number(id)+'" id="fnref'+number(id)+suffix(subId)+'">['+number(id)+']</a></sup>';};
 rules.footnote_block_open=()=>'<section class="footnotes" data-generated-footnotes contenteditable="false" role="doc-endnotes"><hr class="footnotes-sep"><ol class="footnotes-list">\n';
 rules.footnote_block_close=()=>'</ol></section>\n';
 rules.footnote_open=(tokens,index,options,env)=>{const {id,label,source}=tokens[index].meta;return '<li id="fn'+number(id)+'" class="footnote-item" data-footnote-label="'+escape(label)+'"'+(env?.keepDefinitions&&source?' data-footnote-source="'+escape(source)+'"':'')+'>';};
 rules.footnote_close=()=>'</li>\n';
 rules.footnote_anchor=(tokens,index)=>{const {id,subId}=tokens[index].meta;return ' <a href="#fnref'+number(id)+suffix(subId)+'" class="footnote-backref">↩︎</a>';};
}
module.exports=footnotes;
