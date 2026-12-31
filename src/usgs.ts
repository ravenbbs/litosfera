// Lectura del catálogo del USGS. Lo usan la página, para los sismos recientes, y pipeline/, para los guardados.
// Sin importaciones: Node lo carga tal cual desde pipeline/.

export const EPOCH = Date.UTC(1973, 0, 1);
/** Un sismo tal como se muestra: `t` en minutos desde EPOCH. */
export interface Quake { id: string; t: number; lat: number; lon: number; depth: number; mag: number; place: string }

export const query = (from: string, to?: string) =>
  'https://earthquake.usgs.gov/fdsnws/event/1/query?format=csv&orderby=time-asc&eventtype=earthquake&minmagnitude=4.5' +
  `&starttime=${from}${to ? `&endtime=${to}` : ''}`;

/** CSV con comillas: los lugares llevan comas («19 km WNW of…, Chile»). */
export function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted; }
    else if (c === ',' && !quoted) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

export interface Parsed { quakes: Quake[]; read: number; incomplete: number; outside: number }
export function parse(csv: string): Parsed {
  const [head, ...rows] = csv.trim().split('\n');
  const col = Object.fromEntries(splitCsv(head).map((n, i) => [n.trim(), i]));
  if (!['time', 'latitude', 'longitude', 'depth', 'mag', 'place', 'id'].every((k) => k in col)) throw new Error('respuesta inesperada del USGS');
  const out: Parsed = { quakes: [], read: rows.length, incomplete: 0, outside: 0 };
  for (const row of rows) {
    const c = splitCsv(row);
    const raw = [c[col.latitude], c[col.longitude], c[col.depth], c[col.mag]];
    const time = Date.parse(c[col.time]);
    if (raw.some((v) => !v) || Number.isNaN(time)) { out.incomplete++; continue; }
    const [lat, lon, depth, mag] = raw.map(Number);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && mag <= 10 && depth <= 800)) { out.outside++; continue; }
    // El catálogo perdió la Ō de Ōarai al exportar.
    out.quakes.push({ id: c[col.id], t: Math.round((time - EPOCH) / 60000), lat, lon, depth: Math.max(0, depth), mag, place: c[col.place].replace('?arai', 'Ōarai') });
  }
  return out;
}

const LIMIT = 20_000;
/** Todo lo ocurrido desde una fecha. La API entrega 20.000 como mucho, así que sigue desde el último si hace falta. */
export async function since(from: number, get: (url: string) => Promise<string>): Promise<Quake[]> {
  const all = new Map<string, Quake>();
  for (let start = from; ;) {
    const { quakes, read } = parse(await get(query(new Date(start).toISOString().slice(0, 19))));
    const before = all.size;
    for (const q of quakes) all.set(q.id, q);
    if (read < LIMIT || all.size === before) break;
    start = EPOCH + quakes[quakes.length - 1].t * 60000 - 60000;
  }
  return [...all.values()].sort((a, b) => a.t - b.t);
}
