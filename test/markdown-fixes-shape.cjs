'use strict';
// For test/markdown-fixes-*.test.cjs: what a page says, whatever its elements are called, and random pages and Markdown from a fixed seed.
const domino=require('@mixmark-io/domino');
const page=domino.createDocument('<body></body>');
const BLOCK=/^(?:P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|TABLE|THEAD|TBODY|TR|TD|TH|HR|SECTION|ARTICLE)$/;
const FORMAT={STRONG:'b',B:'b',EM:'i',I:'i',S:'s',DEL:'s',U:'u',MARK:'m',CODE:'c'};
// A bare address is a link once it is read; its text says as much.
const linked=a=>{const href=a.getAttribute('href');let plain=href;try{plain=decodeURI(href);}catch{}return /^mailto:/.test(href)||[href,plain,plain.replace(/^mailto:/,'')].includes(a.textContent)||encodeURI(a.textContent)===href?'':'<'+href+'>';};
// Blocks as nested arrays, text as runs of [text, formatting]. White space carries no formatting; a paragraph alone in a list item is its text.
function shape(html){
 const root=page.createElement('div');root.innerHTML=html;
 function inline(nodes){
  const chars=[];
  const walk=(n,marks)=>{
   if(n.nodeType===3){for(const c of n.nodeValue.replace(/\u200b/g,''))chars.push([/[ \t\r\n]/.test(c)?' ':c,marks]);return;}
   if(n.nodeType!==1||n.hasAttribute('data-editor-control')||n.className==='notemind-callout-label')return;
   if(n.nodeName==='BR'){chars.push(['\n','']);return;}
   if(n.nodeName==='INPUT'){chars.push([n.hasAttribute('checked')?'\u2611':'\u2610','']);return;}
   if(n.nodeName==='IMG'||n.className==='missing-image'){chars.push(['<'+(n.getAttribute('data-image-source')??n.getAttribute('data-asset'))+'|'+(n.getAttribute('data-image-title')||'')+'>','']);if(n.nodeName==='IMG')return;}
   if(n.nodeName==='SUP'){chars.push(['<note '+(n.getAttribute('data-footnote-label')??n.getAttribute('data-notemind-footnote'))+'>','']);return;}
   const own=FORMAT[n.nodeName]||(n.nodeName==='A'?linked(n):n.getAttribute('data-color')||'');
   const next=own&&!marks.split(' ').includes(own)?(marks+' '+own).trim().split(' ').sort().join(' '):marks;
   // Code that shows == cannot lie inside a highlight.
   const seen=own==='c'&&n.textContent.includes('==')?next.split(' ').filter(mark=>mark!=='m').join(' '):next;
   for(const child of n.childNodes)walk(child,seen);
  };
  for(const n of nodes)walk(n,'');
  const kept=chars.filter(([c],i)=>{if(c!==' ')return true;for(let j=i-1;j>=0;j--)if(chars[j][0]!==' ')return j===i-1&&chars[j][0]!=='\n'&&chars.slice(i).some(([d])=>d!==' ')&&chars.slice(i).find(([d])=>d!==' ')[0]!=='\n';return false;});
  while(kept.at(-1)?.[0]==='\n')kept.pop();
  const runs=[];for(const [c,marks] of kept){const last=runs.at(-1);if(last&&(c===' '||last[1]===marks))last[0]+=c;else runs.push([c,c===' '?'':marks]);}
  return runs.map(([text,marks])=>marks?marks+':'+text:text);
 }
 function blocks(parent){
  const out=[];let run=[];const flush=()=>{const text=inline(run);if(text.length)out.push(text.join('|'));run=[];};
  for(const n of parent.childNodes){
   if(n.nodeType!==1||!BLOCK.test(n.nodeName)){run.push(n);continue;}
   flush();if(n.nodeName==='SECTION')continue;
   if(n.nodeName==='PRE'){const code=n.firstChild;out.push(['pre',(code.getAttribute?.('class')||''),code.getAttribute?.('data-info')||'',code.textContent.replace(/\n$/,'')]);continue;}
   const inner=blocks(n);
   if(/^(?:P|DIV|ARTICLE)$/.test(n.nodeName)){out.push(...inner);continue;}
   if(/^(?:THEAD|TBODY)$/.test(n.nodeName)){out.push(...inner);continue;}
   if(/^(?:H[1-6]|BLOCKQUOTE)$/.test(n.nodeName)&&!inner.length)continue;
   const name=/^T[DH]$/.test(n.nodeName)?'cell'+(/text-align:\s*(\w+)/.exec(n.getAttribute('style')||'')?.[1]||''):n.nodeName.toLowerCase();
   out.push([name+(n.nodeName==='OL'?n.getAttribute('start')||1:'')+(n.getAttribute('data-callout')||''),...inner]);
  }
  flush();return out;
 }
 return JSON.stringify(blocks(root));
}
// mulberry32: the same documents on every machine.
function random(seed){return ()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};}
const WORDS=['one','two','Three','x','a_b_c','snake_','_lead','2*3','C#','#tag','==','=','a==b','~','~~','*','**','_','`','``','[x]','[ ]','![p]','^[n]','^','!','(b)','<u>','<br>','<b','>','&','&amp;lt;','&amp;copy;','&amp;#35;','a&b;','\\','\\*','|','- d','+','1.','2)','---','===','Note:','"quoted"','end.','注意：','これは','「引用」','日本','😀','café','joe_smith@ex.com','https://x.y/b_c_d','http://a.b/~me/f_1.html?q=1&copy=2_','https://a.b/(c)_d','www.a_b.com','{width=3}','{color=red}','[^1]','[r]:','\\newpage','<!-- c -->'];
const escape=text=>text.replace(/&(?!amp;)/g,'&amp;').replace(/&amp;amp;/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
// The word list writes a typed `&lt;` as `&amp;lt;`: on the page it is the text "&lt;".
const word=text=>text.replace(/&amp;/g,'&');
// A page as the editor's commands, typing and pasting make it.
function pageHtml(next){
 const pick=list=>list[Math.floor(next()*list.length)],times=(max,make)=>Array.from({length:1+Math.floor(next()*max)},make).join('');
 const text=()=>escape(word(times(3,()=>pick(WORDS)+(next()<.45?' ':''))));
 const wrap=['strong','em','del','u','mark','strong','em','color'];
 const inline=depth=>times(3,()=>{
  const roll=next();if(roll<.5||depth>2)return text();if(roll<.56)return '<br>';if(roll<.62)return '<code>'+text()+'</code>';
  if(roll<.67)return '<a href="https://l.k/p_q">'+text()+'</a>';
  if(roll<.70)return '<span class="missing-image" data-image-source="img/a_b.png" data-image-alt="p" contenteditable="false">p</span>';
  const tag=pick(wrap);return tag==='color'?'<span class="nm-color nm-color-red" data-color="red">'+text()+'<strong>'+text()+'</strong></span>':'<'+tag+'>'+inline(depth+1)+'</'+tag+'>'+(next()<.1?'\u200b':'');
 });
 const item=depth=>{const roll=next(),nested=depth<2&&next()<.25?list(depth+1):'';
  if(roll<.12)return '<li><br>'+nested+'</li>';if(roll<.3)return '<li class="task-item"><input type="checkbox"'+(next()<.5?' checked':'')+'> '+(next()<.3?'<br>':inline(1))+nested+'</li>';
  if(roll<.4)return '<li><p>'+inline(1)+'</p><p>'+inline(1)+'</p>'+nested+'</li>';return '<li>'+inline(1)+nested+'</li>';};
 const list=depth=>{const tag=next()<.6?'ul':'ol';return '<'+tag+(tag==='ol'&&next()<.3?' start="4"':'')+'>'+times(3,()=>item(depth))+'</'+tag+'>';};
 const code=()=>'<pre><code'+(next()<.5?' class="language-js"':'')+'>'+(next()<.2?'':escape(times(3,()=>pick(['let x=1;','  ```','```','~~~','> ```','- a','','\\','&amp;lt;'])+'\n')))+'</code></pre>';
 const block=depth=>{const roll=next();
  if(roll<.4)return '<p>'+inline(0)+'</p>';if(roll<.5)return '<h2>'+inline(1)+'</h2>';if(roll<.72)return list(0);if(roll<.8)return code();
  if(roll<.87&&depth<2)return '<blockquote'+(next()<.4?' class="note-callout note-callout-tip" data-callout="TIP"><span class="notemind-callout-label" aria-hidden="true">Tip</span':'')+'>'+times(2,()=>block(depth+1))+'</blockquote>';
  if(roll<.94&&depth<1){const align=()=>next()<.4?' style="text-align:'+pick(['left','right','center'])+'"':'',columns=[align(),align()],row=tag=>'<tr>'+columns.map(style=>'<'+tag+style+'>'+inline(1)+'</'+tag+'>').join('')+'</tr>';return '<table><thead>'+row('th')+'</thead><tbody>'+times(2,()=>row('td'))+'</tbody></table>';}
  return '<p>'+text()+'</p>';};
 return times(5,()=>block(0)+(next()<.3?'\n':''));
}
// Markdown as people write it by hand.
const LINES=['- a','- b','  - c','    - d','* e','+ f','1. one','2. two','3) three','  5. x','-','  -','- [ ] t','- [x] ','- [ ]','# H #','## C \\#','text','more_text *it* __bo__','**Note:** x','a==b ==hi== c','> q','> - r','> > s','> [!NOTE]','> text','```','```js title="x y"','   ```','~~~','~~~~','    code','| a | b |','|:--|--:|','| 1 | 2 |','','','','','---','===','***','[r]: http://x.y "T"','[c]: # (comment)','[^1]: note text','[^2]: other','    more','see [r] and [^1]','![pic](https://a.b/c_d.png "T")','![gone](img/none.png)','<u>u</u> <br> x','<br>','<br><br>','a  ','b\\','[l](http://a.b/c_(d))','<https://a.b/c_d> https://a.b/c_d','&lt; &copy; &nope;','^[in *line*]','[red]{color=red}','\\newpage','x[^1]'];
const markdown=next=>Array.from({length:2+Math.floor(next()*12)},()=>LINES[Math.floor(next()*LINES.length)]).join('\n');
module.exports={shape,random,pageHtml,markdown,page};
