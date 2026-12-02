// Stylised 2D body, front and back. Every muscle is a <g data-m="Muscle"> of shapes so a tap anywhere
// on it selects it. Shapes are drawn for the left side and mirrored for the right.
// This is a simplified illustration, not an anatomical atlas.

export const FULL_VIEWBOX = [18, 6, 184, 452];
const MIRROR = 'matrix(-1 0 0 1 220 0)';

const P = (d) => ({ t: 'path', d });
const EL = (cx, cy, rx, ry, rot = 0) => ({ t: 'ellipse', cx, cy, rx, ry, rot });
const RC = (x, y, w, h, r = 4) => ({ t: 'rect', x, y, w, h, r });

// side: 'pair' = draw left and mirrored right; 'mid' = draw once (already centred)
const FRONT = {
  Shoulders: { side: 'pair', s: [EL(63, 91, 12, 17, -15)] },
  Chest: { side: 'pair', s: [P('M108 82 L85 80 C75 84 72 104 76 116 C88 129 100 128 108 122 Z')] },
  Abs: { side: 'mid', s: [
    RC(97, 130, 12, 19, 4), RC(111, 130, 12, 19, 4), RC(97, 152, 12, 19, 4), RC(111, 152, 12, 19, 4), RC(97, 174, 12, 19, 4), RC(111, 174, 12, 19, 4),
    P('M89 132 C84 160 88 190 95 205 L95 130 Z'), P('M131 132 C136 160 132 190 125 205 L125 130 Z')] },
  Biceps: { side: 'pair', s: [EL(54, 128, 9, 24, 6)] },
  Forearms: { side: 'pair', s: [EL(46, 188, 8, 26, 5)] },
  Quads: { side: 'pair', s: [P('M80 220 C73 252 73 298 82 328 L106 328 C111 296 111 254 107 222 Z')] },
  Calves: { side: 'pair', s: [EL(91, 385, 11, 36, 0)] },
};
const BACK = {
  Back: { side: 'mid', s: [
    P('M110 62 L88 76 L92 112 L110 132 L128 112 L132 76 Z'),
    P('M86 100 C76 124 82 164 98 188 L107 178 L100 130 Z'), P('M134 100 C144 124 138 164 122 188 L113 178 L120 130 Z'),
    RC(98, 180, 24, 32, 8)] },
  Shoulders: { side: 'pair', s: [EL(63, 91, 12, 17, -15)] },
  Triceps: { side: 'pair', s: [EL(54, 128, 9.5, 24, 6)] },
  Forearms: { side: 'pair', s: [EL(46, 188, 8, 26, 5)] },
  Glutes: { side: 'pair', s: [EL(96, 238, 17, 21, 0)] },
  Hamstrings: { side: 'pair', s: [P('M80 262 C74 290 76 312 82 332 L106 332 C110 312 110 290 108 262 Z')] },
  Calves: { side: 'pair', s: [EL(91, 382, 12, 38, 0)] },
};
export const VIEW_MUSCLES = { front: new Set(Object.keys(FRONT)), back: new Set(Object.keys(BACK)) };

const shape = (o, extra = '') => {
  if (o.t === 'path') return `<path d="${o.d}"${extra}/>`;
  if (o.t === 'ellipse') return `<ellipse cx="${o.cx}" cy="${o.cy}" rx="${o.rx}" ry="${o.ry}"${o.rot ? ` transform="rotate(${o.rot} ${o.cx} ${o.cy})"` : ''}${extra}/>`;
  return `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="${o.r}"${extra}/>`;
};
// A mirrored copy is wrapped so each shape's own rotation still applies first.
const mirrored = (o) => `<g transform="${MIRROR}">${shape(o)}</g>`;

// Non-interactive silhouette so the muscles read as a body.
const SILHOUETTE = `
  <g class="sil">
    <ellipse cx="110" cy="30" rx="17" ry="21"/>
    <path d="M101 48 L101 64 L119 64 L119 48 Z"/>
    <path d="M78 70 C66 74 62 86 62 100 L66 150 C70 180 80 200 82 214 L138 214 C140 200 150 180 154 150 L158 100 C158 86 154 74 142 70 L119 62 L101 62 Z"/>
    <path d="M63 84 C50 90 46 112 44 140 L40 176 C38 196 36 214 34 232 L47 236 C53 218 57 196 61 176 L69 130 L71 96 Z"/>
    <path d="M63 84 C50 90 46 112 44 140 L40 176 C38 196 36 214 34 232 L47 236 C53 218 57 196 61 176 L69 130 L71 96 Z" transform="${MIRROR}"/>
    <ellipse cx="39" cy="246" rx="7" ry="11"/><ellipse cx="39" cy="246" rx="7" ry="11" transform="${MIRROR}"/>
    <path d="M80 212 C73 250 71 300 77 340 L79 420 L77 450 L102 452 L105 420 L108 340 L110 214 Z"/>
    <path d="M80 212 C73 250 71 300 77 340 L79 420 L77 450 L102 452 L105 420 L108 340 L110 214 Z" transform="${MIRROR}"/>
  </g>`;

// levels: {muscle: 0..4}; values: {muscle: number} for the accessible label; sel: selected muscle or null
export function bodySvg(view, levels, values, sel) {
  const set = view === 'front' ? FRONT : BACK;
  const groups = Object.entries(set).map(([m, def]) => {
    const inner = def.s.map((o) => shape(o) + (def.side === 'pair' ? mirrored(o) : '')).join('');
    const v = values?.[m] ?? 0;
    return `<g data-m="${m}" class="mz lv${levels?.[m] ?? 0}${sel === m ? ' sel' : ''}" role="button" tabindex="0" aria-label="${m}, ${v} sets" aria-pressed="${sel === m}">${inner}</g>`;
  }).join('');
  return `<svg id="body" viewBox="${FULL_VIEWBOX.join(' ')}" role="group" aria-label="${view === 'front' ? 'Front' : 'Back'} of body, tap a muscle">
    <defs><filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
    ${SILHOUETTE}${groups}</svg>`;
}
