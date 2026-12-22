const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('passwordWindow',{
 info:()=>ipcRenderer.invoke('password-info'),
 submit:values=>ipcRenderer.invoke('password-submit',values),
 chooseFolder:()=>ipcRenderer.invoke('password-folder'),
 cancel:()=>ipcRenderer.invoke('password-cancel'),
});
