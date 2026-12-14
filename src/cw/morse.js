'use strict';
const CODE = { A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.', '/': '-..-.', '?': '..--..', '.': '.-.-.-', ',': '--..--', '=': '-...-', '+': '.-.-.', '-': '-....-', '@': '.--.-.' };
// Length of each character in dits, without the gap after it.
const UNITS = Object.fromEntries(Object.entries(CODE).map(([c, e]) => [c, [...e].reduce((n, x) => n + (x === '-' ? 3 : 1), e.length - 1)]));
const wpmOf = (raw) => 6 + (raw ?? 97) / 255 * 42;
const rawOf = (wpm) => Math.round((Math.max(6, Math.min(48, wpm)) - 6) / 42 * 255);
// How long a text takes to send, in milliseconds.
const sendMs = (text, wpm) => [...String(text).toUpperCase()].reduce((n, c) => n + (c === ' ' ? 4 : (UNITS[c] ?? 15) + 3), 0) * 1200 / wpm;
module.exports = { CODE, UNITS, wpmOf, rawOf, sendMs };
