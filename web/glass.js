import { h } from './dom.js';

// Chromium can run an SVG displacement filter on the backdrop. Other browsers keep the plain frosted glass.
const able = !!navigator.userAgentData?.brands?.some((b) => b.brand === 'Chromium') && CSS.supports('backdrop-filter', 'url(#a)');
const NS = 'http://www.w3.org/2000/svg';
const defs = document.createElementNS(NS, 'svg');
defs.setAttribute('class', 'offstage'); defs.setAttribute('aria-hidden', 'true');
document.body.append(defs);
let n = 0;

// Red and green hold the x and y push. The middle is neutral; the rim bends the backdrop inwards.
const maps = new Map();
function bend(w, hgt, r, rim) {
  const key = [w, hgt, r].join();
  if (maps.has(key)) return maps.get(key);
  const s = Math.min(1, 420 / Math.max(w, hgt)), W = Math.max(2, Math.round(w * s)), H = Math.max(2, Math.round(hgt * s));
  const c = h('canvas', { width: W, height: H }), g = c.getContext('2d', { willReadFrequently: true }), im = g.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const px = (x + 0.5) / s - w / 2, py = (y + 0.5) / s - hgt / 2;
    const qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (hgt / 2 - r);
    const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)), d = -(out + Math.min(Math.max(qx, qy), 0) - r);
    let nx = 0, ny = 0;
    if (qx > 0 && qy > 0) { nx = (qx / (out || 1)) * Math.sign(px); ny = (qy / (out || 1)) * Math.sign(py); } else if (qx > qy) nx = Math.sign(px); else ny = Math.sign(py);
    const k = d < rim ? (1 - Math.max(0, d) / rim) ** 1.8 : 0, i = (y * W + x) * 4;
    im.data[i] = 128 - nx * k * 127; im.data[i + 1] = 128 - ny * k * 127; im.data[i + 2] = 128; im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  if (maps.size > 60) maps.delete(maps.keys().next().value);
  maps.set(key, c.toDataURL());
  return maps.get(key);
}

const fit = (el) => {
  const w = el.offsetWidth, hgt = el.offsetHeight;
  if (!w || !hgt || el._lens === `${w}x${hgt}`) return;
  el._lens = `${w}x${hgt}`;
  const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, hgt / 2), rim = Math.min(30, hgt / 2);
  el._filter ??= defs.appendChild(document.createElementNS(NS, 'filter'));
  const f = el._filter; f.id ||= `lens${++n}`;
  for (const [k, v] of Object.entries({ x: 0, y: 0, width: w, height: hgt, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, v);
  f.innerHTML = `<feGaussianBlur in="SourceGraphic" stdDeviation="${el.dataset.lens || 5}" result="soft"/><feImage href="${bend(w, hgt, r, rim)}" x="0" y="0" width="${w}" height="${hgt}" preserveAspectRatio="none" result="map"/><feDisplacementMap in="soft" in2="map" scale="${Math.min(96, hgt * 1.5)}" xChannelSelector="R" yChannelSelector="G"/>`;
  el.style.setProperty('--lens', `url(#${f.id})`);
};
// While a surface is changing size it uses plain blur; the lens is rebuilt once it settles.
const settle = (el) => {
  if (!el._lens) return fit(el);
  if (el._lens !== `${el.offsetWidth}x${el.offsetHeight}`) el.style.removeProperty('--lens');
  clearTimeout(el._settle); el._settle = setTimeout(() => { el._lens = null; fit(el); }, 140);
};
const watch = able ? new ResizeObserver((list) => list.forEach((e) => settle(e.target))) : null;

// `soft` is the blur in pixels: low for small controls, higher where text sits on the glass.
export function glass(el, soft = 5) {
  el.classList.add('glass'); el.dataset.lens = soft;
  watch?.observe(el);
  return el;
}
