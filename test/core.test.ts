import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Catalog, decode, distance, minutes, R, toLonLat, toVec, type Vec } from '../src/catalog';
import { crossfilter, depthBin, type Filters, timeBin } from '../src/filter';
import { aftershockRadius, aftershocks, gutenbergRichter, omori, slice } from '../src/stats';

const file = JSON.parse(readFileSync(new URL('../public/sismos.json', import.meta.url), 'utf8'));
const cat: Catalog = decode(file.n, new Uint8Array(Buffer.from(file.data, 'base64')).buffer);
const notable = JSON.parse(readFileSync(new URL('../public/notables.json', import.meta.url), 'utf8')) as [number, string, string][];
const at = (i: number): Vec => [cat.xyz[i * 3], cat.xyz[i * 3 + 1], cat.xyz[i * 3 + 2]];

/** Generador reproducible para las pruebas con datos sintéticos. */
const rng = (s: number) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

describe('catálogo', () => {
  it('está completo, ordenado y dentro de rango', () => {
    expect(cat.n).toBeGreaterThan(280_000);
    for (let i = 1; i < cat.n; i++) if (cat.t[i] < cat.t[i - 1]) throw new Error('desordenado');
    expect(Math.min(...cat.mag.subarray(0, 50_000))).toBeGreaterThanOrEqual(45);
    expect(cat.t[cat.n - 1]).toBeLessThan((file.until - Date.UTC(1973, 0, 1)) / 60000 + 1);
  });
  it('conserva Tōhoku 2011 con su magnitud, lugar y fecha', () => {
    const i = notable.find(([i]) => cat.mag[i] === 91 && cat.t[i] > minutes(2011) && cat.t[i] < minutes(2012))![0];
    expect(cat.lat[i]).toBeCloseTo(38.3, 0);
    expect(cat.lon[i]).toBeCloseTo(142.4, 0);
    expect(Math.abs(cat.t[i] - (Date.UTC(2011, 2, 11, 5, 46) - Date.UTC(1973, 0, 1)) / 60000)).toBeLessThan(2);
  });
});

describe('geometría', () => {
  it('ida y vuelta entre grados y vectores', () => {
    for (const [lon, lat] of [[0, 0], [-99.1, 19.4], [179.9, -60], [-180, 45]]) {
      const [x, y] = toLonLat(toVec(lon, lat));
      expect(Math.cos(((x - lon) * Math.PI) / 180)).toBeCloseTo(1, 9);
      expect(y).toBeCloseTo(lat, 6);
    }
  });
  it('mide distancias conocidas', () => {
    expect(distance(toVec(0, 0), toVec(90, 0))).toBeCloseTo((Math.PI * R) / 2, 6);
    expect(distance(toVec(-99.13, 19.43), toVec(-3.7, 40.42))).toBeGreaterThan(9000);
  });
});

describe('filtro cruzado', () => {
  const cases: Filters[] = [
    {}, { time: [minutes(2004), minutes(2005)] }, { mag: [60, 70] }, { depth: [300, 700] },
    { place: { center: toVec(142, 38), km: 800 } },
    { time: [minutes(2000), minutes(2015)], mag: [50, 92], depth: [0, 70], place: { center: toVec(-72, -35), km: 1200 } },
  ];
  it.each(cases.map((f, i) => [i, f] as const))('coincide con la definición directa (caso %i)', (_, f) => {
    const r = crossfilter(cat, f);
    const pass = {
      time: (i: number) => !f.time || (cat.t[i] >= f.time[0] && cat.t[i] < f.time[1]),
      mag: (i: number) => !f.mag || (cat.mag[i] >= f.mag[0] && cat.mag[i] < f.mag[1]),
      depth: (i: number) => !f.depth || (cat.depth[i] >= f.depth[0] && cat.depth[i] < f.depth[1]),
      place: (i: number) => !f.place || Math.acos(Math.min(1, at(i)[0] * f.place.center[0] + at(i)[1] * f.place.center[1] + at(i)[2] * f.place.center[2])) * R <= f.place.km,
    };
    const all = Array.from({ length: cat.n }, (_, i) => i);
    const count = (skip: string, bin: (i: number) => number, size: number) => {
      const h = new Uint32Array(size);
      for (const i of all) if (Object.entries(pass).every(([k, p]) => k === skip || p(i))) h[bin(i)]++;
      return h;
    };
    expect(r.hits.length).toBe(all.filter((i) => Object.values(pass).every((p) => p(i))).length);
    expect(r.time).toEqual(count('time', (i) => timeBin(cat.t[i]), r.time.length));
    expect(r.mag).toEqual(count('mag', (i) => Math.min(46, cat.mag[i] - 45), r.mag.length));
    expect(r.depth).toEqual(count('depth', (i) => depthBin(cat.depth[i]), r.depth.length));
  });
  it('cabe en un fotograma', () => {
    const f = cases[5];
    const times = Array.from({ length: 20 }, () => { const t = performance.now(); crossfilter(cat, f); return performance.now() - t; }).sort((a, b) => a - b);
    console.log(`filtro cruzado: ${times[10].toFixed(1)} ms para ${cat.n} sismos`);
    expect(times[10]).toBeLessThan(16);
  });
});

describe('Gutenberg–Richter', () => {
  it.each([0.7, 1, 1.4])('recupera b = %f de un catálogo sintético', (b) => {
    const rand = rng(7);
    const counts = new Uint32Array(60);
    for (let i = 0; i < 40_000; i++) {
      const m = Math.round((4.25 - Math.log10(1 - rand()) / b) * 10);
      // Por debajo de 4,8 la red pierde sismos: la estimación debe ignorar ese tramo.
      if (m >= 45 && m < 105 && rand() < Math.min(1, 0.3 + (m - 45) * 0.25)) counts[m - 45]++;
    }
    const g = gutenbergRichter(counts)!;
    expect(Math.abs(g.b - b)).toBeLessThan(4 * g.error);
    expect(g.error).toBeLessThan(0.05);
  });
  it('se abstiene con pocos datos', () => { expect(gutenbergRichter([5, 3, 1, 1])).toBeUndefined(); });
});

describe('Omori–Utsu', () => {
  it.each([[0.05, 1.1], [0.3, 0.9], [0.1, 1.3]])('recupera c = %f y p = %f', (c, p) => {
    const rand = rng(11);
    const T = 365;
    const F = (t: number) => (t + c) ** (1 - p) - c ** (1 - p);
    const times = Array.from({ length: 4000 }, () => (rand() * F(T) + c ** (1 - p)) ** (1 / (1 - p)) - c);
    const o = omori(times, T)!;
    expect(o.p).toBeCloseTo(p, 1);
    expect(Math.abs(Math.log(o.c / c))).toBeLessThan(0.35);
  });
  it('las réplicas de Tōhoku decaen con p cercano a 1', () => {
    const i = notable.find(([i]) => cat.mag[i] === 91 && cat.t[i] > minutes(2011))![0];
    const o = omori(aftershocks(cat, i, 365, aftershockRadius(9.1)), 365)!;
    expect(o.p).toBeGreaterThan(0.8);
    expect(o.p).toBeLessThan(1.4);
  });
});

describe('corte vertical', () => {
  it('proyecta sobre el eje y descarta lo lejano', () => {
    const mini: Catalog = { ...cat, n: 3, xyz: new Float32Array([...toVec(5, 0.1), ...toVec(5, 5), ...toVec(20, 0)]) };
    const s = slice(mini, new Uint32Array([0, 1, 2]), toVec(0, 0), toVec(10, 0), 100);
    expect(s.n).toBe(1);
    expect(s.x[0]).toBeCloseTo((5 * Math.PI * R) / 180, 0);
  });
  it('la placa de Tonga se hunde hacia el oeste', () => {
    const { hits } = crossfilter(cat, {});
    const s = slice(cat, hits, toVec(176, -19), toVec(-171, -21), 120);
    const deep: number[] = [], shallow: number[] = [];
    for (let k = 0; k < s.n; k++) { const d = cat.depth[s.index[k]]; if (d > 500) deep.push(s.x[k]); else if (d < 60) shallow.push(s.x[k]); }
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    expect(mean(shallow) - mean(deep)).toBeGreaterThan(300);
  });
});
