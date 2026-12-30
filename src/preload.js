'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const on = (ch) => (fn) => ipcRenderer.on(ch, (_, v) => fn(v));
contextBridge.exposeInMainWorld('radio', {
  call: (name, ...args) => ipcRenderer.invoke('api', name, ...args),
  mic: (chunk) => ipcRenderer.send('mic', chunk),
  heard: (chunk) => ipcRenderer.send('heard', chunk),
  onTxAudio: on('tx-audio'), onScope: on('scope'),
  onState: on('state'), onAudio: on('audio'), onTci: on('tci'), onCat: on('cat'), onVoice: on('voice'), onDsp: on('dsp'), onStats: on('stats'), onTape: on('tape'), onVu: on('vu'), onMicLevel: on('mic-level'), onClip: on('clip'), onNotice: on('notice'), onStations: on('stations'), onPsk: on('psk'), onHeard: on('heard'), onCw: on('cw'), onCwSent: on('cw-sent'), onCaption: on('caption'), onCaptions: on('captions'), onPeople: on('people'), onAgain: on('again'), onLoad: on('load'), onStation: on('station'), onUpdate: on('update')
});
