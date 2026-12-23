'use strict';
// Whether a window counts as maximized for window.json. Windows and macOS say a minimized window is not maximized, so what it was
// before it was minimized is remembered.
function trackMaximized(win){
 let was=false,owed=false;
 const look=()=>{if(!win.isMinimized())was=win.isMaximized();};
 win.on('maximize',()=>{was=true;});
 for(const change of ['unmaximize','restore'])win.on(change,look);
 // Not every way to that size is announced (a window that opens zoomed, or is dragged to the full screen, on a Mac): it is looked at
 // whenever its size changed. A full-screen window keeps what it was before.
 win.on('resize',()=>{if(!win.isFullScreen())look();});
 return {
  // A window kept hidden takes its saved state at its first show (maximize() would show it). Closed before that, it still has it.
  atFirstShow(apply){owed=true;win.once('show',()=>{owed=false;apply();});},
  maximized:()=>owed||(win.isMinimized()?was||win.isMaximized():win.isMaximized()),
 };
}
// Whether a window kept at this place can be seen and held on one of these screens: its top edge on the screen's work area, with
// room for the title bar below it, and a good piece of its width. Any overlap is not enough: a window that stood against the edge
// of a screen since taken away still overlaps the next one by its invisible border (about 7 px on Windows).
const HOLD_WIDTH=120,TITLE_BAR=40,BORDER=8;
function reachable(kept,displays){
 return displays.some(({workArea:a})=>Math.min(kept.x+kept.width,a.x+a.width)-Math.max(kept.x,a.x)>=HOLD_WIDTH&&kept.y>=a.y-BORDER&&kept.y<=a.y+a.height-TITLE_BAR);
}
module.exports={trackMaximized,reachable};
