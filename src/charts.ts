import { type Catalog, distance } from './catalog';
import { depthColor } from './color';
import { num, tr } from './lang';
import { expected, type GutenbergRichter, type Omori, type Section, slice } from './stats';

const line = (x1: number, y1: number, x2: number, y2: number) => `<line class="grid" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
const text = (x: number, y: number, s: string, anchor = 'middle', cls = '') => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" class="${cls}">${s}</text>`;

export function drawCut(canvas: HTMLCanvasElement, cat: Catalog, hits: Uint32Array, s: Section): { n: number; km: number; stretch: number } {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const c = canvas.getContext('2d')!;
  c.scale(dpr, dpr);
  const L = 44, T = 22, B = 22;
  const km = distance(s.a, s.b);
  const X = (d: number) => L + (d / km) * (w - L - 14);
  const Y = (d: number) => T + (d / 700) * (h - T - B);
  c.font = '14px Barlow, sans-serif';
  c.strokeStyle = '#1d5b61'; c.fillStyle = '#a3c9c4'; c.lineWidth = 1;
  c.textBaseline = 'middle'; c.textAlign = 'right';
  for (const d of [0, 200, 400, 600]) { c.beginPath(); c.moveTo(L, Y(d) + 0.5); c.lineTo(w - 14, Y(d) + 0.5); c.stroke(); c.fillText(d ? num(d) : '0 km', L - 6, Y(d)); }
  const step = [50, 100, 200, 500, 1000, 2000, 5000].find((v) => km / v <= 5) ?? 5000;
  c.textAlign = 'center';
  for (let d = step; d < km * 0.95; d += step) c.fillText(`${num(d)} km`, X(d), h - 9);
  c.fillStyle = '#e9fbf4'; c.font = '700 15px Barlow, sans-serif';
  c.fillText('A', X(0), 9); c.fillText('B', X(km), 9);
  const cutAt = slice(cat, hits, s.a, s.b, s.km);
  c.globalAlpha = Math.max(0.35, Math.min(0.85, 1.1 - Math.log10(cutAt.n + 1) * 0.16));
  const size = cutAt.n < 300 ? 1.7 : 0.9;
  for (let k = 0; k < cutAt.n; k++) {
    const i = cutAt.index[k];
    c.fillStyle = depthColor(cat.depth[i]);
    c.beginPath();
    c.arc(X(cutAt.x[k]), Y(cat.depth[i]), size * 2 ** ((cat.mag[i] - 45) * 0.075), 0, 7);
    c.fill();
  }
  c.globalAlpha = 1;
  return { n: cutAt.n, km, stretch: (h - T - B) / 700 / ((w - L - 14) / km) };
}

export function drawGR(svg: SVGSVGElement, counts: Uint32Array, g?: GutenbergRichter): void {
  const w = svg.clientWidth, h = svg.clientHeight;
  const L = 74, B = 52, T = 14, r = 12;
  const cum = Array.from(counts);
  for (let i = cum.length - 2; i >= 0; i--) cum[i] += cum[i + 1];
  const top = Math.max(1, Math.ceil(Math.log10(Math.max(10, cum[0]))));
  const X = (m: number) => L + ((m - 4.5) / 4.7) * (w - L - r);
  const Y = (v: number) => T + (1 - Math.log10(Math.max(0.8, v)) / top) * (h - T - B);
  let out = '';
  for (let p = 0; p <= top; p++) out += line(L, Y(10 ** p), w - r, Y(10 ** p)) + text(L - 10, Y(10 ** p) + 5, num(10 ** p), 'end');
  for (let m = 5; m <= 9; m++) out += text(X(m), h - B + 24, String(m));
  out += text((L + w) / 2, h - 6, tr('Magnitud', 'Magnitude'), 'middle', 'axis') + text(L + 8, T + 14, tr('sismos de esa magnitud o más', 'earthquakes at or above it'), 'start', 'axis');
  if (g) {
    const end = Math.min(9.2, g.a / g.b);
    out += `<path class="fit" d="M${X(g.mc)} ${Y(expected(g, g.mc))}L${X(end)} ${Y(expected(g, end))}"/>`;
  }
  cum.forEach((v, i) => {
    if (!counts[i]) return; // un escalón se marca donde hay un sismo, no donde empieza
    const m = 4.5 + i / 10;
    const used = g && m >= g.mc - 0.01;
    out += `<circle class="${used ? 'dot' : 'out'}" cx="${X(m).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="5"><title>M ≥ ${num(m, 1)}: ${num(v)}</title></circle>`;
  });
  svg.innerHTML = out;
}

export function drawOmori(svg: SVGSVGElement, times: number[], o?: Omori): void {
  const w = svg.clientWidth, h = svg.clientHeight;
  const L = 66, B = 52, T = 14, r = 12;
  const lo = -2, hi = Math.log10(365);
  const per = 4; // cajones por década
  const bins = Array.from({ length: Math.ceil((hi - lo) * per) }, (_, i) => {
    const a = 10 ** (lo + i / per), b = Math.min(365, 10 ** (lo + (i + 1) / per));
    const n = times.filter((t) => t >= a && t < b).length;
    return { mid: Math.sqrt(a * b), n, a, b, rate: n / (b - a) };
  });
  const max = Math.ceil(Math.log10(Math.max(10, ...bins.map((b) => b.rate))));
  const min = Math.floor(Math.log10(Math.min(1, ...bins.filter((b) => b.n).map((b) => b.rate))));
  const X = (t: number) => L + ((Math.log10(t) - lo) / (hi - lo)) * (w - L - r);
  const Y = (v: number) => T + (1 - (Math.log10(v) - min) / (max - min)) * (h - T - B);
  let out = '';
  for (let p = min; p <= max; p++) out += line(L, Y(10 ** p), w - r, Y(10 ** p)) + text(L - 10, Y(10 ** p) + 5, num(10 ** p, Math.max(0, -p)), 'end');
  const labels: [number, string][] = [[1 / 24, tr('1 hora', '1 hour')], [1, tr('1 día', '1 day')], [10, tr('10 días', '10 days')], [100, tr('100 días', '100 days')]];
  for (const [t, s] of labels) out += line(X(t), T, X(t), h - B) + text(X(t), h - B + 24, s);
  out += text((L + w) / 2, h - 6, tr('Tiempo desde el terremoto', 'Time since the earthquake'), 'middle', 'axis') + text(w - r, T + 14, tr('réplicas por día', 'aftershocks per day'), 'end', 'axis');
  if (o) {
    const pts = Array.from({ length: 80 }, (_, i) => { const t = 10 ** (lo + ((hi - lo) * i) / 79); return `${X(t).toFixed(1)} ${Y(o.K / (t + o.c) ** o.p).toFixed(1)}`; });
    out += `<path class="fit" d="M${pts.join('L')}"/>`;
  }
  for (const b of bins) if (b.n) out += `<circle class="dot" cx="${X(b.mid).toFixed(1)}" cy="${Y(b.rate).toFixed(1)}" r="6"><title>${num(b.n)} ${tr('réplicas', 'aftershocks')}</title></circle>`;
  svg.innerHTML = out;
}
