const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('passwordWindow',{
 info:()=>ipcRenderer.invoke('password-info'),
 submit:values=>ipcRenderer.invoke('password-submit',values),
 cancel:()=>ipcRenderer.invoke('password-cancel'),
});
