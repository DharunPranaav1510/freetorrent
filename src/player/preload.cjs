// The bridge between the player's window and the app. Like the main window's,
// plus dropped files: only this script, never the page, learns their paths.
const { contextBridge, ipcRenderer, webUtils } = require('electron')

contextBridge.exposeInMainWorld('undertow', {
  call: (command, ...args) => ipcRenderer.invoke('undertow', command, args),
  listen: fn => { ipcRenderer.on('undertow', (event, message) => fn(message)) },
  /** Opens files that were really dropped here. A made-up File has no path. */
  drop: (files, add = false) => ipcRenderer.invoke('undertow-drop', [...files].map(file => webUtils.getPathForFile(file)).filter(Boolean), add === true)
})
