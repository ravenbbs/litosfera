// CSV del USGS → columnas binarias compactas + mapa base. Salida en public/.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { feature } from 'topojson-client';
import { EPOCH, parse } from '../src/usgs.ts';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

const byId = new Map();
const rejected = { incompletos: 0, 'fuera de rango': 0, duplicados: 0 };
let read = 0, until = 0;
for (const f of (await readdir(here('./raw/'))).filter((f) => f.endsWith('.csv')).sort()) {
  const p = parse(await readFile(here('./raw/') + f, 'utf8'));
  read += p.read; rejected.incompletos += p.incomplete; rejected['fuera de rango'] += p.outside;
  for (const q of p.quakes) if (byId.has(q.id)) rejected.duplicados++; else byId.set(q.id, q);
  until = Date.UTC(+f.slice(0, 4), +f[5] * 3, 1); // lo posterior lo pide la página
}
const events = [...byId.values()].sort((a, b) => a.t - b.t);
const n = events.length;

// Columnas seguidas, de mayor a menor alineación: 11 bytes por evento.
const buf = new ArrayBuffer(n * 11);
const t = new Uint32Array(buf, 0, n), lat = new Int16Array(buf, n * 4, n), lon = new Int16Array(buf, n * 6, n);
const depth = new Uint16Array(buf, n * 8, n), mag = new Uint8Array(buf, n * 10, n);
events.forEach((e, i) => {
  t[i] = e.t; lat[i] = Math.round(e.lat * 180); lon[i] = Math.round(e.lon * 180);
  depth[i] = Math.round(e.depth * 10); mag[i] = Math.round(e.mag * 10 + 1e-6);
});
await writeFile(here('../public/sismos.json'), JSON.stringify({ n, epoch: EPOCH, until, data: Buffer.from(buf).toString('base64') }));

const notable = events.flatMap((e, i) => (e.mag >= 6.95 ? [[i, e.place, e.id]] : []));
await writeFile(here('../public/notables.json'), JSON.stringify(notable));

// Mapa base: líneas en centésimas de grado, codificadas por diferencias.
const topo = JSON.parse(await readFile(here('../node_modules/world-atlas/land-50m.json'), 'utf8'));
const land = feature(topo, topo.objects.land).features.flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates)).flat();
const plates = JSON.parse(await readFile(here('./plates.json'), 'utf8')).features.map((f) => f.geometry.coordinates);
const pack = (line) => {
  let px = 0, py = 0;
  const out = [];
  for (const [x, y] of line) {
    const X = Math.round(x * 100), Y = Math.round(y * 100);
    if (out.length && X === px && Y === py) continue;
    out.push(X - px, Y - py); px = X; py = Y;
  }
  return out;
};
await writeFile(here('../public/mundo.json'), JSON.stringify({ land: land.filter((r) => r.length > 9).map(pack), plates: plates.map(pack) }));
console.log({ leidos: read, publicados: n, rechazados: rejected, notables: notable.length });
