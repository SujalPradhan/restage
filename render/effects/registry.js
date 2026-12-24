// Effects by After Effects match name.
//   register('ADBE Name', effect) or register(['ADBE Name', 'ADBE Older Name'], effect)
// effect = {
//   draw(b, p, env)       changes buffer b and returns it, or returns a new one of the same area (env.pool.like(b))
//   grow?(p, env)         how far, in layer pixels, the effect reaches past what it is given. A number or [x, y]
//   area?(p, rect, env)   the area the result covers, when that is more than `grow` can say
//   whole?                true when a pixel may come from anywhere in the layer, so nothing off screen is left out
//   matrix?(p, env)       for effects that only move the layer: a 2D matrix in layer pixels. Without `draw` nothing else is needed
//   tint?(p, env)         a colour that replaces every colour of the layer, or null. Saves a buffer for text and shapes
//   idle?(p, env)         true when the settings change nothing, so the effect is left out
//   time?(p, t)           the time the layer is seen at
// }
// b = { canvas, ctx, x, y, w, h, s }: `s` pixels per layer pixel, with layer point (x, y) at its top left corner.
//   ctx is a plain 2D context in buffer pixels. Colours are premultiplied inside programs.
// p reads parameters at the current time. An id is the end of the parameter's match name ("0002"), its English name, or a list of both:
//   p.num(id, fallback)  p.flag(id, fallback)  p.color(id, fallback) -> [r, g, b, a]  p.point(id, fallback) -> [x, y]
//   p.share(id, fallback, max) -> 0..1 for amounts stored as 0..max: 1, 100 or 255   p.layer(id) -> layer or null   p.raw(id)
// env = { t, fps, pool, gl, vector, frame: [x0, y0, x1, y1] of the layer, rect: area with content, seed, note(code, message),
//   run(b, passes) -> new buffer or null (see gl.js; `null` means no WebGL), blur(b, x, y, repeat) -> new buffer, sigma in layer pixels,
//   picture(layer) -> buffer of another layer over the area of b, at(t) -> buffer of this layer at another time, before its effects, or null }
const effects = new Map();
export function register(names, effect) { for (const n of [].concat(names)) effects.set(n, effect); }
export const find = (match) => effects.get(match);
export const known = () => [...effects.keys()];
// Effects that only hold values for expressions and never draw.
export const CONTROL = /^(ADBE (Slider|Color|Checkbox|Angle|Point|Point3D|Layer|Dropdown) Control|Pseudo\/|ADBE Compander$)/;
