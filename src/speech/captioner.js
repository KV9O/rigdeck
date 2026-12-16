'use strict';
// Turns the stream of sound into lines of text. A line ends when nothing new has been said for a
// while, when the radio is retuned, or when the operator transmits.
const RATE = 16000, PAUSE = 1.5 * RATE, LONG = 45 * RATE, BEHIND = 8 * RATE;
class Captioner {
  constructor(engine, say) { this.engine = engine; this.say = say; this.id = 0; this.late = 0; this.fresh(); }
  fresh() { this.stream?.close?.(); this.stream = this.engine.open(); this.text = ''; this.n = 0; this.last = 0; this.queue = []; this.waiting = 0; }
  push(x) {
    this.queue.push(x); this.waiting += x.length;
    // A computer that cannot keep up must skip ahead: captions long after the words help nobody.
    if (this.waiting > BEHIND) { this.finish(); this.late++; this.say({ late: this.late }); }
  }
  // Does one small piece of work. Returns false when there is nothing left to do.
  step() {
    const x = this.queue.shift();
    if (!x) return false;
    this.waiting -= x.length; this.n += x.length;
    const text = this.stream.hear(x);
    if (text !== this.text) { this.text = text; this.last = this.n; if (text) this.say({ id: this.line ??= ++this.id, text, done: false }); }
    const quiet = this.n - this.last;
    if (this.text ? quiet > PAUSE || (this.n > LONG && quiet > 0.4 * RATE) : this.n > LONG) this.finish(false);
    return true;
  }
  // Ends the line. `drop` throws away sound that is still waiting, which belongs to the old station.
  finish(drop = true) {
    const rest = drop ? [] : this.queue, waiting = drop ? 0 : this.waiting;
    if (!drop || this.text) this.text = this.stream.end() || this.text;
    if (this.text) this.say({ id: this.line ??= ++this.id, text: this.text, done: true });
    this.line = undefined; this.fresh(); this.queue = rest; this.waiting = waiting;
  }
}
module.exports = { Captioner, RATE };
