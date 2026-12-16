// Little cartoons that cover a swear word in the captions. Each is drawn for a line of text, 46 by 28.
const draw = (body) => `<svg viewBox="0 0 46 28" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
export const MISHAPS = {
  // A radio with crossed-out eyes, its tongue out, smoke rising.
  'fried radio': draw(`<g class="puff" fill="none" stroke="#a9aaa5" stroke-width="1.7"><path d="M13 7q-3-2 0-3.500t0-3"/><path d="M33 7q3-2 0-3.500t0-3"/></g>
    <rect x="5" y="8" width="36" height="17" rx="3" fill="#93c9ba"/><rect x="8" y="11" width="30" height="11" rx="2" fill="#17201d"/>
    <g stroke="#f4f1e8" stroke-width="1.800"><path d="M13 13l4 4m0-4l-4 4M29 13l4 4m0-4l-4 4"/><path d="M20 18.500q3-2 6 0" fill="none"/></g><path d="M22.500 18v2.600q1.500 1.600 3 0V18z" fill="#e4523b"/>
    <path d="M10 25v2M36 25v2" stroke="#93c9ba" stroke-width="2.500"/>`),
  // An aerial mast taking a direct hit.
  'lightning strike': draw(`<path d="M17 27L22 9l5 18M19 20h6M20.300 15h3.400" fill="none" stroke="#c9c8c1" stroke-width="1.800"/>
    <path class="zap" d="M33 0L23.500 7l4.500 1.200-6 5.300L36 6.500l-5-1.200z" fill="#f2c14e" stroke="#17181a" stroke-width=".6"/>
    <g class="puff" stroke="#f2c14e" stroke-width="1.600"><path d="M16 8l-4-2M15 12H10M17 4.500L14.500 1M29 13l4 2"/></g>`),
  // An overheated valve, red in the face.
  'angry tube': draw(`<g class="puff" fill="none" stroke="#a9aaa5" stroke-width="1.700"><path d="M11 10q-4 0-4-3t-4-2"/><path d="M35 10q4 0 4-3t4-2"/></g>
    <path d="M14 22V9q0-7 9-7t9 7v13z" fill="#e4523b"/><path d="M14 22h18v3H14z" fill="#8b8d89"/><path d="M18 25v2.500M23 25v2.500M28 25v2.500" stroke="#c9c8c1" stroke-width="1.600"/>
    <g stroke="#17181a" stroke-width="1.700" fill="none"><path d="M17 8l4 2M29 8l-4 2M18 17.500q5-4 10 0"/></g><circle cx="19.500" cy="12" r="1.300" fill="#17181a"/><circle cx="26.500" cy="12" r="1.300" fill="#17181a"/>`),
  // A fuse going out with a bang.
  'blown fuse': draw(`<path class="zap" d="M23 0l3.500 6L33 2.500 32 9l9-1-6 5.500 8 4-9 .5 2 7-7.500-3.500L23 28l-4.500-6.500L11 25l2-7-9-.5 8-4L5 8l9 1-1-6.500L19.500 6z" fill="#f2c14e"/>
    <path d="M14 10.500h18v7H14z" fill="#f4f1e8" stroke="#17181a" stroke-width="1"/><path d="M10 10h5v8h-5zM31 10h5v8h-5z" fill="#8b8d89" stroke="#17181a" stroke-width="1"/><path d="M15 14h4l1.500-2M31 14h-4l-1.500 2" fill="none" stroke="#e4523b" stroke-width="1.600"/>`)
};
