import { EPOCH, type Quake } from './usgs';

export { EPOCH };
/** Catálogo por columnas: cada campo es un arreglo tipado, así que filtrar es recorrer memoria contigua. */
export interface Catalog {
  n: number;
  /** Minutos desde el 1 de enero de 1973 (UTC). */
  t: Uint32Array;
  lat: Float32Array;
  lon: Float32Array;
  /** Kilómetros. */
  depth: Float32Array;
  /** Magnitud × 10, entera. */
  mag: Uint8Array;
  /** Vector unitario de cada epicentro, tres valores por evento. */
  xyz: Float32Array;
}
export const MIN_PER_YEAR = 365.2425 * 1440;
/** Final del trimestre en curso y número de trimestres hasta él: la línea de tiempo crece sola. */
export let END = 0;
export let TIME_BINS = 0;
export function setNow(ms: number): void {
  const d = new Date(ms);
  TIME_BINS = (d.getUTCFullYear() - 1973) * 4 + Math.floor(d.getUTCMonth() / 3) + 1;
  END = (Date.UTC(1973, TIME_BINS * 3, 1) - EPOCH) / 60000;
}
setNow(Date.now());
export const R = 6371;
const RAD = Math.PI / 180;

export const minutes = (y: number, m = 1, d = 1) => (Date.UTC(y, m - 1, d) - EPOCH) / 60000;
export const date = (t: number) => new Date(EPOCH + t * 60000);

export type Vec = [number, number, number];
export const toVec = (lon: number, lat: number): Vec => {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)];
};
export const toLonLat = ([x, y, z]: Vec): [number, number] => [Math.atan2(y, x) / RAD, Math.asin(Math.max(-1, Math.min(1, z))) / RAD];
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: Vec): Vec => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** Distancia sobre la superficie, en km. */
export const distance = (a: Vec, b: Vec) => R * Math.atan2(Math.hypot(...cross(a, b)), dot(a, b));

export function decode(n: number, buf: ArrayBuffer): Catalog {
  if (buf.byteLength !== n * 11) throw new Error('catálogo dañado');
  const lat = Float32Array.from(new Int16Array(buf, n * 4, n), (v) => v / 180);
  const lon = Float32Array.from(new Int16Array(buf, n * 6, n), (v) => v / 180);
  const xyz = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) xyz.set(toVec(lon[i], lat[i]), i * 3);
  return { n, t: new Uint32Array(buf, 0, n), lat, lon, xyz, depth: Float32Array.from(new Uint16Array(buf, n * 8, n), (v) => v / 10), mag: new Uint8Array(buf, n * 10, n) };
}

/**
 * Sustituye todo lo que va detrás de los `fixed` primeros sismos por los recientes.
 * Reemplazar en vez de añadir recoge también las correcciones que hace el USGS.
 */
export function setRecent(c: Catalog, fixed: number, recent: Quake[]): void {
  const n = fixed + recent.length;
  const grow = <T extends Uint32Array | Float32Array | Uint8Array>(old: T, size = 1): T => {
    const a = new (old.constructor as new (n: number) => T)(n * size);
    a.set(old.subarray(0, fixed * size));
    return a;
  };
  const next: Catalog = { n, t: grow(c.t), lat: grow(c.lat), lon: grow(c.lon), depth: grow(c.depth), mag: grow(c.mag), xyz: grow(c.xyz, 3) };
  recent.forEach((q, k) => {
    const i = fixed + k;
    next.t[i] = q.t; next.lat[i] = q.lat; next.lon[i] = q.lon; next.depth[i] = q.depth;
    next.mag[i] = Math.round(q.mag * 10 + 1e-6);
    next.xyz.set(toVec(q.lon, q.lat), i * 3);
  });
  Object.assign(c, next);
}
