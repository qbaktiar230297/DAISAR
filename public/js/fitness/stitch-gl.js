// Склейка на видеокарте (WebGL2): каждый пиксель панорамы сам находит своё место в кадрах камер. Исправление объектива,
// поворот, яркость и сглаживание шва считаются за один проход, поэтому видео не перекодируется и почти не задерживается.
import { lens } from './stitch.js';

const FRAME_WIDTH = 1280;                    // кадр камеры в видеопамяти: подробнее панорама всё равно не покажет
export const GRID = { width: 64, height: 16 }; // уменьшенная панорама одной камеры для сравнения яркости и движения

const VERTEX = `#version 300 es
out vec2 p;
void main() { p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;
const COPY = `#version 300 es
precision highp float;
uniform sampler2D frame; in vec2 p; out vec4 color;
void main() { color = vec4(texture(frame, p).rgb, 1.); }`;

/**
 * Шов сглаживается по двум полосам: крупные пятна света смешиваются по всей ширине перекрытия, а мелкие детали —
 * только у самого шва. Поэтому граница не видна, а предметы не двоятся.
 */
const panorama = count => {
  const each = (text, join = '\n') => Array.from({ length: count }, (_, i) => text.replaceAll('@', i)).join(join);
  return `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 p; out vec4 color;
${each('uniform sampler2D frame@;')}
uniform mat3 turn[${count}];
uniform vec4 focus[${count}], bend[${count}], light[${count}]; // fx fy cx cy; k1 k2 предел сдвиг шва; цвет и участие
uniform float detail[${count}], soft[${count}]; // подробность, ширина сглаживания
uniform vec4 area;    // влево, вправо, вверх, вниз
uniform vec3 plane;   // плоский вид спортсмена: включён, синус и косинус направления
uniform vec2 guide;   // показать швы, номер выбранной камеры

vec3 seen(int i, vec3 d) {
  vec3 c = turn[i] * d;
  if (c.z <= .02) return vec3(0.);
  vec2 q = c.xy / c.z;
  float r = dot(q, q);
  if (r > bend[i].z) return vec3(0.);
  vec2 uv = q * (1. + r * (bend[i].x + r * bend[i].y)) * focus[i].xy + focus[i].zw, edge = min(uv, 1. - uv);
  return min(edge.x, edge.y) <= 0. ? vec3(0.) : vec3(uv, 4. * edge.x * edge.y * light[i].w);
}
void main() {
  vec2 q = vec2(mix(area.x, area.y, p.x), mix(area.w, area.z, p.y));
  vec3 d = plane.x > .5 ? vec3(plane.y + plane.z * q.x, q.y, plane.z - plane.y * q.x) : vec3(sin(q.x), q.y, cos(q.x));
  ${each('vec3 s@ = seen(@, d);')}
  float total = ${each('s@.z', ' + ')};
  if (total <= 0.) { color = vec4(.055, .063, .078, 0.); return; }
  ${each('float k@ = s@.z > 0. ? s@.z / total + bend[@].w : -9.;')}
  float best = -9.; ${each('best = max(best, k@);', ' ')}
  ${each('float sharp@ = max(0., k@ - best + min(.06, soft[@] * .5)), wide@ = max(0., k@ - best + soft[@]) * (smoothstep(0., .1, s@.z) + 1e-4);')}
  float sharp = ${each('sharp@', ' + ')}, wide = ${each('wide@', ' + ')};
  vec3 sum = vec3(0.);
  ${each(`if (wide@ > 0. && s@.z > 0.) {
    vec3 low = textureLod(frame@, s@.xy, 5.).rgb;
    sum += (low * wide@ / wide + (textureLod(frame@, s@.xy, detail[@]).rgb - low) * sharp@ / sharp) * light[@].rgb;
  }`)}
  if (guide.x > .5) {
    float next = -9.; ${each('if (k@ < best) next = max(next, k@);', ' ')}
    if (best - next < .03) sum = vec3(1., .78, .25);
    ${each(`if (guide.y == float(@) && s@.z > 0.) {
      vec2 e = min(s@.xy, 1. - s@.xy) * vec2(focus[@].y / focus[@].x, 1.);
      if (min(e.x, e.y) < .012) sum = vec3(.22, .55, 1.);
    }`)}
  }
  color = vec4(sum, 1.);
}`;
};

export class Stitcher {
  constructor(canvas) {
    this.canvas = canvas; this.pools = new Map(); this.onRestore = () => {}; // видеокарта перезапустилась, прежние кадры пропали
    this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    if (!this.gl) throw new Error('Браузер не поддерживает WebGL2.');
    this.lost = event => { event.preventDefault(); this.broken = true; };
    this.restored = () => { this.pools.clear(); this.build(); this.broken = false; this.onRestore(); };
    canvas.addEventListener('webglcontextlost', this.lost);
    canvas.addEventListener('webglcontextrestored', this.restored);
    this.build();
  }
  build() {
    const { gl } = this;
    this.programs = new Map();
    this.framebuffer = gl.createFramebuffer();
    this.grid = this.texture(GRID.width, GRID.height, 1);
    this.pixels = new Uint8Array(GRID.width * GRID.height * 4);
    gl.bindVertexArray(gl.createVertexArray());
  }
  program(key, source) {
    if (this.programs.has(key)) return this.programs.get(key);
    const { gl } = this, program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, source]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, text); gl.compileShader(shader); gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Не удалось подготовить склейку: ${gl.getProgramInfoLog(program)} ${gl.getAttachedShaders(program).map(shader => gl.getShaderInfoLog(shader)).join(' ')}`);
    }
    const places = new Map();
    const ready = { use: () => gl.useProgram(program), at: name => { if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name)); return places.get(name); } };
    this.programs.set(key, ready);
    return ready;
  }
  texture(width, height, levels) {
    const { gl } = this, texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (levels) gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  /** Копирует текущий кадр видео в видеопамять. Большой кадр сразу уменьшается. Возвращает { texture, width, height }. */
  capture(id, video) {
    const { gl } = this, scale = Math.min(1, FRAME_WIDTH / video.videoWidth);
    const width = Math.round(video.videoWidth * scale), height = Math.round(video.videoHeight * scale);
    let pool = this.pools.get(id);
    if (!pool) this.pools.set(id, pool = { source: this.texture(), free: [] });
    let slot = pool.free.pop();
    if (slot && (slot.width !== width || slot.height !== height)) { gl.deleteTexture(slot.texture); slot = null; }
    slot ??= { texture: this.texture(width, height, Math.floor(Math.log2(Math.max(width, height))) + 1), width, height };
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, pool.source);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    const copy = this.program('copy', COPY);
    copy.use(); gl.uniform1i(copy.at('frame'), 0);
    this.into(slot.texture, width, height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, slot.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    return slot;
  }
  /** Кадр больше не нужен: его место займёт следующий. */
  release(id, slot) { this.pools.get(id)?.free.push(slot); }
  /** Камера убрана из панорамы. Её кадры, которые ещё не вернули через release, передаются в slots. */
  forget(id, slots = []) {
    const pool = this.pools.get(id);
    if (!pool) return;
    this.pools.delete(id);
    for (const { texture } of [...pool.free, ...slots]) this.gl.deleteTexture(texture);
    this.gl.deleteTexture(pool.source);
  }
  into(texture, width, height) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, texture ? this.framebuffer : null);
    if (texture) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, width, height);
  }

  resize(width, height) { if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; } }

  /**
   * layers: [{ camera, slot, gain: [r, g, b], shift, soft }] — камера без кадра (slot = null) не участвует.
   * area: { left, right, top, bottom }, у вида спортсмена ещё azimuth. guide: { selected } — показать швы.
   */
  draw(layers, area, { width = this.canvas.width, height = this.canvas.height, guide = null } = {}) {
    this.into(null, width, height);
    this.paint(layers, area, width, guide);
  }
  /** Одна камера на сетке GRID поверх всей панорамы: RGBA, прозрачность 0 — камера этого места не видит. */
  sample(layer, area) {
    const { gl } = this;
    this.into(this.grid, GRID.width, GRID.height);
    this.paint([{ ...layer, gain: [1, 1, 1], shift: 0, soft: 1 }], area, GRID.width);
    gl.readPixels(0, 0, GRID.width, GRID.height, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return this.pixels.slice();
  }
  paint(layers, area, width, guide = null) {
    const { gl } = this, program = this.program(layers.length, panorama(layers.length));
    program.use();
    const pack = (size, read) => { const all = new Float32Array(size * layers.length); layers.forEach((layer, i) => all.set(read(layer), i * size)); return all; };
    const views = new Map(layers.map(layer => [layer, layer.view ?? lens(layer.camera)]));
    layers.forEach(({ slot }, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, slot?.texture ?? this.grid);
      gl.uniform1i(program.at(`frame${i}`), i);
    });
    gl.uniformMatrix3fv(program.at('turn'), true, pack(9, layer => views.get(layer).R.flat()));
    gl.uniform4fv(program.at('focus'), pack(4, layer => { const { fx, fy, cx, cy } = views.get(layer); return [fx, fy, cx, cy]; }));
    gl.uniform4fv(program.at('bend'), pack(4, layer => { const { k1, k2, limit } = views.get(layer); return [k1, k2, limit, layer.shift]; }));
    gl.uniform4fv(program.at('light'), pack(4, layer => [...layer.gain.map(value => value * 2 ** layer.camera.light), layer.slot ? 1 : 0]));
    // Подробность: сколько пикселей кадра приходится на один пиксель панорамы.
    gl.uniform1fv(program.at('detail'), pack(1, layer => [layer.slot ? Math.max(0, Math.log2(views.get(layer).fx * layer.slot.width * (area.right - area.left) / width)) : 0]));
    gl.uniform1fv(program.at('soft'), pack(1, layer => [layer.soft]));
    gl.uniform4f(program.at('area'), area.left, area.right, area.top, area.bottom);
    gl.uniform3f(program.at('plane'), area.azimuth === undefined ? 0 : 1, Math.sin(area.azimuth ?? 0), Math.cos(area.azimuth ?? 0));
    gl.uniform2f(program.at('guide'), guide ? 1 : 0, guide?.selected ?? -1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    this.canvas.removeEventListener('webglcontextrestored', this.restored);
    for (const id of [...this.pools.keys()]) this.forget(id);
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
