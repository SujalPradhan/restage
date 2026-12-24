// Pixel effects as small WebGL2 programs. A program is the body of `vec4 effect(vec2 at)`, where `at` is in pixels from the
// top left and colours are premultiplied. `pick(n, at)` reads picture n, clear outside its edges.
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D t0, t1, t2; uniform vec4 box0, box1, box2; uniform vec2 size; out vec4 result;
vec4 pick0(vec2 p) { vec2 q = p / box0.xy; return all(greaterThan(p, vec2(-.5))) && all(lessThan(p, box0.zw + .5)) ? texture(t0, clamp(p, vec2(.5), box0.zw - .5) / box0.xy) * clamp(p.x + .5, 0., 1.) * clamp(p.y + .5, 0., 1.) * clamp(box0.z + .5 - p.x, 0., 1.) * clamp(box0.w + .5 - p.y, 0., 1.) : vec4(0); }
vec4 edge0(vec2 p) { return texture(t0, clamp(p, vec2(.5), box0.zw - .5) / box0.xy); }
vec4 pick1(vec2 p) { return all(greaterThan(p, vec2(0))) && all(lessThan(p, box1.zw)) ? texture(t1, clamp(p, vec2(.5), box1.zw - .5) / box1.xy) : vec4(0); }
vec4 pick2(vec2 p) { return all(greaterThan(p, vec2(0))) && all(lessThan(p, box2.zw)) ? texture(t2, clamp(p, vec2(.5), box2.zw - .5) / box2.xy) : vec4(0); }
vec3 plain(vec4 c) { return c.a > 0. ? c.rgb / c.a : vec3(0); }
float grey(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
float hash(vec3 p) { uvec3 q = uvec3(ivec3(floor(p)) + 32768) * uvec3(1597334673u, 3812015801u, 2798796415u); uint n = (q.x ^ q.y ^ q.z) * 1597334673u; n ^= n >> 15; n *= 2246822519u; n ^= n >> 13; return float(n) / 4294967295.; }
float noise(vec3 p) { vec3 i = floor(p), f = p - i, k = f * f * f * (f * (f * 6. - 15.) + 10.); return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), k.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), k.x), k.y), mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), k.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), k.x), k.y), k.z); }
float clouds(vec3 p, float detail) { float sum = 0., all = 0., a = 1.; for (int n = 0; n < 10; n++) { float w = clamp(detail - float(n), 0., 1.) * a; if (w <= 0.) break; sum += w * noise(p); all += w; p = vec3(mat2(.8, .6, -.6, .8) * p.xy * 2.03 + 17.3, p.z * 1.37 + 5.1); a *= .55; } return all > 0. ? sum / all : .5; }
`;
const VERTEX = '#version 300 es\nvoid main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1.; gl_Position = vec4(p.x, p.y, 0, 1); }';

export function createGL() {
  let gl, canvas, lost = false;
  const programs = new Map(), spare = [], uploads = [];
  function start() {
    if (gl || lost) return gl;
    try {
      canvas = typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(64, 64);
      gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
    } catch { gl = null; }
    if (!gl) { lost = true; return null; }
    canvas.addEventListener?.('webglcontextlost', () => { gl = null; lost = true; });
    gl.bindVertexArray(gl.createVertexArray());
    gl.disable(gl.BLEND);
    return gl;
  }
  function shader(type, source) {
    const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
    return s;
  }
  function program(body) {
    let p = programs.get(body);
    if (!p) {
      const id = gl.createProgram();
      gl.attachShader(id, shader(gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(id, shader(gl.FRAGMENT_SHADER, `${HEAD}${body}\nuniform float up; void main() { vec2 at = gl_FragCoord.xy; if (up > 0.) at.y = size.y - at.y; result = effect(at); }`));
      gl.linkProgram(id);
      if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(id) || 'program');
      p = { id, at: new Map() }; programs.set(body, p);
    }
    gl.useProgram(p.id);
    return p;
  }
  const place = (p, name) => { if (!p.at.has(name)) p.at.set(name, gl.getUniformLocation(p.id, name)); return p.at.get(name); };
  function texture(list) {
    const t = list.pop() ?? { id: gl.createTexture(), w: 0, h: 0 };
    gl.bindTexture(gl.TEXTURE_2D, t.id);
    if (!t.ready) { for (const k of ['MIN', 'MAG']) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}_FILTER`], gl.LINEAR); for (const k of ['S', 'T']) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_WRAP_${k}`], gl.CLAMP_TO_EDGE); t.ready = true; }
    return t;
  }
  const api = {
    get ok() { return !!start(); },
    // Runs passes over buffers of one size. passes: [{ body, uniforms, inputs: ['source' | pass index | buffer, ...] }]. The last one is drawn into `out`.
    run(source, out, passes) {
      if (!start()) return false;
      const { w, h } = out, sent = new Map(), made = [];
      const send = (b) => {
        let t = sent.get(b);
        if (!t) {
          gl.activeTexture(gl.TEXTURE0); t = texture(uploads); sent.set(b, t);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b.canvas);
          t.w = b.canvas.width; t.h = b.canvas.height;
        }
        return { t, box: [t.w, t.h, b.w, b.h] };
      };
      try {
        passes.forEach((pass, n) => {
          const final = n === passes.length - 1, p = program(pass.body), W = pass.w ?? w, H = pass.h ?? h;
          // Every picture is sent before any is bound, because sending uses the first texture unit.
          (pass.inputs ?? [n ? n - 1 : 'source']).map((from) => (from === 'source' ? send(source) : typeof from === 'number' ? { t: made[from], box: [made[from].w, made[from].h, made[from].w, made[from].h] } : send(from))).forEach(({ t, box }, k) => {
            gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t.id);
            const u = place(p, `t${k}`); if (u) gl.uniform1i(u, k);
            const b = place(p, `box${k}`); if (b) gl.uniform4f(b, ...box);
          });
          if (final) {
            if (canvas.width < W || canvas.height < H) { canvas.width = Math.max(canvas.width, W); canvas.height = Math.max(canvas.height, H); }
            gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
          } else {
            gl.activeTexture(gl.TEXTURE3);
            const t = texture(spare);
            if (t.w !== W || t.h !== H) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); t.w = W; t.h = H; }
            t.frame ??= gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, t.frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.id, 0); gl.viewport(0, 0, W, H);
            made.push(t);
          }
          gl.uniform2f(place(p, 'size'), W, H); gl.uniform1f(place(p, 'up'), final ? 1 : 0);
          for (const [name, v] of Object.entries(pass.uniforms ?? {})) {
            const u = place(p, Array.isArray(v?.[0]) || v instanceof Float32Array ? `${name}[0]` : name); if (!u) continue;
            if (typeof v === 'number') gl.uniform1f(u, v);
            else if (v instanceof Float32Array) (v.size === 9 ? gl.uniformMatrix3fv(u, false, v) : v.size === 4 ? gl.uniform4fv(u, v) : v.size === 2 ? gl.uniform2fv(u, v) : gl.uniform1fv(u, v));
            else gl[`uniform${v.length}f`](u, ...v);
          }
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        });
        const last = passes[passes.length - 1], W = last.w ?? w, H = last.h ?? h;
        out.ctx.save(); out.ctx.setTransform(1, 0, 0, 1, 0, 0); out.ctx.globalAlpha = 1; out.ctx.globalCompositeOperation = 'copy';
        out.ctx.drawImage(canvas, 0, canvas.height - H, W, H, 0, 0, w, h);
        out.ctx.restore();
        return true;
      } catch (e) { api.error = e; return false; } finally {
        for (const t of sent.values()) uploads.push(t);
        for (const t of made) spare.push(t);
        while (spare.length > 6) { const t = spare.shift(); gl?.deleteTexture(t.id); if (t.frame) gl?.deleteFramebuffer(t.frame); }
        while (uploads.length > 4) gl?.deleteTexture(uploads.shift().id);
      }
    },
  };
  return api;
}
export function floats(list, size) { const f = new Float32Array(list); f.size = size; return f; }
