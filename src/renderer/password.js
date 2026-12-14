'use strict';
(async()=>{
 const $=id=>document.getElementById(id),info=await window.passwordWindow.info();
 if(!info)return window.passwordWindow.cancel();
 const {mode,name}=info,manage=mode==='manage';
 $('title').textContent=(mode==='set'?'Set password for ':'Password for ')+'“'+name+'”';
 $('currentRow').hidden=!manage;$('confirmRow').hidden=mode==='unlock';$('remove').hidden=!manage;
 if(manage)$('passwordLabel').textContent='New password';
 $('ok').textContent=mode==='set'?'Set Password':manage?'Change Password':'Unlock';
 if(mode!=='unlock'){$('note').hidden=false;$('note').textContent='A forgotten password cannot be recovered.'+(mode==='set'?' Drafts and earlier versions kept by NoteMind are deleted.':'');}
 const first=$(manage?'current':'password');first.focus();
 let busy=false;
 const send=async action=>{
  if(busy)return;busy=true;$('error').textContent='';for(const button of document.querySelectorAll('button'))button.disabled=true;
  const answer=await window.passwordWindow.submit({action,current:$('current').value,password:$('password').value,confirm:$('confirm').value}).catch(error=>({error:error.message}));
  busy=false;for(const button of document.querySelectorAll('button'))button.disabled=false;
  if(answer?.error){$('error').textContent=answer.error;first.focus();first.select();}
 };
 $('form').addEventListener('submit',event=>{event.preventDefault();void send(manage?'change':mode);});
 $('remove').addEventListener('click',()=>void send('remove'));
 $('cancel').addEventListener('click',()=>void window.passwordWindow.cancel());
 document.addEventListener('keydown',event=>{if(event.key==='Escape')void window.passwordWindow.cancel();});
})();
