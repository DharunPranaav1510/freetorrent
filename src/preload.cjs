// The only bridge between the window and the app: one channel, two functions.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('undertow', {
  call: (command, ...args) => ipcRenderer.invoke('undertow', command, args),
  listen: fn => { ipcRenderer.on('undertow', (event, message) => fn(message)) }
})
