// «Живой снимок»: ветер в траве или рябь на воде, движение облаков, свет по времени суток и лёгкий объём за указателем.
// Маска рядом со снимком: красный — небо, зелёный — что колышется, синий — близость к камере.
const VERTEX = 'attribute vec2 p; varying vec2 v; void main() { v = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }';
const FRAGMENT = `precision highp float;
varying vec2 v; uniform sampler2D photo, mask; uniform vec2 size, crop, look; uniform float time, aspect; uniform int sky; uniform bool water;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float box = size.x / size.y; vec2 span = box > aspect ? vec2(1., aspect / box) : vec2(box / aspect, 1.);
  vec2 uv = vec2(v.x, 1. - v.y) * span + (1. - span) * crop; uv = (uv - .5) * .972 + .5;
  vec3 m = texture2D(mask, uv).rgb; uv += look * vec2(.011, .006) * (m.b - .3);
  m = texture2D(mask, uv).rgb;
  vec3 c;
  if (water) {
    float k = m.g; vec2 w = vec2(noise(vec2(uv.x * 26., uv.y * 150. - time * 1.5)) - .5, noise(vec2(uv.x * 34. + 9., uv.y * 190. + time * 1.1)) - .5);
    c = texture2D(photo, uv + w * vec2(.0075, .011) * k).rgb;
    float light = smoothstep(.70, .98, max(c.r, c.g)) * step(c.b, c.r), beat = time * .8; vec2 spot = uv * vec2(96., 54.); /* огни дышат плавно, без сетки */
    float glow = mix(noise(spot + floor(beat) * 7.3), noise(spot + (floor(beat) + 1.) * 7.3), smoothstep(0., 1., fract(beat))); c *= 1. + light * .16 * (glow - .5) * (1. - m.b);
    c += c * k * .32 * smoothstep(.62, .95, noise(vec2(uv.x * 60., uv.y * 240. - time * 2.2)));
    c = pow(c, vec3(.90)); gl_FragColor = vec4(c, 1.); return;
  }
  float gust = noise(vec2(uv.x * 3.2 - time * .34, uv.y * 7. - time * .05)); gust = smoothstep(.34, .86, gust);
  float blade = noise(vec2(uv.x * 46. - time * 1.25, uv.y * 20.)) - .5;
  vec2 bend = vec2((gust * .62 + .16) * (blade + .32), blade * .22) * m.g * m.g * .0125;
  if (m.r > .02) {
    float a = fract(time * .0105), b = fract(a + .5); vec2 drift = vec2(-.085 * m.r, 0.);
    c = mix(texture2D(photo, uv + drift * a).rgb, texture2D(photo, uv + drift * b).rgb, abs(a * 2. - 1.));
  } else c = texture2D(photo, uv + bend).rgb;
  c *= 1. + m.g * (gust - .4) * .15;
  float isSky = smoothstep(.0, .5, m.r), y = uv.y, lum = dot(c, vec3(.3, .59, .11));
  if (sky == 1) { c = mix(c, vec3(lum), .12) * vec3(1.09, .99, .90) + vec3(.035, .018, .0); c += vec3(1., .66, .42) * exp(-pow((y - .40) / .13, 2.)) * (.22 * isSky + .10); }
  if (sky == 3) {
    vec3 dusk = mix(vec3(.20, .23, .47), vec3(1., .56, .30), smoothstep(.02, .42, y)); c = mix(c * vec3(1.10, .82, .68), dusk * (.62 + lum * .62), isSky * .80);
    c = mix(c, c * vec3(.94, .80, .86), (1. - isSky) * .55); c += vec3(1., .46, .20) * exp(-pow((y - .42) / .10, 2.)) * .12;
  }
  if (sky == 4) {
    vec3 n = mix(vec3(lum), c, .42) * vec3(.24, .34, .62); vec3 top = mix(vec3(.030, .055, .17), vec3(.12, .20, .42), smoothstep(.0, .46, y)); n = mix(n * 1.12, top + n * .22, isSky);
    vec2 q = uv * vec2(aspect, 1.) * 118.; vec2 cell = floor(q); float r = hash(cell); vec2 at = vec2(hash(cell + 3.), hash(cell + 7.)) * .7 + .15; float d = length(fract(q) - at);
    n += isSky * step(.86, r) * smoothstep(.16 * (.5 + r * .5), .0, d) * (.62 + .38 * sin(time * (1. + r * 2.) + r * 60.)) * vec3(.86, .92, 1.) * smoothstep(.44, .12, y);
    vec2 o = vec2((v.x - .53) * box, .80 - v.y); float edge = length(o) / .050, wide = step(1.4, box); /* на узком экране луны нет: там поверх неба стоит текст */
    float sea = noise(o * 31. + 7.) * .7 + noise(o * 74. + 2.) * .3; vec3 face = vec3(.98, .97, .92) * (1. - .20 * smoothstep(.30, .80, sea)) * (.82 + .18 * sqrt(max(0., 1. - edge * edge)));
    n += vec3(.44, .55, .86) * exp(-length(o) * 6.2) * .30 * isSky * wide; n = mix(n, face, smoothstep(1.04, .95, edge) * isSky * wide);
    float fire = .88 + .12 * noise(vec2(time * 3.1, 2.)); for (int i = 0; i < 2; i++) { vec2 l = (uv - (i == 0 ? vec2(.6985, .556) : vec2(.8735, .556))) * vec2(aspect, 1.); n += vec3(1., .56, .20) * (exp(-dot(l, l) * (i == 0 ? 900. : 1500.)) * .95 + exp(-dot(l, l) * 70.) * .22) * fire * (1. - isSky); }
    c = n;
  }
  gl_FragColor = vec4(c, 1.);
}`;
const SKY = { morning: 1, day: 2, evening: 3, night: 4 };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const picture = src => new Promise((ok, fail) => { const image = new Image(); image.onload = () => ok(image); image.onerror = fail; image.src = src; });

/**
 * Оживляет снимок внутри host. Без WebGL, без видеокарты или при ошибке остаётся обычная картинка под холстом.
 * Если компьютер не успевает рисовать, пейзаж замирает на последнем кадре и больше не нагружает его.
 */
export async function livingPhoto(host, { photo, mask, water = false, crop = [1, .5] }) {
  const canvas = host.querySelector('canvas'); const gl = canvas?.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
  if (!gl) return;
  let pictures; try { pictures = await Promise.all([picture(photo), picture(mask)]); } catch { return; }
  if (!canvas.isConnected) return;
  const shader = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s; };
  const program = gl.createProgram(); gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(program, 0, 'p'); gl.vertexAttribPointer(gl.getAttribLocation(program, 'p'), 2, gl.FLOAT, false, 0, 0);
  const places = {}, at = name => places[name] ??= gl.getUniformLocation(program, name);
  pictures.forEach((image, unit) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image); for (const [key, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, key, value); });
  gl.uniform1i(at('photo'), 0); gl.uniform1i(at('mask'), 1); gl.uniform1f(at('aspect'), pictures[0].width / pictures[0].height); gl.uniform1i(at('water'), water ? 1 : 0);
  const pointer = [0, 0], look = [0, 0], began = performance.now(); let frame = 0, visible = true, last = 0, shown = 0, late = 0, tired = false;
  const draw = now => {
    const scale = Math.min(devicePixelRatio || 1, 1.5), w = Math.round(canvas.clientWidth * scale), h = Math.round(canvas.clientHeight * scale); if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    const t = calm.matches ? 12 : (now - began) / 1000; for (const i of [0, 1]) look[i] += (pointer[i] + (calm.matches ? 0 : Math.sin(t * (.13 + i * .05)) * .5) - look[i]) * .045;
    const narrow = canvas.clientWidth < 760 ? host.dataset.cropNarrow?.split(' ').map(Number) : null;
    gl.uniform2f(at('size'), w, h); gl.uniform2f(at('crop'), ...(narrow ?? crop)); gl.uniform2f(at('look'), ...look); gl.uniform1f(at('time'), t); gl.uniform1i(at('sky'), SKY[host.dataset.sky] ?? 2); gl.drawArrays(gl.TRIANGLES, 0, 3); canvas.classList.add('is-live');
  };
  const loop = now => { frame = 0; if (!canvas.isConnected) { stop(); gl.getExtension('WEBGL_lose_context')?.loseContext(); return; } if (visible && !document.hidden) { if (now - last > 30) { if (last && now - last < 1000 && !tired) { shown++; if (now - last > 80) late++; if (shown === 40) { tired = late > 26; shown = late = 0; } } last = now; draw(now); } if (!calm.matches && !tired) frame = requestAnimationFrame(loop); } };
  const wake = () => { if (!frame) frame = requestAnimationFrame(loop); };
  const move = event => { if (event.pointerType === 'touch') return; const r = host.getBoundingClientRect(); pointer[0] = ((event.clientX - r.left) / r.width - .5) * 2; pointer[1] = ((event.clientY - r.top) / r.height - .5) * 2; };
  const watch = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) wake(); }), resize = new ResizeObserver(wake);
  const stop = () => { watch.disconnect(); resize.disconnect(); document.removeEventListener('visibilitychange', wake); };
  watch.observe(canvas); resize.observe(canvas); host.addEventListener('pointermove', move); host.addEventListener('pointerleave', () => { pointer[0] = pointer[1] = 0; }); document.addEventListener('visibilitychange', wake); new MutationObserver(wake).observe(host, { attributeFilter: ['data-sky'] }); wake();
}
