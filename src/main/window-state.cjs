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
module.exports={trackMaximized};
