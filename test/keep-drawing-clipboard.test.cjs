'use strict';
// Strokes copied from a drawing with a picture behind them are pasted without it: the paste has to know that there was one.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const graphics=require('../src/shared/graphics-pane.js'),{drawingClipboard}=require('../src/main/drawing-clipboard-native.cjs'),{readClipboardInk}=require('../src/ink/drawing-clipboard.cjs');
test('a copied drawing says that the picture behind it was left',async()=>{
 let items;class ClipboardItem{constructor(data){this.data=data;this.types=Object.keys(data);}async getType(type){const value=this.data[type];return value instanceof Blob?value:new Blob([value]);}}
 const png=fs.readFileSync(require.resolve('./fixtures/ocr-english.png')),api=drawingClipboard({clipboard:{write:async value=>{items=value;},read:async()=>items},ClipboardItem,nativeImage:{createFromBuffer:()=>({isEmpty:()=>false,toPNG:()=>png})}});
 const ink=graphics.encodeBase64({aspect:2,strokes:[{colorHex:'#123456',width:3,points:[{x:0,y:0},{x:1,y:1}]}],backdrop:null}),copy=backdrop=>api.copy({png:png.toString('base64'),ink,region:{x:0,y:0,width:1,height:1},backdrop});
 await copy(true);const left=await api.read();assert.equal(left.backdropLeft,true);assert.equal(left.ink.strokes.length,1);assert.equal(Object.hasOwn(left.ink,'clipboardBackdropLeft'),false,'the strokes carry no mark of it');
 await copy(false);const whole=await api.read();assert.equal(whole.backdropLeft,undefined);assert.equal(whole.ink.strokes.length,1);
 assert.equal(readClipboardInk('<p>ordinary text</p>'),null);
});
