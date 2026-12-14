'use strict';
const { app, clipboard, dialog, BrowserWindow, ipcMain, protocol, net, safeStorage, session, systemPreferences, powerMonitor, powerSaveBlocker, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { Station } = require('./radio/station');
const { MODELS, LIST, profile } = require('./radio/models');
const { listPorts } = require('./radio/usb-link');
const { TciServer } = require('./tci/server');
const { TxPacer, floatToPcm } = require('./audio/resample');
const { SimRadio } = require('./sim/icom');
const { simUsb } = require('./sim/usb');
const { Settings } = require('./settings');
const { Recorder } = require('./diag');

const UI = path.join(__dirname, '..', 'renderer');
const MAC = process.platform === 'darwin';
let win, settings, sim, pacer, pacerFor = null, awake = null, quitting = false;
const rig = new Station();
const tci = new TciServer(rig);
const diag = new Recorder(rig);

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

const send = (ch, v) => { if (win && !win.isDestroyed()) win.webContents.send(ch, v); };
const notice = (text) => { diag.event('Message shown: ' + text); send('notice', text); };
// A fault in the program must never leave the radio transmitting.
const fault = (e) => { diag.error(e); if (rig.pttOwner) rig.setPtt(false, 'app'); send('notice', 'Something went wrong inside RigDeck. Use "Send feedback" to save the details.'); };
process.on('uncaughtException', fault);
process.on('unhandledRejection', fault);

// ---- transmit audio ------------------------------------------------------
function checkSource() {
  const src = rig.state.data ? rig.state.modData1 : rig.state.modOff;
  const m = rig.model, want = m.netSrc, label = m.controls.modOff?.find?.(([, v]) => v === src)?.[0];
  if (m.family === 'yaesu' && !rig.state.data && !saidData) { saidData = true; return notice(`In plain ${rig.state['mode' + rig.state.vfo]} the radio may send its own microphone, not this computer. Press Data to send computer audio.`); }
  if (src !== undefined && src !== want && label !== 'M+U') notice(`The radio is taking transmit audio from another input, not this computer. Set "Audio from" to ${m.link === 'lan' ? 'Net' : 'USB'} on the Transmit page.`);
}
let saidData = false;
function startAudio(who) {
  if (pacerFor) return;
  pacerFor = who;
  pacer = new TxPacer(rig.state.txRate, (pcm) => rig.sendAudio(pcm));
  pacer.start();
  checkSource();
}
function stopAudio(who) { if (pacerFor === who) { pacer.stop(); pacerFor = null; } }

rig.on('change', (c) => {
  send('state', c);
  if (c.ptt === false && pacerFor) stopAudio(pacerFor);
  if ('link' in c) {
    if (c.link === 'online') awake ??= powerSaveBlocker.start('prevent-app-suspension');
    else if (awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
  }
});
rig.on('audio', (pcm) => send('audio', pcm));
rig.on('tx-audio', (pcm) => { if (!rig.state.simulated) send('tx-audio', pcm); });   // on to the radio's USB sound device
rig.on('scope', (s) => send('scope', s));
rig.on('notice', (t) => send('notice', t));
let reach = '';
tci.on('status', (s) => { reach = s.addresses.join(); send('tci', s); });
// Changing Wi-Fi or plugging in a cable changes the address without telling us.
setInterval(() => { const s = tci.status(); if (s.addresses.join() !== reach) { reach = s.addresses.join(); send('tci', s); } }, 5000).unref();
tci.on('blocked', () => notice('A TCI program tried to transmit. Turn on "Let TCI programs transmit" to allow it.'));
tci.on('frozen', () => notice('The TCI program stopped responding while transmitting, so the radio was put back to receive.'));
tci.on('tx-audio-start', (id) => startAudio('tci:' + id));
tci.on('tx-audio-stop', (id) => stopAudio('tci:' + id));
tci.on('tx-audio', (f, id) => { if (pacerFor === 'tci:' + id) pacer.push(f); });

async function restartTci() {
  await tci.stop();
  const s = settings.data;
  if (s.tciOn) await tci.start({ port: s.tciPort, lan: s.tciLan, allowTx: s.tciTx });
}

// ---- what the window may ask for -------------------------------------------
const RIG = new Set(['set', 'setFreq', 'setMode', 'setData', 'setAntenna', 'selectVfo', 'swapVfos', 'equalVfos', 'selectBand', 'sendCw', 'stopCw', 'power', 'syncVfos', 'setScopeSpan']);
const api = {
  hello: () => ({ problem: settings.problem, models: LIST.map(profile), state: rig.state, settings: settings.forUi(), tci: tci.status(), platform: process.platform, version: app.getVersion() }),
  rig: (name, ...args) => { if (RIG.has(name)) return Promise.resolve(rig[name](...args)).then(() => undefined); },
  async ptt(on, withMic) {
    if (!on) { await rig.setPtt(false, 'app'); return; }
    const ok = await rig.setPtt(true, 'app', !!withMic);
    if (ok && withMic && rig.state.ptt) startAudio('app');
  },
  agree: () => { settings.save({ agreed: new Date().toISOString() }); return settings.forUi(); },
  understand(id) { settings.save({ understood: { ...settings.data.understood, [id]: new Date().toISOString() } }); return settings.forUi(); },
  quit: () => app.quit(),
  ports: () => listPorts().catch(() => []),
  async connect(form) {
    const model = MODELS[form.model];
    if (!model) return;
    // The window asks first; this makes sure a real radio is never opened without it.
    if (!settings.data.agreed || (!model.tested && !settings.data.understood[model.id])) return;
    saidData = false;
    diag.begin(model.name);
    if (model.link === 'usb') {
      settings.save({ model: model.id, rigs: { ...settings.data.rigs, [model.id]: { path: form.path, baud: form.baud, from: form.from, to: form.to } } });
      const r = settings.data.rigs[model.id];
      rig.txLimitMs = settings.data.txLimitMin * 60000;
      rig.connect(model.id, { path: r.path, baud: r.baud });
      return settings.forUi();
    }
    if (form.password) settings.setPassword(form.password);
    const password = form.password || settings.getPassword();
    if (!form.remember) settings.setPassword('');
    settings.save({ model: model.id, host: form.host.trim(), port: form.port, username: form.username, remember: form.remember });
    const s = settings.data;
    if (!s.host) return;
    rig.txLimitMs = s.txLimitMin * 60000;
    rig.connect(model.id, { host: s.host, port: s.port, username: s.username, password, rxRate: s.rxRate, txRate: s.txRate });
    return settings.forUi();
  },
  async simulate(id) {
    const model = MODELS[id];
    if (!model) return;
    saidData = false;
    diag.begin(model.name + ', simulated');
    if (model.link === 'usb') {
      const pretend = simUsb(model);
      rig.connect(model.id, { path: 'simulated', Port: pretend.Port });
      const link = rig.lan;
      pretend.onAudio = (pcm) => link.pushAudio(pcm);
      rig.patch({ simulated: true });
      return;
    }
    if (!sim) { sim = new SimRadio(); sim.entry = await sim.start(); }
    rig.txLimitMs = settings.data.txLimitMin * 60000;
    rig.connect(model.id, { host: '127.0.0.1', port: sim.entry, username: 'demo', password: 'demo7700', rxRate: 16000, txRate: 8000 });
    rig.patch({ simulated: true });
  },
  async report(note, checks) {
    const text = diag.report({ checks, station: rig, settings, tci: tci.status(), version: app.getVersion(), note: String(note).slice(0, 4000) });
    const name = `RigDeck-report-${rig.model.id}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
    const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Save the report', defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Text', extensions: ['txt'] }] });
    if (canceled || !filePath) return null;
    try { await fs.promises.writeFile(filePath, text); } catch (e) { return { error: `Could not save it there (${e.code}). Choose another folder.` }; }
    return { saved: path.basename(filePath) };
  },
  copyTci(at) {
    const s = tci.status();
    if (!s.addresses.includes(at)) return null;
    clipboard.writeText(`${at}:${s.port}`);
    return `${at}:${s.port}`;
  },
  disconnect: () => rig.disconnect(),
  probeMeters: () => rig.probeMeters(),
  async save(p) {
    const before = { ...settings.data };
    settings.save(p);
    const s = settings.data;
    rig.txLimitMs = s.txLimitMin * 60000;
    if (['tciOn', 'tciPort', 'tciLan'].some((k) => before[k] !== s[k])) await restartTci();
    else if (before.tciTx !== s.tciTx) tci.setAllowTx(s.tciTx);
    send('tci', tci.status());
    return settings.forUi();
  },
  async micAccess() { return !MAC || systemPreferences.askForMediaAccess('microphone'); }
};
ipcMain.handle('api', (e, name, ...args) => {
  if (!e.senderFrame?.url.startsWith('app://ui/') || !Object.hasOwn(api, name)) throw new Error('Not allowed');
  return api[name](...args);
});
// What the radio's USB sound device hears, captured by the window.
ipcMain.on('heard', (e, chunk) => {
  if (!(chunk instanceof Float32Array) || chunk.length > 48000 || !rig.lan?.usb || rig.state.simulated) return;
  rig.lan.pushAudio(floatToPcm(chunk));
});
ipcMain.on('mic', (e, chunk) => { if (pacerFor === 'app' && chunk instanceof Float32Array) pacer.push(chunk); });

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 1080, minHeight: 700, backgroundColor: '#17181a', show: false, title: 'RigDeck',
    ...(MAC ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 16, y: 15 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#17181a', symbolColor: '#b9b8b2', height: 44 } }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false }
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // If the window dies, so does the operator's way to let go of the key.
  win.webContents.on('render-process-gone', () => { rig.setPtt(false, 'app'); win.reload(); });
  win.on('unresponsive', () => { if (rig.pttOwner === 'app') rig.setPtt(false, 'app'); });
  win.on('closed', () => { win = null; });
  win.loadURL('app://ui/index.html');
}

app.whenReady().then(async () => {
  settings = new Settings(app.getPath('userData'), safeStorage, ['TCI Console', 'IC-7700 Remote'].map((n) => path.join(app.getPath('appData'), n)));
  rig.select(settings.data.model);
  protocol.handle('app', (req) => {
    const file = path.normalize(path.join(UI, decodeURIComponent(new URL(req.url).pathname)));
    if (!file.startsWith(UI + path.sep)) return new Response('', { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });
  const ours = (wc) => wc?.getURL().startsWith('app://ui/');
  session.defaultSession.setSpellCheckerEnabled(false);      // on Windows it would download a dictionary
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(ours(wc) && ['media', 'speaker-selection'].includes(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => ours(wc) && ['media', 'speaker-selection'].includes(perm));
  Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  powerMonitor.on('suspend', () => rig.disconnect());
  settings.onProblem = notice;
  createWindow();
  await restartTci();
  app.on('activate', () => { if (!win) createWindow(); });
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (e) => {
  if (quitting) return;
  quitting = true;
  const live = !!rig.lan;
  rig.disconnect();
  tci.stop();
  // Leave time for the goodbye packets, or the radio may stay "busy".
  if (live) { e.preventDefault(); setTimeout(() => app.quit(), 900); }
});
