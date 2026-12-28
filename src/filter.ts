import { type Catalog, END, R, type Vec } from './catalog';

export type Range = [number, number];
export interface Circle { center: Vec; km: number }
export interface Filters { time?: Range; mag?: Range; depth?: Range; place?: Circle }

export const TIME_BINS = 212; // trimestres
export const MAG_BINS = 47; // 4,5 a 9,1
export const DEPTH_BINS = 70; // cada 10 km

export interface Result {
  /** Índices que pasan todos los filtros, en orden cronológico. */
  hits: Uint32Array;
  time: Uint32Array;
  mag: Uint32Array;
  depth: Uint32Array;
  strongest: number;
}

const TIME = 1, MAG = 2, DEPTH = 4, PLACE = 8;
export const timeBin = (t: number) => Math.min(TIME_BINS - 1, Math.floor((t / END) * TIME_BINS));
export const depthBin = (d: number) => Math.min(DEPTH_BINS - 1, Math.floor(d / 10));

/**
 * Filtro cruzado: cada histograma ignora su propio filtro y respeta los demás,
 * de modo que al arrastrar un selector se ve también lo que queda fuera.
 * Una sola pasada: por evento se calcula qué filtros incumple como máscara de bits.
 */
export function crossfilter(c: Catalog, f: Filters, buffer = new Uint32Array(c.n)): Result {
  const time = new Uint32Array(TIME_BINS), mag = new Uint32Array(MAG_BINS), depth = new Uint32Array(DEPTH_BINS);
  const [t0, t1] = f.time ?? [0, Infinity];
  const [m0, m1] = f.mag ?? [0, 255];
  const [d0, d1] = f.depth ?? [0, Infinity];
  const [px, py, pz] = f.place?.center ?? [0, 0, 0];
  const minDot = f.place ? Math.cos(f.place.km / R) : -2;
  let n = 0, strongest = -1, best = -1;
  for (let i = 0; i < c.n; i++) {
    const t = c.t[i], m = c.mag[i], d = c.depth[i];
    let fails = 0;
    if (t < t0 || t >= t1) fails |= TIME;
    if (m < m0 || m >= m1) fails |= MAG;
    if (d < d0 || d >= d1) fails |= DEPTH;
    if (c.xyz[i * 3] * px + c.xyz[i * 3 + 1] * py + c.xyz[i * 3 + 2] * pz < minDot) fails |= PLACE;
    if (fails & (fails - 1)) continue; // incumple dos o más: no cuenta en ningún lado
    if (!(fails & ~TIME)) time[timeBin(t)]++;
    if (!(fails & ~MAG)) mag[Math.min(MAG_BINS - 1, m - 45)]++;
    if (!(fails & ~DEPTH)) depth[depthBin(d)]++;
    if (!fails) { buffer[n++] = i; if (m > best) { best = m; strongest = i; } }
  }
  return { hits: buffer.subarray(0, n), time, mag, depth, strongest };
}
