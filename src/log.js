'use strict';
// Contacts: kept here in a simple list, and handed to the operator's own logging program the way WSJT-X does it.
// This only feeds a logging program. Awards, QSL cards and online logs are that program's work.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), dgram = require('node:dgram');
const { randomUUID } = require('node:crypto');
const { goodCall } = require('./freedv');

const BANDS = [['160m', 1.8, 2], ['80m', 3.5, 4], ['60m', 5.06, 5.45], ['40m', 7, 7.3], ['30m', 10.1, 10.15], ['20m', 14, 14.35], ['17m', 18.068, 18.168], ['15m', 21, 21.45], ['12m', 24.89, 24.99], ['10m', 28, 29.7], ['6m', 50, 54], ['4m', 70, 71], ['2m', 144, 148], ['70cm', 420, 450]];
const bandOf = (hz) => BANDS.find(([, a, b]) => hz >= a * 1e6 && hz <= b * 1e6)?.[0] || '';
// Log files are plain ASCII, so accents are dropped.
const plain = (v, n) => String(v ?? '').normalize('NFD').replace(/[^\x20-\x7e]/g, '').trim().slice(0, n);
// The mode as logging programs know it: RADE is digital voice, FreeDV.
const modeOf = (m) => (m === 'RADE' ? ['DIGITALVOICE', 'FREEDV'] : m === 'USB' || m === 'LSB' ? ['SSB', m] : [m.replace(/-R$/, ''), '']);
const MODES = ['RADE', 'USB', 'LSB', 'CW', 'CW-R', 'RTTY', 'RTTY-R', 'AM', 'FM'];

// Turns what the window sends into a contact, or says what is wrong with it.
function clean(c) {
  const call = plain(c?.call, 16).toUpperCase(), grid = plain(c?.grid, 6).toUpperCase(), freq = Math.round(+c?.freq || 0), start = Math.round(+c?.start), end = Math.round(+c?.end);
  if (!goodCall(call)) return { error: 'Type the call sign of the station.' };
  if (grid && !/^[A-R]{2}\d\d([A-X]{2})?$/.test(grid)) return { error: 'A grid square looks like EN53 or EN53AB.' };
  if (!(freq >= 1e5 && freq < 5e8)) return { error: 'Type the frequency in MHz, such as 14.236.' };
  if (!MODES.includes(c.mode)) return { error: 'Choose a mode.' };
  if (!(start > 9e11 && start <= Date.now() + 3e5)) return { error: 'Type the time in UTC, such as 2026-12-24 18:30.' };
  return { call, grid, freq, mode: c.mode, start, end: end >= start && end - start < 864e5 ? end : start, sent: plain(c.sent, 8), rcvd: plain(c.rcvd, 8), name: plain(c.name, 40), note: plain(c.note, 200), me: goodCall(c.me) ? c.me : '', myGrid: plain(c.myGrid, 6) };
}
const two = (n) => String(n).padStart(2, '0');
const day = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}`; };
const clock = (t) => { const d = new Date(t); return two(d.getUTCHours()) + two(d.getUTCMinutes()) + two(d.getUTCSeconds()); };
const field = (k, v) => (v ? `<${k}:${v.length}>${v} ` : '');
function record(c) {
  const [mode, sub] = modeOf(c.mode);
  return field('CALL', c.call) + field('GRIDSQUARE', c.grid) + field('MODE', mode) + field('SUBMODE', sub) + field('RST_SENT', c.sent) + field('RST_RCVD', c.rcvd)
    + field('QSO_DATE', day(c.start)) + field('TIME_ON', clock(c.start)) + field('QSO_DATE_OFF', day(c.end)) + field('TIME_OFF', clock(c.end))
    + field('BAND', bandOf(c.freq)) + field('FREQ', (c.freq / 1e6).toFixed(6)) + field('STATION_CALLSIGN', c.me) + field('OPERATOR', c.me) + field('MY_GRIDSQUARE', c.myGrid) + field('NAME', c.name) + field('COMMENT', c.note) + '<EOR>';
}
const adif = (list, version) => `RigDeck contacts\n${field('ADIF_VER', '3.1.4')}${field('PROGRAMID', 'RigDeck')}${field('PROGRAMVERSION', plain(version, 20))}<EOH>\n${list.map((c) => record(c) + '\n').join('')}`;

// ---- WSJT-X messages: big-endian, with a magic number, the schema and the kind first -------
const u8 = (v) => Buffer.from([v]), u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; }, u64 = (v) => { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(v)); return b; };
const str = (v) => { const b = Buffer.from(v, 'utf8'); return Buffer.concat([u32(b.length), b]); };
const when = (t) => Buffer.concat([u64(Math.floor(t / 864e5) + 2440588), u32(t % 864e5), u8(1)]);      // Julian day, milliseconds, UTC
const packet = (kind, ...parts) => Buffer.concat([u32(0xadbccbda), u32(2), u32(kind), str('RigDeck'), ...parts]);
// Says that RigDeck is there, and nothing more. It never adds a contact.
const hello = (version) => packet(0, u32(3), str(version || ''), str(''));
function packets(c, version) {
  const s = (v) => str(v || '');
  return [
    hello(version),
    packet(5, when(c.end), s(c.call), s(c.grid), u64(c.freq), s(modeOf(c.mode)[0]), s(c.sent), s(c.rcvd), s(''), s(c.note), s(c.name), when(c.start), s(c.me), s(c.me), s(c.myGrid), s(''), s(''), s('')),
    packet(12, s('\n' + adif([c], version)))
  ];
}
// QSO forwarding: one contact as plain ADIF text, which many logbooks can receive. To check the connection, only a header
// goes out, with no contact in it.
const forward = (c, version) => [Buffer.from(c ? record(c) : `${field('PROGRAMID', 'RigDeck')}${field('PROGRAMVERSION', plain(version, 20))}<EOH>`, 'latin1')];
// Multicast addresses reach every computer on the network that listens for them.
const isGroup = (host) => /^2(2[4-9]|3\d)(\.\d{1,3}){3}$/.test(host);
const VIRTUAL = /tun|tap|vethernet|virtual|vmware|vmnet|vbox|docker|bridge|awdl|llw|wsl|loopback|tailscale|zerotier|wireguard|ppp/i;
// The address of the real network card to send from: the one that leads out if it is real, or else the first real one.
// Only one is used, because a logging program that hears two cards would log the contact twice.
function pickCard(cards, route) {
  const real = Object.entries(cards).flatMap(([name, l]) => (VIRTUAL.test(name) ? [] : l.filter((a) => (a.family === 'IPv4' || a.family === 4) && !a.internal && !a.address.startsWith('169.254.')).map((a) => a.address)));
  return real.includes(route) ? route : real[0];
}
// Connecting a UDP socket sends nothing. It only shows which card the system would use.
const routeOut = () => new Promise((done) => {
  const s = dgram.createSocket('udp4'), end = (a) => { try { s.close(); } catch { /* already closed */ } done(a); };
  s.on('error', () => end(''));
  s.connect(9, '192.0.2.1', (e) => { if (e) return end(''); let a = ''; try { a = s.address().address; } catch { /* no route */ } end(a); });
});
// These messages are never answered. All that can be learned is that nothing listens at the address.
// Without a contact, only the greeting goes out, to check the connection.
async function deliver(c, host, port, version, way = 'wsjtx', wait = 400) {
  const group = isGroup(host), card = group && pickCard(os.networkInterfaces(), await routeOut());
  if (group && !card) return 'failed';       // no network
  return new Promise((done) => {
    const six = host.includes(':'), sock = dgram.createSocket(six ? 'udp6' : 'udp4'); let timer = null, over = false;
    const end = (r) => { if (over) return; over = true; clearTimeout(timer); try { sock.close(); } catch { /* already closed */ } done(r); };
    sock.on('error', (e) => end(/REFUSED|RESET/.test(e.code) ? 'nobody' : 'failed'));
    timer = setTimeout(() => end('failed'), 5000);
    const go = (...to) => {
      for (const p of way === 'adif' ? forward(c, version) : c ? packets(c, version) : [hello(version)]) sock.send(p, ...to, (err) => { if (err) end(/REFUSED|RESET/.test(err.code) ? 'nobody' : 'failed'); });
      clearTimeout(timer); timer = setTimeout(() => end('sent'), wait);
    };
    // Kept to the local network, and heard on this computer too.
    if (group) sock.bind(0, () => { try { sock.setMulticastInterface(card); sock.setMulticastTTL(1); sock.setMulticastLoopback(true); go(port, host); } catch { end('failed'); } });
    else sock.connect(port, host, (e) => (e ? end('failed') : go()));
  });
}

class Log {
  constructor(dir) {
    this.file = path.join(dir, 'contacts.json'); this.list = [];
    let text = null; try { text = fs.readFileSync(this.file, 'utf8'); } catch { return; }
    try { const l = JSON.parse(text); if (!Array.isArray(l)) throw new Error(); this.list = l.filter((c) => c && typeof c.id === 'string' && !clean(c).error); if (this.list.length !== l.length) fs.copyFileSync(this.file, this.file.replace(/json$/, 'before.json')); }
    catch { try { fs.renameSync(this.file, this.file.replace(/json$/, 'damaged.json')); } catch { /* it stays where it is */ } this.problem = 'Your contact list could not be read. It was set aside as contacts.damaged.json, and a new one was started.'; }
  }
  // Written beside the old file and then swapped, so a power cut can't leave half a list.
  write(list) { const tmp = this.file + '.new'; fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(tmp, JSON.stringify(list)); fs.renameSync(tmp, this.file); this.list = list; }
  add(c) { const x = clean(c); if (x.error) return x; const e = { id: randomUUID(), ...x, state: '' }; this.write([...this.list, e]); return { contact: e }; }
  mark(id, state) { if (this.list.some((c) => c.id === id)) this.write(this.list.map((c) => (c.id === id ? { ...c, state } : c))); }
  remove(id) { this.write(this.list.filter((c) => c.id !== id)); }
  get(id) { return this.list.find((c) => c.id === id); }
}
module.exports = { Log, clean, adif, packets, forward, deliver, bandOf, isGroup, pickCard };
