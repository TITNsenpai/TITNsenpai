import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CONFIG_PATH = path.join(HERE, 'config.json');
const FONT_PATH = path.join(HERE, 'fonts', 'JetBrainsMono-Regular.ttf');
const CARDS_DIR = path.join(HERE, 'cards');
const DATA_PATH = path.join(HERE, 'data', 'github.json');
const README_PATH = path.join(ROOT, 'README.md');
const PREVIEW_PATH = path.join(ROOT, 'preview.html');

const FULL = 1280;
const HALF = 630;
const MONO = 0.6;
const WAVE_DUR = 6; // seconds for full RGB wave cycle across the entire profile

const THEMES = {
  light: {
    name: 'light',
    bg: '#F2F4F8',
    node: '#FFFFFF',
    header: '#E9EEF5',
    border: '#CBD4E1',
    dot: '#D3DBE7',
    text: '#10151F',
    muted: '#556075',
    panel: '#F5F7FB',
    r: '#E61C4D',
    g: '#059669',
    b: '#0284C7',
    a: '#D97706',
    v: '#7C3AED',
    empty: '#E2E7F0',
    heat: ['#E2E7F0', '#93C5FD', '#34D399', '#F59E0B', '#E61C4D'],
    stops: ['#E61C4D', '#D97706', '#059669', '#0284C7', '#7C3AED', '#E61C4D'],
  },
  dark: {
    name: 'dark',
    bg: '#080A0D',
    node: '#11141B',
    header: '#171C26',
    border: '#262D3B',
    dot: '#1E2532',
    text: '#F3F6FB',
    muted: '#8A94A8',
    panel: '#161B24',
    r: '#FF2E5B',
    g: '#00F5A0',
    b: '#2997FF',
    a: '#FFB800',
    v: '#8F4BFF',
    empty: '#171C26',
    heat: ['#171C26', '#1E3A6E', '#00A87A', '#FFB800', '#FF2E5B'],
    stops: ['#FF2E5B', '#FFB800', '#00F5A0', '#2997FF', '#8F4BFF', '#FF2E5B'],
  },
};

const r2 = (n) => Math.round(n * 100) / 100;
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const textW = (s, size) => String(s).length * size * MONO;
const delays = (ms) => {
  if (Array.isArray(ms)) return ` style="animation-delay:${ms.map((v) => `${Math.round(v)}ms`).join(',')}"`;
  return ms !== undefined && ms !== 0 ? ` style="animation-delay:${Math.round(ms)}ms"` : '';
};

function lerpColor(hexA, hexB, t) {
  const a = [parseInt(hexA.slice(1, 3), 16), parseInt(hexA.slice(3, 5), 16), parseInt(hexA.slice(5, 7), 16)];
  const b = [parseInt(hexB.slice(1, 3), 16), parseInt(hexB.slice(3, 5), 16), parseInt(hexB.slice(5, 7), 16)];
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('').toUpperCase();
}
function sampleSpectrum(stops, t) {
  const c = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(c));
  return lerpColor(stops[i], stops[i + 1], c - i);
}

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
const hash7 = (str) => fnv1a(str).toString(16).padStart(8, '0').slice(0, 7);

function rng(seedStr) {
  let s = fnv1a(seedStr) || 0x9e3779b9;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1000000) / 1000000;
  };
}

function cut(s, maxW, size) {
  const str = String(s ?? '');
  if (textW(str, size) <= maxW) return str;
  return str.slice(0, Math.max(1, Math.floor(maxW / (size * MONO)) - 1)).trimEnd() + '…';
}

function wrap(s, size, maxW, maxLines) {
  const words = String(s ?? '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && textW(next, size) > maxW) {
      lines.push(cur);
      cur = w;
      if (lines.length === maxLines - 1) break;
    } else {
      cur = next;
    }
  }
  if (lines.length < maxLines && cur) {
    const used = lines.join(' ').split(/\s+/).filter(Boolean).length;
    lines.push(cut(words.slice(used).join(' '), maxW, size));
  }
  return lines.slice(0, maxLines);
}

function sq(x, y, w, fill, opts = {}) {
  const h = opts.h ?? w;
  const rx = opts.rx ?? 2;
  const attrs = [`x="${r2(x)}"`, `y="${r2(y)}"`, `width="${r2(w)}"`, `height="${r2(h)}"`, `rx="${r2(rx)}"`];
  if (fill !== null && fill !== undefined) attrs.push(`fill="${fill}"`);
  if (opts.stroke) attrs.push(`stroke="${opts.stroke}"`);
  if (opts.sw) attrs.push(`stroke-width="${opts.sw}"`);
  if (opts.cls) attrs.push(`class="${opts.cls}"`);
  if (opts.opacity !== undefined) attrs.push(`opacity="${opts.opacity}"`);
  return `<rect ${attrs.join(' ')}${opts.delay !== undefined ? delays(opts.delay) : ''}/>`;
}

function txt(x, y, text, opts = {}) {
  const attrs = [`x="${r2(x)}"`, `y="${r2(y)}"`, `font-size="${opts.size ?? 14}"`];
  if (opts.fill) attrs.push(`fill="${opts.fill}"`);
  if (opts.weight) attrs.push(`font-weight="${opts.weight}"`);
  if (opts.anchor) attrs.push(`text-anchor="${opts.anchor}"`);
  if (opts.ls) attrs.push(`letter-spacing="${opts.ls}"`);
  if (opts.cls) attrs.push(`class="${opts.cls}"`);
  return `<text ${attrs.join(' ')}${opts.delay !== undefined ? delays(opts.delay) : ''}>${esc(text)}</text>`;
}

// ---------- Font subsetting ----------
const fontCache = new Map();
let fontBuf = null;
async function fontFace(text) {
  if (!fontBuf) fontBuf = await readFile(FONT_PATH);
  const uniq = [...new Set(String(text) + ' ')].sort().join('');
  if (fontCache.has(uniq)) return fontCache.get(uniq);
  const woff2 = await subsetFont(fontBuf, uniq, { targetFormat: 'woff2' });
  const rule = `@font-face{font-family:JBM;src:url(data:font/woff2;base64,${woff2.toString('base64')}) format('woff2');font-style:normal;font-weight:400}`;
  fontCache.set(uniq, rule);
  return rule;
}

// ---------- Motion System (exact Professional-Github-profile-skill keyframes + global RGB wave!) ----------
function rgbKf(prop, stops, name) {
  const unique = stops.slice(0, -1); // avoid duplicate 100% step
  const steps = unique.map((c, i) => `${Math.round((i / unique.length) * 100)}%{${prop}:${c}}`).join('');
  return `@keyframes ${name}{${steps}100%{${prop}:${unique[0]}}}`;
}

const REFERENCE_KEYFRAMES = `
@keyframes pop{0%{opacity:0;transform:scale(.2);animation-timing-function:cubic-bezier(.16,1,.3,1)}7%{opacity:1;transform:scale(1.12);animation-timing-function:cubic-bezier(.175,.885,.32,1.275)}13%{opacity:1;transform:scale(1)}88%{opacity:1;transform:scale(1);animation-timing-function:cubic-bezier(.4,0,1,1)}94%{opacity:0;transform:scale(.62)}100%{opacity:0;transform:scale(.2)}}
@keyframes drop{0%{opacity:0;transform:translateY(-26px);animation-timing-function:cubic-bezier(.16,1,.3,1)}8%{opacity:1;transform:translateY(0)}88%{opacity:1;transform:translateY(0);animation-timing-function:cubic-bezier(.4,0,1,1)}95%,100%{opacity:0;transform:translateY(-26px)}}
@keyframes flip{0%{opacity:0;transform:scaleX(.04);animation-timing-function:cubic-bezier(.16,1,.3,1)}7%{opacity:1;transform:scaleX(1)}88%{opacity:1;transform:scaleX(1);animation-timing-function:cubic-bezier(.4,0,1,1)}95%,100%{opacity:0;transform:scaleX(.04)}}
@keyframes fade{0%{opacity:0;animation-timing-function:cubic-bezier(.2,0,0,1)}8%{opacity:1}88%{opacity:1;animation-timing-function:cubic-bezier(.4,0,1,1)}94%,100%{opacity:0}}
@keyframes row{0%{opacity:0;transform:translateY(14px);animation-timing-function:cubic-bezier(.16,1,.3,1)}8%{opacity:1;transform:translateY(0)}88%{opacity:1;transform:translateY(0);animation-timing-function:cubic-bezier(.4,0,1,1)}95%,100%{opacity:0;transform:translateY(14px)}}
@keyframes wireFlow{0%{stroke-dashoffset:48}100%{stroke-dashoffset:0}}
`.trim();

function baseCss(theme, dur, extra = '') {
  return [
    'text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre}',
    '.pop,.drop,.flip,.fade,.row,.name,.bar{transform-box:fill-box;transform-origin:center}',
    REFERENCE_KEYFRAMES,
    rgbKf('fill', theme.stops, 'rgb'),
    rgbKf('stroke', theme.stops, 'rgbStroke'),
    `.pop{animation:pop ${dur}s linear infinite}`,
    `.drop{animation:drop ${dur}s linear infinite}`,
    `.flip{animation:flip ${dur}s linear infinite}`,
    `.fade{animation:fade ${dur}s linear infinite}`,
    `.row{animation:row ${dur}s linear infinite}`,
    `.rgb{animation:rgb ${WAVE_DUR}s linear infinite}`,
    `.rgb-s{animation:rgbStroke ${WAVE_DUR}s linear infinite}`,
    `.wire{animation:wireFlow 2.2s linear infinite,rgbStroke ${WAVE_DUR}s linear infinite}`,
    `.pop-rgb{animation:pop ${dur}s linear infinite,rgb ${WAVE_DUR}s linear infinite}`,
    `.drop-rgb{animation:drop ${dur}s linear infinite,rgb ${WAVE_DUR}s linear infinite}`,
    `.fade-rgb{animation:fade ${dur}s linear infinite,rgb ${WAVE_DUR}s linear infinite}`,
    `.flip-rgbs{animation:flip ${dur}s linear infinite,rgbStroke ${WAVE_DUR}s linear infinite}`,
    `.bar-rgb{animation:pop ${dur}s linear infinite,rgb ${WAVE_DUR}s linear infinite}`,
    extra,
    '@media (prefers-reduced-motion:reduce){.pop,.drop,.flip,.fade,.row,.rgb,.rgb-s,.wire,.pop-rgb,.drop-rgb,.fade-rgb,.flip-rgbs,.bar-rgb,.name,.noise,.line,.note,.bar{animation:none!important}}',
  ].join('');
}

function rgbGradDef(id, theme) {
  return `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="${theme.r}"/><stop offset="25%" stop-color="${theme.a}"/><stop offset="50%" stop-color="${theme.g}"/><stop offset="75%" stop-color="${theme.b}"/><stop offset="100%" stop-color="${theme.v}"/></linearGradient>`;
}

// Reusable Houdini/Unreal Node-Graph canvas
async function nodeCanvas({ w, h, dur = 12, theme, body, defs = '', css = '', label }) {
  const plainText = body.replace(/<[^>]*>/g, '');
  const face = await fontFace(plainText);
  const gridId = `dg-${w}-${h}`;
  const allDefs = `<pattern id="${gridId}" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.1" fill="${theme.dot}"/></pattern>${defs}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}"><style>${face}${baseCss(theme, dur, css)}</style><defs>${allDefs}</defs><rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="18" fill="${theme.bg}" stroke="${theme.border}" stroke-width="1"/><rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="17" fill="url(#${gridId})"/>${body}</svg>`;
}

// Inner Node card helper with RGB WAVE top strip + status LED + flush rounded corners
function drawNode(theme, x, y, w, h, title, color, bodySvg, waveOffsetMs = 0, socketsL = [], socketsR = []) {
  let s = sq(x, y, w, theme.node, { h, rx: 12, stroke: theme.border, sw: 1.3 });
  // Animated RGB wave top bar tucked flush inside rounded corners
  s += sq(x + 4, y + 1, w - 8, color, { h: 4, rx: 2, cls: 'rgb', delay: waveOffsetMs });
  // Header band
  s += `<rect x="${x + 1}" y="${y + 5}" width="${w - 2}" height="32" fill="${theme.header}"/>`;
  s += `<line x1="${x}" y1="${y + 37}" x2="${x + w}" y2="${y + 37}" stroke="${theme.border}" stroke-width="1"/>`;
  s += txt(x + 15, y + 25.5, title, { size: 11, fill: theme.text, weight: 700, ls: 0.9 });
  s += `<circle cx="${x + w - 16}" cy="${y + 21}" r="4" fill="${color}" class="rgb"${delays(waveOffsetMs - 300)}/>`;
  s += bodySvg;
  socketsL.forEach(([sy, sc], i) => {
    s += `<circle cx="${x}" cy="${sy}" r="6" fill="${theme.bg}" stroke="${sc}" stroke-width="2.4" class="rgb-s"${delays(waveOffsetMs - i * 700)}/>`;
  });
  socketsR.forEach(([sy, sc], i) => {
    s += `<circle cx="${x + w}" cy="${sy}" r="6" fill="${theme.bg}" stroke="${sc}" stroke-width="2.4" class="rgb-s"${delays(waveOffsetMs - i * 700)}/>`;
  });
  return s;
}

// ---------- Icons ----------
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const ICONS = new Map();
for (const [k, v] of Object.entries(simpleIcons)) {
  if (k.startsWith('si') && v?.path) {
    ICONS.set(slug(v.title ?? k.slice(2)), v.path);
    if (v.slug) ICONS.set(slug(v.slug), v.path);
  }
}
const ICON_ALIASES = new Map([['mcp', 'modelcontextprotocol'], ['nodejs', 'nodedotjs']]);
const LINE_ICONS = {
  mail: '<path d="M3.5 6.5h17v11h-17V6.5zM3.5 6.8l8.5 6 8.5-6" fill="none" stroke="COLOR" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  aftereffects: '<rect x="2.6" y="2.6" width="18.8" height="18.8" rx="4.2" fill="none" stroke="COLOR" stroke-width="1.9"/><text x="12" y="16" font-size="11.2" font-weight="700" text-anchor="middle" fill="COLOR">Ae</text>',
};
function icon(name, x, y, size, color) {
  const s = ICON_ALIASES.get(slug(name)) ?? slug(name);
  const sc = r2(size / 24);
  if (ICONS.has(s)) return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${sc})"><path d="${ICONS.get(s)}" fill="${color}"/></g>`;
  if (LINE_ICONS[s]) return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${sc})">${LINE_ICONS[s].replaceAll('COLOR', color)}</g>`;
  return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${sc})"><rect x="3" y="3" width="18" height="18" rx="4.5" fill="none" stroke="${color}" stroke-width="1.8"/></g>`;
}

// ---------- 5×7 Pixel Font ----------
const PIXEL = {
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
};

async function photoDataUri(file, w, h) {
  const full = path.resolve(ROOT, file);
  const buf = await sharp(full).resize(w, h, { fit: 'cover', position: 'top' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

function sampleBadge(theme, x, y) {
  const lbl = 'Sample data';
  const w = textW(lbl, 10) + 18;
  return `<g>${sq(x - w, y - 13, w, theme.panel, { h: 20, rx: 6, stroke: theme.a, sw: 1 })}${txt(x - w / 2, y + 1, lbl, { size: 10, fill: theme.a, anchor: 'middle' })}</g>`;
}

// =========================================================================
// 1. HEADER NODE-GRAPH (1280 × 410, D = 12): noise -> pop TITN + RGB wave + flowing wires!
// =========================================================================
async function headerCard(theme, cfg, data, pUri) {
  const D = 12;
  const H = 410;
  const parts = [];
  const defs = `<clipPath id="hp-${theme.name}"><rect x="52" y="132" width="220" height="214" rx="10"/></clipPath>`;

  // Top breadcrumb bar
  parts.push(sq(32, 20, 1216, theme.node, { h: 36, rx: 10, stroke: theme.border, sw: 1 }));
  parts.push(txt(50, 43, '/obj / TITN_PROFILE / main_graph.hip', { size: 12, fill: theme.muted }));
  parts.push(`<circle cx="1102" cy="38" r="4.5" fill="${theme.r}" class="rgb"/>`);
  parts.push(`<circle cx="1120" cy="38" r="4.5" fill="${theme.g}" class="rgb"${delays(-1800)}/>`);
  parts.push(`<circle cx="1138" cy="38" r="4.5" fill="${theme.b}" class="rgb"${delays(-3600)}/>`);
  parts.push(txt(1154, 42, 'RGB LIVE', { size: 10.5, fill: theme.text, weight: 700, ls: 0.9 }));

  // Flowing RGB Bezier wires (stroke dash flows + cycles RGB wave!)
  const wireSvg = (d, col, off) =>
    `<path d="${d}" fill="none" stroke="${col}" stroke-width="3" opacity="0.22" class="rgb-s"${delays(off)}/><path d="${d}" fill="none" stroke="${col}" stroke-width="3" stroke-dasharray="16 8" class="wire"${delays([0, off])}/>`;
  parts.push(wireSvg('M292 178 C348 178, 342 174, 400 174', theme.r, 0));
  parts.push(wireSvg('M292 232 C348 232, 342 232, 400 232', theme.g, -1800));
  parts.push(wireSvg('M292 286 C348 286, 342 290, 400 290', theme.b, -3600));
  parts.push(wireSvg('M880 178 C932 178, 924 178, 976 178', theme.r, -600));
  parts.push(wireSvg('M880 232 C932 232, 924 232, 976 232', theme.g, -2400));
  parts.push(wireSvg('M880 286 C932 286, 924 286, 976 286', theme.b, -4200));

  // Node 1: INPUT_PORTRAIT (pops in cleanly)
  parts.push(drawNode(theme, 32, 76, 260, 310, 'INPUT_PORTRAIT', theme.r,
    `<g class="fade"${delays(120)}>
      <image href="${pUri}" x="52" y="132" width="220" height="214" preserveAspectRatio="xMidYMin slice" clip-path="url(#hp-${theme.name})"/>
      <rect x="52" y="132" width="220" height="214" rx="10" fill="none" stroke="${theme.r}" stroke-width="1.3" class="rgb-s"/>
      ${txt(52, 368, '720x896 · sRGB · REAL', { size: 10, fill: theme.muted })}
    </g>`,
    0, [], [[178, theme.r], [232, theme.g], [286, theme.b]]));

  // Node 2: IDENTITY_CORE (exact reference noise -> pixel TITN pop + continuous RGB wave!)
  const displayName = String(cfg.name).slice(0, 6).toUpperCase();
  const ncell = 16.5;
  const cols = displayName.length * 6 - 1;
  const nx = 440;
  const ny = 140;
  const rand = rng(`graph:${cfg.username}`);
  let titleSvg = '';
  for (let c = 0; c < cols; c += 1) {
    let nsq = '';
    for (let r = 0; r < 7; r += 1) {
      nsq += sq(nx + c * ncell, ny + r * ncell, ncell - 2.2, sampleSpectrum(theme.stops, rand()), { rx: 2.2 });
    }
    titleSvg += `<g class="noise" opacity="0"${delays(c * 16)}>${nsq}</g>`;
  }
  let ci = 0;
  for (const ch of displayName) {
    const g = PIXEL[ch] ?? PIXEL.T;
    for (let gc = 0; gc < 5; gc += 1) {
      let colSq = '';
      const baseCol = sampleSpectrum(theme.stops, ci / Math.max(1, cols - 1));
      for (let r = 0; r < 7; r += 1) {
        if (g[r][gc] === '1') colSq += sq(nx + ci * ncell, ny + r * ncell, ncell - 2.2, null, { rx: 2.2 });
      }
      if (colSq) {
        titleSvg += `<g class="name" fill="${baseCol}"${delays([680 + ci * 28, -ci * 220])}>${colSq}</g>`;
      }
      ci += 1;
    }
    ci += 1;
  }
  // RGB animated bar under TITN
  let uBar = '';
  for (let i = 0; i < 23; i += 1) {
    uBar += sq(440 + i * 17.5, 272, 15.2, sampleSpectrum(theme.stops, i / 22), { h: 4, rx: 2, cls: 'rgb', delay: -i * 190 });
  }
  const coreBody = `
    ${titleSvg}
    ${uBar}
    ${txt(440, 306, cfg.location, { size: 17.5, fill: theme.text, weight: 700, cls: 'fade', delay: 1350 })}
    ${txt(440, 336, '3D CGI / VFX / Motion Graphics artist', { size: 14.5, fill: theme.muted, cls: 'fade', delay: 1500 })}
    ${txt(440, 360, '+ AI builder & open-source creator', { size: 14.5, fill: theme.g, cls: 'fade-rgb', delay: [1650, -1200] })}
  `;
  parts.push(drawNode(theme, 400, 76, 480, 310, 'IDENTITY_CORE · ACTIVE', theme.g, coreBody,
    -1500, [[174, theme.r], [232, theme.g], [290, theme.b]], [[178, theme.r], [232, theme.g], [286, theme.b]]));

  // Node 3: GITHUB_OUT live telemetry (numbers fade in & wave RGB!)
  const tele = [
    ['commits_12m', String(data.commits ?? 0), theme.r],
    ['contributions', String(data.totalContributions ?? 0), theme.g],
    ['public_stars', String(data.stars ?? 0), theme.b],
    ['public_repos', String(data.repoCount ?? 0), theme.a],
  ];
  let teleSvg = '';
  tele.forEach(([k, v, c], i) => {
    const ty = 160 + i * 58;
    teleSvg += txt(998, ty, k, { size: 11.5, fill: theme.muted, cls: 'fade', delay: 300 + i * 110 });
    teleSvg += txt(1224, ty + 4, v, { size: 28, fill: c, weight: 700, anchor: 'end', cls: 'fade-rgb', delay: [380 + i * 110, -i * 1100] });
    if (i < 3) teleSvg += `<line x1="998" y1="${ty + 22}" x2="1224" y2="${ty + 22}" stroke="${theme.border}" stroke-width="1"/>`;
  });
  parts.push(drawNode(theme, 976, 76, 272, 310, 'GITHUB_OUT · LIVE', theme.b, teleSvg,
    -3000, [[178, theme.r], [232, theme.g], [286, theme.b]], []));

  const css = `.name{animation:pop ${D}s linear infinite,rgb ${WAVE_DUR}s linear infinite}.noise{animation:noise ${D}s linear infinite}@keyframes noise{0%{opacity:0}4%{opacity:.95}20%{opacity:.95}28%,100%{opacity:0}}`;
  const label = `${cfg.name} — ${cfg.role}, ${cfg.location}`;
  return { name: 'header', w: FULL, h: H, label, svg: await nodeCanvas({ w: FULL, h: H, dur: D, theme, body: parts.join(''), defs, css, label }) };
}

// =========================================================================
// 2. ABOUT NODE (1280 × 320, D = 11): exact draw branch line + row slide-in + RGB wave!
// =========================================================================
async function aboutCard(theme, cfg) {
  const D = 11;
  const H = 320;
  const rows = (cfg.about ?? []).slice(0, 5);
  const top = 118;
  const step = 41;
  const lineX = 68;
  const firstY = top - 6;
  const lastY = rows.length ? top + (rows.length - 1) * step - 6 : firstY;
  const len = Math.max(1, lastY - firstY);

  let inner = `
    ${txt(56, 86, 'git log --graph --oneline', { size: 13.5, fill: theme.muted })}
    <line class="line" x1="${lineX}" y1="${firstY}" x2="${lineX}" y2="${lastY}" stroke="${theme.g}" stroke-width="2.2" stroke-linecap="round"/>
  `;
  rows.forEach((row, i) => {
    const y = top + i * step;
    const col = sampleSpectrum(theme.stops, i / Math.max(1, rows.length));
    const head = i === 0 ? txt(176, y, '(HEAD -> main)', { size: 13, fill: theme.g, cls: 'rgb', delay: -400 }) : '';
    const msgX = i === 0 ? 316 : 176;
    inner += `<g class="row"${delays(320 + i * 140)}>${sq(lineX - 4.5, y - 10.5, 9, col, { rx: 2.5, cls: 'rgb', delay: -i * 750 })}${txt(92, y, hash7(row.message), { size: 14, fill: col, cls: 'rgb', delay: -i * 750 })}${head}${txt(msgX, y, cut(row.message, 740, 15.5), { size: 15.5, fill: theme.text })}${txt(1218, y, row.date, { size: 13, fill: theme.muted, anchor: 'end' })}</g>`;
  });

  const css = `.line{stroke-dasharray:${len};stroke-dashoffset:0;animation:draw ${D}s linear infinite,rgbStroke ${WAVE_DUR}s linear infinite}@keyframes draw{0%{stroke-dashoffset:${len};animation-timing-function:cubic-bezier(.16,1,.3,1)}14%{stroke-dashoffset:0}88%{stroke-dashoffset:0;animation-timing-function:cubic-bezier(.4,0,1,1)}94%,100%{stroke-dashoffset:${len}}}`;
  const body = drawNode(theme, 28, 22, 1224, 276, 'GIT_LOG_STREAM · HISTORY', theme.g, inner, -600);
  const label = 'About — recent work as a git log node graph';
  return { name: 'about', w: FULL, h: H, label, svg: await nodeCanvas({ w: FULL, h: H, dur: D, theme, body, css, label }) };
}

// =========================================================================
// 3. STACK NODE (1280 × 356, D = 12): exact reference tile flip + RGB wave borders & wires!
// =========================================================================
async function stackCard(theme, cfg) {
  const D = 12;
  const H = 356;
  const pipeline = (cfg.stack ?? []).slice(0, 4);
  const devAi = (cfg.stack ?? []).slice(4, 16);

  let inner = txt(56, 86, 'PIPELINE // 3D · VFX · MOTION', { size: 10.5, fill: theme.r, weight: 700, ls: 1.3, cls: 'rgb' });
  pipeline.forEach((n, i) => {
    const nx = 56 + i * 298;
    const waveOff = -i * 900;
    if (i < pipeline.length - 1) {
      inner += `<line x1="${nx + 272}" y1="136" x2="${nx + 298}" y2="136" stroke="${theme.r}" stroke-width="2.4" stroke-dasharray="6 4" class="wire"${delays([0, waveOff])}/>`;
      inner += `<circle cx="${nx + 272}" cy="136" r="4.5" fill="${theme.bg}" stroke="${theme.r}" stroke-width="2" class="rgb-s"${delays(waveOff)}/>`;
      inner += `<circle cx="${nx + 298}" cy="136" r="4.5" fill="${theme.bg}" stroke="${theme.r}" stroke-width="2" class="rgb-s"${delays(waveOff - 300)}/>`;
    }
    inner += `<g class="flip"${delays(120 + i * 90)}>${sq(nx, 102, 272, theme.panel, { h: 68, rx: 10, stroke: theme.r, sw: 1.3, cls: 'rgb-s', delay: waveOff })}${icon(n, nx + 20, 123, 26, theme.text)}${txt(nx + 60, 141, n, { size: 15, fill: theme.text, weight: 700 })}</g>`;
  });

  inner += txt(56, 206, 'DEV & AI // CODE · RUNTIME · SYSTEMS', { size: 10.5, fill: theme.b, weight: 700, ls: 1.3, cls: 'rgb', delay: -2400 });
  devAi.forEach((n, i) => {
    const col = i % 6;
    const row = Math.floor(i / 6);
    const nx = 56 + col * 197.5;
    const ny = 222 + row * 52;
    const waveOff = -(col * 550 + row * 450);
    const accent = sampleSpectrum(theme.stops, i / Math.max(1, devAi.length - 1));
    inner += `<g class="flip"${delays(220 + i * 55)}>${sq(nx, ny, 182, theme.panel, { h: 42, rx: 9, stroke: theme.border, sw: 1 })}${sq(nx, ny + 10, 3.5, accent, { h: 22, rx: 1.75, cls: 'rgb', delay: waveOff })}${icon(n, nx + 14, ny + 10, 21, theme.text)}${txt(nx + 44, ny + 26, cut(n, 128, 12.5), { size: 12.5, fill: theme.text })}</g>`;
  });

  const body = drawNode(theme, 28, 20, 1224, 316, 'TOOL_GRAPH · 16 NODES', theme.b, inner, -1200);
  const label = `Stack — ${(cfg.stack ?? []).length} tools wired as a node graph`;
  return { name: 'stack', w: FULL, h: H, label, svg: await nodeCanvas({ w: FULL, h: H, dur: D, theme, body, label }) };
}

// =========================================================================
// 4. STATS NODE (630 × 320, D = 11): exact drop towers + diagonal RGB wave!
// =========================================================================
async function statsCard(theme, data) {
  const D = 11;
  const H = 320;
  const entries = [
    ['commits', data.commits ?? 0],
    ['PRs', data.pullRequests ?? 0],
    ['issues', data.issues ?? 0],
    ['stars', data.stars ?? 0],
    ['repos', data.repoCount ?? 0],
  ];
  const max = Math.max(0, ...entries.map(([, v]) => v));
  const blocksFor = (v) => (max <= 0 ? 1 : Math.max(1, Math.round((Math.log10(v + 1) / Math.log10(max + 1)) * 9)));
  const colW = 540 / 5;

  let inner = data.sample ? sampleBadge(theme, 588, 38) : '';
  entries.forEach(([lbl, val], i) => {
    const cx = 45 + i * colW + colW / 2;
    const n = blocksFor(val);
    for (let b = 0; b < 9; b += 1) {
      const y = 248 - (b + 1) * 15;
      if (b < n) {
        const waveOff = -(i * 750 + b * 180);
        inner += sq(cx - 24, y, 48, sampleSpectrum(theme.stops, (i * 0.18 + b * 0.04) % 1), {
          h: 11, rx: 2.5, cls: 'drop-rgb', delay: [200 + i * 80 + b * 45, waveOff],
        });
      } else {
        inner += sq(cx - 24, y, 48, theme.empty, { h: 11, rx: 2.5 });
      }
    }
    const textDelay = 200 + i * 80 + n * 45 + 120;
    inner += txt(cx, 248 - n * 15 - 12, String(val), { size: 22, fill: theme.text, weight: 700, anchor: 'middle', cls: 'fade', delay: textDelay });
    inner += txt(cx, 274, lbl, { size: 11.5, fill: theme.muted, anchor: 'middle', cls: 'fade', delay: textDelay });
  });

  const body = drawNode(theme, 18, 16, 594, 288, 'TELEMETRY_STATS · 12M', theme.r, inner, -1800);
  const label = `Stats — ${entries.map(([k, v]) => `${v} ${k}`).join(', ')}`;
  return { name: 'stats', w: HALF, h: H, label, svg: await nodeCanvas({ w: HALF, h: H, dur: D, theme, body, label }) };
}

// =========================================================================
// 5. LANGUAGES NODE (630 × 320, D = 11): pop equalizer + RGB wave!
// =========================================================================
async function languagesCard(theme, data) {
  const D = 11;
  const H = 320;
  const total = (data.languages ?? []).reduce((a, l) => a + (l.size ?? 0), 0);
  const ranked = total > 0 ? data.languages.map((l) => ({ name: l.name, pct: (l.size / total) * 100 })) : [];
  const legend = ranked.slice(0, 4);
  const restPct = ranked.slice(4).reduce((a, l) => a + l.pct, 0);
  if (restPct > 0.5) legend.push({ name: 'other', pct: restPct });
  const count = Math.max(1, legend.length);
  const colW = 540 / count;

  let inner = data.sample ? sampleBadge(theme, 588, 38) : '';
  legend.forEach((l, i) => {
    const cx = 45 + i * colW + colW / 2;
    const bw = Math.min(78, colW - 22);
    const active = Math.max(1, Math.round((l.pct / 50) * 10));
    const colBase = sampleSpectrum(theme.stops, i / Math.max(1, count));
    for (let k = 0; k < 10; k += 1) {
      const y = 234 - k * 14.5;
      if (k < active) {
        const waveOff = -(i * 800 + k * 160);
        inner += sq(cx - bw / 2, y, bw, colBase, {
          h: 10.5, rx: 2.5, cls: 'pop-rgb', delay: [200 + i * 70 + k * 35, waveOff],
        });
      } else {
        inner += sq(cx - bw / 2, y, bw, theme.empty, { h: 10.5, rx: 2.5 });
      }
    }
    const td = 320 + i * 90;
    inner += txt(cx, 263, cut(l.name, colW - 8, 12), { size: 12, fill: theme.text, anchor: 'middle', cls: 'fade', delay: td });
    inner += txt(cx, 281, `${l.pct.toFixed(1)}%`, { size: 11, fill: colBase, anchor: 'middle', weight: 700, cls: 'fade-rgb', delay: [td, -i * 800] });
  });

  const body = drawNode(theme, 18, 16, 594, 288, 'LANGUAGE_SPECTRUM', theme.g, inner, -2400);
  const label = `Languages — ${legend.map((l) => `${l.name} ${l.pct.toFixed(1)}%`).join(', ')}`;
  return { name: 'languages', w: HALF, h: H, label, svg: await nodeCanvas({ w: HALF, h: H, dur: D, theme, body, label }) };
}

// =========================================================================
// 6. STREAK / ACTIVITY SCOPE NODE (1280 × 320, D = 14): week pop + RGB wave waveform!
// =========================================================================
async function streakCard(theme, data) {
  const D = 14;
  const H = 320;
  const weeks = data.calendar?.weeks ?? [];
  const allDays = weeks.flatMap((w) => w);
  const maxDay = Math.max(1, ...allDays.map((d) => d.count ?? 0));
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  let inner = data.sample ? sampleBadge(theme, 1230, 38) : '';
  const x0 = 76; const y0 = 96; const pitch = 16; const sz = 13;
  let lastM = -1;
  weeks.forEach((wk, wi) => {
    const fd = wk[0]?.date;
    if (fd) {
      const m = new Date(fd + 'T00:00:00Z').getUTCMonth();
      if (m !== lastM) { inner += txt(x0 + wi * pitch, 86, MONTHS[m], { size: 10, fill: theme.muted }); lastM = m; }
    }
    let col = '';
    wk.forEach((d, di) => {
      const cnt = d.count ?? 0;
      const lvl = cnt <= 0 ? 0 : Math.min(4, 1 + Math.floor((cnt / maxDay) * 3.999));
      if (lvl > 0) {
        col += sq(x0 + wi * pitch, y0 + di * pitch, sz, theme.heat[lvl], { rx: 2.5, cls: 'rgb', delay: -(wi * 120 + di * 200) });
      } else {
        col += sq(x0 + wi * pitch, y0 + di * pitch, sz, theme.heat[0], { rx: 2.5 });
      }
    });
    inner += `<g class="pop"${delays(wi * 18)}>${col}</g>`;
  });
  ['Mon', 'Wed', 'Fri'].forEach((d, i) => inner += txt(x0 - 10, y0 + (1 + i * 2) * pitch + 9, d, { size: 9.5, fill: theme.muted, anchor: 'end' }));

  // 60-day RGB Oscilloscope waveform (cycles RGB stroke wave!)
  const days60 = allDays.slice(-60);
  const pts = days60.map((d, i) => `${r2(x0 + 8 + (i / Math.max(1, days60.length - 1)) * 826)},${r2(272 - ((d.count ?? 0) / maxDay) * 38)}`);
  inner += `<g class="fade"${delays(1000)}>${sq(x0, 224, 842, theme.panel, { h: 58, rx: 8, stroke: theme.border, sw: 1 })}${txt(x0 + 12, 240, 'SCOPE WAVEFORM · LAST 60 DAYS', { size: 9.5, fill: theme.muted, ls: 0.9 })}<polyline points="${pts.join(' ')}" fill="none" stroke="${theme.g}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" class="rgb-s"/></g>`;

  const cur = data.streaks?.current ?? { days: 0, start: null, end: null };
  const lng = data.streaks?.longest ?? { days: 0, start: null, end: null };
  const plural = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
  const stats = [
    ['TOTAL CONTRIBUTIONS', String(data.totalContributions ?? 0), 'in the last year', theme.r],
    ['CURRENT STREAK', plural(cur.days), cur.days > 0 && cur.start ? `${cur.start} → ${cur.end}` : 'no active streak', theme.g],
    ['LONGEST STREAK', plural(lng.days), lng.days > 0 && lng.start ? `${lng.start} → ${lng.end}` : 'no streak yet', theme.b],
  ];
  stats.forEach(([k, v, sub, col], i) => {
    const sy = 96 + i * 68;
    const base = 900 + i * 180;
    inner += txt(968, sy, k, { size: 10.5, fill: theme.muted, ls: 0.7, cls: 'fade', delay: base });
    inner += txt(968, sy + 28, v, { size: 25, fill: col, weight: 700, cls: 'fade-rgb', delay: [base + 60, -i * 1500] });
    inner += txt(968, sy + 46, sub, { size: 10.5, fill: theme.muted, cls: 'fade', delay: base + 120 });
  });

  const body = drawNode(theme, 28, 20, 1224, 280, 'ACTIVITY_SCOPE · CONTRIBUTIONS', theme.b, inner, -3000);
  const label = `Contributions — ${data.totalContributions ?? 0} total, current streak ${plural(cur.days)}, longest ${plural(lng.days)}`;
  return { name: 'streak', w: FULL, h: H, label, svg: await nodeCanvas({ w: FULL, h: H, dur: D, theme, body, label }) };
}

// =========================================================================
// 7. PROJECTS HEADING & 2 SCHEMATIC PROJECT NODES (D = 10)
// =========================================================================
async function projectsHeadingCard(theme, cfg) {
  const D = 10;
  const H = 104;
  const count = (cfg.projects ?? []).length;
  const inner = `
    ${txt(56, 70, 'OUTPUT_NODES // PROJECTS', { size: 18, fill: theme.text, weight: 700, ls: 0.9, cls: 'fade' })}
    ${txt(1218, 69, `${count} public ${count === 1 ? 'repository' : 'repositories'}`, { size: 12.5, fill: theme.muted, anchor: 'end', cls: 'fade', delay: 200 })}
  `;
  const body = drawNode(theme, 28, 16, 1224, 72, 'EXPORT_TARGETS · PUBLIC', theme.v, inner, -3600);
  const label = `Projects — ${count} repositories`;
  return { name: 'projects', w: FULL, h: H, label, svg: await nodeCanvas({ w: FULL, h: H, dur: D, theme, body, label }) };
}

async function projectCard(theme, project, index) {
  const D = 10;
  const H = 220;
  const waveOff = -index * 2200 - 4000;
  const col = index % 2 === 0 ? theme.r : theme.b;
  let inner = txt(46, 94, cut(project.name, 520, 22), { size: 22, fill: theme.text, weight: 700, cls: 'fade', delay: 60 });
  wrap(project.description, 13.5, 536, 2).forEach((ln, i) => {
    inner += txt(46, 124 + i * 21, ln, { size: 13.5, fill: theme.muted, cls: 'fade', delay: 140 + i * 60 });
  });
  inner += `<g class="fade"${delays(320)}><circle cx="51" cy="176" r="4.5" fill="${col}" class="rgb"${delays(waveOff)}/>${txt(64, 180, project.language || 'Unknown', { size: 12.5, fill: theme.text })}</g>`;
  let tx = 180;
  (project.tags ?? []).slice(0, 3).forEach((tg, i) => {
    const lbl = cut(tg, 110, 10.5);
    const pw = textW(lbl, 10.5) + 18;
    const tCol = [theme.r, theme.g, theme.b][i % 3];
    inner += `<g class="fade"${delays(380 + i * 60)}>${sq(tx, 164, pw, theme.panel, { h: 23, rx: 6, stroke: tCol, sw: 1.1, cls: 'rgb-s', delay: waveOff - i * 650 })}${txt(tx + pw / 2, 179.5, lbl, { size: 10.5, fill: theme.text, anchor: 'middle' })}</g>`;
    tx += pw + 8;
  });

  const title = `NODE_0${index + 1} // ${project.name.toUpperCase()} (MIT)`;
  const body = drawNode(theme, 18, 16, 594, 188, title, col, inner, waveOff);
  const label = `${project.name} — ${project.description}`;
  return { name: `project-${index + 1}`, w: HALF, h: H, label, svg: await nodeCanvas({ w: HALF, h: H, dur: D, theme, body, label }) };
}

// =========================================================================
// 8. PATCH-BAY LINK CARDS (300 × 130, D = 10): pop + staggered RGB wave left -> right!
// =========================================================================
const LINK_META = {
  x: { label: 'X (@titn_mw)', icon: 'X', tone: 'r', idx: 0 },
  youtube: { label: 'YouTube (@titn.mw2)', icon: 'YouTube', tone: 'g', idx: 1 },
  github: { label: 'GitHub', icon: 'GitHub', tone: 'b', idx: 2 },
  email: { label: 'Email', icon: 'Mail', tone: 'v', idx: 3 },
};

async function linkCard(theme, key, url) {
  const D = 10;
  const W = 300;
  const H = 130;
  const meta = LINK_META[key] ?? { label: key, icon: key, tone: 'b', idx: 0 };
  const col = theme[meta.tone] ?? theme.b;
  const waveOff = -(meta.idx * 1100 + 4600);
  const inner = `
    ${icon(meta.icon, W / 2 - 15, 58, 30, theme.text)}
    ${txt(W / 2, 106, cut(meta.label, 240, 13), { size: 13, fill: theme.text, anchor: 'middle' })}
  `;
  const body = `<g class="pop"${delays(meta.idx * 90)}>${drawNode(theme, 10, 10, W - 20, H - 20, `PATCH // ${key.toUpperCase()}`, col, inner, waveOff)}</g>`;
  const label = `${meta.label} — ${url}`;
  return { name: `link-${key.toLowerCase()}`, w: W, h: H, label, svg: await nodeCanvas({ w: W, h: H, dur: D, theme, body, label }) };
}

// =========================================================================
// 9. FOOTER NODE (1280 × 150, D = 12): sequential build bar + RGB wave + note reveal!
// =========================================================================
async function footerCard(theme) {
  const D = 12;
  const H = 150;
  const count = 46;
  const size = 20;
  const gap = 5.4;
  const x0 = (FULL - (count * (size + gap) - gap)) / 2;
  let inner = `
    ${txt(56, 78, '$ git push origin main', { size: 17, fill: theme.text, weight: 700, cls: 'fade' })}
    ${txt(1224, 78, 'GRAPH COOKED OK · Everything up-to-date', { size: 13, fill: theme.g, anchor: 'end', cls: 'note' })}
  `;
  for (let i = 0; i < count; i += 1) {
    inner += sq(x0 + i * (size + gap), 98, size, sampleSpectrum(theme.stops, i / (count - 1)), {
      h: 18, rx: 3, cls: 'bar-rgb', delay: [200 + i * 18, -i * 120],
    });
  }
  const css = `.note{animation:note ${D}s linear infinite,rgb ${WAVE_DUR}s linear infinite}@keyframes note{0%,30%{opacity:0;animation-timing-function:cubic-bezier(.16,1,.3,1)}36%{opacity:1}88%{opacity:1;animation-timing-function:cubic-bezier(.4,0,1,1)}94%,100%{opacity:0}}`;
  const body = drawNode(theme, 28, 18, 1224, 114, 'GRAPH_COOK // OUTPUT', theme.g, inner, -5200);
  const label = 'Footer — git push origin main, everything up-to-date';
  return { name: 'footer', w: FULL, h: H, label, svg: await nodeCanvas({ w: FULL, h: H, dur: D, theme, body, css, label }) };
}

// =========================================================================
// 10. OPTIONAL SUPPORT NODE (D = 12): row entrances + RGB wave dots/labels/borders!
// =========================================================================
async function supportCard(theme, cfg) {
  const D = 12;
  const rows = cfg.support ?? [];
  const top = 96;
  const step = 44;
  const nodeH = top + Math.max(0, rows.length - 1) * step + 18;
  const H = nodeH + 36;
  const rCols = [theme.r, theme.a, theme.g, theme.b, theme.v];
  let inner = '';
  rows.forEach((item, i) => {
    const y = top + i * step;
    const col = rCols[i % rCols.length];
    const waveOff = -(i * 850 + 5600);
    const netW = textW(item.network, 11) + 18;
    const valW = textW(item.details, 14) + 22;
    inner += `<g class="row"${delays(180 + i * 110)}>${sq(54, y - 9, 8, col, { rx: 2, cls: 'rgb', delay: waveOff })}${txt(74, y, item.method, { size: 14, fill: col, weight: 700, cls: 'rgb', delay: waveOff })}${sq(226, y - 14, netW, theme.panel, { h: 22, rx: 6, stroke: theme.border, sw: 1 })}${txt(226 + netW / 2, y + 1, item.network, { size: 11, fill: theme.muted, anchor: 'middle' })}${sq(348, y - 16, valW, theme.panel, { h: 26, rx: 6, stroke: col, sw: 1.1, cls: 'rgb-s', delay: waveOff })}${txt(359, y + 1, item.details, { size: 14, fill: theme.text })}</g>`;
  });
  const body = drawNode(theme, 28, 18, 1224, nodeH, 'SUPPORT_IO · OPTIONAL (NEVER REQUIRED)', theme.v, inner, -5800);
  const label = 'Optional support methods for open-source work';
  return { name: 'support', w: FULL, h: H, label, svg: await nodeCanvas({ w: FULL, h: H, dur: D, theme, body, label }) };
}

// ---------- Data loading ----------
function sampleData(cfg) {
  const rand = rng(`sample:${cfg.username}`);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const days = [];
  for (let i = 370; i >= 0; i -= 1) {
    const dt = new Date(today.getTime() - i * 86400000);
    const dow = dt.getUTCDay();
    const isWknd = dow === 0 || dow === 6;
    const count = rand() < (isWknd ? 0.62 : 0.3) ? 0 : 1 + Math.floor(rand() * (isWknd ? 3 : 7));
    days.push({ date: dt.toISOString().slice(0, 10), count });
  }
  const weeks = [];
  for (const d of days) {
    if (weeks.length === 0 || new Date(d.date + 'T00:00:00Z').getUTCDay() === 0) weeks.push([]);
    weeks[weeks.length - 1].push(d);
  }
  return {
    sample: true, login: cfg.username, followers: 0, repoCount: 3, stars: 3, commits: 23, pullRequests: 0, issues: 0, totalContributions: 27,
    languages: [{ name: 'JavaScript', size: 100 }, { name: 'Rust', size: 80 }], repos: [], calendar: { weeks },
    streaks: { current: { days: 1, start: days[days.length - 1].date, end: days[days.length - 1].date }, longest: { days: 1, start: days[days.length - 1].date, end: days[days.length - 1].date } },
  };
}

async function loadData(cfg) {
  try {
    await access(DATA_PATH);
    const data = JSON.parse(await readFile(DATA_PATH, 'utf8'));
    if (!data.calendar?.weeks?.length) throw new Error('calendar missing');
    const byName = new Map((data.repos ?? []).map((r) => [String(r.name).toLowerCase(), r.language]));
    for (const p of cfg.projects ?? []) {
      const apiLang = byName.get(String(p.name).toLowerCase());
      if (apiLang) p.language = apiLang;
    }
    return { ...data, sample: false };
  } catch {
    console.log('No usable profile/data/github.json — using sample data.');
    return sampleData(cfg);
  }
}

function picture(name, alt, width, scheme) {
  if (scheme) return `<img src="profile/cards/${name}-${scheme}.svg" alt="${esc(alt)}" width="${width}">`;
  return `<picture><source media="(prefers-color-scheme: light)" srcset="profile/cards/${name}-light.svg"><img src="profile/cards/${name}-dark.svg" alt="${esc(alt)}" width="${width}"></picture>`;
}

function readmeBody(cfg, labels, scheme) {
  const alt = (n) => labels.get(n) ?? n;
  const line = (inner) => `<p align="center">\n  ${inner.join('\n  ')}\n</p>`;
  const blocks = [
    line([picture('header', alt('header'), '100%', scheme)]),
    line([picture('about', alt('about'), '100%', scheme)]),
    line([picture('stack', alt('stack'), '100%', scheme)]),
    line([picture('stats', alt('stats'), '49%', scheme), picture('languages', alt('languages'), '49%', scheme)]),
    line([picture('streak', alt('streak'), '100%', scheme)]),
    line([picture('projects', alt('projects'), '100%', scheme)]),
  ];
  const projects = cfg.projects ?? [];
  for (let i = 0; i < projects.length; i += 2) {
    blocks.push(line(projects.slice(i, i + 2).map((p, off) => {
      const pic = picture(`project-${i + off + 1}`, alt(`project-${i + off + 1}`), '49%', scheme);
      return p.url ? `<a href="${esc(p.url)}">${pic}</a>` : pic;
    })));
  }
  const links = Object.entries(cfg.links ?? {}).slice(0, 4);
  if (links.length) {
    blocks.push(line(links.map(([k, url]) => `<a href="${esc(url)}">${picture(`link-${k.toLowerCase()}`, alt(`link-${k.toLowerCase()}`), '23%', scheme)}</a>`)));
  }
  blocks.push(line([picture('footer', alt('footer'), '100%', scheme)]));
  if (cfg.support?.length) {
    const tableRows = cfg.support.map((s) => `| **${s.method}** | \`${s.network}\` | ${s.url ? `[${s.details}](${s.url})` : `\`${s.details}\``} |`).join('\n');
    blocks.push(`<details>\n<summary><sub>Support my open-source work (optional)</sub></summary>\n\n<p align="center">\n  ${picture('support', alt('support'), '100%', scheme)}\n</p>\n\n| Method | Network | Copy / Link |\n| :--- | :--- | :--- |\n${tableRows}\n\n</details>`);
  }
  return blocks.join('\n\n') + '\n';
}

function previewPage(cfg, labels) {
  const panel = (scheme, title) => `<section class="panel panel-${scheme}"><h2>${title}</h2><div class="col">${readmeBody(cfg, labels, scheme)}</div></section>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>TITN — Full-Wave RGB Node-Graph Profile</title><style>body{margin:0;padding:24px;font-family:ui-sans-serif,system-ui,sans-serif;background:#080a0d;color:#c9d1d9}h2{max-width:1012px;margin:0 auto 12px;font-size:14px;letter-spacing:.08em;text-transform:uppercase}.panel{padding:24px 0 40px;margin-bottom:24px;border-radius:16px}.panel-dark{background:#080a0d;color:#e6edf3}.panel-light{background:#e9edf3;color:#10151f}.col{max-width:1012px;margin:0 auto}.col p{margin:8px 0;text-align:center}.col img{vertical-align:middle}details{max-width:1012px;margin:16px auto 0;font-size:13px}details summary{cursor:pointer;text-align:center;opacity:.75;margin-bottom:10px}</style></head><body>${panel('dark', 'Dark')}${panel('light', 'Light')}</body></html>\n`;
}

async function main() {
  const cfg = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  const data = await loadData(cfg);
  const pUri = await photoDataUri(cfg.photo, 260, 250);
  await mkdir(CARDS_DIR, { recursive: true });
  const pngDir = process.env.PREVIEW_PNG ? path.resolve(process.env.PREVIEW_PNG) : null;
  if (pngDir) await mkdir(pngDir, { recursive: true });

  const builders = [
    (t) => headerCard(t, cfg, data, pUri),
    (t) => aboutCard(t, cfg),
    (t) => stackCard(t, cfg),
    (t) => statsCard(t, data),
    (t) => languagesCard(t, data),
    (t) => streakCard(t, data),
    (t) => projectsHeadingCard(t, cfg),
    ...(cfg.projects ?? []).map((p, i) => (t) => projectCard(t, p, i)),
    ...Object.entries(cfg.links ?? {}).slice(0, 4).map(([k, u]) => (t) => linkCard(t, k, u)),
    (t) => footerCard(t),
    ...(cfg.support?.length ? [(t) => supportCard(t, cfg)] : []),
  ];

  const labels = new Map();
  let count = 0;
  let totalBytes = 0;
  for (const build of builders) {
    for (const theme of [THEMES.light, THEMES.dark]) {
      const res = await build(theme);
      labels.set(res.name, res.label);
      const buf = Buffer.from(res.svg, 'utf8');
      const img = sharp(buf);
      const meta = await img.metadata();
      if (meta.width !== res.w || meta.height !== res.h) {
        throw new Error(`${res.name}-${theme.name}.svg is ${meta.width}x${meta.height}, expected ${res.w}x${res.h}`);
      }
      await writeFile(path.join(CARDS_DIR, `${res.name}-${theme.name}.svg`), buf);
      if (pngDir) await img.png().toFile(path.join(pngDir, `${res.name}-${theme.name}.png`));
      count += 1;
      totalBytes += buf.length;
    }
  }

  await writeFile(README_PATH, readmeBody(cfg, labels, null), 'utf8');
  await writeFile(PREVIEW_PATH, previewPage(cfg, labels), 'utf8');
  console.log(`Rendered ${count} SVGs (${(totalBytes / 1024).toFixed(1)} KB total) → profile/cards/`);
  console.log(`Wrote README.md and preview.html${data.sample ? ' (sample data)' : ''}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
