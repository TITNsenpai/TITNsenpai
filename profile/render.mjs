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

// Classic crimson square-grid palette (Professional-Github-profile-skill reference)
const THEMES = {
  light: {
    name: 'light',
    bg: '#FBF3EC',
    border: '#EAD3CC',
    text: '#1E0B0C',
    muted: '#7A5E5A',
    panel: '#F7ECE5',
    glint: '#F08A80',
    shades: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
    portrait: ['#F1E2DD', '#F7C6BF', '#F3A79F', '#F08A80', '#E1141A', '#B70E14', '#9A0B10'],
  },
  dark: {
    name: 'dark',
    bg: '#140A0B',
    border: '#2E1A1C',
    text: '#FBF3EC',
    muted: '#A98F8B',
    panel: '#1C0F10',
    glint: '#FF5A5E',
    shades: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
    portrait: ['#24100F', '#5A0D12', '#7A1015', '#9A1218', '#C41419', '#E1141A', '#FF5A5E'],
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
  return ms ? ` style="animation-delay:${Math.round(ms)}ms"` : '';
};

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
  const maxChars = Math.max(1, Math.floor(maxW / (size * MONO)) - 1);
  return str.slice(0, maxChars).trimEnd() + '…';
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
    const rest = words.slice(used).join(' ');
    lines.push(cut(rest, maxW, size));
  }
  return lines.slice(0, maxLines);
}

function sq(x, y, w, fill, opts = {}) {
  const h = opts.h ?? w;
  const rx = opts.rx ?? 2;
  const attrs = [
    `x="${r2(x)}"`,
    `y="${r2(y)}"`,
    `width="${r2(w)}"`,
    `height="${r2(h)}"`,
    `rx="${r2(rx)}"`,
  ];
  if (fill !== null && fill !== undefined) attrs.push(`fill="${fill}"`);
  if (opts.stroke) attrs.push(`stroke="${opts.stroke}"`);
  if (opts.sw) attrs.push(`stroke-width="${opts.sw}"`);
  if (opts.cls) attrs.push(`class="${opts.cls}"`);
  if (opts.opacity !== undefined) attrs.push(`opacity="${opts.opacity}"`);
  const d = opts.delay ? delays(opts.delay) : '';
  return `<rect ${attrs.join(' ')}${d}/>`;
}

function txt(x, y, text, opts = {}) {
  const attrs = [`x="${r2(x)}"`, `y="${r2(y)}"`, `font-size="${opts.size ?? 14}"`];
  if (opts.fill) attrs.push(`fill="${opts.fill}"`);
  if (opts.weight) attrs.push(`font-weight="${opts.weight}"`);
  if (opts.anchor) attrs.push(`text-anchor="${opts.anchor}"`);
  if (opts.ls) attrs.push(`letter-spacing="${opts.ls}"`);
  if (opts.cls) attrs.push(`class="${opts.cls}"`);
  const d = opts.delay ? delays(opts.delay) : '';
  return `<text ${attrs.join(' ')}${d}>${esc(text)}</text>`;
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

// ---------- CSS & Motion ----------
const KEYFRAMES = `
@keyframes pop{0%{opacity:0;transform:scale(.2);animation-timing-function:cubic-bezier(.16,1,.3,1)}7%{opacity:1;transform:scale(1.12);animation-timing-function:cubic-bezier(.175,.885,.32,1.275)}13%{opacity:1;transform:scale(1)}88%{opacity:1;transform:scale(1);animation-timing-function:cubic-bezier(.4,0,1,1)}94%{opacity:0;transform:scale(.62)}100%{opacity:0;transform:scale(.2)}}
@keyframes drop{0%{opacity:0;transform:translateY(-26px);animation-timing-function:cubic-bezier(.16,1,.3,1)}8%{opacity:1;transform:translateY(0)}88%{opacity:1;transform:translateY(0);animation-timing-function:cubic-bezier(.4,0,1,1)}95%,100%{opacity:0;transform:translateY(-26px)}}
@keyframes flip{0%{opacity:0;transform:scaleX(.04);animation-timing-function:cubic-bezier(.16,1,.3,1)}7%{opacity:1;transform:scaleX(1)}88%{opacity:1;transform:scaleX(1);animation-timing-function:cubic-bezier(.4,0,1,1)}95%,100%{opacity:0;transform:scaleX(.04)}}
@keyframes fade{0%{opacity:0;animation-timing-function:cubic-bezier(.2,0,0,1)}8%{opacity:1}88%{opacity:1;animation-timing-function:cubic-bezier(.4,0,1,1)}94%,100%{opacity:0}}
@keyframes row{0%{opacity:0;transform:translateY(14px);animation-timing-function:cubic-bezier(.16,1,.3,1)}8%{opacity:1;transform:translateY(0)}88%{opacity:1;transform:translateY(0);animation-timing-function:cubic-bezier(.4,0,1,1)}95%,100%{opacity:0;transform:translateY(14px)}}`.trim();

function baseCss() {
  return `text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre}.pop,.drop,.flip,.fade,.row,.name{transform-box:fill-box;transform-origin:center}${KEYFRAMES}@media (prefers-reduced-motion:reduce){.pop,.drop,.flip,.fade,.row,.glint,.name,.noise,.sweep,.bar,.note,.line{animation:none!important}}`;
}

function animCss(dur) {
  return `.pop{animation:pop ${dur}s linear infinite}.drop{animation:drop ${dur}s linear infinite}.flip{animation:flip ${dur}s linear infinite}.fade{animation:fade ${dur}s linear infinite}.row{animation:row ${dur}s linear infinite}`;
}

async function card({ w, h, theme, body, css, label }) {
  const plainText = body.replace(/<[^>]*>/g, '');
  const face = await fontFace(plainText);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}"><style>${face}${baseCss()}${css}</style><rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="18" fill="${theme.bg}" stroke="${theme.border}" stroke-width="1"/>${body}</svg>`;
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
const ICON_ALIASES = new Map([
  ['mcp', 'modelcontextprotocol'],
  ['nodejs', 'nodedotjs'],
]);

const LINE_ICONS = {
  mail: '<path d="M3.5 6.5h17v11h-17V6.5zM3.5 6.8l8.5 6 8.5-6" fill="none" stroke="COLOR" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  aftereffects: '<rect x="2.6" y="2.6" width="18.8" height="18.8" rx="4.2" fill="none" stroke="COLOR" stroke-width="1.9"/><text x="12" y="16" font-size="11.2" font-weight="700" text-anchor="middle" fill="COLOR">Ae</text>',
  reactnative: '<rect x="6.5" y="2.8" width="11" height="18.4" rx="2.4" fill="none" stroke="COLOR" stroke-width="1.8"/><path d="M10.2 18.2h3.6" stroke="COLOR" stroke-width="1.8" stroke-linecap="round"/>',
  codex: '<path d="M4.4 7.2 9.2 12l-4.8 4.8M12.6 17h7" fill="none" stroke="COLOR" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
};

function icon(name, x, y, size, color) {
  const s = slug(name);
  const resolved = ICON_ALIASES.get(s) ?? s;
  const scale = r2(size / 24);
  const siPath = ICONS.get(resolved);
  if (siPath) {
    return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${scale})"><path d="${siPath}" fill="${color}"/></g>`;
  }
  const line = LINE_ICONS[resolved];
  if (line) {
    return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${scale})">${line.replaceAll('COLOR', color)}</g>`;
  }
  return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${scale})"><rect x="3" y="3" width="18" height="18" rx="4.5" fill="none" stroke="${color}" stroke-width="1.8"/><rect x="9.5" y="9.5" width="5" height="5" rx="1" fill="${color}"/></g>`;
}

// ---------- 5×7 Pixel Font ----------
const PIXEL = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '@': ['01110', '10001', '10111', '10101', '10110', '10000', '01110'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '#': ['01010', '01010', '11111', '01010', '11111', '01010', '01010'],
  '>': ['10000', '01000', '00100', '00010', '00100', '01000', '10000'],
  '<': ['00001', '00010', '00100', '01000', '00100', '00010', '00001'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '?': ['01110', '10001', '00010', '00100', '00100', '00000', '00100'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '%': ['11001', '11010', '00010', '00100', '01000', '01011', '10011'],
};

// ---------- Portrait grid (full frame, no matte) ----------
async function portraitLevels(file, cols = 40) {
  const full = path.resolve(ROOT, file);
  const meta = await sharp(full).metadata();
  const rows = Math.max(1, Math.min(50, Math.round((cols * meta.height) / meta.width)));
  const { data, info } = await sharp(full)
    .resize(cols, rows, { fit: 'cover' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const lums = [];
  for (let i = 0; i < info.width * info.height; i += 1) {
    const r = data[i * info.channels];
    const g = data[i * info.channels + 1];
    const b = data[i * info.channels + 2];
    lums.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }
  const sorted = [...lums].sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.01)];
  const hi = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
  const span = Math.max(1, hi - lo);
  const grid = [];
  for (let y = 0; y < rows; y += 1) {
    const row = [];
    for (let x = 0; x < cols; x += 1) {
      row.push(Math.max(0, Math.min(1, (lums[y * cols + x] - lo) / span)));
    }
    grid.push(row);
  }
  return grid;
}

// ---------- Sample badge ----------
function sampleBadge(theme, x, y) {
  const label = 'Sample data';
  const w = textW(label, 10) + 18;
  return `<g>${sq(x - w, y - 13, w, theme.panel, { h: 20, rx: 6, stroke: theme.border, sw: 1 })}${txt(x - w / 2, y + 1, label, { size: 10, fill: theme.muted, anchor: 'middle' })}</g>`;
}

// ---------- Card builders ----------
async function headerCard(theme, cfg, levels) {
  const D = 12;
  const H = 420;
  const pcols = levels[0].length;
  const prows = levels.length;
  const cell = 7.8;
  const pad = 1.4;
  const px = 40;
  const py = Math.round((H - prows * cell) / 2);
  const parts = [];

  parts.push(sq(px - 8, py - 8, pcols * cell + 16, theme.panel, { h: prows * cell + 16, rx: 12, stroke: theme.border, sw: 1.5 }));

  for (let x = 0; x < pcols; x += 1) {
    let colSquares = '';
    for (let y = 0; y < prows; y += 1) {
      const norm = levels[y][x];
      const level =
        theme.name === 'dark'
          ? Math.round(Math.pow(norm, 0.85) * 6)
          : Math.round((1 - norm) * 6);
      colSquares += sq(px + x * cell, py + y * cell, cell - pad, theme.portrait[level], { rx: 1.7 });
    }
    parts.push(`<g class="pop"${delays(x * 20)}>${colSquares}</g>`);
  }

  const displayName = String(cfg.name).slice(0, 8).toUpperCase();
  const cols = displayName.length * 6 - 1;
  const avail = FULL - 440 - 40;
  const ncell = Math.min(18, Math.floor(avail / cols));
  const nx = 440;
  const ny = 100;
  const rand = rng(`graph:${cfg.username}`);

  for (let c = 0; c < cols; c += 1) {
    let nsq = '';
    for (let r = 0; r < 7; r += 1) {
      const shade = Math.floor(rand() * 5);
      nsq += sq(nx + c * ncell, ny + r * ncell, ncell - 2.2, theme.shades[shade], { rx: 2.2 });
    }
    parts.push(`<g class="noise" opacity="0"${delays(c * 14)}>${nsq}</g>`);
  }

  let colIdx = 0;
  for (const ch of displayName) {
    const glyph = PIXEL[ch] ?? PIXEL['?'];
    for (let gc = 0; gc < 5; gc += 1) {
      let lsq = '';
      for (let r = 0; r < 7; r += 1) {
        if (glyph[r][gc] === '1') {
          lsq += sq(nx + colIdx * ncell, ny + r * ncell, ncell - 2.2, null, { rx: 2.2 });
        }
      }
      if (lsq) {
        parts.push(`<g class="name" fill="${theme.shades[4]}"${delays([700 + colIdx * 26, 2500 + colIdx * 26])}>${lsq}</g>`);
      }
      colIdx += 1;
    }
    colIdx += 1;
  }

  parts.push(txt(440, 288, cut(cfg.role, 780, 22), { size: 22, fill: theme.text, cls: 'fade', delay: 1500 }));
  parts.push(txt(440, 322, cfg.location, { size: 17, fill: theme.muted, cls: 'fade', delay: 1650 }));

  const css = `${animCss(D)}.name{animation:pop ${D}s linear infinite,glint ${D}s linear infinite}.noise{animation:noise ${D}s linear infinite}@keyframes glint{0%,24%{fill:${theme.shades[4]}}29%{fill:${theme.glint}}34%,100%{fill:${theme.shades[4]}}}@keyframes noise{0%{opacity:0}4%{opacity:.95}24%{opacity:.95}32%,100%{opacity:0}}`;
  const label = `${cfg.name} — ${cfg.role}, ${cfg.location}`;
  return { name: 'header', w: FULL, h: H, label, svg: await card({ w: FULL, h: H, theme, body: parts.join(''), css, label }) };
}

async function aboutCard(theme, cfg) {
  const D = 11;
  const H = 320;
  const rows = (cfg.about ?? []).slice(0, 5);
  const top = 104;
  const step = 46;
  const lineX = 52;
  const firstY = top - 6;
  const lastY = rows.length > 0 ? top + (rows.length - 1) * step - 6 : firstY;
  const len = Math.max(1, lastY - firstY);

  const parts = [
    txt(40, 52, 'git log --graph --oneline', { size: 15, fill: theme.muted }),
    `<line x1="40" y1="70" x2="${FULL - 40}" y2="70" stroke="${theme.border}" stroke-width="1"/>`,
    `<line class="line" x1="${lineX}" y1="${firstY}" x2="${lineX}" y2="${lastY}" stroke="${theme.shades[1]}" stroke-width="2" stroke-linecap="round"/>`,
  ];

  rows.forEach((row, i) => {
    const y = top + i * step;
    const h7 = hash7(row.message);
    const head = i === 0 ? txt(160, y, '(HEAD -> main)', { size: 14, fill: theme.muted }) : '';
    const msgX = i === 0 ? 310 : 160;
    const msgW = i === 0 ? 780 : 930;
    parts.push(
      `<g class="row"${delays(320 + i * 140)}>${sq(lineX - 4.5, y - 6 - 4.5, 9, theme.shades[4], { rx: 2 })}${txt(76, y, h7, { size: 15, fill: theme.shades[4] })}${head}${txt(msgX, y, cut(row.message, msgW, 17), { size: 17, fill: theme.text })}${txt(FULL - 40, y, row.date, { size: 14, fill: theme.muted, anchor: 'end' })}</g>`,
    );
  });

  const css = `${animCss(D)}.line{stroke-dasharray:${len};stroke-dashoffset:0;animation:draw ${D}s linear infinite}@keyframes draw{0%{stroke-dashoffset:${len};animation-timing-function:cubic-bezier(.16,1,.3,1)}14%{stroke-dashoffset:0}88%{stroke-dashoffset:0;animation-timing-function:cubic-bezier(.4,0,1,1)}94%,100%{stroke-dashoffset:${len}}}`;
  const label = 'About — recent work as a git log graph';
  return { name: 'about', w: FULL, h: H, label, svg: await card({ w: FULL, h: H, theme, body: parts.join(''), css, label }) };
}

async function stackCard(theme, cfg) {
  const D = 12;
  const pad = 36;
  const gap = 12;
  const cols = 8;
  const items = (cfg.stack ?? []).slice(0, 16);
  const rows = Math.max(1, Math.ceil(items.length / cols));
  const tileW = (FULL - pad * 2 - gap * (cols - 1)) / cols;
  const tileH = 112;
  const H = pad * 2 + rows * tileH + (rows - 1) * gap;

  const parts = [];
  items.forEach((item, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (tileW + gap);
    const y = pad + row * (tileH + gap);
    parts.push(
      `<g class="flip"${delays(120 + i * 70)}>${sq(x, y, tileW, theme.panel, { h: tileH, rx: 14, stroke: theme.border, sw: 1 })}${icon(item, x + (tileW - 26) / 2, y + 24, 26, theme.text)}${txt(x + tileW / 2, y + 86, cut(item, tileW - 16, 13), { size: 13, fill: theme.muted, anchor: 'middle' })}</g>`,
    );
  });

  const label = `Stack — ${items.length} tools`;
  return { name: 'stack', w: FULL, h: H, label, svg: await card({ w: FULL, h: H, theme, body: parts.join(''), css: animCss(D), label }) };
}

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

  const colW = (HALF - 56) / 5;
  const blockW = 46;
  const blockH = 13;
  const pitch = 17;
  const bottom = 268;

  const parts = [txt(28, 40, 'GitHub stats · last 12 months', { size: 13, fill: theme.muted })];
  if (data.sample) parts.push(sampleBadge(theme, HALF - 28, 40));

  entries.forEach(([lbl, val], i) => {
    const cx = 28 + i * colW + colW / 2;
    const n = blocksFor(val);
    for (let b = 0; b < n; b += 1) {
      parts.push(sq(cx - blockW / 2, bottom - (b + 1) * pitch, blockW, theme.shades[4], { h: blockH, rx: 3, cls: 'drop', delay: 200 + i * 80 + b * 45 }));
    }
    const textDelay = 200 + i * 80 + n * 45 + 120;
    parts.push(txt(cx, bottom - n * pitch - 12, String(val), { size: 24, fill: theme.text, weight: 700, anchor: 'middle', cls: 'fade', delay: textDelay }));
    parts.push(txt(cx, bottom + 26, lbl, { size: 12, fill: theme.muted, anchor: 'middle', cls: 'fade', delay: textDelay }));
  });

  const label = `Stats — ${entries.map(([k, v]) => `${v} ${k}`).join(', ')}`;
  return { name: 'stats', w: HALF, h: H, label, svg: await card({ w: HALF, h: H, theme, body: parts.join(''), css: animCss(D), label }) };
}

async function languagesCard(theme, data) {
  const D = 11;
  const H = 320;
  const pad = 28;
  const total = (data.languages ?? []).reduce((acc, l) => acc + (l.size ?? 0), 0);
  const ranked = total > 0 ? data.languages.map((l) => ({ name: l.name, pct: (l.size / total) * 100 })) : [];
  const legend = ranked.slice(0, 4);
  const restPct = ranked.slice(4).reduce((acc, l) => acc + l.pct, 0);
  if (restPct > 0.5) legend.push({ name: 'other', pct: restPct, isOther: true });

  const legendShade = (idx) => (legend[idx]?.isOther ? theme.muted : theme.shades[4 - Math.min(3, idx)]);
  const bounds = [];
  let sum = 0;
  for (let i = 0; i < legend.length; i += 1) {
    sum += legend[i].pct;
    bounds.push({ idx: i, end: Math.round(sum) });
  }

  const parts = [txt(pad, 38, 'Languages · by code size', { size: 13, fill: theme.muted })];
  if (data.sample) parts.push(sampleBadge(theme, HALF - pad, 38));

  const x0 = 28;
  const y0 = 64;
  const pitch = 24;
  const size = 19.5;
  for (let i = 0; i < 100; i += 1) {
    const r = Math.floor(i / 10);
    const c = i % 10;
    const match = bounds.find((b) => i < b.end);
    const fill = match ? legendShade(match.idx) : theme.shades[0];
    parts.push(sq(x0 + c * pitch, y0 + r * pitch, size, fill, { rx: 3, cls: 'pop', delay: 260 + i * 12 }));
  }

  legend.forEach((l, i) => {
    const y = 80 + i * 27;
    parts.push(sq(pad + 272, y - 11, 12, legendShade(i), { rx: 2.5, cls: 'fade', delay: 320 + i * 80 }));
    parts.push(txt(pad + 292, y, cut(l.name, 190, 13), { size: 13, fill: theme.text, cls: 'fade', delay: 320 + i * 80 }));
    parts.push(txt(HALF - pad, y, `${l.pct.toFixed(1)}%`, { size: 12, fill: theme.muted, anchor: 'end', cls: 'fade', delay: 320 + i * 80 }));
  });

  const label = `Languages — ${legend.map((l) => `${l.name} ${l.pct.toFixed(1)}%`).join(', ')}`;
  return { name: 'languages', w: HALF, h: H, label, svg: await card({ w: HALF, h: H, theme, body: parts.join(''), css: animCss(D), label }) };
}

async function streakCard(theme, data) {
  const D = 14;
  const H = 300;
  const weeks = data.calendar?.weeks ?? [];
  const x0 = 64;
  const y0 = 96;
  const pitch = 16;
  const size = 13.5;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const allDays = weeks.flatMap((w) => w);
  const maxDay = Math.max(0, ...allDays.map((d) => d.count ?? 0));
  const levelOf = (c) => (c <= 0 || maxDay <= 0 ? 0 : Math.min(4, 1 + Math.floor((c / maxDay) * 3.999)));

  const lStart = data.streaks?.longest?.start ?? null;
  const lEnd = data.streaks?.longest?.end ?? null;
  let glowIdx = 0;

  const parts = [txt(44, 40, 'Contributions · last 12 months', { size: 13, fill: theme.muted })];
  if (data.sample) parts.push(sampleBadge(theme, FULL - 44, 40));

  let lastMonth = -1;
  weeks.forEach((week, wi) => {
    const firstDate = week[0]?.date;
    if (firstDate) {
      const m = new Date(firstDate + 'T00:00:00Z').getUTCMonth();
      if (m !== lastMonth) {
        parts.push(txt(x0 + wi * pitch, 84, MONTHS[m], { size: 10.5, fill: theme.muted }));
        lastMonth = m;
      }
    }
    let col = '';
    week.forEach((d, di) => {
      const baseLvl = levelOf(d.count ?? 0);
      const inLongest = lStart && lEnd && d.date >= lStart && d.date <= lEnd;
      if (inLongest) {
        col += sq(x0 + wi * pitch, y0 + di * pitch, size, theme.shades[Math.max(baseLvl, 2)], { rx: 2.5, cls: 'glint', delay: 1800 + glowIdx * 40 });
        glowIdx += 1;
      } else {
        col += sq(x0 + wi * pitch, y0 + di * pitch, size, theme.shades[baseLvl], { rx: 2.5 });
      }
    });
    parts.push(`<g class="pop"${delays(wi * 18)}>${col}</g>`);
  });

  ['Mon', 'Wed', 'Fri'].forEach((day, i) => {
    parts.push(txt(x0 - 10, y0 + (1 + i * 2) * pitch + size / 2 + 2, day, { size: 10.5, fill: theme.muted, anchor: 'end' }));
  });

  let scaleGroup = txt(x0, 246, 'less', { size: 10.5, fill: theme.muted });
  for (let i = 0; i < 5; i += 1) {
    scaleGroup += sq(x0 + 34 + i * pitch, 236, size, theme.shades[i], { rx: 2.5 });
  }
  scaleGroup += txt(x0 + 34 + 5 * pitch + 8, 246, 'more', { size: 10.5, fill: theme.muted });
  parts.push(`<g class="fade"${delays(1100)}>${scaleGroup}</g>`);

  const cur = data.streaks?.current ?? { days: 0, start: null, end: null };
  const lng = data.streaks?.longest ?? { days: 0, start: null, end: null };
  const plural = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
  const statRows = [
    ['TOTAL CONTRIBUTIONS', String(data.totalContributions ?? 0), 'in the last year'],
    ['CURRENT STREAK', plural(cur.days), cur.days > 0 && cur.start ? `${cur.start} → ${cur.end}` : 'no active streak'],
    ['LONGEST STREAK', plural(lng.days), lng.days > 0 && lng.start ? `${lng.start} → ${lng.end}` : 'no streak yet'],
  ];

  statRows.forEach(([k, v, sub], i) => {
    const sy = 84 + i * 72;
    const base = 900 + i * 180;
    parts.push(txt(980, sy, k, { size: 10.5, fill: theme.muted, ls: 0.6, cls: 'fade', delay: base }));
    parts.push(txt(980, sy + 30, v, { size: 27, fill: theme.shades[4], weight: 700, cls: 'fade', delay: base + 60 }));
    parts.push(txt(980, sy + 49, sub, { size: 10.5, fill: theme.muted, cls: 'fade', delay: base + 120 }));
  });

  const css = `${animCss(D)}.glint{animation:glow ${D}s linear infinite}@keyframes glow{0%,20%{stroke:transparent;stroke-width:0;animation-timing-function:cubic-bezier(.2,0,0,1)}27%{stroke:${theme.shades[4]};stroke-width:2.4}35%,100%{stroke:transparent;stroke-width:0}}`;
  const label = `Contributions — ${data.totalContributions ?? 0} total, current streak ${plural(cur.days)}, longest ${plural(lng.days)}`;
  return { name: 'streak', w: FULL, h: H, label, svg: await card({ w: FULL, h: H, theme, body: parts.join(''), css, label }) };
}

async function projectsHeadingCard(theme, cfg) {
  const D = 10;
  const H = 120;
  const count = (cfg.projects ?? []).length;
  const parts = [
    txt(40, 74, 'Projects', { size: 26, fill: theme.text, weight: 700, cls: 'fade' }),
    txt(FULL - 40, 72, `${count} ${count === 1 ? 'repository' : 'repositories'}`, { size: 13, fill: theme.muted, anchor: 'end', cls: 'fade', delay: 200 }),
  ];
  const label = `Projects — ${count} repositories`;
  return { name: 'projects', w: FULL, h: H, label, svg: await card({ w: FULL, h: H, theme, body: parts.join(''), css: animCss(D), label }) };
}

async function projectCard(theme, project, index) {
  const D = 10;
  const H = 200;
  const pad = 28;
  const parts = [txt(pad, 48, cut(project.name, 574, 19), { size: 19, fill: theme.shades[4], weight: 700, cls: 'fade', delay: 60 })];
  wrap(project.description, 13.5, HALF - pad * 2, 2).forEach((line, i) => {
    parts.push(txt(pad, 80 + i * 21, line, { size: 13.5, fill: theme.muted, cls: 'fade', delay: 140 + i * 60 }));
  });
  parts.push(`<g class="fade"${delays(320)}>${sq(pad, 130, 9, theme.shades[4], { rx: 2 })}${txt(44, 138, project.language || 'Unknown', { size: 12.5, fill: theme.muted })}</g>`);
  let tx = pad;
  (project.tags ?? []).slice(0, 3).forEach((tag, i) => {
    const lbl = cut(tag, 120, 10.5);
    const w = textW(lbl, 10.5) + 18;
    parts.push(`<g class="fade"${delays(380 + i * 60)}>${sq(tx, 156, w, theme.panel, { h: 22, rx: 6, stroke: theme.border, sw: 1 })}${txt(tx + w / 2, 171, lbl, { size: 10.5, fill: theme.muted, anchor: 'middle' })}</g>`);
    tx += w + 8;
  });

  const name = `project-${index + 1}`;
  const label = `${project.name} — ${project.description}`;
  return { name, w: HALF, h: H, label, svg: await card({ w: HALF, h: H, theme, body: parts.join(''), css: animCss(D), label }) };
}

const LINK_META = {
  behance: { label: 'Behance', icon: 'Behance' },
  x: { label: 'X (@titn_mw)', icon: 'X' },
  youtube: { label: 'YouTube (@titn.mw2)', icon: 'YouTube' },
  github: { label: 'GitHub', icon: 'GitHub' },
  email: { label: 'Email', icon: 'Mail' },
  instagram: { label: 'Instagram', icon: 'Instagram' },
  linkedin: { label: 'LinkedIn', icon: 'LinkedIn' },
};

async function linkCard(theme, key, url) {
  const D = 10;
  const W = 300;
  const H = 130;
  const meta = LINK_META[key] ?? { label: key, icon: key };
  const body = `<g class="pop">${sq(16, 16, 268, theme.panel, { h: 98, rx: 14, stroke: theme.border, sw: 1 })}${icon(meta.icon, W / 2 - 16, 32, 32, theme.text)}${txt(W / 2, 96, cut(meta.label, 240, 14), { size: 14, fill: theme.text, anchor: 'middle' })}</g>`;
  const label = `${meta.label} — ${url}`;
  return { name: `link-${key.toLowerCase()}`, w: W, h: H, label, svg: await card({ w: W, h: H, theme, body, css: animCss(D), label }) };
}

async function supportCard(theme, cfg) {
  const D = 12;
  const rows = cfg.support ?? [];
  const top = 100;
  const step = 44;
  const H = top + Math.max(0, rows.length - 1) * step + 40;
  const parts = [
    txt(40, 50, 'Support · optional', { size: 15, fill: theme.text, weight: 700, cls: 'fade' }),
    txt(FULL - 40, 50, 'open-source work — never required', { size: 13, fill: theme.muted, anchor: 'end', cls: 'fade', delay: 120 }),
    `<line x1="40" y1="68" x2="${FULL - 40}" y2="68" stroke="${theme.border}" stroke-width="1"/>`,
  ];

  rows.forEach((item, i) => {
    const y = top + i * step;
    const pillW = textW(item.network, 11) + 18;
    const valW = textW(item.details, 14) + 22;
    parts.push(
      `<g class="row"${delays(180 + i * 90)}>${sq(40, y - 9, 8, theme.shades[4], { rx: 2 })}${txt(60, y, item.method, { size: 14, fill: theme.shades[4], weight: 700 })}${sq(216, y - 14, pillW, theme.panel, { h: 22, rx: 6, stroke: theme.border, sw: 1 })}${txt(216 + pillW / 2, y + 1, item.network, { size: 11, fill: theme.muted, anchor: 'middle' })}${sq(338, y - 16, valW, theme.panel, { h: 26, rx: 6, stroke: theme.border, sw: 1 })}${txt(349, y + 1, item.details, { size: 14, fill: theme.text })}</g>`,
    );
  });

  const label = 'Optional support methods for open-source work';
  return { name: 'support', w: FULL, h: H, label, svg: await card({ w: FULL, h: H, theme, body: parts.join(''), css: animCss(D), label }) };
}

async function footerCard(theme) {
  const D = 12;
  const H = 150;
  const size = 20;
  const gap = 6;
  const count = 46;
  const barW = count * (size + gap) - gap;
  const x0 = (FULL - barW) / 2;
  const parts = [
    txt(45, 58, '$ git push origin main', { size: 19, fill: theme.text, cls: 'fade' }),
    txt(FULL - 45, 58, 'Everything up-to-date', { size: 15, fill: theme.shades[4], anchor: 'end', cls: 'note' }),
  ];
  for (let i = 0; i < count; i += 1) {
    parts.push(sq(x0 + i * (size + gap), 86, size, theme.shades[4], { rx: 3, cls: 'bar', delay: 200 + i * 18 }));
  }
  const css = `${animCss(D)}.bar{animation:bar ${D}s linear infinite}.note{animation:note ${D}s linear infinite}@keyframes bar{0%{fill:${theme.shades[0]}}22%{fill:${theme.shades[4]}}88%{fill:${theme.shades[4]}}94%,100%{fill:${theme.shades[0]}}}@keyframes note{0%,30%{opacity:0;animation-timing-function:cubic-bezier(.16,1,.3,1)}36%{opacity:1}88%{opacity:1;animation-timing-function:cubic-bezier(.4,0,1,1)}94%,100%{opacity:0}}`;
  const label = 'Footer — git push origin main, everything up-to-date';
  return { name: 'footer', w: FULL, h: H, label, svg: await card({ w: FULL, h: H, theme, body: parts.join(''), css, label }) };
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
    const dow = new Date(d.date + 'T00:00:00Z').getUTCDay();
    if (weeks.length === 0 || dow === 0) weeks.push([]);
    weeks[weeks.length - 1].push(d);
  }
  return {
    sample: true,
    login: cfg.username,
    followers: 0,
    repoCount: 3,
    stars: 3,
    commits: 20,
    pullRequests: 0,
    issues: 0,
    totalContributions: 23,
    languages: [
      { name: 'JavaScript', size: 1117749 },
      { name: 'Rust', size: 944060 },
      { name: 'CSS', size: 208219 },
      { name: 'HTML', size: 136513 },
    ],
    repos: [],
    calendar: { weeks },
    streaks: {
      current: { days: 1, start: days[days.length - 1].date, end: days[days.length - 1].date },
      longest: { days: 1, start: days[days.length - 1].date, end: days[days.length - 1].date },
    },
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

// ---------- README & preview ----------
function picture(name, alt, width, scheme) {
  if (scheme) {
    return `<img src="profile/cards/${name}-${scheme}.svg" alt="${esc(alt)}" width="${width}">`;
  }
  return `<picture><source media="(prefers-color-scheme: light)" srcset="profile/cards/${name}-light.svg"><img src="profile/cards/${name}-dark.svg" alt="${esc(alt)}" width="${width}"></picture>`;
}

function readmeBody(cfg, labels, scheme) {
  const alt = (name) => labels.get(name) ?? name;
  const line = (inner) => `<p align="center">\n  ${inner.join('\n  ')}\n</p>`;
  const blocks = [];

  blocks.push(line([picture('header', alt('header'), '100%', scheme)]));
  blocks.push(line([picture('about', alt('about'), '100%', scheme)]));
  blocks.push(line([picture('stack', alt('stack'), '100%', scheme)]));
  blocks.push(line([picture('stats', alt('stats'), '49%', scheme), picture('languages', alt('languages'), '49%', scheme)]));
  blocks.push(line([picture('streak', alt('streak'), '100%', scheme)]));
  blocks.push(line([picture('projects', alt('projects'), '100%', scheme)]));

  const projects = cfg.projects ?? [];
  for (let i = 0; i < projects.length; i += 2) {
    const row = projects.slice(i, i + 2).map((p, off) => {
      const idx = i + off;
      const pic = picture(`project-${idx + 1}`, alt(`project-${idx + 1}`), '49%', scheme);
      return p.url ? `<a href="${esc(p.url)}">${pic}</a>` : pic;
    });
    blocks.push(line(row));
  }

  const linkEntries = Object.entries(cfg.links ?? {}).slice(0, 5);
  if (linkEntries.length) {
    const linkW = linkEntries.length >= 5 ? '19%' : '23%';
    blocks.push(
      line(
        linkEntries.map(([k, url]) => `<a href="${esc(url)}">${picture(`link-${k.toLowerCase()}`, alt(`link-${k.toLowerCase()}`), linkW, scheme)}</a>`),
      ),
    );
  }

  blocks.push(line([picture('footer', alt('footer'), '100%', scheme)]));

  if (cfg.support?.length) {
    const tableRows = cfg.support
      .map((s) => {
        const val = s.url ? `[${s.details}](${s.url})` : `\`${s.details}\``;
        return `| **${s.method}** | \`${s.network}\` | ${val} |`;
      })
      .join('\n');
    blocks.push(`<details>
<summary><sub>Support my open-source work (optional)</sub></summary>

<p align="center">
  ${picture('support', alt('support'), '100%', scheme)}
</p>

| Method | Network | Copy / Link |
| :--- | :--- | :--- |
${tableRows}

</details>`);
  }

  return blocks.join('\n\n') + '\n';
}

function previewPage(cfg, labels) {
  const panel = (scheme, title) =>
    `<section class="panel panel-${scheme}"><h2>${title}</h2><div class="col">${readmeBody(cfg, labels, scheme)}</div></section>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Profile cards — light and dark</title><style>body{margin:0;padding:24px;font-family:ui-sans-serif,system-ui,sans-serif;background:#0d1117;color:#c9d1d9}h2{max-width:1012px;margin:0 auto 12px;font-size:14px;letter-spacing:.08em;text-transform:uppercase}.panel{padding:24px 0 40px;margin-bottom:24px;border-radius:16px}.panel-dark{background:#0d1117;color:#e6edf3}.panel-light{background:#ffffff;color:#1f2328}.col{max-width:1012px;margin:0 auto}.col p{margin:8px 0;text-align:center}.col img{vertical-align:middle}details{max-width:1012px;margin:16px auto 0;font-size:13px}details summary{cursor:pointer;text-align:center;opacity:.75;margin-bottom:10px}</style></head><body>${panel('dark', 'Dark')}${panel('light', 'Light')}</body></html>\n`;
}

async function main() {
  const cfg = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  const data = await loadData(cfg);
  const levels = await portraitLevels(cfg.photo, 40);
  await mkdir(CARDS_DIR, { recursive: true });

  const pngDir = process.env.PREVIEW_PNG ? path.resolve(process.env.PREVIEW_PNG) : null;
  if (pngDir) await mkdir(pngDir, { recursive: true });

  const builders = [
    (t) => headerCard(t, cfg, levels),
    (t) => aboutCard(t, cfg),
    (t) => stackCard(t, cfg),
    (t) => statsCard(t, data),
    (t) => languagesCard(t, data),
    (t) => streakCard(t, data),
    (t) => projectsHeadingCard(t, cfg),
    ...(cfg.projects ?? []).map((p, i) => (t) => projectCard(t, p, i)),
    ...Object.entries(cfg.links ?? {}).slice(0, 5).map(([k, u]) => (t) => linkCard(t, k, u)),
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
      const outSvg = path.join(CARDS_DIR, `${res.name}-${theme.name}.svg`);
      const buf = Buffer.from(res.svg, 'utf8');
      const img = sharp(buf);
      const meta = await img.metadata();
      if (meta.width !== res.w || meta.height !== res.h) {
        throw new Error(`${res.name}-${theme.name}.svg is ${meta.width}x${meta.height}, expected ${res.w}x${res.h}`);
      }
      await writeFile(outSvg, buf);
      if (pngDir) {
        await img.png().toFile(path.join(pngDir, `${res.name}-${theme.name}.png`));
      }
      count += 1;
      totalBytes += buf.length;
    }
  }

  await writeFile(README_PATH, readmeBody(cfg, labels, null), 'utf8');
  await writeFile(PREVIEW_PATH, previewPage(cfg, labels), 'utf8');
  const suffix = data.sample ? ' (sample data)' : '';
  console.log(`Rendered ${count} SVGs (${(totalBytes / 1024).toFixed(1)} KB total) → profile/cards/`);
  console.log(`Wrote README.md and preview.html${suffix}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
