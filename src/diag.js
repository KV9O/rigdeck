'use strict';
// Remembers what was said to and by the radio, so a tester can save a report.
// Nothing is written or sent until they ask. Whatever could identify a person
// (addresses, names, call signs, typed CW, passwords) is left out or replaced.
const os = require('node:os');
const { calibrate } = require('./radio/civ');

const FIRST = 500, LAST = 3000;
const PRIVATE_STATE = new Set(['model', 'epoch', 'linkText', 'radioName']);
const hex = (b) => [...b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');

// The checklist a tester fills in. Anything else the window might send is ignored.
const CHECKS = { tune: 'Frequency and mode', sound: 'Sound from the radio', tx: 'Transmits and returns to receive', meters: 'Meters match the radio' };
const ANSWERS = { yes: 'works', no: 'PROBLEM' };

class Recorder {
  constructor(station) {
    this.t0 = performance.now();
    this.events = [];
    this.begin('none');
    station.on('wire', (dir, m, rig) => this.wire(dir, m, rig));
    station.on('answer', (job, r, rig) => this.answer(job, r, rig));
    station.on('raw', (b) => { this.bytes += b.length; if (this.sample.length < 256) this.sample = Buffer.concat([this.sample, b]).subarray(0, 256); });
    station.on('notice', (t) => this.event('Message shown: ' + t));
    station.on('change', (c) => {
      if (c.link) this.event(`Link: ${c.link}${c.linkText ? ', ' + c.linkText : ''}`);
      if ('ptt' in c && c.epoch === undefined) this.event(c.ptt ? 'Transmitting' : 'Receiving');
    });
  }
  now() { return ((performance.now() - this.t0) / 1000).toFixed(3); }
  event(text) { this.events.push(`${this.now()}  ${text}`); if (this.events.length > 300) this.events.splice(0, 100); }
  error(e) { this.event('ERROR ' + (e?.stack || e)); }
  // A new connection starts a clean page, so the opening exchange is always kept.
  begin(what) { Object.assign(this, { first: [], last: [], skipped: 0, table: new Map(), bytes: 0, sample: Buffer.alloc(0), sweeps: 0 }); this.event('Connecting: ' + what); }

  show(m, civ) {
    if (!civ) return m.replace(/^(KM\d|KY.).*$/s, (_, c) => (_.length > 4 ? c + '[text removed];' : _));
    return m[0] === 0x17 && m.length > 1 && m[1] !== 0xff ? '17 [text removed]' : hex(m);
  }
  wire(dir, m, rig) {
    const civ = rig.model.family === 'civ';
    if (civ && dir === '<' && m[0] === 0x27 && m[1] === 0) { this.sweeps++; return; }
    const line = `${this.now()} ${dir} ${this.show(m, civ)}`;
    if (this.first.length < FIRST) { this.first.push(line); return; }
    this.last.push(line);
    if (this.last.length > LAST + 500) { this.last.splice(0, 500); this.skipped += 500; }
  }
  answer(job, r, rig) {
    const civ = rig.model.family === 'civ', body = job.body;
    const cut = civ ? Buffer.from(rig._prefix([...body])) : body.replace(/;$/, '');
    const set = civ ? body.length > cut.length || [0x05, 0x06, 0x07, 0x17].includes(body[0]) : !!job.write;
    const name = this.show(civ ? cut : set ? (/^[A-Z]{2}/.exec(cut)?.[0] || cut) : cut, civ) + (set ? ' (change)' : '');
    const row = this.table.get(name) || { sent: 0, ok: 0, refused: 0, silent: 0, last: '' };
    row.sent++;
    if (!r) row.silent++; else if (!r.ok) row.refused++; else row.ok++;
    if (r?.body) row.last = this.show(r.body, civ).slice(0, 60);
    this.table.set(name, row);
  }

  report({ station, settings, tci, cat, version, note = '', checks = {}, dsp = {} }) {
    const s = station.state, m = station.model, d = settings.data, rig = d.rigs[m.id] || {};
    const out = [], add = (...l) => out.push(...l), head = (t) => add('', t, '-'.repeat(t.length));
    add('RigDeck problem report', '======================', `Version ${version}, ${os.type()} ${os.release()} ${process.arch}, Electron ${process.versions.electron || '-'}`, `Saved ${new Date().toISOString()}`);
    head('What the tester says'); for (const [k, name] of Object.entries(CHECKS)) add(`${name}: ${(Object.hasOwn(ANSWERS, checks?.[k]) && ANSWERS[checks[k]]) || 'not tried'}`);
    add('', note.trim() || '(nothing written)');
    head('Radio');
    add(`Chosen: ${m.brand} ${m.name}${s.simulated ? ' (SIMULATED, not a real radio)' : ''}`, `State now: ${s.link}${s.linkText ? ', ' + s.linkText : ''}`);
    add(`Tested before: ${{ receive: 'receive only', all: 'yes' }[m.tested] || 'no'}${d.understood?.[m.id] ? `, warning accepted ${d.understood[m.id]}` : ''}; no-warranty notice accepted ${d.agreed ? `${d.agreed}, wording ${d.agreedTo}` : 'no'}`);
    if (m.link === 'usb') add(`Speed: ${rig.baud || m.baud}, stop bits ${m.stopBits}`, `Sound from radio: ${rig.from ? 'chosen' : 'none'}, to radio: ${rig.to ? 'chosen' : 'none'}`);
    else if (m.family === 'flex') add(`Lost packets: ${s.lost ?? '-'}; delay: ${s.rtt ?? '-'} ms; packets received: ${station.lan?.packets ?? '-'}; sound: ${station.lan?.gotAudio ? 'yes' : 'no'}; band scope: ${station.lan?.gotBand ? 'yes' : 'no'}`);
    else add(`Audio rates: receive ${d.rxRate}, transmit ${d.txRate}; resent packets: ${s.lost ?? '-'}; delay: ${s.rtt ?? '-'} ms`);
    add(`TCI: ${tci.running ? 'on' : 'off'}, ${tci.clients.length} programs, transmit ${tci.allowTx ? 'allowed' : 'not allowed'}${tci.error ? ', ' + tci.error : ''}`);
    if (cat) add(`CAT port: ${cat.running ? 'on, port ' + cat.port : 'off'}, ${cat.clients} programs, transmit ${cat.allowTx ? 'allowed' : 'not allowed'}${cat.error ? ', ' + cat.error : ''}`);
    add(`AI noise reduction: ${['off', 'standard', 'premium'][dsp.nr] || 'off'}${!(dsp.nrAm >= 0) ? '' : `, in AM ${['off', 'voice', 'broadcast'][dsp.nrAm]}`}${dsp.nr ? `, strength ${dsp.strength}` : ''}; RADE: ${['off', 'V1', 'V2'][dsp.rade] || 'off'}; engine load ${dsp.load === undefined ? '-' : Math.round(dsp.load * 100) + '%'}`);
    if (dsp.seen) add(`Last RADE signal: SNR ${dsp.seen.snr?.toFixed(1)} dB, tuning ${dsp.seen.offset?.toFixed(1)} Hz, clock ${dsp.seen.ppm?.toFixed(0)} ppm, overs heard ${dsp.seen.overs}`);
    add(`Bytes received: ${this.bytes}; band scope pieces: ${this.sweeps}`);
    head('Meters (raw reading = shown value)');
    for (const g of [{ name: 'S meter', key: 'sMeter', cal: 's' }, { name: 'Power', key: 'poMeter', cal: 'po' }, ...m.gauges]) add(`${g.name}: ${s[g.key] === undefined ? 'no reading (most meters only work while transmitting)' : `${Math.round(s[g.key])} = ${calibrate(g.cal, s[g.key], m.cal).toFixed(1)}`}`);
    head('Everything RigDeck believes about the radio');
    for (const [k, v] of Object.entries(s)) if (!PRIVATE_STATE.has(k)) add(`${k}: ${JSON.stringify(v)}`);
    head('Commands: sent / answered / refused / no answer / last answer');
    for (const [k, r] of [...this.table].sort((a, b) => a[0].localeCompare(b[0]))) add(`${r.refused || r.silent ? '! ' : '  '}${k.padEnd(26)} ${r.sent} / ${r.ok} / ${r.refused} / ${r.silent}   ${r.last}`);
    head('Events'); add(...this.events);
    head('First bytes received'); add(m.family === 'civ' && !/17/.test(hex(this.sample)) ? hex(this.sample) || '(none)' : this.sample.length ? `${this.sample.length} bytes kept back` : '(none)');
    head('Conversation from the start ( > to the radio, < from the radio )'); add(...this.first);
    if (this.last.length) add(this.skipped ? `... ${this.skipped} lines left out ...` : '', ...this.last);
    return this.scrub(out.join('\n') + '\n', [[d.host, 'address'], [d.username, 'user'], [d.call, 'call sign'], [rig.path, 'port'], [rig.path?.replace(/^\/dev\/(cu|tty)\./, ''), 'port'], [os.hostname(), 'computer'], [os.hostname().split('.')[0], 'computer'], [os.homedir(), 'home'], [os.userInfo().username, 'user']], note.trim());
  }
  scrub(text, known, note) {
    // What the tester typed is theirs to share; leave it as written.
    const mark = '\u0000', hold = note && text.includes(note);
    if (hold) text = text.replace(note, () => mark);
    for (const [v, name] of known) if (v && String(v).length > 2) text = text.split(String(v)).join(`[${name}]`);
    text = text.replace(/in use by .*?(?=\(|$)/gm, 'in use by [someone] ').replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '[address]');
    return hold ? text.replace(mark, () => note) : text;
  }
}
module.exports = { Recorder };
