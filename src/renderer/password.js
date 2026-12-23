'use strict';
(async()=>{
 const $=id=>document.getElementById(id),info=await window.passwordWindow.info();
 if(!info)return window.passwordWindow.cancel();
 const {mode,name}=info,manage=mode==='manage',create=mode==='create';
 $('title').textContent=create?'New Project':(mode==='set'?'Set password for ':info.earlier?'Earlier password for ':'Password for ')+'“'+name+'”';
 $('currentRow').hidden=!manage;$('confirmRow').hidden=mode==='unlock';$('remove').hidden=!manage;
 if(manage)$('passwordLabel').textContent='New password';
 $('ok').textContent=mode==='set'?'Set Password':manage?'Change Password':'Unlock';
 const showFolder=folder=>{$('folder').firstElementChild.textContent=folder;$('folder').title=folder;};
 if(create){
  $('nameRow').hidden=$('folderRow').hidden=false;$('name').value=name;showFolder(info.folder);
  $('passwordLabel').textContent='Password (optional)';$('ok').textContent='Create';
  // The note keeps its space while it is hidden, so nothing moves when a password is typed.
  const note=$('note');note.hidden=false;note.style.visibility='hidden';note.textContent='Saved as “Protected Project”. A forgotten password cannot be recovered.';
  const typed=()=>{const on=!!$('password').value;$('confirm').disabled=!on;if(!on)$('confirm').value='';note.style.visibility=on?'visible':'hidden';};
  $('password').addEventListener('input',typed);typed();
  $('choose').addEventListener('click',async()=>{const folder=await window.passwordWindow.chooseFolder();if(folder)showFolder(folder);});
 }else if(mode!=='unlock'){$('note').hidden=false;$('note').textContent='A forgotten password cannot be recovered.'+(mode==='set'?' Drafts and earlier versions kept by NoteMind are deleted.':'');}
 const first=$(create?'name':manage?'current':'password');first.focus();if(create)first.select();
 let busy=false;
 const send=async action=>{
  if(busy)return;busy=true;$('error').textContent='';for(const button of document.querySelectorAll('button'))button.disabled=true;
  const answer=await window.passwordWindow.submit({action,name:$('name').value,current:$('current').value,password:$('password').value,confirm:$('confirm').value}).catch(error=>({error:error.message}));
  busy=false;for(const button of document.querySelectorAll('button'))button.disabled=false;
  if(answer?.error){const wrong=answer.field?$(answer.field):first;$('error').textContent=answer.error;$('error').title=answer.error;wrong.focus();wrong.select();}
 };
 $('form').addEventListener('submit',event=>{event.preventDefault();void send(manage?'change':mode);});
 $('remove').addEventListener('click',()=>void send('remove'));
 $('cancel').addEventListener('click',()=>void window.passwordWindow.cancel());
 document.addEventListener('keydown',event=>{if(event.key==='Escape')void window.passwordWindow.cancel();});
})();
