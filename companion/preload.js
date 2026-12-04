// Narrow, asynchronous IPC bridge. No filesystem access or synchronous commands in the renderer.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  platform: process.platform,
  version: () => ipcRenderer.invoke('app-version'),
  pickFolder: defaultPath => ipcRenderer.invoke('pick-folder', { defaultPath }),
  hasFolder: root => ipcRenderer.invoke('local-authorized', { root }),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  getUpdateState: () => ipcRenderer.invoke('get-update-state'),
  updateApp: () => ipcRenderer.invoke('update-action'),
  onUpdate: callback => { const listener = (_event, state) => callback(state); ipcRenderer.on('update-state', listener); return () => ipcRenderer.removeListener('update-state', listener); },
  googleLogin: () => ipcRenderer.invoke('google-login'),
  ttsSpeak: (text, voice) => ipcRenderer.invoke('tts-speak', { text, voice }),
  ttsStop: () => ipcRenderer.invoke('tts-stop'),
  ttsVoices: () => ipcRenderer.invoke('tts-voices'),
  preview: (root,id,action,args) => ipcRenderer.invoke('local-preview',{root,id,action,args}),
  browser: (root,id,action) => ipcRenderer.invoke('test-browser', {root,id,action}),
  listDir: (root, path) => ipcRenderer.invoke('local-list', { root, path }),
  readFile: (root, path, tail) => ipcRenderer.invoke('local-read', { root, path, tail }),
  writeFile: (root, path, content, append) => ipcRenderer.invoke('local-write', { root, path, content, append }),
  runCommand: (root, command) => ipcRenderer.invoke('local-run', { root, command }),
  cancelCommand: () => ipcRenderer.invoke('local-cancel'),
});
