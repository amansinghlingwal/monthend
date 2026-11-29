// Renders the 1080x1920 (9:16) "Financial Obituary" story image to a PNG data URL.
import { mulberry32 } from '../game/rng.js';
import { inr } from './api.js';

const C = {
  ink: '#0F131A', surface: '#171C26', line: '#2B3241', muted: '#9AA3B4',
  white: '#E8EBF1', lime: '#B5E25A', coral: '#EC6965', sky: '#5EBCE8', amber: '#EBAF47',
};
const DISPLAY = '"Space Grotesk", Inter, system-ui, sans-serif';
const SANS = 'Inter, system-ui, sans-serif';

const STAMP = { broke: 'BANKRUPT', burnout: 'BURNT OUT', detained: 'DETAINED', kicked: 'KICKED OUT' };

export async function ensureFonts() {
  try {
    await Promise.all([
      document.fonts.load(`700 80px ${DISPLAY}`),
      document.fonts.load(`500 40px ${DISPLAY}`),
      document.fonts.load(`600 40px ${SANS}`),
    ]);
  } catch { /* fall back to system fonts */ }
}

function font(g, weight, size, family) { g.font = `${weight} ${size}px ${family}`; }

function fit(g, text, maxW, size, weight, family, min = 28) {
  let s = size;
  font(g, weight, s, family);
  while (g.measureText(text).width > maxW && s > min) { s -= 2; font(g, weight, s, family); }
  return s;
}

function wrap(g, text, maxW) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (g.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

function spaced(g, text, x, y, spacing, align = 'center') {
  const widths = [...text].map((ch) => g.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (text.length - 1);
  let cx = align === 'center' ? x - total / 2 : x;
  g.textAlign = 'left';
  [...text].forEach((ch, i) => { g.fillText(ch, cx, y); cx += widths[i] + spacing; });
}

function dashed(g, x1, x2, y) {
  g.save();
  g.strokeStyle = C.line; g.lineWidth = 3; g.setLineDash([14, 12]);
  g.beginPath(); g.moveTo(x1, y); g.lineTo(x2, y); g.stroke();
  g.restore();
}

function roundRectPath(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h);
  // receipt zig-zag tear on the bottom edge
  const teeth = 24, tw = w / teeth;
  for (let i = 0; i < teeth; i++) {
    g.lineTo(x + w - tw * (i + 0.5), y + h - 22);
    g.lineTo(x + w - tw * (i + 1), y + h);
  }
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

function drawObituary(d) {
  const W = 1080, H = 1920;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const accent = d.won ? C.lime : C.coral;

  // Background
  g.fillStyle = C.ink; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W / 2, 80, 0, W / 2, 80, 1100);
  glow.addColorStop(0, d.won ? 'rgba(181,226,90,0.20)' : 'rgba(236,105,101,0.20)');
  glow.addColorStop(1, 'rgba(15,19,26,0)');
  g.fillStyle = glow; g.fillRect(0, 0, W, H);

  // Receipt
  const rx = 80, ry = 110, rw = 920, rh = 1640;
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 60; g.shadowOffsetY = 20;
  roundRectPath(g, rx, ry, rw, rh, 44);
  g.fillStyle = C.surface; g.fill();
  g.restore();
  roundRectPath(g, rx, ry, rw, rh, 44);
  g.strokeStyle = C.line; g.lineWidth = 3; g.stroke();

  const L = rx + 70, R = rx + rw - 70, CX = W / 2, inner = R - L;
  let y = ry + 120;

  g.fillStyle = accent; font(g, 700, 34, DISPLAY);
  spaced(g, 'MONTHEND', CX, y, 14);
  y += 92;
  g.fillStyle = C.white; g.textAlign = 'center';
  fit(g, 'FINANCIAL OBITUARY', inner, 82, 700, DISPLAY);
  g.fillText('FINANCIAL OBITUARY', CX, y);
  y += 54;
  dashed(g, L, R, y);

  y += 84;
  g.fillStyle = C.muted; font(g, 600, 28, SANS);
  spaced(g, 'IN LOVING MEMORY OF THE WALLET OF', CX, y, 3);
  y += 100;
  const name = (d.name || '').trim() || 'Anonymous Broke Student';
  g.fillStyle = C.white; g.textAlign = 'center';
  fit(g, name, inner, 88, 700, DISPLAY, 40);
  g.fillText(name, CX, y);
  y += 58;
  g.fillStyle = C.muted; font(g, 500, 30, SANS);
  g.fillText(`Started with ₹5,000 · Seed #${d.seed}`, CX, y);

  // Stamp
  y += 130;
  g.save();
  g.translate(CX, y);
  g.rotate(-0.12);
  const stamp = d.won ? 'SURVIVED' : STAMP[d.cause] || 'GAME OVER';
  font(g, 700, 112, DISPLAY);
  const sw = g.measureText(stamp).width + 80;
  g.globalAlpha = 0.92;
  g.strokeStyle = accent; g.lineWidth = 10;
  g.strokeRect(-sw / 2, -88, sw, 140);
  g.fillStyle = accent; g.textAlign = 'center';
  g.fillText(stamp, 0, 22);
  g.restore();

  y += 130;
  dashed(g, L, R, y);

  // Rows
  const row = (label, value, color = C.white) => {
    y += 76;
    g.textAlign = 'left'; g.fillStyle = C.muted; font(g, 600, 30, SANS);
    g.fillText(label, L, y);
    g.textAlign = 'right'; g.fillStyle = color; font(g, 700, 50, DISPLAY);
    g.fillText(value, R, y + 2);
  };
  row('SURVIVED', `DAY ${d.day} / 30`, d.won ? C.lime : C.white);
  row('FINAL BALANCE', inr(d.balance), d.balance > 0 ? C.lime : C.coral);
  row('SANITY · CGPA · DOSTI', `${d.sanity}% · ${d.cgpa.toFixed(1)} · ${d.dosti}%`);

  y += 56;
  dashed(g, L, R, y);

  const block = (label, value, color, size) => {
    y += 72;
    g.textAlign = 'left'; g.fillStyle = C.muted; font(g, 600, 30, SANS);
    g.fillText(label, L, y);
    // Shrink long titles (e.g. "Certified Kanjoos Hermit — Died Rich & Friendless") to fit 2 lines.
    let lines;
    for (;;) {
      font(g, 700, size, DISPLAY);
      lines = wrap(g, value, inner);
      if (lines.length <= 2 || size <= 36) break;
      size -= 2;
    }
    g.fillStyle = color;
    for (const line of lines.slice(0, 2)) { y += size + 10; g.fillText(line, L, y); }
  };
  block(d.won ? 'CAUSE OF SURVIVAL' : 'CAUSE OF DEATH', d.causeText, d.won ? C.white : C.coral, 50);
  y += 20;
  block('ARCHETYPE TITLE', d.archetype, C.lime, 62);

  // Barcode
  y = Math.max(y + 36, ry + rh - 180);
  const rng = mulberry32(d.seed * 31 + d.day);
  let bx = L;
  g.fillStyle = C.white;
  while (bx < R) {
    const bw = 3 + Math.floor(rng() * 9);
    if (rng() > 0.35) g.fillRect(bx, y, bw, 56);
    bx += bw + 4;
  }
  g.fillStyle = C.muted; g.textAlign = 'center'; font(g, 500, 24, SANS);
  g.fillText(`TXN BRK${String(d.seed).padStart(6, '0')}D${d.day} · NON-REFUNDABLE`, CX, y + 92);

  // Footer
  g.textAlign = 'center';
  g.fillStyle = C.white; font(g, 600, 36, SANS);
  g.fillText(d.won ? 'I survived the month. Your turn.' : `Can you beat Day ${d.day}?`, CX, H - 130);
  g.fillStyle = C.lime; font(g, 700, 44, DISPLAY);
  g.fillText('monthend.embarko.app', CX, H - 66);

  return cv;
}

/**
 * PNG as a Blob (not a data: URL). Phones only offer "Save / Share image" on long-press for real
 * image URLs, and a ~700 KB data: URL gets ignored, so the page shows it via URL.createObjectURL.
 */
export function renderObituaryBlob(d) {
  const cv = drawObituary(d);
  return new Promise((resolve, reject) => {
    cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not render image'))), 'image/png');
  });
}
