import { type Catalog, cross, dot, R, toVec, unit, type Vec } from './catalog';
import { STOPS } from './color';
import type { Circle, Filters } from './filter';
import type { Section } from './stats';

export interface World { land: number[][]; plates: number[][] }
export type Mode = 'spin' | 'place' | 'cut';
export interface Handlers { hover(index: number, x: number, y: number): void; place(c: Circle): void; cut(s: Section): void }

const unpack = (line: number[]): [number, number][] => {
  let x = 0, y = 0;
  const out: [number, number][] = [];
  for (let i = 0; i < line.length; i += 2) out.push([(x += line[i]) / 100, (y += line[i + 1]) / 100]);
  return out;
};

const vec3 = (c: number[]) => `vec3(${c.map((v) => (v / 255).toFixed(4)).join(',')})`;
const ramp = STOPS.slice(1).map(([km, c], i) => `c = mix(c, ${vec3(c)}, clamp((d - ${STOPS[i][0]}.0) / ${km - STOPS[i][0]}.0, 0.0, 1.0));`).join('\n');

const POINT_VS = `#version 300 es
precision highp float;
in vec3 p; in float depth; in float mag; in float t;
uniform mat3 rot; uniform vec2 scale, shift; uniform float px;
uniform vec2 rt, rm, rd; uniform vec4 place;
out vec3 color; out float alpha; out float size;
void main() {
  vec3 v = rot * p;
  bool ok = v.z > 0.0 && t >= rt.x && t < rt.y && mag >= rm.x && mag < rm.y && depth >= rd.x && depth < rd.y && dot(p, place.xyz) >= place.w;
  if (!ok) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  // Cada foco va a su profundidad real: las placas que se hunden se ven por dentro.
  v *= 1.0 - depth / ${R}.0;
  gl_Position = vec4(v.xy * scale + shift, 0.0, 1.0);
  size = px * 1.55 * exp2((mag - 45.0) * 0.092);
  gl_PointSize = size + 1.0;
  float d = depth;
  vec3 c = ${vec3(STOPS[0][1])};
  ${ramp}
  color = c;
  alpha = smoothstep(0.0, 0.25, v.z) * (mag >= 70.0 ? 0.92 : 0.62);
}`;
const POINT_FS = `#version 300 es
precision highp float;
in vec3 color; in float alpha; in float size; out vec4 o;
void main() {
  float r = length(gl_PointCoord - 0.5) * (size + 1.0);
  float a = clamp(size * 0.5 - r + 0.5, 0.0, 1.0) * alpha;
  // Aro oscuro en los grandes, para separarlos de lo que tapan.
  vec3 c = mix(color, vec3(0.016, 0.15, 0.17), size > 12.0 ? smoothstep(size * 0.5 - 2.0, size * 0.5 - 1.0, r) : 0.0);
  o = vec4(c * a, a);
}`;
const LINE_VS = `#version 300 es
in vec3 p; uniform mat3 rot; uniform vec2 scale, shift; out float z;
void main() { vec3 v = rot * p; z = v.z; gl_Position = vec4(v.xy * scale + shift, 0.0, 1.0); }`;
const LINE_FS = `#version 300 es
precision highp float; in float z; uniform vec4 color; out vec4 o;
void main() { if (z < 0.0) discard; float a = color.a * smoothstep(0.0, 0.3, z); o = vec4(color.rgb * a, a); }`;
const BALL_VS = `#version 300 es
in vec2 p; uniform vec2 scale, shift; out vec2 q;
void main() { q = p * 1.08; gl_Position = vec4(q * scale + shift, 0.0, 1.0); }`;
const BALL_FS = `#version 300 es
precision highp float; in vec2 q; uniform mat3 rot; uniform float radius; uniform sampler2D land; out vec4 o;
void main() {
  float r = length(q);
  float edge = clamp((1.0 - r) * radius + 0.5, 0.0, 1.0);
  float glow = r > 1.0 ? exp((1.0 - r) * 55.0) * 0.35 : 0.0;
  float z = sqrt(max(0.0, 1.0 - r * r));
  vec3 n = transpose(rot) * vec3(q, z);
  vec2 uv = vec2(atan(n.y, n.x) / 6.2831853 + 0.5, 0.5 - asin(clamp(n.z, -1.0, 1.0)) / 3.14159265);
  float l = texture(land, uv).r;
  float light = 0.62 + 0.38 * clamp(dot(vec3(q, z), normalize(vec3(-0.45, 0.6, 0.75))), 0.0, 1.0);
  vec3 c = mix(vec3(0.035, 0.300, 0.330), vec3(0.075, 0.420, 0.415), l) * light;
  vec3 rim = vec3(0.45, 0.85, 0.80);
  o = vec4(c * edge + rim * glow * (1.0 - edge), max(edge, glow * (1.0 - edge)));
}`;

export class Globe {
  lon = 175; lat = 2; zoom = 1;
  mode: Mode = 'spin';
  circle?: Circle;
  section?: Section;
  marked = -1;
  private gl: WebGL2RenderingContext;
  private ctx: CanvasRenderingContext2D;
  private points!: WebGLProgram; private lines!: WebGLProgram; private ball!: WebGLProgram;
  private vaos: Record<string, [WebGLVertexArrayObject, number]> = {};
  private made: WebGLBuffer[] = [];
  private buffers: WebGLBuffer[] = [];
  private filters: Filters = {};
  private grow = 1;
  private dirty = true;
  private w = 1; private h = 1; private dpr = 1;
  private flight = 0;

  constructor(private canvas: HTMLCanvasElement, private overlay: HTMLCanvasElement, private cat: Catalog, world: World, private on: Handlers) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: true });
    if (!gl) throw new Error('webgl2');
    this.gl = gl;
    this.ctx = overlay.getContext('2d')!;
    this.points = this.program(POINT_VS, POINT_FS);
    this.lines = this.program(LINE_VS, LINE_FS);
    this.ball = this.program(BALL_VS, BALL_FS);
    this.upload(world);
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.input();
    const loop = () => { if (this.dirty) { this.dirty = false; this.draw(); } requestAnimationFrame(loop); };
    loop();
  }

  private program(vs: string, fs: string): WebGLProgram {
    const { gl } = this;
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)!);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)!);
    return p;
  }
  private vao(name: string, prog: WebGLProgram, n: number, attrs: [string, number, ArrayBufferView<ArrayBuffer>, number?][]): void {
    const { gl } = this;
    const v = gl.createVertexArray()!;
    this.made = [];
    gl.bindVertexArray(v);
    for (const [a, size, data, type] of attrs) {
      const at = gl.getAttribLocation(prog, a);
      const buffer = gl.createBuffer()!;
      this.made.push(buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, type ?? gl.FLOAT, false, 0, 0);
    }
    this.vaos[name] = [v, n];
  }
  /** Vuelve a subir los puntos cuando el catálogo cambia. */
  reload(): void {
    const { gl, cat } = this;
    const [old] = this.vaos.points ?? [];
    if (old) { gl.deleteVertexArray(old); this.buffers.forEach((b) => gl.deleteBuffer(b)); }
    // En la GPU van de menor a mayor magnitud: los grandes quedan siempre encima.
    const order = Uint32Array.from({ length: cat.n }, (_, i) => i).sort((a, b) => cat.mag[a] - cat.mag[b]);
    const xyz = new Float32Array(cat.n * 3);
    order.forEach((i, k) => { xyz[k * 3] = cat.xyz[i * 3]; xyz[k * 3 + 1] = cat.xyz[i * 3 + 1]; xyz[k * 3 + 2] = cat.xyz[i * 3 + 2]; });
    this.vao('points', this.points, cat.n, [
      ['p', 3, xyz], ['depth', 1, Float32Array.from(order, (i) => cat.depth[i])],
      ['mag', 1, Uint8Array.from(order, (i) => cat.mag[i]), gl.UNSIGNED_BYTE], ['t', 1, Float32Array.from(order, (i) => cat.t[i])],
    ]);
    this.buffers = this.made;
    this.marked = -1;
    this.refresh();
  }
  private upload(world: World): void {
    const { gl } = this;
    this.reload();
    for (const name of ['land', 'plates'] as const) {
      const seg: number[] = [];
      for (const line of world[name]) {
        const pts = unpack(line);
        for (let i = 1; i < pts.length; i++) {
          // El borde artificial de la Antártida sobre el meridiano 180 no es costa.
          if (name === 'land' && ((Math.abs(pts[i][0]) > 179.9 && Math.abs(pts[i - 1][0]) > 179.9) || (pts[i][1] < -89 && pts[i - 1][1] < -89))) continue;
          seg.push(...toVec(...pts[i - 1]), ...toVec(...pts[i]));
        }
      }
      this.vao(name, this.lines, seg.length / 3, [['p', 3, new Float32Array(seg)]]);
    }
    this.vao('ball', this.ball, 4, [['p', 2, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])]]);

    // Relleno de los continentes: se pinta en un plano y se envuelve en la esfera.
    const flat = document.createElement('canvas');
    flat.width = 4096; flat.height = 2048;
    const c = flat.getContext('2d')!;
    c.fillRect(0, 0, 4096, 2048);
    c.fillStyle = '#fff';
    c.beginPath();
    for (const ring of world.land) { unpack(ring).forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](((x + 180) / 360) * 4096, ((90 - y) / 180) * 2048)); c.closePath(); }
    c.fill('evenodd');
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, flat);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  }

  // ── Cámara ───────────────────────────────────────────────────────────────

  /** En pantallas anchas el globo cede sitio al título por la izquierda; en móviles, por arriba. */
  private get frame(): { r: number; cx: number; cy: number } {
    const { w, h } = this;
    if (w < 700) { const top = 150, r = Math.min(w * 0.47, (h - top - 110) / 2); return { r, cx: w / 2, cy: top + r + 6 }; }
    const r = Math.min(w * 0.42, h * 0.455);
    return { r, cx: w / 2 + Math.max(0, Math.min(130, w / 2 - r - 14)), cy: h / 2 };
  }
  private get radius() { return this.frame.r * this.zoom; }
  private axes(): [Vec, Vec, Vec] {
    const f = toVec(this.lon, this.lat);
    const r = toVec(this.lon + 90, 0);
    return [r, cross(f, r), f];
  }
  private project(v: Vec): [number, number, number] {
    const [r, u, f] = this.axes();
    const { cx, cy } = this.frame;
    return [cx + dot(v, r) * this.radius, cy - dot(v, u) * this.radius, dot(v, f)];
  }
  /** Punto de la superficie bajo el cursor; fuera del disco, el borde más cercano. */
  private pick(x: number, y: number): Vec {
    const [r, u, f] = this.axes();
    const { cx, cy } = this.frame;
    let a = (x - cx) / this.radius, b = (cy - y) / this.radius;
    const l = Math.hypot(a, b);
    if (l > 0.999) { a *= 0.999 / l; b *= 0.999 / l; }
    const c = Math.sqrt(1 - a * a - b * b);
    return unit([0, 1, 2].map((k) => r[k] * a + u[k] * b + f[k] * c) as Vec);
  }
  turn(dLon: number, dLat: number): void {
    this.flight++;
    this.lon = ((this.lon + dLon + 540) % 360) - 180;
    this.lat = Math.max(-89, Math.min(89, this.lat + dLat));
    this.refresh();
  }
  zoomBy(k: number): void { this.flight++; this.zoom = Math.max(0.8, Math.min(12, this.zoom * k)); this.refresh(); }
  fly(lon: number, lat: number, zoom: number): void {
    const id = ++this.flight;
    const from = [this.lon, this.lat, Math.log(this.zoom)];
    const dLon = ((lon - this.lon + 540) % 360) - 180;
    const t0 = performance.now();
    const ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1100;
    const step = (now: number) => {
      if (id !== this.flight) return;
      const k = Math.min(1, Math.max(0, (now - t0) / ms));
      const e = k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2;
      this.lon = ((from[0] + dLon * e + 540) % 360) - 180;
      this.lat = from[1] + (lat - from[1]) * e;
      this.zoom = Math.exp(from[2] + (Math.log(zoom) - from[2]) * e);
      this.refresh();
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  setFilters(f: Filters, hits: number): void {
    // Con pocos sismos los puntos crecen: 20.000 o más, tamaño normal; 1.000 o menos, más del doble.
    this.grow = 1 + 1.4 * Math.max(0, Math.min(1, Math.log(20_000 / Math.max(1, hits)) / Math.log(20)));
    this.filters = f; this.circle = f.place; this.refresh(); }
  refresh(): void { this.dirty = true; }

  // ── Dibujo ───────────────────────────────────────────────────────────────

  private resize(): void {
    this.dpr = Math.min(2, devicePixelRatio || 1);
    this.w = this.canvas.clientWidth || 1;
    this.h = this.canvas.clientHeight || 1;
    for (const c of [this.canvas, this.overlay]) { c.width = this.w * this.dpr; c.height = this.h * this.dpr; }
    this.refresh();
  }
  private draw(): void {
    const { gl } = this;
    const [r, u, f] = this.axes();
    const rot = [r[0], u[0], f[0], r[1], u[1], f[1], r[2], u[2], f[2]];
    const { cx, cy } = this.frame;
    const scale: [number, number] = [(this.radius * 2) / this.w, (this.radius * 2) / this.h];
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const use = (p: WebGLProgram) => {
      gl.useProgram(p);
      const at = (n: string) => gl.getUniformLocation(p, n);
      gl.uniformMatrix3fv(at('rot'), false, rot);
      gl.uniform2f(at('scale'), ...scale);
      gl.uniform2f(at('shift'), (cx / this.w) * 2 - 1, 1 - (cy / this.h) * 2);
      return at;
    };
    const run = (name: string, mode: number) => { const [v, n] = this.vaos[name]; gl.bindVertexArray(v); gl.drawArrays(mode, 0, n); };

    let at = use(this.ball);
    gl.uniform1f(at('radius'), this.radius * this.dpr);
    run('ball', gl.TRIANGLE_STRIP);
    at = use(this.lines);
    gl.uniform4f(at('color'), 0.42, 0.72, 0.69, 0.55); run('land', gl.LINES);
    gl.uniform4f(at('color'), 0.91, 0.98, 0.96, 0.5); run('plates', gl.LINES);
    at = use(this.points);
    const { time, mag, depth, place } = this.filters;
    gl.uniform1f(at('px'), this.dpr * Math.min(2.4, Math.sqrt(this.zoom)) * Math.min(1, Math.max(0.75, this.frame.r / 340)) * this.grow);
    gl.uniform2f(at('rt'), time?.[0] ?? 0, time?.[1] ?? 1e12);
    gl.uniform2f(at('rm'), mag?.[0] ?? 0, mag?.[1] ?? 255);
    gl.uniform2f(at('rd'), depth?.[0] ?? 0, depth?.[1] ?? 1e6);
    gl.uniform4f(at('place'), ...(place?.center ?? [0, 0, 0] as Vec), place ? Math.cos(place.km / R) : -2);
    run('points', gl.POINTS);
    this.drawOverlay();
  }
  private trace(points: Vec[]): void {
    const { ctx } = this;
    let open = false;
    ctx.beginPath();
    for (const v of points) {
      const [x, y, z] = this.project(v);
      if (z < 0) { open = false; continue; }
      ctx[open ? 'lineTo' : 'moveTo'](x, y);
      open = true;
    }
    ctx.stroke();
  }
  private drawOverlay(): void {
    const { ctx, circle, section } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.lineJoin = 'round';
    const combine = (a: Vec, x: number, b: Vec, y: number): Vec => [a[0] * x + b[0] * y, a[1] * x + b[1] * y, a[2] * x + b[2] * y];
    if (circle) {
      const u = unit(cross(circle.center, Math.abs(circle.center[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
      const v = cross(circle.center, u);
      const s = Math.sin(circle.km / R), c = Math.cos(circle.km / R);
      ctx.strokeStyle = '#e9fbf4'; ctx.lineWidth = 2;
      this.trace(Array.from({ length: 97 }, (_, i) => combine(circle.center, c, combine(u, Math.cos((i / 96) * 2 * Math.PI), v, Math.sin((i / 96) * 2 * Math.PI)), s)));
    }
    if (section) {
      const { a, b, km } = section;
      const pole = unit(cross(a, b));
      const side = cross(pole, a);
      const len = Math.atan2(dot(b, side), dot(b, a));
      const w = km / R;
      const row = (off: number) => Array.from({ length: 41 }, (_, i) => { const g = (i / 40) * len; return combine(combine(a, Math.cos(g), side, Math.sin(g)), Math.cos(off), pole, Math.sin(off)); });
      ctx.strokeStyle = 'rgb(233 251 244 / .7)'; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
      this.trace([...row(w), ...row(-w).reverse(), row(w)[0]]);
      ctx.setLineDash([]); ctx.strokeStyle = '#e9fbf4'; ctx.lineWidth = 2.5;
      this.trace(row(0));
      ctx.font = '700 15px Barlow, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const [v, name] of [[a, 'A'], [b, 'B']] as const) {
        const [x, y, z] = this.project(v);
        if (z < 0) continue;
        ctx.fillStyle = '#e9fbf4'; ctx.beginPath(); ctx.arc(x, y, 12, 0, 7); ctx.fill();
        ctx.fillStyle = '#04262b'; ctx.fillText(name, x, y + 1);
      }
    }
    if (this.marked >= 0) {
      const [x, y, z] = this.at(this.marked);
      if (z > 0) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, 5 + 2 ** ((this.cat.mag[this.marked] - 45) * 0.092), 0, 7); ctx.stroke(); }
    }
  }
  private at(i: number): [number, number, number] {
    const k = 1 - this.cat.depth[i] / R;
    const [x, y, z] = [0, 1, 2].map((j) => this.cat.xyz[i * 3 + j]);
    return this.project([x * k, y * k, z * k]);
  }

  /** Sismo visible más fuerte cerca del cursor. */
  private nearest(x: number, y: number): number {
    const { cat, filters: f } = this;
    const [r, u, w] = this.axes();
    const { cx, cy } = this.frame;
    const place = f.place ? Math.cos(f.place.km / R) : -2;
    let best = -1, score = Infinity;
    for (let i = 0; i < cat.n; i++) {
      const X = cat.xyz[i * 3], Y = cat.xyz[i * 3 + 1], Z = cat.xyz[i * 3 + 2];
      if (X * w[0] + Y * w[1] + Z * w[2] < 0.05) continue;
      const k = this.radius * (1 - cat.depth[i] / R);
      const dx = cx + (X * r[0] + Y * r[1] + Z * r[2]) * k - x;
      if (dx > 20 || dx < -20) continue;
      const dy = cy - (X * u[0] + Y * u[1] + Z * u[2]) * k - y;
      const reach = 5 + 2 ** ((cat.mag[i] - 45) * 0.092) * 0.8;
      const d = Math.hypot(dx, dy);
      if (d > reach || d - cat.mag[i] >= score) continue;
      if (f.time && (cat.t[i] < f.time[0] || cat.t[i] >= f.time[1])) continue;
      if (f.mag && (cat.mag[i] < f.mag[0] || cat.mag[i] >= f.mag[1])) continue;
      if (f.depth && (cat.depth[i] < f.depth[0] || cat.depth[i] >= f.depth[1])) continue;
      if (f.place && dot([X, Y, Z], f.place.center) < place) continue;
      score = d - cat.mag[i]; best = i;
    }
    return best;
  }

  // ── Entrada ──────────────────────────────────────────────────────────────

  private input(): void {
    const el = this.canvas;
    const active = new Map<number, [number, number]>();
    let start: Vec | undefined;
    let hoverAt: [number, number] | undefined;
    const pos = (e: PointerEvent): [number, number] => { const b = el.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      const p = pos(e);
      active.set(e.pointerId, p);
      if (this.mode !== 'spin') start = this.pick(...p);
    });
    el.addEventListener('pointermove', (e) => {
      const p = pos(e);
      const last = active.get(e.pointerId);
      if (!last) {
        if (!hoverAt) requestAnimationFrame(() => {
          const [x, y] = hoverAt!;
          hoverAt = undefined;
          const i = this.nearest(x, y);
          if (i !== this.marked) { this.marked = i; this.refresh(); }
          this.on.hover(i, x, y);
        });
        hoverAt = p;
        return;
      }
      if (active.size === 2) {
        const other = [...active].find(([id]) => id !== e.pointerId)![1];
        const d = (q: number[]) => Math.hypot(q[0] - other[0], q[1] - other[1]) || 1;
        this.zoomBy(d(p) / d(last));
      } else if (this.mode === 'spin') {
        const k = 57.3 / this.radius;
        this.turn(-(p[0] - last[0]) * k / Math.max(0.35, Math.cos((this.lat * Math.PI) / 180)), (p[1] - last[1]) * k);
      } else if (start) {
        const now = this.pick(...p);
        const km = R * Math.acos(Math.min(1, dot(start, now)));
        if (this.mode === 'place' && km > 40) this.on.place({ center: start, km });
        if (this.mode === 'cut' && km > 60) this.on.cut({ a: start, b: now, km: 100 });
      }
      active.set(e.pointerId, p);
    });
    const end = (e: PointerEvent) => {
      active.delete(e.pointerId);
      start = undefined;
      if (e.type === 'pointerup' && e.pointerType !== 'mouse') { const p = pos(e); const i = this.nearest(...p); this.marked = i; this.refresh(); this.on.hover(i, ...p); }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => { if (!active.size) { this.marked = -1; this.refresh(); this.on.hover(-1, 0, 0); } });
    el.addEventListener('dblclick', () => this.zoomBy(1.6));
    // La rueda sola desplaza la página; con Ctrl o Cmd (o pellizcando) acerca el globo.
    el.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.zoomBy(Math.exp(-e.deltaY * 0.004)); } }, { passive: false });
    el.addEventListener('keydown', (e) => {
      const s = 8 / this.zoom;
      const move: Record<string, () => void> = {
        ArrowLeft: () => this.turn(-s, 0), ArrowRight: () => this.turn(s, 0), ArrowUp: () => this.turn(0, s), ArrowDown: () => this.turn(0, -s),
        '+': () => this.zoomBy(1.25), '-': () => this.zoomBy(0.8),
      };
      if (move[e.key]) { e.preventDefault(); move[e.key](); }
    });
  }
}
