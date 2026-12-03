const MarkdownIt=require('markdown-it');
const Turndown=require('turndown');
const {gfm}=require('turndown-plugin-gfm');
const {imageSize}=require('image-size');
const syntax=require('./syntax-highlighter.cjs');
const graphics=require('./graphic-blocks.cjs');
function imageDimensions(bytes){try{const size=imageSize(bytes),rotated=size.orientation>=5&&size.orientation<=8,width=rotated?size.height:size.width,height=rotated?size.width:size.height;return Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0&&width<=1000000&&height<=1000000?{width,height}:null;}catch{return null;}}
const md=new MarkdownIt({html:false,linkify:true,breaks:false,typographer:false,highlight:(text,language)=>syntax.highlight(text,language)});
// A page break is an explicit block marker in NoteMind's Markdown format.
md.block.ruler.before('paragraph','notemind_page_break',(state,startLine,endLine,silent)=>{const start=state.bMarks[startLine]+state.tShift[startLine],end=state.eMarks[startLine];if(state.sCount[startLine]-state.blkIndent>3||!/^\\newpage[ \t]*$/.test(state.src.slice(start,end)))return false;if(silent)return true;const token=state.push('notemind_page_break','hr',0);token.block=true;token.map=[startLine,startLine+1];state.line=startLine+1;return true;});
// Markdown tables use a safe, attribute-free line break for multiline entries.
md.inline.ruler.before('emphasis','table_break',(state,silent)=>{const match=state.src.slice(state.pos).match(/^<br\s*\/?\s*>/i);if(!match)return false;if(!silent)state.push('hardbreak','br',0);state.pos+=match[0].length;return true;});
md.inline.ruler.before('emphasis','highlight',(state,silent)=>{const start=state.pos;if(state.src.slice(start,start+2)!=='==')return false;const end=state.src.indexOf('==',start+2);if(end<start+3||state.src.slice(start+2,end).includes('\n'))return false;if(!silent){state.push('mark_open','mark',1);const token=state.push('text','',0);token.content=state.src.slice(start+2,end);state.push('mark_close','mark',-1);}state.pos=end+2;return true;});
// Underline is the one inline HTML tag kept: <u>…</u> inside a single inline run, so the rest of the text stays escaped.
md.inline.ruler.before('emphasis','underline',(state,silent)=>{const rest=state.src.slice(state.pos);if(/^<u>/i.test(rest)&&/<\/u>/i.test(rest.slice(3))){if(!silent){state.push('u_open','u',1);(state.notemindUnderlines ||= []).push(state.level);}state.pos+=3;return true;}if(/^<\/u>/i.test(rest)&&state.notemindUnderlines?.at(-1)===state.level){if(!silent){state.notemindUnderlines.pop();state.push('u_close','u',-1);}state.pos+=4;return true;}return false;});
md.core.ruler.after('inline','tasks',state=>{for(let i=0;i<state.tokens.length;i++){const t=state.tokens[i];if(t.type!=='inline'||state.tokens[i-1]?.type!=='paragraph_open'||state.tokens[i-2]?.type!=='list_item_open')continue;const first=t.children?.[0];if(first?.type!=='text'||!/^\[[ xX]\] /.test(first.content))continue;const checked=first.content[1].toLowerCase()==='x';first.content=first.content.slice(4);const input=new state.Token('task_check','input',0);input.meta={checked};t.children.unshift(input);state.tokens[i-2].attrSet('class','task-item');}});
md.renderer.rules.task_check=(tokens,index)=>'<input type="checkbox" aria-label="Complete task"'+(tokens[index].meta.checked?' checked':'')+' contenteditable="false"> ';
// A fence naming a graphic kind (```timeline) renders as that graphic; its source is kept for saving.
const fenceRule=md.renderer.rules.fence;
// An unclosed graphic fence stays ordinary code, so it never hides the rest of the note.
md.core.ruler.push('notemind_graphic_fences',state=>{for(const t of state.tokens)if(t.type==='fence'&&graphics.kindOf(t.info)&&!graphics.closed(t,state.src))t.meta={...t.meta,unclosedGraphic:true};});
md.renderer.rules.fence=(tokens,index,options,env,self)=>{const t=tokens[index],kind=!t.meta?.unclosedGraphic&&graphics.kindOf(t.info);return kind?graphics.html(kind,t.content,t.markup,{theme:env.graphicTheme,maxWidth:env.graphicMaxWidth},t.info):fenceRule(tokens,index,options,env,self);};
// Markdown normalizes destinations; storage keeps the exact owned filename.
function resolveAssetName(name,...owners){
 if(typeof name!=='string')return null;
 for(const owner of owners)if(owner&&Object.hasOwn(owner,name))return name;
 if(/^(?:[a-z][a-z0-9+.-]*:|\/|\\)/i.test(name))return null;
 let decoded;try{decoded=decodeURIComponent(name);}catch{return null;}
 if(decoded===name||/^(?:[a-z][a-z0-9+.-]*:|\/|\\)/i.test(decoded))return null;
 for(const owner of owners)if(owner&&Object.hasOwn(owner,decoded))return decoded;
 return null;
}
const mime=name=>({'png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg','svg':'image/svg+xml','gif':'image/gif','webp':'image/webp','bmp':'image/bmp','avif':'image/avif'})[name.split('.').pop().toLowerCase()];
const imageWidth=value=>Number.isInteger(value)&&value>=16&&value<=8192?value:null;
md.renderer.rules.image=(tokens,index,options,env)=>{const t=tokens[index],given=t.attrGet('src'),name=resolveAssetName(given,env.assets),data=name===null?undefined:env.assets[name],type=mime(name||given);if(!data||!type)return '<span class="missing-image">'+md.utils.escapeHtml(t.content||'Image')+'</span>';const src=env.imageUrl?env.imageUrl(name,data,type):'data:'+type+';base64,'+data;const size=env.imageSize?.(name,data,type),dimensions=size?' width=\"'+size.width+'\" height=\"'+size.height+'\"':'',width=imageWidth(env.meta?.imageWidths?.[name]);const image='<img'+dimensions+(width?' data-image-width style=\"width:'+width+'px\"':'')+' data-asset="'+md.utils.escapeHtml(name)+'" src="'+md.utils.escapeHtml(src)+'"'+(env.imageUrl?' loading="lazy" decoding="async"':'')+' alt="'+md.utils.escapeHtml(t.content)+'">';const pane=env.meta?.graphicsPanes?.[name],floating=pane?.docked===false||(pane?.docked===undefined&&pane?.inkOnly===true);return pane||env.assets?.[name+'.json']?'<span class="graphics-pane'+(pane?.inkOnly===true?' ink-only':'')+(floating?' floating-graphics':'')+'" data-graphics-pane="'+md.utils.escapeHtml(name)+'" contenteditable="false" role="group" aria-label="Graphics pane">'+image+'<button type="button" data-editor-control="graphics" data-edit-graphics="" title="Edit this drawing in the capture pane">Edit in Wacom</button></span>':image;};
const td=new Turndown({headingStyle:'atx',codeBlockStyle:'fenced',bulletListMarker:'-',emDelimiter:'*'});td.use(gfm);td.addRule('embedded',{filter:'img',replacement:(_,n)=>'!['+(n.getAttribute('alt')||'Image').replace(/\]/g,'\\]')+']('+md.normalizeLink(n.getAttribute('data-asset')||n.getAttribute('src')||'')+')'});
md.renderer.rules.notemind_page_break=()=>'<hr class="notemind-page-break" data-page-break>\n';
// These extra Markdown forms belong to element replacement rules. Text nodes
// containing the same characters must stay literal after saving and reopening.
const escapeText=td.escape.bind(td);td.escape=text=>escapeText(text).replace(/(\\*)([<>~])/g,(_,slashes,character)=>slashes+(slashes.length%2?'':'\\')+character);
// A line break inside a heading stays in the heading as <br>; a trailing one is only the editor's empty-line placeholder.
const headingOf=n=>{for(let p=n.parentNode;p;p=p.parentNode)if(/^H[1-6]$/.test(p.nodeName))return p;return null;};
const lastLine=n=>{for(let s=n.nextSibling;s;s=s.nextSibling){if(s.nodeName==='BR'||s.nodeType===1&&s.hasAttribute&&s.hasAttribute('data-editor-control'))continue;if(s.nodeType===3&&!s.nodeValue.replace(/[\s\u00a0]/g,''))continue;return false;}const p=n.parentNode;return !p||/^H[1-6]$/.test(p.nodeName)||lastLine(p);};
td.addRule('headingBreak',{filter:n=>n.nodeName==='BR'&&!!headingOf(n),replacement:(_,n)=>lastLine(n)?'':'<br>'});
td.addRule('task',{filter:n=>n.nodeName==='INPUT'&&n.getAttribute('type')==='checkbox',replacement:(_,n)=>n.checked?'[x] ':'[ ] '});
td.addRule('underline',{filter:['u','ins'],replacement:content=>content.trim()?'<u>'+content+'</u>':content});
td.addRule('strike',{filter:['del','s','strike'],replacement:content=>content.trim()?'~~'+content+'~~':content});
td.addRule('highlight',{filter:'mark',replacement:content=>'=='+content+'=='});
td.addRule('pageBreak',{filter:n=>n.nodeType===1&&n.hasAttribute('data-page-break'),replacement:()=> '\n\n\\newpage\n\n'});
const graphicNode=n=>n.nodeType===1&&n.hasAttribute('data-graphic')&&n.hasAttribute('data-source'),graphicMarkdown=(_,n)=>'\n\n'+graphics.markdownOf(n)+'\n\n';td.addRule('graphic',{filter:graphicNode,replacement:graphicMarkdown});
// A graphic without any text is still a block, never blank.
const blankGraphic=td.rules.blankRule.replacement;td.rules.blankRule.replacement=(content,n)=>graphicNode(n)?graphicMarkdown(content,n):blankGraphic(content,n);
td.addRule('editorControls',{filter:n=>n.hasAttribute('data-editor-control'),replacement:()=>''});
td.addRule('attachment',{filter:n=>n.nodeName==='A'&&n.hasAttribute('data-attachment'),replacement:(_,n)=>'['+(n.getAttribute('data-title')||'Attachment').replace(/[\\[\]]/g,'\\$&')+']('+md.normalizeLink(n.getAttribute('data-attachment'))+')'});
td.addRule('tables',{filter:'table',replacement:(_,node)=>{const rows=Array.from(node.querySelectorAll('tr')).filter(row=>row.closest('table')===node).map(row=>Array.from(row.children).filter(n=>['TD','TH'].includes(n.nodeName)).map(n=>td.turndown(n.innerHTML).trim().replace(/ *\n/g,'<br>').replace(/\|/g,'\\|')));if(!rows.length)return '';const width=Math.max(...rows.map(r=>r.length));const line=row=>'| '+Array.from({length:width},(_,i)=>row[i]||'').join(' | ')+' |';return '\n\n'+[line(rows[0]),line(Array(width).fill('---')),...rows.slice(1).map(line)].join('\n')+'\n\n';}});
const linkOpen=md.renderer.rules.link_open || ((tokens,i,opts,env,self)=>self.renderToken(tokens,i,opts));
md.renderer.rules.link_open=(tokens,i,opts,env,self)=>{const t=tokens[i],given=t.attrGet('href'),href=resolveAssetName(given,env.assets,env.metadataAttachments?env.meta?.attachments:null)||given;if((Object.hasOwn(env.assets||{},href)&&env.assets[href]||env.metadataAttachments&&Object.hasOwn(env.meta?.attachments||{},href)&&env.meta.attachments[href])&&!mime(href)){const info=env.meta?.attachments?.[href]||{},title=info.title || tokens[i+1]?.content || href.split('/').pop();t.attrSet('data-attachment',href);t.attrSet('data-title',title);t.attrSet('contenteditable','false');t.attrSet('class','attachment-card');const thumbName=resolveAssetName(info.thumbnail,env.assets),thumb=thumbName!==null&&env.assets[thumbName],thumbUrl=thumb&&(env.imageUrl?env.imageUrl(thumbName,thumb,'image/png'):'data:image/png;base64,'+thumb),size=thumb&&env.imageSize?.(thumbName,thumb,'image/png'),dimensions=size?' width="'+size.width+'" height="'+size.height+'"':'';return linkOpen(tokens,i,opts,env,self)+(thumb?'<img alt="PDF preview" data-asset="'+md.utils.escapeHtml(thumbName)+'" src="'+md.utils.escapeHtml(thumbUrl)+'"'+dimensions+(env.imageUrl?' loading="lazy" decoding="async"':'')+'>':'')+'<span class="attachment-label">'+(info.pages?md.utils.escapeHtml(String(info.pages))+' pages · ':'');}return linkOpen(tokens,i,opts,env,self);};
md.renderer.rules.link_close=(tokens,i,opts,env,self)=>{let depth=1,open;for(let j=i-1;j>=0;j--){if(tokens[j].type==='link_close')depth++;if(tokens[j].type==='link_open'&&!--depth){open=tokens[j];break;}}return (open?.attrGet('data-attachment')?'</span>':'')+'</a>';};
function render(text,assets={},meta={},imageUrl,imageSize,{metadataAttachments=false,graphicTheme,graphicMaxWidth}={}){return md.render(text,{assets,meta,imageUrl,imageSize,metadataAttachments,graphicTheme,graphicMaxWidth});}
function toMarkdown(html){return td.turndown(html);}
// `metadata` is the Markdown metadata codec (FORMAT.md): the editor's source view and the MindSuite web reader use it.
module.exports={render,toMarkdown,md,mime,imageDimensions,imageWidth,syntax,resolveAssetName,graphics,metadata:require('./markdown-metadata.cjs')};
