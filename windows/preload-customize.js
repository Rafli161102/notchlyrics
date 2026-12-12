'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('CustomizationAPI', {
  get: () => ipcRenderer.invoke('customization:get'),
  update: (patch) => ipcRenderer.invoke('customization:update', patch || {}),
  reset: () => ipcRenderer.invoke('customization:reset'),
  exportTheme: () => ipcRenderer.invoke('customization:export'),
  importTheme: () => ipcRenderer.invoke('customization:import'),
  close: () => ipcRenderer.invoke('customization:close')
});
