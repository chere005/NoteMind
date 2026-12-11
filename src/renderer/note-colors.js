// Automatic note colours (display only, never written to the file): each note gets one hue, picked from its id, for its headings,
// list markers, quotes and rules. Colours a note sets itself (an inline color, callouts, timelines) are left alone by the CSS.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.NoteMindNoteColors=api;})(typeof self!=='undefined'?self:this,function(){
  // OKLCH hues that read well as text on both the dark and the light page: blue, violet, magenta, rose, coral, teal, sky, purple.
  const HUES=[255,285,325,355,25,195,230,305];
  function hueFor(key){
    const text=String(key||'');if(!text)return HUES[0];
    let hash=0x811c9dc5;for(let i=0;i<text.length;i++){hash^=text.charCodeAt(i);hash=Math.imul(hash,0x01000193)>>>0;}
    return HUES[hash%HUES.length];
  }
  function apply(element,key){if(element)element.style.setProperty('--note-hue',String(hueFor(key)));}
  if(typeof window!=='undefined'&&typeof document!=='undefined')window.addEventListener('notemind-document',event=>apply(document.getElementById('rich'),event.detail?.noteId||event.detail?.path||''));
  return {HUES,hueFor,apply};
});
