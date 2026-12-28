// Descarga el catálogo del USGS (dominio público) por trimestres a pipeline/raw/.
// Reanudable: los trimestres que ya están en disco se saltan.
import { mkdir, writeFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const RAW = fileURLToPath(new URL('./raw/', import.meta.url));
const FROM = 1973;
const TO = 2025; // último año completo
const MIN_MAG = 4.5;

await mkdir(RAW, { recursive: true });
const jobs = [];
for (let y = FROM; y <= TO; y++)
  for (let q = 0; q < 4; q++) {
    const start = `${y}-${String(q * 3 + 1).padStart(2, '0')}-01`;
    const end = q === 3 ? `${y + 1}-01-01` : `${y}-${String(q * 3 + 4).padStart(2, '0')}-01`;
    jobs.push({ start, end, file: `${RAW}${y}q${q + 1}.csv` });
  }

async function run({ start, end, file }) {
  try { await access(file); return; } catch { /* falta: se descarga */ }
  const url = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=csv&orderby=time-asc&eventtype=earthquake` +
    `&minmagnitude=${MIN_MAG}&starttime=${start}&endtime=${end}`;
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
