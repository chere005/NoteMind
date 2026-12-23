'use strict';
// What a menu item, or its shortcut, does. The menu and its shortcuts also work while the Welcome screen is up and the notes window
// waits hidden behind it, and on a Mac with no window open. A command sent to the hidden window acted unseen: Close Tab closed its
// tabs one by one and New Notepad made Notepads nobody saw. So there Close Tab closes Welcome, as it closes any window, and every
// other command brings the notes window up first.
function menuCommand({getWindow,welcome,reveal}){
 const notes=()=>{const win=getWindow();return win&&!win.isDestroyed()?win:null;};
 const hidden=win=>!win.isVisible()&&!win.isMinimized();
 // The window that a command about a window is for.
 const onScreen=()=>{const win=notes();return win&&hidden(win)?welcome.window():win;};
 const send=(...message)=>{
  const win=notes();if(!win)return;
  if(hidden(win)){reveal();welcome.dispose();}
  win.webContents.send(...message);
 };
 const command=id=>()=>{
  if(id==='welcome')welcome.show();
  else if(id==='closeTab'&&onScreen()!==notes())onScreen()?.close();
  else send('menu:command',id);
 };
 return {command,send,onScreen};
}
module.exports={menuCommand};
