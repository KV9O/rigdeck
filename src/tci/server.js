'use strict';
// TCI 2.1 server (Expert Electronics' public spec), presenting whichever radio
// is connected as a one-receiver, two-channel transceiver. Audio streams both ways;
// there is no IQ stream, because these radios do not send one.
const { WebSocketServer } = require('ws');
const { EventEmitter } = require('node:events');
const os = require('node:os');
const { Resampler } = require('../audio/resample');
const { widthsFor, nearest, widthHz, widthIndex, calibrate } = require('../radio/civ');

const FORMATS = ['int16', 'int24', 'int32', 'float32'];
const BYTES = [2, 3, 4, 4];
const RATES = [8000, 12000, 24000, 48000];
const DEFAULT_SAMPLES = { 48000: 2048, 24000: 1024, 12000: 512, 8000: 256 };
const T = { RX: 1, TX: 2, CHRONO: 3 };
const modeList = (modes) => ['AM', 'LSB', 'USB', 'CW', 'CW-R', 'FM', 'DIGL', 'DIGU', 'RTTY', 'RTTY-R', 'PSK', 'PSK-R'].filter((m) => m.startsWith('DIG') || modes.includes(m)).map((m) => toTciMode(m, 0)).join(',');

const MAX_CLIENTS = 16;
const SILENT_MS = 5000;        // a transmitting program quiet for this long has frozen

const bool = (s) => /^(true|1)$/i.test(s);
const num = (s) => (s === undefined || s === '' || !Number.isFinite(Number(s)) ? null : Number(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pct = (raw) => Math.round((raw ?? 0) / 2.55);
const toDb = (raw) => Math.round((raw ?? 0) / 255 * 60 - 60);
const fromDb = (db) => (clamp(db, -60, 0) + 60) / 60 * 255;
const wpm = (raw) => Math.round(6 + (raw ?? 0) / 255 * 42);

function toTciMode(mode, data) {
  if (data && mode === 'USB') return 'DIGU';
  if (data && mode === 'LSB') return 'DIGL';
  return { FM: 'NFM', 'CW-R': 'CWR', 'RTTY-R': 'RTTYR', 'PSK-R': 'PSKR' }[mode] || mode;
}
function fromTciMode(name) {
  const n = String(name).toUpperCase();
  if (n === 'DIGU') return ['USB', 1];
  if (n === 'DIGL') return ['LSB', 1];
  const m = { NFM: 'FM', WFM: 'FM', SAM: 'AM', CWR: 'CW-R', CWL: 'CW-R', CWU: 'CW', RTTYR: 'RTTY-R', PSKR: 'PSK-R' }[n] || n;
  return ['LSB', 'USB', 'AM', 'FM', 'CW', 'CW-R', 'RTTY', 'RTTY-R', 'PSK', 'PSK-R'].includes(m) ? [m, 0] : null;
}

// A random page in a browser on this computer must not be able to key the
// transmitter. Browsers always name the page's site as the Origin. Programs send
// none, a plain name of their own, or (MacLoggerDX, for one) the address they are calling. An address made of
// letters doesn't count as that, since a hostile site can point its name here.
function fromProgram(origin, host) {
  if (!origin) return true;
  // A browser's Origin is always a full address or the word null, so a bare name is a program's.
  if (/^[\w][\w .()+-]{0,60}$/.test(origin)) return origin.toLowerCase() !== 'null';
  const m = /^(?:https?|wss?):\/\/([^/]+)\/?$/i.exec(origin);
  if (!m) return false;
  const at = m[1].toLowerCase();
  // Our own address, but not a page some other local web server is showing.
  const own = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?$/.exec(at);
  if (own) return !own[1] || own[1] === /:(\d+)$/.exec(String(host))?.[1];
  return /^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(at) && at === String(host).toLowerCase();
}

// Where other computers can reach this one, the likeliest first: an ordinary home
// network address, then VPNs, then networks that exist only inside this computer.
function addresses(nets = os.networkInterfaces()) {
  const rank = (name, a) => (/docker|veth|vmnet|vethernet|virtualbox|vmware|^bridge/i.test(name) ? 3
    : /^(utun|tun|tap|wg)|tailscale|zerotier|vpn/i.test(name) ? 2 : /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(a) ? 0 : 1);
  const all = Object.entries(nets).flatMap(([name, list]) => (list || [])
    .filter((a) => (a.family === 'IPv4' || a.family === 4) && !a.internal && !a.address.startsWith('169.254.'))
    .map((a) => ({ at: a.address, rank: rank(name, a.address) })));
  return [...new Set(all.sort((a, b) => a.rank - b.rank).map((a) => a.at))];
}

class TciServer extends EventEmitter {
  constructor(rig) {
    super();
    this.rig = rig;
    this.clients = new Set();
    this.allowTx = false;
    this.nextId = 1;
    this.deaf = rig.state.canTx === false;      // tell programs when the radio cannot transmit
    rig.on('change', (c) => this._changed(c));
    rig.on('audio', (pcm) => this._rxAudio(pcm));
    rig.on('online', () => { for (const c of this.clients) this._greet(c); });
    rig.on('offline', () => { for (const c of this.clients) { this._stopTx(c); this._send(c, 'stop'); } });
  }

  start({ port = 50001, lan = false, allowTx = false }) {
    this.allowTx = allowTx;
    return new Promise((res) => {
      const open = (host, at) => new WebSocketServer({
        port: at, host, maxPayload: 1 << 20, perMessageDeflate: false,
        verifyClient: ({ origin, req }) => { const ok = fromProgram(origin, req.headers.host); if (!ok) this.emit('refused'); return ok; }
      });
      const w = open(lan ? '0.0.0.0' : '127.0.0.1', port);
      w.once('listening', () => {
        this.wss = w; this.lan = lan;
        // Some programs take "localhost" to mean this computer's IPv6 address only. Not every computer has one.
        const six = open('::1', w.address().port), ready = () => { this._status(); res({ ok: true, port: w.address().port }); };
        six.once('listening', () => { this.six = six; ready(); });
        six.on('error', () => { if (this.six !== six) ready(); });
        six.on('connection', (ws, req) => this._join(ws, req));
      });
      w.on('error', (e) => {
        this.error = e.code === 'EADDRINUSE' ? `Port ${port} is already used by another program` : e.message;
        this._status();
        res({ ok: false, error: this.error });
      });
      w.on('connection', (ws, req) => this._join(ws, req));
    });
  }

  async stop() {
    this.error = null;
    for (const c of this.clients) c.ws.terminate();
    if (this.wss) await new Promise((r) => this.wss.close(r));
    if (this.six) await new Promise((r) => this.six.close(r));
    this.wss = this.six = null;
    this._status();
  }

  setAllowTx(v) {
    this.allowTx = v;
    if (!v) for (const c of this.clients) this._stopTx(c);
    if (!v && this.cwSent) { this.cwSent = false; this.rig.stopCw(); }      // Morse still being sent counts too
    this._all(`tx_enable:0,${v}`);
  }

  status() {
    return { running: !!this.wss, addresses: this.wss && this.lan ? addresses() : [], port: this.wss?.address()?.port ?? null, error: this.error || null, allowTx: this.allowTx,
      clients: [...this.clients].map((c) => ({ id: c.id, from: c.from, rx: c.rx, tx: c.tx })) };
  }
  _cal(which, raw) { return calibrate(which, raw, this.rig.model.cal); }
  _status() { this.emit('status', this.status()); }

  _join(ws, req) {
    if (this.clients.size >= MAX_CLIENTS) { ws.on('error', () => {}); return ws.close(1013, 'Too many programs'); }
    const c = { ws, since: Date.now(), used: new Set(), heard: Date.now(), id: this.nextId++, from: req.socket.remoteAddress?.replace('::ffff:', ''), rx: false, tx: false, rate: 48000, format: 3, channels: 2, samples: null, rxSens: 0, txSens: 0, count: 0 };
    this.clients.add(c);
    ws.on('pong', () => { c.heard = Date.now(); c.ponged = true; });
    ws.ping();
    ws.on('message', (data, binary) => {
      c.heard = Date.now();
      if (binary) this._txAudio(c, data);
      else for (const cmd of data.toString().split(';')) if (cmd.trim()) this._command(c, cmd.trim());
    });
    ws.on('error', () => {});
    ws.on('close', () => { this.emit('left', { seconds: Math.round((Date.now() - c.since) / 1000), used: [...c.used] }); this._stopTx(c); clearInterval(c.sensTimer); this.clients.delete(c); this._status(); });
    this._greet(c);
    this._status();
  }

  _send(c, text) { if (c.ws.readyState === 1) c.ws.send(text + ';'); }
  _all(text) { for (const c of this.clients) this._send(c, text); }

  _greet(c) {
    const out = (t) => this._send(c, t);
    out('protocol:ExpertSDR3,2.1');
    out(`device:${this.rig.state.radioName}`);
    out(`receive_only:${this.deaf}`);
    out('trx_count:1');
    out('channels_count:2');
    out('channel_count:2');        // older clients still look for the 1.x name
    out(`vfo_limits:${this.rig.model.fmin},${this.rig.model.fmax}`);
    out('if_limits:-24000,24000');
    out(`modulations_list:${modeList(this.rig.model.modes)}`);
    out('rx_enable:0,true');
    out(`tx_enable:0,${this.allowTx}`);
    for (const t of this._describe(Object.keys(this.rig.state))) out(t);
    out('audio_samplerate:48000');
    out(this.rig.online ? 'start' : 'stop');
    out('ready');
  }

  // TCI text for the given changed state keys.
  _describe(keys) {
    const s = this.rig.state, k = new Set(keys), out = [];
    const has = (...n) => n.some((x) => k.has(x));
    if (s.vfo === null) return out;
    const main = s.vfo, sub = main === 'A' ? 'B' : 'A';
    if (has('freq' + main, 'vfo') && s['freq' + main]) out.push(`dds:0,${s['freq' + main]}`, 'if:0,0,0', `vfo:0,0,${s['freq' + main]}`);
    if (has('freq' + sub, 'vfo') && s['freq' + sub]) out.push(`vfo:0,1,${s['freq' + sub]}`);
    if (has('freqA', 'freqB', 'vfo', 'split')) { const f = s['freq' + (s.split ? sub : main)]; if (f) out.push(`tx_frequency:${f}`); }
    if (has('mode' + main, 'vfo', 'data') && s['mode' + main]) out.push(`modulation:0,${toTciMode(s['mode' + main], s.data)}`);
    if (has('filterWidth', 'mode' + main) && s['mode' + main]) out.push(`rx_filter_band:0,${this._band().join(',')}`);
    const simple = [
      ['ptt', (v) => `trx:0,${v}`], ['rfPower', (v) => `drive:0,${pct(v)}`], ['tuner', (v) => `tune:0,${v === 2}`],
      ['rit', (v) => `rit_enable:0,${v}`], ['xit', (v) => `xit_enable:0,${v}`],
      ['split', (v) => `split_enable:0,${v}`], ['nb', (v) => `rx_nb_enable:0,${v}`], ['nr', (v) => `rx_nr_enable:0,${v}`],
      ['autoNotch', (v) => `rx_anf_enable:0,${v}`], ['manualNotch', (v) => `rx_nf_enable:0,${v}`], ['apf', (v) => `rx_apf_enable:0,${v > 0}`],
      ['agc', (v) => `agc_mode:0,${v === this.rig.model.agc.off ? 'off' : v === this.rig.model.agc.fast ? 'fast' : 'normal'}`], ['dialLock', (v) => `lock:0,${v}`],
      ['monitor', (v) => `mon_enable:${v}`], ['moniGain', (v) => `mon_volume:${toDb(v)}`], ['afGain', (v) => `volume:${toDb(v)}`],
      ['keySpeed', (v) => `cw_keyer_speed:${wpm(v)}`]
    ];
    for (const [key, f] of simple) if (k.has(key) && s[key] !== undefined) out.push(f(s[key]));
    if (k.has('ritOffset') && s.ritOffset !== undefined) out.push(`rit_offset:0,${s.ritOffset}`, `xit_offset:0,${s.ritOffset}`);
    if (k.has('keySpeed') && s.keySpeed !== undefined) out.push(`cw_macros_speed:${wpm(s.keySpeed)}`);
    return out;
  }

  _band() {
    const s = this.rig.state, mode = s['mode' + s.vfo];
    // Not every radio says how wide its filter is; then give the usual width.
    const list = this.rig.model.widths, own = list ? widthsFor(list, mode, s.data)?.[s.filterWidth - 1] : s.filterWidth === undefined ? undefined : widthHz(mode, s.filterWidth) || 12000;
    const w = (own === undefined ? { CW: 500, 'CW-R': 500, AM: 6000, RTTY: 500, 'RTTY-R': 500 }[mode] || (mode === 'FM' ? 0 : 2700) : own) || 12000;
    if (!mode) return [0, 2700];
    if (mode === 'AM' || mode === 'FM') return [-w / 2, w / 2];
    if (mode.startsWith('CW')) return [-w / 2, w / 2];
    const lo = Math.max(0, Math.round(1500 - w / 2));
    return mode === 'LSB' || mode === 'RTTY' || mode === 'PSK-R' ? [-(lo + w), -lo] : [lo, lo + w];
  }

  _changed(c) {
    if ('canTx' in c && this.deaf !== (c.canTx === false)) { this.deaf = !this.deaf; this._all(`receive_only:${this.deaf}`); }
    if (c.ptt === false) for (const cl of this.clients) if (cl.tx) this._stopTx(cl, false);
    if (!this.clients.size) return;
    for (const t of this._describe(Object.keys(c))) this._all(t);
  }

  _command(c, line) {
    const i = line.indexOf(':');
    const name = (i < 0 ? line : line.slice(0, i)).toLowerCase();
    const a = i < 0 ? [] : line.slice(i + 1).split(',').map((x) => x.trim()).filter((x) => x !== '');
    // Only the names of commands are kept, for the feedback report. Never what was in them.
    if (c.used.size < 30 && /^[a-z_]{1,40}$/.test(name)) c.used.add(name);
    const rig = this.rig, s = rig.state;
    const reply = (...keys) => { for (const t of this._describe(keys)) if (t.split(':')[0] === name) this._send(c, t); };
    // Commands whose first argument is the receiver number: we only have 0.
    const perRx = !/^(volume|mute|mon_|cw_(macros_(speed|delay|stop)|keyer)|audio_(samplerate|stream)|tx_stream|iq_samplerate|rx_sensors_enable|tx_sensors_enable|spot|cw_msg|start|stop|set_in_focus)/.test(name);
    if (perRx && a.length && a[0] !== '0') return;

    const toggles = { rit_enable: 'rit', xit_enable: 'xit', split_enable: 'split', rx_nb_enable: 'nb', rx_nr_enable: 'nr', rx_anf_enable: 'autoNotch', rx_nf_enable: 'manualNotch', lock: 'dialLock' };
    if (toggles[name]) {
      const key = toggles[name];
      if (a.length > 1) rig.set(key, bool(a[1]));
      return reply(key);
    }
    switch (name) {
      case 'vfo': {
        const ch = num(a[1]);
        if (ch !== 0 && ch !== 1) return;
        const v = ch === 0 ? s.vfo : s.vfo === 'A' ? 'B' : 'A';
        if (num(a[2]) !== null) rig.setFreq(num(a[2]), v);
        if (s['freq' + v]) this._send(c, `vfo:0,${ch},${s['freq' + v]}`);
        return;
      }
      case 'dds':
        if (num(a[1]) !== null) rig.setFreq(num(a[1]));
        return reply('freq' + s.vfo);
      case 'if':
        if (num(a[2]) && a[1] === '0') rig.setFreq(s['freq' + s.vfo] + num(a[2]));
        return this._send(c, `if:0,${a[1] || 0},0`);
      case 'modulation': {
        const m = a[1] && fromTciMode(a[1]);
        if (m) Promise.resolve(rig.setMode(m[0], s.filter || 1, s.vfo, m[1])).then(() => { if (!!s.data !== !!m[1]) return rig.setData(m[1]); }).then(() => reply('mode' + s.vfo));
        else reply('mode' + s.vfo);
        return;
      }
      case 'trx':
        if (a.length > 1) return bool(a[1]) ? this._startTx(c, (a[2] || '').toLowerCase() === 'tci') : this._stopTx(c);
        return this._send(c, `trx:0,${s.ptt}`);
      case 'tune':
        if (a.length > 1) {
          if (bool(a[1]) && !this._mayTx(c)) return this._send(c, 'tune:0,false');
          rig.set('tuner', bool(a[1]) ? 2 : 1);
        }
        return reply('tuner');
      case 'drive':
        if (num(a[1]) !== null) rig.set('rfPower', clamp(num(a[1]), 0, 100) * 255 / 100);
        return reply('rfPower');
      case 'rit_offset': case 'xit_offset':
        if (num(a[1]) !== null) rig.set('ritOffset', clamp(num(a[1]), -9999, 9999));
        return reply('ritOffset');
      case 'rx_channel_enable': return this._send(c, `rx_channel_enable:0,${a[1] || 0},${(a[1] || '0') === '0'}`);
      case 'rx_filter_band':
        if (num(a[1]) !== null && num(a[2]) !== null && s['mode' + s.vfo] !== 'FM') {
          const hz = Math.abs(num(a[2]) - num(a[1])), mode = s['mode' + s.vfo], list = rig.model.widths && widthsFor(rig.model.widths, mode, s.data);
          if (!rig.model.widths) rig.set('filterWidth', widthIndex(mode, hz)); else if (list) rig.set('filterWidth', nearest(list, hz));
        }
        return reply('filterWidth');
      case 'rx_apf_enable':
        if (a.length > 1) rig.set('apf', bool(a[1]) ? 2 : 0);
        return reply('apf');
      case 'agc_mode': {
        const g = rig.model.agc, v = { off: g.off, normal: g.normal, fast: g.fast }[(a[1] || '').toLowerCase()];
        if (v !== undefined) rig.set('agc', v);
        return reply('agc');
      }
      case 'volume':
        if (num(a[0]) !== null) rig.set('afGain', fromDb(num(a[0])));
        return reply('afGain');
      case 'mon_volume':
        if (num(a[0]) !== null) rig.set('moniGain', fromDb(num(a[0])));
        return reply('moniGain');
      case 'mon_enable':
        if (a.length) rig.set('monitor', bool(a[0]));
        return reply('monitor');
      case 'cw_keyer_speed': case 'cw_macros_speed':
        if (num(a[0]) !== null) rig.set('keySpeed', (clamp(num(a[0]), 6, 48) - 6) / 42 * 255);
        return reply('keySpeed');
      case 'cw_macros_speed_up': case 'cw_macros_speed_down': {
        const d = (num(a[0]) || 0) * (name.endsWith('up') ? 1 : -1);
        rig.set('keySpeed', (clamp(wpm(s.keySpeed) + d, 6, 48) - 6) / 42 * 255);
        return;
      }
      case 'cw_macros': return this._cw(c, a.slice(1).join(','));
      case 'cw_msg': {
        if (a.length < 4) return;
        const [call, times] = a[2].split('$');
        return this._cw(c, [a[1] === '_' ? '' : a[1], ...Array(clamp(num(times) || 1, 1, 9)).fill(call), a.slice(3).join(',')].join(' ').trim());
      }
      case 'cw_macros_stop': return rig.stopCw();
      case 'tx_enable': return this._send(c, `tx_enable:0,${this.allowTx}`);
      case 'rx_enable': return this._send(c, 'rx_enable:0,true');
      case 'audio_samplerate':
        if (RATES.includes(num(a[0]))) { c.rate = num(a[0]); c.up = c.down = null; }
        return this._send(c, `audio_samplerate:${c.rate}`);
      case 'audio_stream_sample_type': {
        const f = FORMATS.indexOf((a[0] || '').toLowerCase());
        if (f >= 0) c.format = f;
        return this._send(c, `audio_stream_sample_type:${FORMATS[c.format]}`);
      }
      case 'audio_stream_channels':
        if (num(a[0]) !== null) c.channels = clamp(Math.round(num(a[0])), 1, 2);
        return this._send(c, `audio_stream_channels:${c.channels}`);
      case 'audio_stream_samples':
        if (num(a[0]) !== null) c.samples = clamp(Math.round(num(a[0])), 100, 2048);
        return this._send(c, `audio_stream_samples:${this._samples(c)}`);
      case 'tx_stream_audio_buffering':
        if (num(a[0]) !== null) c.buffering = clamp(num(a[0]), 50, 500);
        return this._send(c, `tx_stream_audio_buffering:${c.buffering || 50}`);
      case 'audio_start': c.rx = true; c.up = null; c.pending = []; c.have = 0; this._send(c, 'audio_start:0'); return this._status();
      case 'audio_stop': c.rx = false; this._send(c, 'audio_stop:0'); return this._status();
      case 'rx_smeter':   // the 1.x way to ask for signal strength
        if (s.sMeter !== undefined) this._send(c, `rx_smeter:0,${a[1] || 0},${Math.round(this._cal('s', s.sMeter) - 73)}`);
        return;
      case 'rx_sensors_enable': case 'tx_sensors_enable':
        c[name.startsWith('rx') ? 'rxSens' : 'txSens'] = a.length && bool(a[0]) ? clamp(num(a[1]) || 200, 30, 1000) : 0;
        return this._sensors(c);
      case 'start': return this._send(c, rig.online ? 'start' : 'stop');
      default:   // unknown and unsupported commands are ignored, as the spec asks
    }
  }

  _samples(c) { return c.samples || DEFAULT_SAMPLES[c.rate]; }

  _sensors(c) {
    clearInterval(c.sensTimer);
    const every = Math.min(c.rxSens || 1e9, c.txSens || 1e9);
    if (every > 1000) return;
    c.sensTimer = setInterval(() => {
      const s = this.rig.state;
      if (!this.rig.online) return;
      if (c.rxSens && !s.ptt && s.sMeter !== undefined) {
        const dbm = (this._cal('s', s.sMeter) - 73).toFixed(1);
        if (dbm === c.lastDbm) return;
        c.lastDbm = dbm;
        this._send(c, `rx_sensors:0,${dbm}`);
        this._send(c, `rx_channel_sensors:0,0,${dbm}`);
      }
      if (c.txSens && s.ptt) {
        const w = this._cal('po', s.poMeter ?? 0).toFixed(1);
        this._send(c, `tx_sensors:0,0.0,${w},${w},${this._cal('swr', s.swrMeter ?? 0).toFixed(1)}`);
      }
    }, every);
  }

  // ---- transmit ---------------------------------------------------------
  _mayTx() {
    if (this.allowTx && !this.rig.state.rxOnly) return true;
    this.emit('blocked');
    return false;
  }

  _cw(c, text) {
    if (!this._mayTx(c)) return;
    const clean = text.replace(/\^/g, ':').replace(/~/g, ',').replace(/\*/g, ';').replace(/[<>]/g, '')
      .replace(/\|([^|]*)\|/g, '^$1');
    this.cwSent = true;
    this.rig.sendCw(clean);
  }

  async _startTx(c, withAudio) {
    if (c.tx) return this._send(c, 'trx:0,true');
    if (!this._mayTx(c)) return this._send(c, 'trx:0,false');
    const turn = c.turn = (c.turn || 0) + 1;
    c.tx = true;
    c.txAudio = withAudio;
    const ok = await this.rig.setPtt(true, 'tci:' + c.id, withAudio);
    if (c.tx && c.turn !== turn) return;      // stopped and started again meanwhile; the newer start carries on
    if (!ok || !c.tx) { if (ok) this.rig.setPtt(false, 'tci:' + c.id); c.tx = false; this._send(c, 'trx:0,false'); return; }
    this._watch(c);
    this._status();
    if (!withAudio) return;
    this.emit('tx-audio-start', c.id);
    c.down = null;
    const frames = this._samples(c) / c.channels;
    const period = frames / c.rate * 1000;
    const t0 = performance.now();
    let sent = 0, count = 0;
    clearInterval(c.chrono);
    c.chrono = setInterval(() => {
      const due = Math.floor((performance.now() - t0) / period) + 1;
      if (due - sent > 3) sent = due - 3;
      while (sent < due) { c.ws.send(this._header(c, T.CHRONO, frames * c.channels, count++)); sent++; }
    }, 5);
  }

  // A program that crashes drops its connection, but one that freezes keeps it
  // open with the radio keyed. Ask it every second whether it is still there.
  // One that never answers such a question is only judged by its audio.
  _watch(c) {
    clearInterval(c.watch);
    c.heard = Date.now(); c.gotAudio = false;
    c.watch = setInterval(() => {
      if (c.ws.readyState === 1) c.ws.ping();
      if ((c.ponged || c.gotAudio) && Date.now() - c.heard > SILENT_MS) {
        this.emit('frozen');
        this._stopTx(c);
      }
    }, 1000);
  }

  _stopTx(c, tellRig = true) {
    if (!c.tx) { this._send(c, `trx:0,${this.rig.state.ptt}`); return; }
    c.tx = false;
    clearInterval(c.watch);
    clearInterval(c.chrono);
    if (c.txAudio) this.emit('tx-audio-stop', c.id);
    if (tellRig) this.rig.setPtt(false, 'tci:' + c.id);
    this._send(c, 'trx:0,false');
    this._status();
  }

  _header(c, type, length, count, extra = 0) {
    const b = Buffer.alloc(64 + extra);
    [0, c.rate, c.format, 0, 0, length, type, c.channels, count].forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4));
    return b;
  }

  _txAudio(c, b) {
    if (!c.tx || !c.txAudio || b.length < 64 || b.readUInt32LE(24) !== T.TX) return;
    const rate = b.readUInt32LE(4) || c.rate, format = b.readUInt32LE(8), ch = clamp(b.readUInt32LE(28) || c.channels, 1, 2);
    if (format > 3 || !RATES.includes(rate)) return;
    c.gotAudio = true;
    const size = BYTES[format];
    const total = Math.min(b.readUInt32LE(20), Math.floor((b.length - 64) / size));
    const mono = new Float32Array(Math.floor(total / ch));
    const at = (n) => {
      const o = 64 + n * size;
      return format === 3 ? b.readFloatLE(o) : format === 0 ? b.readInt16LE(o) / 32768 : format === 1 ? b.readIntLE(o, 3) / 8388608 : b.readInt32LE(o) / 2147483648;
    };
    for (let i = 0; i < mono.length; i++) mono[i] = ch === 2 ? (at(i * 2) + at(i * 2 + 1)) / 2 : at(i);
    const to = this.rig.state.txRate;
    if (!c.down || c.downFrom !== rate) { c.down = new Resampler(rate, to); c.downFrom = rate; }
    this.emit('tx-audio', c.down.process(mono), c.id);
  }

  // ---- receive audio ------------------------------------------------------
  _rxAudio(pcm) {
    let mono = null;
    for (const c of this.clients) {
      if (!c.rx || c.ws.bufferedAmount > 1 << 20) continue;
      mono ||= Float32Array.from({ length: pcm.length >> 1 }, (_, i) => pcm.readInt16LE(i * 2) / 32768);
      const from = this.rig.state.rxRate;        // the next radio may use another rate
      if (!c.up || c.upFrom !== from) { c.up = new Resampler(from, c.rate); c.upFrom = from; }
      c.pending.push(c.up.process(mono));
      c.have += c.pending.at(-1).length;
      const frames = Math.floor(this._samples(c) / c.channels);
      if (c.have < frames) continue;
      const all = new Float32Array(c.have);
      let o = 0;
      for (const p of c.pending) { all.set(p, o); o += p.length; }
      let at = 0;
      for (; at + frames <= all.length; at += frames) this._sendAudio(c, all.subarray(at, at + frames));
      c.pending = [all.slice(at)];
      c.have = all.length - at;
    }
  }

  _sendAudio(c, f) {
    const size = BYTES[c.format];
    const b = this._header(c, T.RX, f.length * c.channels, c.count++, f.length * c.channels * size);
    let o = 64;
    for (const v of f) for (let k = 0; k < c.channels; k++, o += size) {
      const x = clamp(v, -1, 1);
      if (c.format === 3) b.writeFloatLE(v, o);
      else if (c.format === 0) b.writeInt16LE(Math.round(x * 32767), o);
      else if (c.format === 1) b.writeIntLE(Math.round(x * 8388607), o, 3);
      else b.writeInt32LE(Math.round(x * 2147483647), o);
    }
    c.ws.send(b);
  }
}

module.exports = { addresses, TciServer };
