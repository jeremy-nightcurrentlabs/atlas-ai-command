// The Atlas icon set: one hand-drawn family on a 20 unit grid, 1.6 unit round strokes,
// the same weight as the arc of the logo. No outside files.
import { s } from './util.js';

// Each icon is a list of shapes. A string is a stroked path. { f: d } is a filled path.
const ICONS = {
  // screens
  dashboard: ['M3.4 14.6a7 7 0 1 1 13.2 0', 'M10 12.2l3.1-4.4', { f: 'M10 13.6a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8z' }, 'M6.4 17h7.2'],
  home: ['M3.2 9.6L10 3.8l6.8 5.8', 'M5 8.4v7.8h10V8.4', 'M8.4 16v-4h3.2v4'],
  try: ['M4.2 3.8h11.6a1.4 1.4 0 0 1 1.4 1.4v7a1.4 1.4 0 0 1-1.4 1.4H9.6l-3.4 2.9v-2.9h-2a1.4 1.4 0 0 1-1.4-1.4v-7a1.4 1.4 0 0 1 1.4-1.4z', 'M6.6 7.4h6.8', 'M6.6 10.2h4'],
  proof: ['M10 12.6a4.7 4.7 0 1 0 0-9.4 4.7 4.7 0 0 0 0 9.4z', 'M7.9 8l1.6 1.6 2.7-3', 'M6.9 11.6L5.6 17l4.4-2 4.4 2-1.3-5.4'],
  academy: ['M1.6 7 10 3l8.4 4L10 11 1.6 7z', 'M4.8 9v5q5.2 4 10.4 0V9M18.4 7v6'],
  brains: ['M5.3 13.6l3.3-6.2', 'M10.3 6.4l4.5 1.9', 'M15.3 10.3l-1.6 4', 'M11.9 15.4l-5.2-.9',
    { f: 'M4.6 16.2a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z' }, { f: 'M9.2 7.5a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z' },
    { f: 'M15.8 10.4a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z' }, { f: 'M13.2 17.3a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z' }],
  mesh: ['M10 8V5.4', 'M8.3 11.2l-3 2.4', 'M11.7 11.2l3 2.4', 'M5.6 15h8.8', 'M10 12.2a2.1 2.1 0 1 0 0-4.2 2.1 2.1 0 0 0 0 4.2z',
    { f: 'M10 5.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z' }, { f: 'M4.2 16.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z' }, { f: 'M15.8 16.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z' }],
  activity: ['M7.4 5h9.4', 'M7.4 10h9.4', 'M7.4 15h6', { f: 'M3.9 6.1a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2z' }, { f: 'M3.9 11.1a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2z' }, { f: 'M3.9 16.1a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2z' }],
  usage: ['M3 16.6h14', 'M5.4 13.4v-3', 'M10 13.4V4.6', 'M14.6 13.4V8'],

  // the four positions of the owner switch, and "not running". Solid shapes, told apart without colour.
  open: [{ f: 'M6.2 4.3a.9.9 0 0 1 1.4-.76l8.3 5.7a.9.9 0 0 1 0 1.5l-8.3 5.7a.9.9 0 0 1-1.4-.75z' }],
  paused: [{ f: 'M5 4.6a1 1 0 0 1 1-1h1.9a1 1 0 0 1 1 1v10.8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z' }, { f: 'M11.1 4.6a1 1 0 0 1 1-1H14a1 1 0 0 1 1 1v10.8a1 1 0 0 1-1 1h-1.9a1 1 0 0 1-1-1z' }],
  draining: [{ f: 'M3.6 4.5a.9.9 0 0 1 1.4-.75l7.6 5.5a.9.9 0 0 1 0 1.5L5 16.25a.9.9 0 0 1-1.4-.75z' }, { f: 'M14 4.6a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v10.8a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1z' }],
  held: [{ f: 'M4.4 5.9a1.5 1.5 0 0 1 1.5-1.5h8.2a1.5 1.5 0 0 1 1.5 1.5v8.2a1.5 1.5 0 0 1-1.5 1.5H5.9a1.5 1.5 0 0 1-1.5-1.5z' }],
  off: ['M10 16.4a6.4 6.4 0 1 0 0-12.8 6.4 6.4 0 0 0 0 12.8z', 'M5.6 14.4l8.8-8.8'],

  // colours
  night: ['M16.6 11.9A6.9 6.9 0 1 1 8.1 3.4a5.4 5.4 0 0 0 8.5 8.5z'],
  day: ['M10 13.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M10 2.4v1.7', 'M10 15.9v1.7', 'M2.4 10h1.7', 'M15.9 10h1.7', 'M4.6 4.6l1.2 1.2', 'M14.2 14.2l1.2 1.2', 'M4.6 15.4l1.2-1.2', 'M14.2 5.8l1.2-1.2'],
  auto: ['M10 16.8a6.8 6.8 0 1 0 0-13.6 6.8 6.8 0 0 0 0 13.6z', { f: 'M10 3.2a6.8 6.8 0 0 1 0 13.6z' }],

  // actions and signs
  unload: ['M10 4.2l5.4 6.6H4.6z', 'M4.6 14.8h10.8'],
  stop: ['M5.6 5.6h8.8v8.8H5.6z'],
  refresh: ['M16.2 9.2a6.3 6.3 0 0 0-11.6-2.4', 'M4.4 3.6v3.4h3.4', 'M3.8 10.8a6.3 6.3 0 0 0 11.6 2.4', 'M15.6 16.4V13h-3.4'],
  plus: ['M10 4.4v11.2', 'M4.4 10h11.2'],
  remove: ['M4 5.8h12', 'M8 5.8V4.2h4v1.6', 'M5.6 5.8l.7 9.6a1 1 0 0 0 1 .9h5.4a1 1 0 0 0 1-.9l.7-9.6', 'M8.6 8.8v4.6', 'M11.4 8.8v4.6'],
  check: ['M4.4 10.6l3.6 3.6 7.6-8.2'],
  cross: ['M5.2 5.2l9.6 9.6', 'M14.8 5.2l-9.6 9.6'],
  warn: ['M10 3.4l7.2 12.6H2.8z', 'M10 8.2v3.6', { f: 'M10 14.6a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8z' }],
  lock: ['M5.2 9.2h9.6v7H5.2z', 'M7.2 9.2V6.8a2.8 2.8 0 0 1 5.6 0v2.4'],
  unlock: ['M5.2 9.2h9.6v7H5.2z', 'M7.2 9.2V6.4a2.8 2.8 0 0 1 5.5-.8'],
  safety: ['M10 2.8l6 2.3v4.5c0 3.6-2.4 6.3-6 7.6-3.6-1.3-6-4-6-7.6V5.1z', 'M7.2 9.9l2 2 3.6-3.9'],
  info: ['M10 16.8a6.8 6.8 0 1 0 0-13.6 6.8 6.8 0 0 0 0 13.6z', 'M10 9.4v4', { f: 'M10 7.6a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8z' }],
  key: ['M7.4 15.2a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2z', 'M10 9.2l6-6', 'M13.4 5.8l2 2', 'M15.2 4l1.6 1.6'],
  card: ['M3 6.2h12.4a1.2 1.2 0 0 1 1.2 1.2v6.4H3z', 'M3 4.4v11.4', 'M10.6 12.4a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z', 'M6 13.8v2', 'M9 13.8v2', 'M12 13.8v2'],
  picture: ['M3.6 4.4h12.8v11.2H3.6z', 'M3.6 13l3.6-3.8 3.4 3.4 2-2 3.8 3.6', { f: 'M12.8 8.6a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4z' }],
  video: ['M2.8 5.4h9.8v9.2H2.8z', 'M12.6 8.8l4.6-2.6v7.6l-4.6-2.6z'],
  send: ['M3.6 10h11.6', 'M10.8 5.4l4.6 4.6-4.6 4.6'],
  search: ['M9 14.4A5.4 5.4 0 1 0 9 3.6a5.4 5.4 0 0 0 0 10.8z', 'M13 13l3.6 3.6'],
  clock: ['M10 16.8a6.8 6.8 0 1 0 0-13.6 6.8 6.8 0 0 0 0 13.6z', 'M10 6.2V10l2.6 1.8'],
  store: ['M4 6.4c0-1.3 2.7-2.4 6-2.4s6 1.1 6 2.4-2.7 2.4-6 2.4-6-1.1-6-2.4z', 'M4 6.4v7.2C4 14.9 6.7 16 10 16s6-1.1 6-2.4V6.4', 'M4 10c0 1.3 2.7 2.4 6 2.4s6-1.1 6-2.4'],
  server: ['M3.6 4.4h12.8v4.8H3.6z', 'M3.6 10.8h12.8v4.8H3.6z', 'M6.2 6.8h.1', 'M6.2 13.2h.1', 'M9 6.8h4.6', 'M9 13.2h4.6'],
  plug: ['M7.2 3.4v3.4', 'M12.8 3.4v3.4', 'M5.2 6.8h9.6v2.4a4.8 4.8 0 0 1-9.6 0z', 'M10 14v2.8'],
  connectors: ['M7.2 12.8l5.6-5.6', 'M8.6 5.6l1.3-1.3a3.5 3.5 0 0 1 5 5l-1.3 1.3', 'M11.4 14.4l-1.3 1.3a3.5 3.5 0 0 1-5-5l1.3-1.3'],
  wand: ['M4 16l8.4-8.4', 'M14.6 3v3.2', 'M13 4.6h3.2', 'M16.4 10.2v2.4', 'M15.2 11.4h2.4', 'M7 3.6v2', 'M6 4.6h2'],
  car: ['M3 11.4l1.5-4.2a1.4 1.4 0 0 1 1.3-.9h8.4a1.4 1.4 0 0 1 1.3.9l1.5 4.2v3.8H3z', 'M3.2 11.2h13.6', 'M4.8 15.4v1.4', 'M15.2 15.4v1.4', 'M5.8 13.3h1.2', 'M13 13.3h1.2'],
  game: ['M5 3.6h10A1.4 1.4 0 0 1 16.4 5v10a1.4 1.4 0 0 1-1.4 1.4H5A1.4 1.4 0 0 1 3.6 15V5A1.4 1.4 0 0 1 5 3.6z', { f: 'M7.2 8.4a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4z' }, { f: 'M10 11.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4z' }, { f: 'M12.8 14a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4z' }],
  left: ['M12.6 4.6L7.2 10l5.4 5.4'],
  models: ['M10 2.9l6.2 3.4v7.4L10 17.1l-6.2-3.4V6.3z', 'M3.9 6.4L10 9.8l6.1-3.4', 'M10 9.8v7.2'],
  workspace: ['M2.8 5.2h5l1.6 1.9h7.8v8.7H2.8z', 'M2.8 9.2h14.4'],
  folder: ['M2.8 5.2h5l1.6 1.9h7.8v8.7H2.8z'],
  download: ['M10 3.4v9.2', 'M6.2 9l3.8 3.8L13.8 9', 'M4 16.4h12'],
  upload: ['M10 13v-9.2', 'M6.2 7.6L10 3.8l3.8 3.8', 'M4 16.4h12'],
  eye: ['M2.6 10s2.7-5 7.4-5 7.4 5 7.4 5-2.7 5-7.4 5-7.4-5-7.4-5z', { f: 'M10 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z' }],
  pencil: ['M4 16l.8-3.4 8.6-8.6 2.6 2.6-8.6 8.6z', 'M11.8 5.6l2.6 2.6'],
  history: ['M4.2 6.2A6.8 6.8 0 1 1 3.2 10', 'M3.6 3.4v3.2h3.2', 'M10 6.4V10l2.6 1.6'],
  branch: ['M6 5.6v8.8', 'M14 5.6v1.6c0 2.2-1.8 3.4-4 3.4s-4 .6-4 2.4', { f: 'M6 6a1.8 1.8 0 1 0 0-3.6A1.8 1.8 0 0 0 6 6z' }, { f: 'M6 17.6a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z' }, { f: 'M14 6a1.8 1.8 0 1 0 0-3.6A1.8 1.8 0 0 0 14 6z' }],
  thumbup: ['M3.4 9.2h2.8v7H3.4z', 'M6.2 9.4l3-5.8c1.3 0 2 .9 2 2.2v2.4h4a1.5 1.5 0 0 1 1.5 1.8l-1 4.9a1.6 1.6 0 0 1-1.6 1.3H6.2'],
  thumbdown: ['M3.4 10.8h2.8v-7H3.4z', 'M6.2 10.6l3 5.8c1.3 0 2-.9 2-2.2v-2.4h4a1.5 1.5 0 0 0 1.5-1.8l-1-4.9a1.6 1.6 0 0 0-1.6-1.3H6.2'],
  star: ['M10 3.2l2.1 4.4 4.8.6-3.5 3.3.9 4.8-4.3-2.4-4.3 2.4.9-4.8-3.5-3.3 4.8-.6z'],
  starfull: [{ f: 'M10 2.6l2.3 4.8 5.3.7-3.9 3.6 1 5.2-4.7-2.6-4.7 2.6 1-5.2-3.9-3.6 5.3-.7z' }],
  window: ['M3.4 6.6h9v9.8h-9z', 'M7.2 6.4V3.6h9.4v9.2h-4', 'M3.4 9.4h9'],
  up: ['M10 15.6V4.6', 'M5.4 9.2L10 4.6l4.6 4.6'],
  right: ['M7.4 4.6l5.4 5.4-5.4 5.4'],
  down: ['M4.6 7.4l5.4 5.4 5.4-5.4'],
  save: ['M4 3.6h9.6l2.8 2.8v10H4z', 'M6.8 3.8v4h5.8v-4', 'M6.8 16.2v-4.6h6.4v4.6'],
  chip: ['M5.6 5.6h8.8v8.8H5.6z', 'M8 2.8v2.8', 'M12 2.8v2.8', 'M8 14.4v2.8', 'M12 14.4v2.8', 'M2.8 8h2.8', 'M2.8 12h2.8', 'M14.4 8h2.8', 'M14.4 12h2.8'],
  trend: ['M3 14.5l4.5-4.5 3 3L17 6', 'M12.5 6H17v4.5'],
  people: ['M7.4 9.4a2.9 2.9 0 1 0 0-5.8 2.9 2.9 0 0 0 0 5.8z', 'M2.4 16.6c.3-2.9 2.3-4.6 5-4.6s4.7 1.7 5 4.6', 'M13.2 9.2a2.5 2.5 0 1 0-.9-4.8', 'M14.2 12.2c1.9.4 3.1 1.9 3.4 4.2'],
  tools: ['M12.2 3.2a3.9 3.9 0 0 0-3.5 5.6l-5.3 5.3a1.6 1.6 0 0 0 2.3 2.3l5.3-5.3a3.9 3.9 0 0 0 5.4-4.6l-2.5 2.5-2.2-.6-.6-2.2 2.5-2.5a3.9 3.9 0 0 0-1.4-.5z'],
  mail: ['M3 4.8h14v10.4H3z', 'M3.2 5.2L10 10.8l6.8-5.6'],
  bell: ['M5.2 13.8V9.2a4.8 4.8 0 0 1 9.6 0v4.6l1.4 1.6H3.8z', 'M8.4 17.4a1.8 1.8 0 0 0 3.2 0', 'M10 2.6v1.6'],
  terminal: ['M3 4.4h14v11.2H3z', 'M6 8.2l2.4 2-2.4 2', 'M10.4 12.4h3.6'],
  hand: ['M10 2.8l6.2 3.2v4.2c0 3.4-2.4 6-6.2 7-3.8-1-6.2-3.6-6.2-7V6z', 'M10 7v3.6', { f: 'M10 14a1 1 0 1 0 0-2 1 1 0 0 0 0 2z' }],
  copy: ['M7.4 7.4h8.8v9H7.4z', 'M12.6 7.2V3.6H3.8v9h3.4'],
  file: ['M5.2 3.4h6.2l3.4 3.4v9.8H5.2z', 'M11.2 3.6v3.4h3.4', 'M7.6 10.6h4.8', 'M7.6 13.4h4.8'],
};

/** Arrows along the line of reading. They point the other way in Arabic and Hebrew. */
const TURNS = new Set(['send', 'left', 'right']);
/** An icon as an SVG element. It takes the colour of the text around it. */
export function icon(name, size = 18, cls = '') {
  const shapes = ICONS[name] || [];
  return s('svg', { viewBox: '0 0 20 20', width: size, height: size, class: `ico${TURNS.has(name) ? ' turns' : ''} ${cls}`.trim(), 'aria-hidden': 'true', focusable: 'false' },
    shapes.map(sh => (typeof sh === 'string'
      ? s('path', { d: sh, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
      : s('path', { d: sh.f, fill: 'currentColor' }))));
}

/**
 * The Atlas mark: a peak standing inside an arc of sky, with one star on the arc.
 * The arc has the same 220 degree sweep as the memory dial. The gap round the star is cut by a
 * circle that shares the star's centre. Under 34 pixels the heavier small cut is drawn.
 */
const CUTS = {
  main: { arc: 'M7.57 42.89A26 26 0 1 1 56.43 42.89', stroke: 5.6, peak: 'M32 16.4 51 58H44.62L32 30.36 19.38 58H13Z', star: [51.89, 17.25, 4.75], cut: 7.25 },
  small: { arc: 'M9.45 42.21A24 24 0 1 1 54.55 42.21', stroke: 7, peak: 'M32 18.5 52 58H43.48L32 35.32 20.52 58H12Z', star: [47.32, 15.53, 5.4], cut: 9.4 },
};
export function mark(size = 28) {
  const key = size < 34 ? 'small' : 'main', g = CUTS[key], id = 'atlas-mark-cut-' + key;
  return s('svg', { viewBox: '0 0 64 64', width: size, height: size, class: 'mark', 'aria-hidden': 'true', focusable: 'false' },
    s('mask', { id, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: 64, height: 64 },
      s('rect', { width: 64, height: 64, fill: '#fff' }), s('circle', { cx: g.star[0], cy: g.star[1], r: g.cut, fill: '#000' })),
    s('path', { class: 'mark-peak', d: g.peak }),
    s('path', { class: 'mark-arc', d: g.arc, 'stroke-width': g.stroke, mask: `url(#${id})` }),
    s('circle', { class: 'mark-star', cx: g.star[0], cy: g.star[1], r: g.star[2] }));
}

/** The ATLAS wordmark: wide monoline capitals, spaced by eye, with the same sharp mitred point as the mark. */
export function wordmark(height = 12) {
  const w = Math.round(height * 129 / 20 * 100) / 100;
  return s('svg', { viewBox: '0 0 129 20', width: w, height, class: 'wordmark', role: 'img', 'aria-label': 'Atlas' },
    s('path', { d: 'M.18 24 11 2.6 21.82 24M26 2h22M37 0v20M58 0v18h17M79.48 24 90.3 2.6 101.12 24M126.6 2h-14a4 4 0 0 0 0 8h10a4 4 0 0 1 0 8h-14', fill: 'none', stroke: 'currentColor', 'stroke-width': 4, 'stroke-linejoin': 'miter', 'stroke-miterlimit': 8 }));
}
