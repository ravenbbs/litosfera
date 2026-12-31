import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Catalog, END, EPOCH, setNow, setRecent, TIME_BINS } from '../src/catalog';
import { crossfilter, timeBin } from '../src/filter';
import { parse, type Quake, since, splitCsv } from '../src/usgs';

const HEAD = 'time,latitude,longitude,depth,mag,magType,nst,gap,dmin,rms,net,id,updated,place,type';
const row = (time: string, id: string, place = '"73 km SW of Lixoúri, Greece"', depth = '10') => `${time},37.8,19.8,${depth},4.7,mb,,,,,us,${id},x,${place},earthquake`;
const quake = (t: number, mag = 5): Quake => ({ id: String(t), t, lat: 10, lon: 20, depth: 30, mag, place: 'x' });
const base = (): Catalog => ({ n: 2, t: Uint32Array.of(1, 2), lat: Float32Array.of(1, 2), lon: Float32Array.of(3, 4), depth: Float32Array.of(5, 6), mag: Uint8Array.of(50, 60), xyz: Float32Array.of(1, 0, 0, 0, 1, 0) });
afterEach(() => setNow(Date.now()));

describe('respuesta del USGS', () => {
  it('lee lugares con comas y comillas', () => {
    expect(splitCsv('a,"b, ""c""",d')).toEqual(['a', 'b, "c"', 'd']);
    const { quakes } = parse([HEAD, row('2026-12-31T13:02:45.928Z', 'us1')].join('\n'));
    expect(quakes[0]).toMatchObject({ id: 'us1', mag: 4.7, place: '73 km SW of Lixoúri, Greece' });
    expect(new Date(EPOCH + quakes[0].t * 60000).toISOString()).toBe('2026-12-31T13:03:00.000Z');
  });
  it('descarta registros incompletos y rechaza lo que no es el catálogo', () => {
    expect(parse([HEAD, row('2026-01-01T00:00:00Z', 'a', 'x', '')].join('\n'))).toMatchObject({ quakes: [], incomplete: 1 });
    expect(parse(HEAD).quakes).toEqual([]);
    expect(() => parse('<html>Service Unavailable</html>')).toThrow();
  });
  it('sigue pidiendo cuando la respuesta llega recortada, sin repetir sismos', async () => {
    const full = Array.from({ length: 20_000 }, (_, i) => row(new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString(), `q${i}`));
    const get = vi.fn().mockResolvedValueOnce([HEAD, ...full].join('\n')).mockResolvedValueOnce([HEAD, full[19_999], row('2026-02-01T00:00:00Z', 'nuevo')].join('\n'));
    const all = await since(Date.UTC(2026, 0, 1), get);
    expect(get).toHaveBeenCalledTimes(2);
    expect(all.length).toBe(20_001);
    expect(all[20_000].id).toBe('nuevo');
  });
});

describe('sismos recientes', () => {
  it('sustituye los anteriores en vez de acumularlos y no toca los guardados', () => {
    const c = base();
    setRecent(c, 2, [quake(10), quake(11), quake(12)]);
    setRecent(c, 2, [quake(10, 6.2)]);
    expect([...c.t]).toEqual([1, 2, 10]);
    expect([...c.mag]).toEqual([50, 60, 62]);
    expect([...c.xyz.subarray(0, 6)]).toEqual([1, 0, 0, 0, 1, 0]);
    expect(crossfilter(c, {}).hits.length).toBe(3);
  });
  it('la línea de tiempo acaba en el trimestre en curso', () => {
    setNow(Date.UTC(2025, 11, 31)); expect(TIME_BINS).toBe(212);
    setNow(Date.UTC(2026, 0, 1)); expect(TIME_BINS).toBe(213);
    expect(new Date(EPOCH + END * 60000).toISOString()).toBe('2026-04-01T00:00:00.000Z');
    expect(timeBin(END - 1)).toBe(212);
  });
});
