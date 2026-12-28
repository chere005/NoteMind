// The question before something is left out: what will be missing, a button that says what it does, and Cancel, which Return and Escape press.
// Gives true only for the named button.
(() => {
 window.NoteMindAsk=({title,message,lines=[],go})=>new Promise(resolve=>{
  const d=document.createElement('dialog');d.className='shell-dialog notes-dialog ask-before';d.setAttribute('role','alertdialog');
  const add=(tag,text,parent=d)=>{const node=document.createElement(tag);node.textContent=text;parent.appendChild(node);return node;};
  add('h2',title);for(const line of [message,...lines])add('p',line);
  const actions=add('div','');actions.className='dialog-actions';let yes=false;
  const cancel=add('button','Cancel',actions),button=add('button',go,actions);cancel.type=button.type='button';cancel.title='Change nothing';button.title=go;
  cancel.setAttribute('autofocus','');cancel.onclick=()=>d.close();button.onclick=()=>{yes=true;d.close();};
  d.addEventListener('close',()=>{d.remove();resolve(yes);});document.body.appendChild(d);d.showModal();cancel.focus();
 });
})();
