'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const on = (ch) => (fn) => ipcRenderer.on(ch, (_, v) => fn(v));
contextBridge.exposeInMainWorld('radio', {
  call: (name, ...args) => ipcRenderer.invoke('api', name, ...args),
  mic: (chunk) => ipcRenderer.send('mic', chunk),
  heard: (chunk) => ipcRenderer.send('heard', chunk),
  onTxAudio: on('tx-audio'), onScope: on('scope'),
  onState: on('state'), onAudio: on('audio'), onTci: on('tci'), onNotice: on('notice')
});
