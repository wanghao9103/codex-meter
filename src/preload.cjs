'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('meter', {
  get: () => ipcRenderer.invoke('meter:get'),
  refresh: () => ipcRenderer.invoke('meter:refresh'),
  hide: () => ipcRenderer.invoke('meter:hide'),
  details: () => ipcRenderer.invoke('meter:details'),
  menu: () => ipcRenderer.invoke('meter:menu'),
  drag: {
    start: () => ipcRenderer.invoke('meter:drag', 'start'),
    move: session => ipcRenderer.invoke('meter:drag', 'move', session),
    end: session => ipcRenderer.invoke('meter:drag', 'end', session),
    cancel: session => ipcRenderer.invoke('meter:drag', 'cancel', session)
  },
  saveSettings: value => ipcRenderer.invoke('meter:settings', value),
  chooseCodex: () => ipcRenderer.invoke('meter:choose'),
  help: () => ipcRenderer.invoke('meter:help'),
  enableTray: () => ipcRenderer.invoke('meter:enable-tray'),
  onState: callback => { const listener = (_, state) => callback(state); ipcRenderer.on('meter:state', listener); return () => ipcRenderer.removeListener('meter:state', listener); },
  onPage: callback => { const listener = (_, page) => callback(page); ipcRenderer.on('meter:page', listener); return () => ipcRenderer.removeListener('meter:page', listener); }
});
