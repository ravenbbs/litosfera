import type { Range } from './filter';
import { num } from './lang';

export interface HistOptions {
  title(): string;
  domain: Range;
  bins: number;
  height: number;
  log?: boolean;
  step: number;
  color(bin: number): string;
  ticks: number[];
  tick(v: number): string;
  /** Texto de un intervalo del dominio. */
  range(r: Range): string;
  onBrush(r?: Range): void;
}

/** Histograma con selector arrastrable y manejable con teclado. */
export class Histogram {
  private plot: HTMLElement; private svg: SVGSVGElement; private window: HTMLElement; private handles: HTMLElement[];
  private title: HTMLElement; private info: HTMLElement;
  private all?: Uint32Array; private now?: Uint32Array;
  private brush?: Range;

  constructor(el: HTMLElement, private o: HistOptions) {
    el.innerHTML = `<div class="head"><b></b><span></span></div><div class="plot"><svg></svg><div class="window"></div><div class="handle" role="slider" tabindex="0"></div><div class="handle" role="slider" tabindex="0"></div></div>`;
    [this.title, this.info] = el.querySelectorAll<HTMLElement>('.head > *');
    this.plot = el.querySelector('.plot')!;
    this.svg = el.querySelector('svg')!;
    this.window = el.querySelector('.window')!;
    this.handles = [...el.querySelectorAll<HTMLElement>('.handle')];
    this.plot.style.height = `${o.height + 20}px`;
    this.window.style.bottom = '20px';
    this.handles.forEach((h, i) => {
      h.style.bottom = '18px';
      h.onkeydown = (e) => {
        const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key];
        if (!d) return;
        e.preventDefault();
        const r: Range = [...(this.brush ?? o.domain)];
        r[i] = Math.max(i ? r[0] + o.step : o.domain[0], Math.min(i ? o.domain[1] : r[1] - o.step, r[i] + d * o.step));
        this.commit(r);
      };
    });
    this.drag();
    new ResizeObserver(() => this.draw()).observe(this.plot);
  }

  private x(v: number) { return ((v - this.o.domain[0]) / (this.o.domain[1] - this.o.domain[0])) * this.plot.clientWidth; }
  private commit(r: Range): void {
    const [a, b] = this.o.domain;
    const full = r[0] <= a && r[1] >= b;
    this.brush = full ? undefined : r;
    this.o.onBrush(this.brush);
  }
  set(r?: Range): void { this.brush = r; this.place(); }
  update(now: Uint32Array, all?: Uint32Array): void { this.now = now; if (all) this.all = all; this.draw(); }

  private drag(): void {
    const { domain, step } = this.o;
    const snap = (v: number) => Math.max(domain[0], Math.min(domain[1], domain[0] + Math.round((v - domain[0]) / step) * step));
    const value = (e: PointerEvent) => { const b = this.plot.getBoundingClientRect(); return domain[0] + ((e.clientX - b.left) / b.width) * (domain[1] - domain[0]); };
    let kind: 'lo' | 'hi' | 'move' | 'new' | undefined;
    let from = 0;
    let base: Range = domain;
    this.plot.addEventListener('pointerdown', (e) => {
      const t = e.target as Element;
      base = this.brush ?? domain;
      from = value(e);
      kind = t === this.handles[0] ? 'lo' : t === this.handles[1] ? 'hi' : t === this.window && this.brush ? 'move' : 'new';
      this.plot.setPointerCapture(e.pointerId);
    });
    this.plot.addEventListener('pointermove', (e) => {
      const v = value(e);
      if (!kind) return this.read(v);
      let r: Range = [...base];
      if (kind === 'lo') r[0] = Math.min(snap(v), base[1] - step);
      else if (kind === 'hi') r[1] = Math.max(snap(v), base[0] + step);
      else if (kind === 'move') {
        const d = Math.max(domain[0] - base[0], Math.min(domain[1] - base[1], snap(domain[0] + Math.abs(v - from)) - domain[0]) * Math.sign(v - from));
        const k = Math.max(domain[0] - base[0], Math.min(domain[1] - base[1], d));
        r = [base[0] + k, base[1] + k];
      } else {
        if (Math.abs(this.x(v) - this.x(from)) < 4) return;
        const [a, b] = [snap(Math.min(v, from)), snap(Math.max(v, from))];
        r = [a, Math.max(b, a + step)];
      }
      this.commit(r);
    });
    const end = (e: PointerEvent) => {
      // Un toque sin arrastre fuera del selector lo quita.
      if (kind === 'new' && Math.abs(this.x(value(e)) - this.x(from)) < 4 && this.brush) this.commit(domain);
      kind = undefined;
    };
    this.plot.addEventListener('pointerup', end);
    this.plot.addEventListener('pointercancel', () => { kind = undefined; });
    this.plot.addEventListener('pointerleave', () => this.read());
  }

  /** Lectura del intervalo bajo el cursor o, si no hay, de la selección. */
  private read(v?: number): void {
    const { domain, bins, range } = this.o;
    if (v === undefined || !this.now) { this.info.textContent = range(this.brush ?? domain); return; }
    const w = (domain[1] - domain[0]) / bins;
    const i = Math.max(0, Math.min(bins - 1, Math.floor((v - domain[0]) / w)));
    this.info.textContent = `${range([domain[0] + i * w, domain[0] + (i + 1) * w])}: ${num(this.now[i])}`;
  }

  private place(): void {
    const { domain, range } = this.o;
    const [a, b] = this.brush ?? domain;
    this.window.hidden = !this.brush;
    this.window.style.left = `${this.x(a)}px`;
    this.window.style.width = `${this.x(b) - this.x(a)}px`;
    this.handles.forEach((h, i) => {
      h.style.left = `${this.x(i ? b : a)}px`;
      h.setAttribute('aria-valuemin', String(domain[0]));
      h.setAttribute('aria-valuemax', String(domain[1]));
      h.setAttribute('aria-valuenow', String(i ? b : a));
      h.setAttribute('aria-valuetext', range([a, b]));
      h.setAttribute('aria-label', this.o.title());
    });
    this.read();
  }

  draw(): void {
    const { bins, height, log, ticks, tick, color } = this.o;
    this.title.textContent = this.o.title();
    if (!this.all || !this.now) return;
    const w = this.plot.clientWidth;
    // En escala lineal una zona pequeña sería invisible junto al total: entonces la
    // escala pasa a ser la de la selección y el contexto se retira, para no mezclar dos ejes.
    const top = Math.max(...this.all), own = Math.max(...this.now);
    const zoomed = !log && own > 0 && own < top * 0.35;
    const max = zoomed ? own : top;
    const y = (v: number) => (v ? Math.max(1.5, (log ? Math.log10(v + 1) / Math.log10(max + 1) : v / max) * height) : 0);
    const bw = w / bins;
    const gap = bw > 5 ? 1.5 : bw > 2.5 ? 0.7 : 0;
    const bar = (i: number, h: number) => `M${(i * bw).toFixed(2)} ${height}v${(-h).toFixed(1)}h${(bw - gap).toFixed(2)}v${h.toFixed(1)}z`;
    let back = '';
    const front = new Map<string, string>();
    for (let i = 0; i < bins; i++) {
      if (this.all[i] && !zoomed) back += bar(i, y(this.all[i]));
      if (this.now[i]) { const c = color(i); front.set(c, (front.get(c) ?? '') + bar(i, y(this.now[i]))); }
    }
    this.svg.innerHTML = `<path class="all" d="${back}"/>` +
      [...front].map(([c, d]) => `<path fill="${c}" d="${d}"/>`).join('') +
      ticks.map((v) => { const x = this.x(v); return `<text x="${x}" y="${height + 17}" text-anchor="${x < 14 ? 'start' : x > w - 14 ? 'end' : 'middle'}">${tick(v)}</text>`; }).join('');
    this.place();
  }
}
