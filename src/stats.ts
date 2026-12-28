import { type Catalog, cross, dot, R, unit, type Vec } from './catalog';

export interface GutenbergRichter { b: number; error: number; a: number; mc: number; n: number }

/**
 * Pendiente de Gutenberg–Richter por máxima verosimilitud (Aki 1965) con la
 * corrección de Utsu por magnitudes redondeadas, y error de Shi y Bolt (1982).
 * `counts[i]` es el número de sismos con magnitud 4,5 + i/10.
 * La magnitud de completitud sale de la curvatura máxima + 0,2 (Woessner y Wiemer 2005).
 */
export function gutenbergRichter(counts: ArrayLike<number>, first = 45): GutenbergRichter | undefined {
  let peak = 0;
  for (let i = 1; i < counts.length; i++) if (counts[i] > counts[peak]) peak = i;
  const from = peak + 2;
  let n = 0, sum = 0, sq = 0;
  for (let i = from; i < counts.length; i++) { const m = (first + i) / 10; n += counts[i]; sum += counts[i] * m; sq += counts[i] * m * m; }
  if (n < 50) return undefined;
  const mean = sum / n;
  const mc = (first + from) / 10;
  const b = Math.LOG10E / (mean - (mc - 0.05));
  const error = 2.3 * b * b * Math.sqrt(Math.max(0, sq - n * mean * mean) / (n * (n - 1)));
  return { b, error, mc, n, a: Math.log10(n) + b * (mc - 0.05) };
}
/** Sismos esperados con magnitud ≥ m según el ajuste. */
export const expected = (g: GutenbergRichter, m: number) => 10 ** (g.a - g.b * (m - 0.05));

export interface Omori { K: number; c: number; p: number; n: number; days: number }

/** Integral de (t + c)^-p entre 0 y T. */
const mass = (c: number, p: number, T: number) => (Math.abs(p - 1) < 1e-6 ? Math.log((T + c) / c) : ((T + c) ** (1 - p) - c ** (1 - p)) / (1 - p));

/**
 * Ley de Omori–Utsu, n(t) = K / (t + c)^p, por máxima verosimilitud sobre los
 * instantes de cada réplica (Ogata 1983). Dados c y p, K tiene solución exacta;
 * la búsqueda en dos dimensiones refina una rejilla.
 */
export function omori(times: number[], days: number): Omori | undefined {
  const n = times.length;
  if (n < 30) return undefined;
  const score = (lc: number, p: number) => {
    const c = Math.exp(lc);
    let s = 0;
    for (const t of times) s += Math.log(t + c);
    return n * Math.log(n / mass(c, p, days)) - p * s;
  };
  let [lc, p, dl, dp] = [Math.log(0.1), 1.1, 3.5, 0.8];
  for (let round = 0; round < 14; round++) {
    let best = -Infinity, at: [number, number] = [lc, p];
    for (let i = -4; i <= 4; i++)
      for (let j = -4; j <= 4; j++) {
        const x = Math.max(Math.log(1e-3), Math.min(Math.log(30), lc + (i / 4) * dl));
        const y = Math.max(0.2, Math.min(2.5, p + (j / 4) * dp));
        const s = score(x, y);
        if (s > best) { best = s; at = [x, y]; }
      }
    [lc, p] = at;
    dl *= 0.55; dp *= 0.55;
  }
  const c = Math.exp(lc);
  return { K: n / mass(c, p, days), c, p, n, days };
}

/**
 * Radio de búsqueda de réplicas, en km: media longitud de ruptura en zonas de
 * subducción (Strasser et al. 2010) más 50 km de margen de localización.
 */
export const aftershockRadius = (mag: number) => 10 ** (0.585 * mag - 2.477) / 2 + 50;

/** Días transcurridos desde el sismo principal hasta cada réplica. */
export function aftershocks(cat: Catalog, main: number, days: number, km: number): number[] {
  const at = (i: number): Vec => [cat.xyz[i * 3], cat.xyz[i * 3 + 1], cat.xyz[i * 3 + 2]];
  const o = at(main);
  const min = Math.cos(km / R);
  const out: number[] = [];
  for (let i = main + 1; i < cat.n; i++) {
    const dt = (cat.t[i] - cat.t[main]) / 1440;
    if (dt > days) break;
    if (dt > 0 && dot(at(i), o) >= min) out.push(dt);
  }
  return out;
}

export interface Section { a: Vec; b: Vec; km: number }
export interface Slice { x: Float32Array; index: Uint32Array; n: number }

/**
 * Corte vertical a lo largo del círculo máximo a→b: quedan los sismos a menos
 * de `half` km del plano, proyectados sobre la distancia desde a.
 */
export function slice(cat: Catalog, hits: Uint32Array, a: Vec, b: Vec, half: number): Slice {
  const pole = unit(cross(a, b));
  const along = cross(pole, a); // junto con a, base ortonormal del plano del corte
  const len = R * Math.atan2(dot(b, along), dot(b, a));
  const maxSin = Math.sin(half / R);
  const x = new Float32Array(hits.length), index = new Uint32Array(hits.length);
  let n = 0;
  for (const i of hits) {
    const v: Vec = [cat.xyz[i * 3], cat.xyz[i * 3 + 1], cat.xyz[i * 3 + 2]];
    if (Math.abs(dot(v, pole)) > maxSin) continue;
    const d = R * Math.atan2(dot(v, along), dot(v, a));
    if (d < 0 || d > len) continue;
    x[n] = d; index[n++] = i;
  }
  return { x, index, n };
}
