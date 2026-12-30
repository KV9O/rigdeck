'use strict';
// Is there a newer RigDeck? Asks GitHub for the newest published version, and nothing more: it never downloads or installs.
const LATEST = 'https://api.github.com/repos/KV9O/rigdeck/releases/latest', PAGE = 'https://github.com/KV9O/rigdeck/releases/latest';
const DAY = 24 * 3600e3, HOUR = 3600e3;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
function newer(a, b) {
  if (!VERSION.test(a) || !VERSION.test(b)) return false;
  const x = a.split('.').map(Number), y = b.split('.').map(Number), i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}
class Updates {
  // `get` fetches, `mine` is this version, `wanted` says whether to look by itself, and `tell` hears about a newer version.
  constructor({ get, mine, wanted, tell, now = Date.now }) { Object.assign(this, { get, mine, wanted, tell, now }); this.found = ''; this.next = 0; }
  // 'new', 'same' or 'failed'
  async look() {
    this.next = this.now() + HOUR;      // no answer: try again in an hour
    try {
      const r = await this.get(LATEST, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'RigDeck' }, credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15000) });
      const tag = r.ok ? String((await r.json())?.tag_name).replace(/^v/, '') : '';
      if (!VERSION.test(tag)) return 'failed';
      this.next = this.now() + DAY;
      this.found = newer(tag, this.mine) ? tag : ''; this.tell(this.found);
      return this.found ? 'new' : 'same';
    } catch { return 'failed'; }
  }
  tick() { if (this.wanted() && this.now() >= this.next) return this.look(); }
  start() { this.first = setTimeout(() => this.tick(), 5000); this.timer = setInterval(() => this.tick(), HOUR / 4); }
  stop() { clearTimeout(this.first); clearInterval(this.timer); }
}
module.exports = { Updates, newer, PAGE };
