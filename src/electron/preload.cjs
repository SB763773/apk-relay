const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('apkRelay', {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  on: (channel, cb) => ipcRenderer.on(channel, (_, data) => cb(data)),
});
