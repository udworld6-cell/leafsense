// Generate the PNG app icons from the same drawing as icons/icon.svg.
// Pure Node: no dependencies, no browser. The GitHub Pages workflow runs this
// before deploy, so the PNG icons always match the SVG source.
// Usage: node tools/make-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ----------------------------- geometry ----------------------------- */

function cubic(p0, p1, p2, p3, steps = 28) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    pts.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return pts;
}

// Leaf outline from icons/icon.svg: M150 362 C150 236 238 156 372 142 c6 132 -70 226 -198 232 Z
const LEAF = [
  ...cubic([150, 362], [150, 236], [238, 156], [372, 142]),
  ...cubic([372, 142], [378, 274], [302, 368], [174, 374]),
];
const MIDRIB = cubic([166, 352], [204, 286], [262, 226], [336, 182], 16);
const VEINS = [
  [[214, 300], [208, 266]],
  [[252, 262], [248, 228]],
  [[290, 228], [290, 196]],
];
// Scan-frame corners (viewBox units), stroke 14, round caps.
const BRACKETS = [
  [[132, 186], [132, 146], [172, 146]],
  [[380, 186], [380, 146], [340, 146]],
  [[132, 326], [132, 366], [172, 366]],
  [[380, 326], [380, 366], [340, 366]],
];

function inPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function distToPolyline(px, py, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distToSegment(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (d < best) best = d;
  }
  return best;
}

function roundedRectSdf(x, y, size, radius) {
  const half = size / 2;
  const qx = Math.abs(x - half) - (half - radius);
  const qy = Math.abs(y - half) - (half - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

/* ------------------------------ colors ------------------------------ */

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// "over" compositing in 0..1 alpha space, on a float RGBA accumulator.
function over(acc, r, g, b, a) {
  if (a <= 0) return;
  const outA = a + acc[3] * (1 - a);
  if (outA <= 0) { acc[0] = acc[1] = acc[2] = acc[3] = 0; return; }
  acc[0] = (r * a + acc[0] * acc[3] * (1 - a)) / outA;
  acc[1] = (g * a + acc[1] * acc[3] * (1 - a)) / outA;
  acc[2] = (b * a + acc[2] * acc[3] * (1 - a)) / outA;
  acc[3] = outA;
}

const C_BG_0 = hex('#103126'), C_BG_1 = hex('#07130f');
const C_GLOW = hex('#3ee08f');
const C_BRACKET = hex('#3ee08f');
const C_LEAF_0 = hex('#1fb6a6'), C_LEAF_1 = hex('#3ee08f'), C_LEAF_2 = hex('#c6f36b');
const C_DARK = hex('#07130f');
const C_SCAN = hex('#c6f36b');

// Sample the icon at one point of the 512 viewBox. maskable=true: full-bleed
// square background and the art scaled to 82% inside the safe zone.
function shade(vx, vy, maskable) {
  const acc = [0, 0, 0, 0];
  const s = maskable ? 0.82 : 1;
  const x = 256 + (vx - 256) / s;
  const y = 256 + (vy - 256) / s;

  // 1. Background
  if (maskable) {
    const t = Math.max(0, Math.min(1, (vx / 512 + vy / 512) / 2));
    const c = mix(C_BG_0, C_BG_1, t);
    over(acc, c[0] / 255, c[1] / 255, c[2] / 255, 1);
  } else {
    const d = roundedRectSdf(vx, vy, 512, 116);
    const cov = Math.max(0, Math.min(1, 0.5 - d)); // 1 inside, 0 outside, ~1px edge
    if (cov > 0) {
      const t = Math.max(0, Math.min(1, (vx / 512 + vy / 512) / 2));
      const c = mix(C_BG_0, C_BG_1, t);
      over(acc, c[0] / 255, c[1] / 255, c[2] / 255, cov);
    }
  }

  // 2. Radial glow (cx 256, cy 246, r 190, alpha 0.32 -> 0)
  const gr = Math.hypot(vx - 256, vy - 246) / 190;
  if (gr < 1) over(acc, C_GLOW[0] / 255, C_GLOW[1] / 255, C_GLOW[2] / 255, 0.32 * (1 - gr));

  // 3. Scan frame corners
  for (const bracket of BRACKETS) {
    if (distToPolyline(x, y, bracket) <= 7) { over(acc, C_BRACKET[0] / 255, C_BRACKET[1] / 255, C_BRACKET[2] / 255, 0.7); break; }
  }

  // 4. Leaf
  if (inPolygon(x, y, LEAF)) {
    // Gradient along (0.1,0.9) -> (0.9,0.1) in 512 space
    const t = Math.max(0, Math.min(1, 0.5 + ((x - 256) * 0.8 - (y - 256) * 0.8) / 512));
    const c = t < 0.55 ? mix(C_LEAF_0, C_LEAF_1, t / 0.55) : mix(C_LEAF_1, C_LEAF_2, (t - 0.55) / 0.45);
    over(acc, c[0] / 255, c[1] / 255, c[2] / 255, 1);

    // 5. Midrib + veins (only on the leaf)
    if (distToPolyline(x, y, MIDRIB) <= 6.5) over(acc, C_DARK[0] / 255, C_DARK[1] / 255, C_DARK[2] / 255, 0.85);
    else {
      for (const vein of VEINS) {
        if (distToPolyline(x, y, vein) <= 4.5) { over(acc, C_DARK[0] / 255, C_DARK[1] / 255, C_DARK[2] / 255, 0.6); break; }
      }
    }
  }

  // 6. Scan line across the whole frame (x 128..384 at y 256, 8 wide, round caps)
  if (distToSegment(vx, vy, 128, 256, 384, 256) <= 4) over(acc, C_SCAN[0] / 255, C_SCAN[1] / 255, C_SCAN[2] / 255, 0.55);

  return acc;
}

/* ----------------------------- rasterizer ----------------------------- */

function render(size, maskable) {
  const SS = 3; // supersampling per axis
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const vx = ((px + (sx + 0.5) / SS) / size) * 512;
          const vy = ((py + (sy + 0.5) / SS) / size) * 512;
          const c = shade(vx, vy, maskable);
          r += c[0] * c[3]; g += c[1] * c[3]; b += c[2] * c[3]; a += c[3];
        }
      }
      const n = SS * SS;
      const alpha = a / n;
      const o = (py * size + px) * 4;
      if (alpha > 0.0001) {
        rgba[o] = Math.round((r / a) * 255);
        rgba[o + 1] = Math.round((g / a) * 255);
        rgba[o + 2] = Math.round((b / a) * 255);
        rgba[o + 3] = Math.round(alpha * 255);
      }
    }
  }
  return rgba;
}

/* ------------------------------ PNG out ------------------------------ */

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePng(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    const o = y * (stride + 1);
    raw[o] = 4; // Paeth filter: best for smooth icons
    for (let x = 0; x < stride; x++) {
      const cur = rgba[y * stride + x];
      const a = x >= 4 ? rgba[y * stride + x - 4] : 0;
      const b = y > 0 ? rgba[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? rgba[(y - 1) * stride + x - 4] : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      raw[o + 1 + x] = (cur - pred) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const jobs = [
  { file: 'icons/icon-192.png', size: 192, maskable: false },
  { file: 'icons/icon-512.png', size: 512, maskable: false },
  { file: 'icons/icon-maskable-512.png', size: 512, maskable: true },
];
for (const job of jobs) {
  const png = encodePng(job.size, render(job.size, job.maskable));
  fs.writeFileSync(path.join(root, job.file), png);
  console.log(`wrote ${job.file} (${png.length} bytes)`);
}
