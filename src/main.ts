import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './style.css';
import { type Catalog, date, decode, END, EPOCH, MIN_PER_YEAR, minutes, setRecent } from './catalog';
import { drawCut, drawGR, drawOmori } from './charts';
import { depthColor } from './color';
import { crossfilter, DEPTH_BINS, type Filters, MAG_BINS, type Result, TIME_BINS } from './filter';
import { Globe, type Mode, type World } from './globe';
import { Histogram } from './histogram';
import { day, lang, num, onLang, toggleLang, tr } from './lang';
import { REGIONS, type Region } from './regions';
import { type Quake, since } from './usgs';
import { aftershockRadius, aftershocks, gutenbergRichter, omori, type Section } from './stats';

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const loading = $('loading');
$('lang').onclick = toggleLang;

/** Descarga con progreso en megabytes: el tamaño total no siempre viene en la cabecera. */
async function download(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let got = 0, text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + dec.decode();
    got += value.length;
    text += dec.decode(value, { stream: true });
    loading.textContent = `${tr('Cargando terremotos', 'Loading earthquakes')}: ${num(got / 1e6, 1)} MB`;
  }
}

async function boot(): Promise<void> {
  const base = import.meta.env.BASE_URL;
  const [raw, notable, world] = await Promise.all([
    download(`${base}sismos.json`).then((t) => JSON.parse(t) as { n: number; until: number; data: string }),
    fetch(`${base}notables.json`).then((r) => r.json() as Promise<[number, string, string][]>),
    fetch(`${base}mundo.json`).then((r) => r.json() as Promise<World>),
  ]);
  const bin = atob(raw.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  start(decode(raw.n, bytes.buffer), new Map(notable.map(([i, place]) => [i, place])), world, raw.until);
  loading.textContent = '';
}

function start(cat: Catalog, places: Map<number, string>, world: World, until: number): void {
  const saved = cat.n;
  const filters: Filters = {};
  let buffer = new Uint32Array(cat.n);
  let total = crossfilter(cat, {});
  let result: Result = total;
  let section: Section = REGIONS[0].section;
  let region: Region | undefined = REGIONS[0];

  const tip = $('tip');
  const describe = (i: number) => ({
    name: `M ${num(cat.mag[i] / 10, 1)}`,
    where: places.get(i) ?? `${num(Math.abs(cat.lat[i]), 1)}° ${cat.lat[i] < 0 ? 'S' : 'N'}, ${num(Math.abs(cat.lon[i]), 1)}° ${cat.lon[i] < 0 ? tr('O', 'W') : 'E'}`,
    when: day(date(cat.t[i])),
    depth: tr(`a ${num(cat.depth[i])} km de profundidad`, `${num(cat.depth[i])} km deep`),
  });
  const globe = new Globe($('globe'), $('overlay'), cat, world, {
    hover(i, x, y) {
      tip.hidden = i < 0;
      if (i < 0) return;
      const d = describe(i);
      tip.replaceChildren(Object.assign(document.createElement('b'), { textContent: `${d.name}, ${d.when}` }), `${d.where}, ${d.depth}`);
      const box = $('globe').getBoundingClientRect();
      tip.style.left = `${Math.max(4, Math.min(x + 16, box.width - tip.offsetWidth - 8))}px`;
      tip.style.top = `${y > box.height - 110 ? y - tip.offsetHeight - 14 : y + 16}px`;
    },
    place(c) { filters.place = c; custom(); apply(); },
    cut(s) { section = s; custom(); showCut(); },
  });
  const custom = () => { region = undefined; $<HTMLSelectElement>('preset').value = ''; };

  const year = (t: number) => date(t + 1).getUTCFullYear();
  const err = (e: number) => num(1.96 * e, 1.96 * e < 0.01 ? 3 : 2);
  const mark = (v: number) => num(v, 0).replace(/[^\d]/g, '');
  const hists = {
    time: new Histogram($('h-time'), {
      title: () => tr('Sismos por trimestre', 'Earthquakes per quarter'), domain: [0, END], bins: TIME_BINS, height: 74, step: MIN_PER_YEAR / 4,
      color: () => '#ffe26e', ticks: (innerWidth < 700 ? [1980, 2000, 2020] : [1975, 1985, 1995, 2005, 2015, 2025]).map((y) => minutes(y)), tick: (v) => mark(year(v)),
      range: ([a, b]) => (b - a < MIN_PER_YEAR * 0.9 ? `${date((a + b) / 2).toLocaleDateString(lang, { month: 'short', year: 'numeric', timeZone: 'UTC' })}` : tr(`de ${year(a)} a ${year(b - 1500)}`, `${year(a)} to ${year(b - 1500)}`)),
      onBrush: (r) => { stop(); filters.time = r; apply(); },
    }),
    mag: new Histogram($('h-mag'), {
      title: () => tr('Magnitud (escala logarítmica)', 'Magnitude (log scale)'), domain: [45, 45 + MAG_BINS], bins: MAG_BINS, height: 58, step: 1, log: true,
      color: () => '#e9fbf4', ticks: [50, 60, 70, 80, 90], tick: (v) => String(v / 10),
      range: ([a, b]) => (b - a <= 1.01 ? `M ${num(a / 10, 1)}` : `M ${num(a / 10, 1)} ${tr('a', 'to')} ${num((b - 1) / 10, 1)}`),
      onBrush: (r) => { filters.mag = r; apply(); },
    }),
    depth: new Histogram($('h-depth'), {
      title: () => tr('Profundidad (escala logarítmica)', 'Depth (log scale)'), domain: [0, 700], bins: DEPTH_BINS, height: 58, step: 10, log: true,
      color: (i) => depthColor(i * 10 + 5), ticks: [0, 200, 400, 600], tick: (v) => (v ? `${v} km` : '0'),
      range: ([a, b]) => `${num(a)} ${tr('a', 'to')} ${num(b)} km`,
      onBrush: (r) => { filters.depth = r && r[1] >= 700 ? [r[0], Infinity] : r; apply(); },
    }),
  };

  function showCut(): void {
    globe.section = section;
    globe.refresh();
    const c = drawCut($('cut'), cat, result.hits, section);
    const x = num(c.stretch, 1);
    $('cut-note').textContent = `${num(c.n)} ${c.n === 1 ? tr('sismo', 'earthquake') : tr('sismos', 'earthquakes')}, ${Math.abs(c.stretch - 1) < 0.06 ? tr('sin exagerar la vertical', 'true vertical scale') : tr(`vertical ×${x}`, `vertical ×${x}`)}`;
  }
  function showGR(): void {
    const g = gutenbergRichter(result.mag);
    // El filtro de magnitud no se aplica: el ajuste necesita la distribución completa.
    drawGR($('gr'), result.mag, g);
    $('gr-note').textContent = g
      ? tr(`b = ${num(g.b, 2)} ± ${err(g.error)} con ${num(g.n)} sismos de magnitud ${num(g.mc, 1)} o más: cada punto de magnitud es ${num(10 ** g.b, 1)} veces más raro.`,
        `b = ${num(g.b, 2)} ± ${err(g.error)} from ${num(g.n)} earthquakes of magnitude ${num(g.mc, 1)} or more: each step in magnitude is ${num(10 ** g.b, 1)} times rarer.`)
      : tr('Hay muy pocos sismos en la selección para medir la pendiente. Amplía la zona o las fechas.', 'Too few earthquakes in the selection to measure the slope. Widen the area or the dates.');
  }
  let slow = 0;
  function apply(): void {
    const t0 = performance.now();
    result = crossfilter(cat, filters, buffer);
    const ms = performance.now() - t0;
    document.querySelectorAll('.speed').forEach((o) => { o.textContent = `${num(ms, 1)} ms`; });
    globe.setFilters(filters, result.hits.length);
    hists.time.set(filters.time);
    hists.mag.set(filters.mag);
    hists.depth.set(filters.depth && [filters.depth[0], Math.min(700, filters.depth[1])]);
    hists.time.update(result.time, total.time);
    hists.mag.update(result.mag, total.mag);
    hists.depth.update(result.depth, total.depth);
    $('count').textContent = num(result.hits.length);
    const s = result.strongest;
    if (s < 0) $('strongest').textContent = tr('Ningún terremoto cumple estos filtros. Amplía alguno.', 'No earthquake matches these filters. Widen one.');
    else { const d = describe(s), one = result.hits.length === 1; $('strongest').textContent = tr(`${one ? 'terremoto' : 'terremotos'}. El más fuerte: ${d.name}, ${d.where}, ${d.when}.`, `${one ? 'earthquake' : 'earthquakes'}. Strongest: ${d.name}, ${d.where}, ${d.when}.`); }
    $('clear').hidden = !(filters.time || filters.mag || filters.depth || filters.place);
    showCut();
    // Lo que está fuera de la pantalla puede esperar a que termine el arrastre.
    clearTimeout(slow);
    slow = window.setTimeout(showGR, 120);
  }

  // ── Reproducción: una ventana de dos años recorre el catálogo ──────────────
  let playing = 0;
  const label = () => { $('play').textContent = playing ? tr('Pausar', 'Pause') : tr('Reproducir', 'Play'); };
  function stop(): void { playing = 0; label(); }
  $('play').onclick = () => {
    if (playing) return stop();
    const span = filters.time && filters.time[1] < END ? filters.time[1] - filters.time[0] : 2 * MIN_PER_YEAR;
    let from = filters.time && filters.time[1] < END ? filters.time[0] : 0;
    const id = (playing = performance.now());
    let last = id;
    label();
    const step = (now: number) => {
      if (playing !== id) return;
      from += Math.min(100, Math.max(0, now - last)) * (MIN_PER_YEAR / 700); // un año cada 0,7 s
      last = now;
      if (from + span >= END) { filters.time = [END - span, END]; stop(); apply(); return; }
      filters.time = [from, from + span];
      apply();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  // ── Controles ─────────────────────────────────────────────────────────────
  function go(r: Region): void {
    region = r;
    filters.place = r.place;
    section = r.section;
    $<HTMLSelectElement>('preset').value = r.id;
    globe.fly(...r.view);
    apply();
  }
  const preset = $<HTMLSelectElement>('preset');
  preset.onchange = () => { const r = REGIONS.find((r) => r.id === preset.value); if (r) go(r); };
  $('clear').onclick = () => { stop(); for (const k of ['time', 'mag', 'depth', 'place'] as const) delete filters[k]; if (region?.place) go(REGIONS[0]); else apply(); };
  $('in').onclick = () => globe.zoomBy(1.5);
  $('out').onclick = () => globe.zoomBy(1 / 1.5);
  const modes = document.querySelectorAll<HTMLElement>('[data-mode]');
  modes.forEach((b) => { if (b.id !== 'globe') b.onclick = () => {
    globe.mode = b.dataset.mode as Mode;
    $('globe').dataset.mode = globe.mode;
    document.querySelectorAll<HTMLElement>('.modes button').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
  }; });

  const fit = () => REGIONS.filter((r) => r.place).map((r) => ({ r, g: gutenbergRichter(crossfilter(cat, { place: r.place }).mag) }));
  let fits = fit();
  function showRegions(): void {
    const x = (b: number) => `${((b - 0.7) / 0.8) * 100}%`;
    const ticks = [0.8, 1, 1.2, 1.4];
    const scale = `<div class="scale"><span>${tr('Región', 'Region')}</span><div class="lane">${ticks.map((t) => `<span style="left:${x(t)}">${num(t, 1)}</span>`).join('')}</div><span class="num">b</span></div>`;
    $('regions').innerHTML = scale + fits.map(({ r, g }) => {
      if (!g) return '';
      const e = 1.96 * g.error;
      return `<button type="button" data-region="${r.id}"><span>${tr(r.es, r.en)}</span><div class="lane">${ticks.map((t) => `<u style="left:${x(t)}"></u>`).join('')}<i style="left:${x(g.b - e)};right:calc(100% - ${x(g.b + e)})"></i><b style="left:${x(g.b)}"></b></div><span class="num">${num(g.b, 2)}<span> ± ${num(e, 2)}</span></span></button>`;
    }).join('');
    document.querySelectorAll<HTMLElement>('[data-region]').forEach((b) => { b.onclick = () => { go(REGIONS.find((r) => r.id === b.dataset.region)!); scrollTo({ top: 0, behavior: 'smooth' }); }; });
  }

  // ── Réplicas ──────────────────────────────────────────────────────────────
  const main = $<HTMLSelectElement>('main');
  const DAYS = 365;
  /** Solo cuentan los que ya tienen un año entero de réplicas. */
  const greats = () => [...places.keys()].filter((i) => cat.mag[i] >= 78 && cat.t[i] + DAYS * 1440 <= (Date.now() - EPOCH) / 60000)
    .map((i) => ({ i, times: aftershocks(cat, i, DAYS, aftershockRadius(cat.mag[i] / 10)) }))
    .filter((m) => m.times.length >= 150).sort((a, b) => cat.t[b.i] - cat.t[a.i]);
  let mains = greats();
  let chosen = mains.find((m) => cat.mag[m.i] === 91 && year(cat.t[m.i]) === 2011) ?? mains[0];
  function showOmori(): void {
    const { i, times } = chosen;
    const o = omori(times, DAYS);
    drawOmori($('omori'), times, o);
    if (!o) return;
    const rate = (t: number) => o.K / (t + o.c) ** o.p;
    const fmt = (v: number) => num(v, v < 10 ? 1 : 0);
    const km = num(aftershockRadius(cat.mag[i] / 10));
    $('omori-note').textContent = tr(
      `${num(times.length)} réplicas de magnitud 4.5 o más en un año, a menos de ${km} km. Según el ajuste (p = ${num(o.p, 2)}), el ritmo pasó de ${fmt(rate(1))} al día tras el primer día a ${fmt(rate(100))} tras cien.`,
      `${num(times.length)} aftershocks of magnitude 4.5 or more in a year, within ${km} km. By the fit (p = ${num(o.p, 2)}), the rate went from ${fmt(rate(1))} a day after one day to ${fmt(rate(100))} after a hundred.`);
  }
  main.onchange = () => { chosen = mains.find((m) => m.i === +main.value)!; showOmori(); };

  function texts(): void {
    const v = region?.id ?? '';
    const own = new Option(tr('Zona propia', 'Your own area'), '');
    own.hidden = true;
    preset.replaceChildren(...REGIONS.map((r) => new Option(tr(r.es, r.en), r.id)), own);
    preset.value = v;
    main.replaceChildren(...mains.map((m) => new Option(`${year(cat.t[m.i])}, M ${num(cat.mag[m.i] / 10, 1)}, ${places.get(m.i)!.replace(/^\d{4} /, '').replace(/ Earthquake/, '')}`, String(m.i))));
    main.value = String(chosen.i);
    label();
    showRegions();
    apply();
    showOmori();
  }
  onLang(texts);

  // ── Sismos recientes: lo posterior a los datos guardados se pide al USGS ───
  let recent: Quake[] | undefined;
  let asked = 0, seen = '';
  const MONTH = 30 * 1440;
  const ago = (t: number) => {
    const m = Math.max(0, Math.round((Date.now() - EPOCH) / 60000 - t));
    const f = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
    return m < 60 ? f.format(-m, 'minute') : m < 48 * 60 ? f.format(-Math.round(m / 60), 'hour') : f.format(-Math.round(m / 1440), 'day');
  };
  function showLive(state: 'wait' | 'ok' | 'fail'): void {
    const last = recent?.[recent.length - 1];
    $('live').dataset.state = state;
    $('live-text').textContent = last
      ? tr(`Último sismo: M ${num(last.mag, 1)}, ${last.place}, ${ago(last.t)}.`, `Latest: M ${num(last.mag, 1)}, ${last.place}, ${ago(last.t)}.`)
      : state === 'wait' ? tr('Buscando sismos recientes…', 'Looking for recent earthquakes…')
        : tr(`El USGS no responde. Se muestran los datos guardados, hasta el ${day(new Date(until - 1))}.`, `The USGS is not responding. Showing saved data, up to ${day(new Date(until - 1))}.`);
    $('month').hidden = !last;
  }
  async function refresh(): Promise<void> {
    asked = Date.now();
    try {
      let text = '';
      const got = await since(until, async (url) => {
        const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(`USGS: ${res.status}`);
        const body = await res.text();
        text += body;
        return body;
      });
      if (got.length && text !== seen) {
        seen = text;
        recent = got;
        for (const i of [...places.keys()]) if (i >= saved) places.delete(i);
        setRecent(cat, saved, got);
        got.forEach((q, k) => places.set(saved + k, q.place));
        buffer = new Uint32Array(cat.n);
        total = crossfilter(cat, {});
        fits = fit();
        const before = chosen.i;
        mains = greats();
        chosen = mains.find((m) => m.i === before) ?? mains[0];
        globe.reload();
        texts();
      }
      showLive('ok');
    } catch (e) {
      console.warn('sismos recientes', e);
      showLive('fail');
    }
  }
  $('month').onclick = () => { stop(); filters.time = [(Date.now() - EPOCH) / 60000 - MONTH, END]; apply(); };
  // Cada cinco minutos, y al volver a la pestaña si han pasado.
  const due = () => { if (!document.hidden && Date.now() - asked > 5 * 60_000) void refresh(); };
  setInterval(due, 60_000);
  document.addEventListener('visibilitychange', due);
  onLang(() => showLive(recent ? 'ok' : $('live').dataset.state as 'wait' | 'fail'));
  showLive('wait');
  void refresh();

  let width = innerWidth;
  addEventListener('resize', () => { if (innerWidth === width) return; width = innerWidth; showCut(); showGR(); showOmori(); });
  texts();
  // El lienzo mide el texto con la fuente ya cargada.
  void document.fonts?.ready.then(() => { showCut(); globe.refresh(); });
  const hash = REGIONS.find((r) => '#' + r.id === location.hash);
  if (hash) go(hash);
}

boot().catch((e: Error) => {
  console.error(e);
  loading.textContent = e.message === 'webgl2'
    ? tr('Este navegador no tiene WebGL 2, necesario para el globo.', 'This browser lacks WebGL 2, which the globe needs.')
    : tr('No se pudieron cargar los datos. Recarga la página para reintentar.', 'The data could not be loaded. Reload the page to try again.');
});
