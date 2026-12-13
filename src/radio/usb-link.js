'use strict';
// A radio on a USB cable: commands go over its serial port. Its sound device is
// opened by the window, so audio passes through sendAudio / pushAudio.
const { EventEmitter } = require('node:events');

const RATE = 24000;
const why = (e) => /cannot lock|Access denied|busy|EBUSY|Permission/i.test(e.message) ? 'Another program is using that port. Close it there, then connect again.'
  : /No such file|File not found|ENOENT|cannot open/i.test(e.message) ? 'That port is gone. Check the USB cable and that the radio is on.' : 'Could not open the port: ' + e.message;

class UsbLink extends EventEmitter {
  constructor({ path, baud, stopBits = 1, rts = false, Port }) {
    super();
    Object.assign(this, { path, baud, stopBits, rts, Port });
    this.usb = true;
  }

  async connect() {
    if (!this.path) throw new Error('Choose the port your radio is on.');
    const Port = this.Port || require('serialport').SerialPort;
    const p = this.port = new Port({ path: this.path, baudRate: this.baud, stopBits: this.stopBits, dataBits: 8, parity: 'none', autoOpen: false });
    p.on('data', (d) => this.emit('civ', d));
    p.on('error', (e) => this._fail(why(e)));
    p.on('close', () => this._fail('The USB connection was lost. Check the cable and that the radio is on.'));
    await new Promise((res, rej) => p.open((e) => (e ? rej(new Error(why(e))) : res())));
    if (this.done) return p.close(() => {});
    // These lines can key a transmitter or a CW keyer on some setups, so DTR is
    // held off. Yaesu and Kenwood only answer while RTS is on.
    await new Promise((res) => p.set({ dtr: false, rts: this.rts }, () => res()));
    if (!this.done) this.emit('connected', { canTx: true, rxRate: RATE, txRate: RATE });
  }

  sendCiv(b) { if (this.port?.isOpen) this.port.write(b); }
  sendAudio(pcm) { this.emit('tx-audio', pcm); }
  pushAudio(pcm) { if (!this.done) this.emit('audio', pcm); }

  // Let the last bytes (often "stop transmitting") leave before closing.
  disconnect() { this._end({ reason: 'Disconnected' }); }
  _fail(reason) { this._end({ reason, error: true }); }
  _end(info) {
    if (this.done) return;
    this.done = true;
    const p = this.port;
    if (p?.isOpen) {
      let shut = false;
      const close = () => { if (!shut) { shut = true; if (p.isOpen) p.close(() => {}); } };
      p.drain(() => setTimeout(close, 60));
      setTimeout(close, 400);
    }
    this.emit('closed', info);
  }
}

// Ports worth offering, with the likeliest first.
async function listPorts(SerialPort = require('serialport').SerialPort) {
  const mac = process.platform === 'darwin';
  return (await SerialPort.list())
    .map((p) => ({ path: mac ? p.path.replace('/dev/tty.', '/dev/cu.') : p.path, name: p.friendlyName || p.manufacturer || '', usb: !!p.vendorId }))
    .filter((p) => !/Bluetooth|debug-console/i.test(p.path))
    .sort((a, b) => b.usb - a.usb || /enhanced/i.test(b.name) - /enhanced/i.test(a.name) || a.path.localeCompare(b.path, undefined, { numeric: true }));
}

module.exports = { UsbLink, listPorts, RATE };
