'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const renderer=require('../src/document/document-renderer.cjs');

const csv='[grow-ph.csv](file:///home-a/Documents/grow-ph.csv)';

test('file: and absolute-path Markdown links render as links showing only their text',()=>{
 const out=renderer.render(csv+' and [x](/home-a/x.csv)',{assets:{}}),html=out.html??out;
 assert.match(html,/<a href="file:\/\/\/home-a\/Documents\/grow-ph\.csv">grow-ph\.csv<\/a>/);
 assert.match(html,/<a href="\/home-a\/x\.csv">x<\/a>/);
 assert.ok(!html.includes('['),'no raw Markdown is left in the rendered view');
});

test('file: links round-trip to the same Markdown on save',()=>{
 for(const text of [csv,'[sp](file:///home-a/My%20Docs/a%20b.csv)','[p](/home-a/x.csv)']){
  const out=renderer.render(text,{assets:{}});
  assert.equal(renderer.toMarkdown(out.html??out,{}),text);
 }
});

test('dangerous schemes stay rejected',()=>{
 for(const url of ['javascript:alert(1)','vbscript:x','data:text/html,x','JaVaScRiPt:alert(1)']){
  const out=renderer.render('[bad]('+url+')',{assets:{}}),html=out.html??out;
  assert.ok(!/<a\b/.test(html),url+' must not become a link');
 }
});

test('the committed browser bundle is rebuilt with the file: link rule',()=>{
 assert.ok(/validateLink=\w+=>\/\^file:\/i\.test/.test(fs.readFileSync(require.resolve('../src/generated/document-renderer.js'),'utf8')));
});

test('clicking a link: navigation stays blocked, web opens externally, local paths go through the validated opener',()=>{
 const main=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8');
 assert.match(main,/will-navigate',\(event,url\)=>\{event\.preventDefault\(\);external\(url\);\}/);
 assert.match(main,/\['https:','http:','mailto:'\]\.includes\(new URL\(url\)\.protocol\)\)void shell\.openExternal/);
 assert.match(main,/open-external[^\n]*\['https:','http:','mailto:'\]/);
 assert.ok(!/file:/.test(main.slice(main.indexOf('const external=url'),main.indexOf('const external=url')+200)),'the window itself never navigates to file:');
 const lib=fs.readFileSync(require.resolve('../src/renderer/notes-library.js'),'utf8');
 assert.match(lib,/window\.notemind\.openLinkPath\(href,doc\.path\|\|null\)/);
});
