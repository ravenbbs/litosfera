// Descarga el catálogo del USGS (dominio público) por trimestres a pipeline/raw/.
// Reanudable: los trimestres que ya están en disco se saltan.
import { mkdir, writeFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { query } from '../src/usgs.ts';

const RAW = fileURLToPath(new URL('./raw/', import.meta.url));
const FROM = 1973;
const now = new Date();
// Hasta el último trimestre terminado; del actual se encarga la página.
const QUARTERS = (now.getUTCFullYear() - FROM) * 4 + Math.floor(now.getUTCMonth() / 3);

await mkdir(RAW, { recursive: true });
const jobs = [];
for (let i = 0; i < QUARTERS; i++) {
  const day = (k) => new Date(Date.UTC(FROM, k * 3, 1)).toISOString().slice(0, 10);
  jobs.push({ start: day(i), end: day(i + 1), file: `${RAW}${FROM + Math.floor(i / 4)}q${(i % 4) + 1}.csv` });
}

async function run({ start, end, file }) {
  try { await access(file); return; } catch { /* falta: se descarga */ }
  const url = query(start, end);
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const rows = text.trim().split('\n').length - 1;
      if (rows >= 20_000) throw new Error('trimestre truncado por el límite de la API');
      await writeFile(file, text);
      console.log(start, rows);
      return;
    } catch (err) {
      if (attempt === 6) throw new Error(`${start}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
    }
  }
}

const queue = jobs[Symbol.iterator]();
await Promise.all(Array.from({ length: 3 }, async () => { for (const job of queue) await run(job); }));
console.log('completo:', jobs.length, 'trimestres');
