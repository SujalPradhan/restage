import { keyed, layoutText, fontStack, isRTL, LOCALES } from '../../engine/core.js';
import { readFilm } from './film.js';
import { arrange } from './layouts.js';
import { MATTES, trio, tick, dotSprite, DOTS, HAIRLINES, hairlines, createLeak } from './motifs.js';

const FAMILY = 'Montserrat';
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.ceil(w)), height: Math.max(1, Math.ceil(h)) });
const level = (v, t) => (v == null ? 1 : (Array.isArray(v) ? keyed(v, t) : v) / 100);
const text = (v) => String(v ?? '').replace(/[ \t]+/g, ' ').trim();
const luminance = (hex) => { const [r, g, b] = rgb(hex).map((c) => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4); return r * 0.2126 + g * 0.7152 + b * 0.0722; };
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const smooth = (x) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
const rgb = (hex) => { const m = /^#?([0-9a-f]{6})/i.exec(hex ?? ''); const n = m ? parseInt(m[1], 16) : 0x808080; return [n >> 16, (n >> 8) & 255, n & 255]; };
const hue = (hex) => { const [r, g, b] = rgb(hex); return Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b); };
// These scripts fill more of the line height than Latin capitals.
const reach = (value) => (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(value) ? 0.84 : /[\u0590-\u08ff]/.test(value) ? 0.84 : /[\u0900-\u097f]/.test(value) ? 0.88 : 1);
const slotOf = (n, last) => (n === 0 ? 'opener' : n === last ? 'end' : `scene${n}`);

export function createFilm(scene) {
  const film = readFilm(scene), last = film.sections.length - 1;
  const sprites = new Map(), samples = new Map(), solid = new WeakMap(), leak = createLeak();
  let scratch;

  // One title line: shrinks to fit the space it has, down to half size.
  const fitLine = (value, l, room, scale, locale) => {
    const r = layoutText({ text: value.slice(0, 240).replace(/\n/g, ' '), family: FAMILY, weight: l.weight, size: l.size * scale, maxWidth: room, maxLines: 1, minScale: 0.5, locale });
    return { value: r.lines[0] ?? '', size: r.size, width: Math.min(r.width, room), full: r.width, clipped: r.clipped || value.length > 240 };
  };

  // The opener title is one field shown on two lines, broken where the lines balance best.
  const splitTitle = (value, locale) => {
    if (value.includes('\n')) { const [a, ...b] = value.split('\n'); return [a, b.join(' ')]; }
    const parts = [...new Intl.Segmenter(locale, { granularity: 'word' }).segment(value.slice(0, 240))].map((s) => s.segment);
    const spaced = /\s/.test(value);
    let best = [value, ''], score = value.length > 9 ? Infinity : 0;
    for (let i = 1; i < parts.length; i++) {
      const a = parts.slice(0, i).join('').trim(), b = parts.slice(i).join('').trim();
      if (!a || !b || /^\p{P}/u.test(b) || (spaced && !/[\s-]$/.test(parts[i - 1]))) continue;
      const cost = Math.max(a.length * 1.19, b.length);
      if (cost < score) { best = [a, b]; score = cost; }
    }
    return value.length > 240 ? [best[0], best[1] + value.slice(240)] : best;
  };

  // Soft-edged block, drawn as the shadow of a shape outside the canvas.
  const feather = (g, x, y, w, h, blur, color) => {
    g.save(); g.shadowColor = color; g.shadowBlur = blur; g.shadowOffsetX = 9000; g.fillStyle = '#000'; g.fillRect(x - 9000, y, w, h); g.restore();
  };

  const bodySprite = (leading, lines, size, color, width, inkWidth, right, direction, shade) => {
    const pad = 110, lead = size * leading, c = canvas(width + pad * 2, lines.length * lead + size + pad * 2), g = c.getContext('2d');
    if (shade > 0) feather(g, (right ? pad + width - inkWidth : pad) - 26, pad - size * 0.6, inkWidth + 52, (lines.length - 1) * lead + size * 2.4, 70, `rgba(8,18,30,${shade})`);
    g.font = fontStack(FAMILY, 400, size); g.fillStyle = color; g.direction = direction; g.textAlign = right ? 'right' : 'left';
    g.shadowColor = 'rgba(8,20,32,.45)'; g.shadowBlur = 10;
    lines.forEach((s, i) => g.fillText(s, right ? pad + width : pad, pad + size + i * lead));
    return { image: c, dx: -pad, dy: -pad - size };
  };

  // A picture with see-through parts is laid on black, so the scene before it does not show through.
  function opaque(im) {
    if (!im || solid.has(im)) return im ? solid.get(im) : im;
    let out = im;
    try {
      const probe = canvas(320, 180), p = probe.getContext('2d', { willReadFrequently: true }); p.imageSmoothingQuality = 'high'; p.drawImage(im, 0, 0, 320, 180);
      const d = p.getImageData(0, 0, 320, 180).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] < 255) {
        out = canvas(im.naturalWidth || im.width || 1920, im.naturalHeight || im.height || 1080);
        const g = out.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, out.width, out.height); g.drawImage(im, 0, 0, out.width, out.height); break;
      }
    } catch {}
    solid.set(im, out); return out;
  }

  function darkness(image) {
    try {
      const c = canvas(48, 24), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(image, 0, 0, 48, 24);
      const d = g.getImageData(0, 0, 48, 24).data; let sum = 0, count = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { sum += d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722; count++; }
      return count ? 1 - sum / count / 255 : 0;
    } catch { return 0; }
  }

  // Text and logos that leave the safe area once everything has settled.
  function outside(S, { w, h, format }) {
    const [mx, top, bottom] = { '16x9': [38, 27, 27], '1x1': [54, 54, 54], '9x16': [54, 120, 200] }[format], found = [];
    const test = (slot, label, x0, y0, x1, y1) => {
      if (x0 < 0 || y0 < 0 || x1 > w || y1 > h) found.push({ slot, level: 'error', message: `${label} runs off the screen` });
      else if (x0 < mx || y0 < top || x1 > w - mx || y1 > h - bottom) found.push({ slot, level: 'warning', message: `${label} is outside the safe area` });
    };
    const across = (x, width, align) => (align === 'center' ? [x - width / 2, x + width / 2] : align === 'right' ? [x - width, x] : [x, x + width]);
    S.lines.forEach((l) => { const [a, b] = across(l.x, l.full, l.align); test(l.slot, 'Title', a, l.y - l.size * 0.72, b, l.y); });
    if (S.body) { const b = S.bodyBox, from = S.rtl ? b.x + b.w - b.text : b.x; test(`${S.id}.body`, 'Text', from, b.top, from + b.text, b.bottom); }
    if (S.caption) { const [a, b] = across(S.caption.x, S.caption.full, 'center'); test(S.n ? 'end.tagline' : 'opener.subtitle', 'Text', a, S.caption.y - S.caption.size, b, S.caption.y); }
    if (S.legal) { const [a, b] = across(w / 2, S.legal.width, 'center'); test('legal', 'Legal line', a, S.legal.y - S.legal.size, b, S.legal.y + (S.legal.rows.length - 1) * S.legal.size * S.legal.lead); }
    if (S.logoBox) test('logo', 'Logo', S.logoBox.x - S.logoBox.w / 2, S.logoBox.y - S.logoBox.h / 2, S.logoBox.x + S.logoBox.w / 2, S.logoBox.y + S.logoBox.h / 2);
    return found;
  }

  // Brightness of the picture and tint behind an area, sorted from dark to light.
  function brightness(S, areas, env) {
    const { w, h, values: v } = env, k = 1 / 8, key = [S.n, v[`${S.id}.image`], w, h, v.tint, v.panelEnd, S.rtl].join('|');
    try {
      if (!samples.has(key)) {
        if (samples.size > 80) samples.clear();
        const c = canvas(w * k, h * k), g = c.getContext('2d', { willReadFrequently: true });
        g.scale(k, k); drawPicture(g, S, 2.5, env);
        if (S.rtl) { g.translate(w, 0); g.scale(-1, 1); }
        g.fillStyle = v.tint;
        for (const q of S.tints) { g.globalAlpha = q.alpha; g.beginPath(); q.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); }
        samples.set(key, { d: g.getImageData(0, 0, c.width, c.height).data, cw: c.width, ch: c.height });
      }
      const { d, cw, ch } = samples.get(key), out = [];
      for (const a of areas) {
        const x0 = Math.max(0, Math.floor((S.rtl ? w - a.x - a.w : a.x) * k)), x1 = Math.min(cw, x0 + Math.ceil(a.w * k)), y0 = Math.max(0, Math.floor(a.y * k)), y1 = Math.min(ch, y0 + Math.ceil(a.h * k));
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * cw + x) * 4; out.push((d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722) / 255); }
      }
      return out.sort((a, b) => a - b);
    } catch { return []; }
  }

  // How dark the backing must be for light text: enough for bright areas, and to calm busy detail.
  function shadeFor(S, area, env) {
    const b = brightness(S, [area], env); if (!b.length) return 0.3;
    const high = b[Math.floor(b.length * 0.94)], low = b[Math.floor(b.length * 0.06)];
    return Math.min(0.66, Math.max(0, 1 - 0.54 / Math.max(high, 0.01), (high - low - 0.06) * 1.9));
  }

  function prepare(env) {
    env.values = { ...env.values };
    for (const s of env.manifest.slots) if (s.type === 'color' && !/^#[0-9a-f]{6}$/i.test(env.values[s.id])) env.values[s.id] = s.default;
    const { values: v, format, locale, w, h } = env, issues = [];
    const report = (slot, S, message, type = 'overflow', severity = 'error') => issues.push({ slot, level: severity, type, message, time: S.show });
    const shown = film.sections.map((S, n) => ({ S, n, id: slotOf(n, last) }))
      .filter(({ n, id }) => n === 0 || n === last || ['line1', 'line2', 'body', 'image'].some((k) => text(v[`${id}.${k}`])));
    const sections = shown.map(({ S: raw, n, id }, at) => {
      const S = arrange(raw, n, format);
      S.id = id; S.n = n; S.until = shown[at + 1]?.S.start ?? film.end; S.show = Math.min(raw.start + 3.3, film.end - 1.5);
      S.image = opaque(env.images[`${id}.image`]);
      const words = n === 0 ? [v['opener.title'], v['opener.subtitle']] : n === last ? [v['end.tagline'], v.legal] : [v[`${id}.line1`], v[`${id}.line2`], v[`${id}.body`]];
      S.rtl = LOCALES[locale]?.dir === 'rtl' || words.filter((x) => isRTL(text(x))).length * 2 > words.length;
      const margin = format === '16x9' ? 70 : 60;

      if (S.body) {
        const measure = canvas(1, 1).getContext('2d'); measure.font = fontStack(FAMILY, 400, S.body.size);
        const width = S.bodyWidth ?? Math.min(w - margin + 30 - S.body.x, Math.max(...S.body.sample.split('\n').map((s) => measure.measureText(s).width)) + 6);
        const value = text(v[`${id}.body`]), leading = (S.body.leading ?? 1.2) * (/[\u0600-\u06ff\u0900-\u097f]/.test(value) ? 1.2 : 1);
        const r = layoutText({ text: value.slice(0, 1500), family: FAMILY, weight: 400, size: S.body.size, leading, maxWidth: width, maxLines: S.bodyLines, minScale: 0.75, locale });
        if (r.clipped || value.length > 1500) report(`${id}.body`, S, 'Text is too long for this scene');
        const lines = r.lines.slice(0, S.bodyLines);
        S.bodyBox = { x: S.body.x, w: width, text: r.width, top: S.body.y - r.size, bottom: S.body.y + (lines.length - 1) * r.size * leading + r.size * 0.3 };
        const box = S.bodyBox, shade = value ? shadeFor(S, { x: S.rtl ? box.x + width - r.width : box.x, y: box.top, w: r.width, h: box.bottom - box.top }, env) : 0;
        S.body = value ? { ...S.body, sprite: bodySprite(leading, lines, r.size, v.text, width, r.width, S.rtl, isRTL(value) ? 'rtl' : 'ltr', shade) } : null;
      }

      const titles = n === 0 ? splitTitle(text(v['opener.title']), locale) : n === last ? [] : [text(v[`${id}.line1`]), text(v[`${id}.line2`])];
      S.titled = titles.some(Boolean);
      S.lines = S.lines.map((l, i) => {
        const slot = n === 0 ? 'opener.title' : `${id}.line${i + 1}`, value = titles[i] ?? '', scale = ((Number(v[`${slot}.scale`]) || 100) / 100) * reach(titles.join(''));
        let room = l.align === 'center' ? w - margin * 2 - (format === '16x9' ? 420 : 0) : l.align === 'right' ? l.x - margin : w - margin - l.x;
        const b = S.body && S.bodyBox;
        if (b && b.top < l.y + l.size * 0.3 && b.bottom > l.y - l.size) {
          if (l.align === 'right' && b.x < l.x) room = l.x - b.x - b.w - 24;
          if (l.align === 'left' && b.x > l.x) room = b.x - l.x - 36;
        }
        const fit = fitLine(value, l, room, scale, locale);
        if (fit.clipped) report(slot, S, 'Text is too long to fit on one line');
        else if (fit.size < l.size * scale * 0.7) report(slot, S, 'Text was made much smaller to fit', 'shrunk', 'warning');
        const travel = Math.abs(l.slide?.dx ?? 0), far = travel > 100 ? Math.max(1, (fit.width + 60) / travel) : 1;
        return { ...l, ...fit, slot, grown: fit.size - l.size * reach(titles.join('')), slide: l.slide && { ...l.slide, dx: l.slide.dx * far } };
      }).filter((l) => l.value);
      // Scripts with tall marks get as much room between the lines as their ink needs.
      if (S.lines.length === 2 && reach(titles.join('')) < 1) {
        const g = canvas(1, 1).getContext('2d'), [upper, lower] = S.lines.map((l) => { g.font = fontStack(FAMILY, l.weight, l.size); return g.measureText(l.value); });
        const short = Math.max(0, 10 - (S.lines[1].y - lower.actualBoundingBoxAscent - S.lines[0].y - upper.actualBoundingBoxDescent)), share = n === 0 ? 1 : 0.6;
        S.lines[0].y -= short * share; S.lines[1].y += short * (1 - share);
      }
      // The gap between the two lines follows the size of the lower one.
      if (S.lines.length === 2) {
        const extra = S.lines[1].grown * 0.72, share = n === 0 ? 1 : 0.5;
        S.lines[0].y -= extra * share; S.lines[1].y += extra * (1 - share);
      }
      if (n === 0 && S.lines.length === 1) S.lines[0].y += S.lines[0].size * 0.32;
      // Letters that hang below the line stay clear of the outline under the title.
      if (n === 0 && S.pill && S.caption && S.lines.length) {
        const g = canvas(1, 1).getContext('2d'), l = S.lines[S.lines.length - 1]; g.font = fontStack(FAMILY, l.weight, l.size);
        const over = l.y + g.measureText(l.value).actualBoundingBoxDescent + 10 - (S.pill.y - S.pill.stroke);
        if (over > 0) S.lines.forEach((q) => { q.y -= over; });
      }

      if (S.caption) {
        const slot = n === 0 ? 'opener.subtitle' : 'end.tagline', value = text(v[slot]);
        const r = fitLine(value, S.caption, S.pill.w * 0.88, 1, locale);
        if (r.clipped) report(slot, S, 'Text is too long for the outline');
        S.caption = value ? { ...S.caption, ...r } : null;
      }
      if (n === last) {
        const tall = format === '9x16', size = tall ? 30 : 24, width = format === '16x9' ? 1000 : w - 160, lead = 1.35, value = text(v.legal), most = tall ? 4 : 3;
        const lay = (room) => layoutText({ text: value.slice(0, 600), family: FAMILY, weight: 500, size, leading: lead, maxWidth: room, maxLines: most, minScale: 0.85, locale });
        let r = lay(width);
        // Narrow the block while the line count holds, so the last line is not left with one word.
        for (let room = width - 40; !r.clipped && r.lines.length > 1 && room > width * 0.55; room -= 40) {
          const next = lay(room); if (next.clipped || next.lines.length > r.lines.length || next.size < r.size) break;
          r = next;
        }
        if (r.clipped || value.length > 600) report('legal', S, 'Legal line does not fit');
        const rows = r.lines.slice(0, most), y = h - (tall ? 380 : 60) - (rows.length - 1) * r.size * lead, deep = rows.length * r.size * lead;
        S.legal = value && { rows, width: r.width, size: r.size, lead, y, top: y - r.size * (tall ? 11 : 10), full: y - r.size * 0.8 };
        if (S.legal) S.dots = S.dots.map((d) => {
          const c = canvas(dots(d.s).width, dots(d.s).height), g = c.getContext('2d'), x0 = d.x - DOTS.pad * d.s, y0 = d.y - DOTS.pad * d.s;
          g.drawImage(dots(d.s), 0, 0); g.globalCompositeOperation = 'destination-out';
          for (let i = 0; i < 2; i++) feather(g, (w - r.width) / 2 - 44 - x0, y - r.size * 1.9 - y0, r.width + 88, deep + r.size * 1.7, 44, '#000');
          return { ...d, sprite: c };
        });
      }
      if (S.pill && S.caption) S.pill = { ...S.pill, shade: shadeFor(S, { x: S.pill.x, y: S.pill.y, w: S.pill.w, h: S.pill.h }, env) * 0.7 };
      if (n === 0 && S.image && S.lines.length) {
        const b = brightness(S, S.lines.map((l) => ({ x: l.x - l.width / 2, y: l.y - l.size * 0.7, w: l.width, h: l.size * 0.7 })), env);
        if (b[Math.floor(b.length * 0.6)] > 0.8) report('opener.image', S, 'This picture is too light behind the title', 'contrast', 'warning');
      }
      S.dots.forEach((d) => dots(d.s));
      S.trios = S.trios.filter((p) => p.clips.reduce((sum, c) => sum + c.end - c.start, 0) > 0.5);
      return S;
    });
    for (const S of sections) for (const issue of outside(S, env)) report(issue.slot, S, issue.message, 'safe-area', issue.level);
    const panelled = sections.find((S) => S.panel && S.titled);
    if (panelled) for (const slot of ['panelStart', 'panelEnd']) if (contrast(v[slot], v.text) < 3) report(slot, panelled, 'This panel colour is too light to read the white titles', 'contrast', 'warning');
    const mark = env.images.logo;
    if (mark && darkness(mark) > 0.72) report('logo', sections[0], 'This logo is dark. A light version reads better over pictures', 'contrast', 'warning');
    env.film = { sections, issues, warm: hue(v.panelStart) - hue('#890784'), cool: hue(v.tint) - hue('#599eb2') };
  }

  const dots = (s) => { const key = s.toFixed(3); if (!sprites.has(key)) sprites.set(key, dotSprite(s)); return sprites.get(key); };

  function drawPicture(c, S, lt, env) {
    const { w, h, values: v } = env, im = S.image;
    if (!im) {
      const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, v.panelEnd); g.addColorStop(1, v.tint);
      c.fillStyle = g; c.fillRect(0, 0, w, h); return;
    }
    const iw = im.naturalWidth || im.width || 1, ih = im.naturalHeight || im.height || 1;
    const p = lt / Math.max(4, S.until - S.start + 1.4), way = S.n % 2 ? 1 : -1;
    const k = Math.max(w / iw, h / ih) * (1.04 + 0.07 * (way > 0 ? p : 1 - p)), dw = iw * k, dh = ih * k;
    c.drawImage(im, (w - dw) / 2 + way * (p - 0.5) * w * 0.018, (h - dh) / 2, dw, dh);
  }

  function putText(c, value, x, y, align, rtl) {
    c.direction = isRTL(value) ? 'rtl' : 'ltr';
    if (!rtl) { c.textAlign = align; c.fillText(value, x, y); return; }
    c.save(); c.translate(x, y); c.scale(-1, 1);
    c.textAlign = align === 'left' ? 'right' : align === 'right' ? 'left' : 'center'; c.fillText(value, 0, 0); c.restore();
  }

  // Region a sliding line may show in. It opens up for tall scripts once the line has arrived.
  function clipTo(c, clip, p, l) {
    if (!clip) return;
    let { y0, y1 } = clip;
    if (l) {
      const open = smooth((p - 0.5) * 2);
      y0 += Math.min(0, l.y - l.size * 1.15 - y0) * open; y1 += Math.max(0, l.y + l.size * 0.42 - y1) * open;
    }
    c.beginPath(); c.rect(clip.x0, y0, clip.x1 - clip.x0, y1 - y0); c.clip();
  }

  function drawSection(c, S, lt, env) {
    const { w, h, values: v } = env;
    drawPicture(c, S, lt, env);
    if (S.fade) { const a = S.fade.reduce((q, k) => q * level(k, lt), 1); if (a < 1) { c.fillStyle = `rgba(0,0,0,${1 - a})`; c.fillRect(0, 0, w, h); } }
    c.save();
    if (S.rtl) { c.translate(w, 0); c.scale(-1, 1); }
    c.fillStyle = v.tint;
    for (const q of S.tints) { c.globalAlpha = q.alpha; c.beginPath(); q.pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fill(); }
    const note = S.legal ? smooth((lt - 0.25) / 0.45) : 0;
    if (note) {
      const q = S.legal, g = c.createLinearGradient(0, q.top, 0, q.full);
      for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, `rgba(6,18,36,${0.74 * smooth(i / 6)})`);
      c.globalAlpha = note; c.fillStyle = g; c.fillRect(0, q.top, w, h - q.top);
    }
    for (const d of S.dots) {
      if (lt < d.start) continue;
      c.globalAlpha = level(d.alpha, lt); c.drawImage(d.sprite ?? dots(d.s), d.x - DOTS.pad * d.s, d.y - DOTS.pad * d.s);
    }
    c.globalAlpha = 1;
    if (S.panel && S.titled) {
      const p = S.panel, g = c.createLinearGradient(...p.g); g.addColorStop(0, v.panelStart); g.addColorStop(1, v.panelEnd);
      c.fillStyle = g; c.fillRect(p.x, p.y, p.w, p.h);
    }
    if (S.body?.sprite) {
      const b = S.body, s = b.sprite; c.globalAlpha = level(b.alpha, lt);
      if (S.rtl) { c.save(); c.translate(b.x, b.y); c.scale(-1, 1); c.drawImage(s.image, -s.image.width - s.dx, s.dy); c.restore(); } else c.drawImage(s.image, b.x + s.dx, b.y + s.dy);
      c.globalAlpha = 1;
    }
    c.strokeStyle = v.text;
    if (S.titled) for (const b of S.boxes) {
      const p = b.slide ? keyed(b.slide.keys, lt) : 1;
      c.save(); clipTo(c, b.clip); c.lineWidth = b.stroke;
      c.strokeRect(b.x + (b.slide?.dx ?? 0) * (1 - p) + b.stroke / 2, b.y + (b.slide?.dy ?? 0) * (1 - p) + b.stroke / 2, b.w - b.stroke, b.h - b.stroke);
      c.restore();
    }
    if (S.frame && lt >= S.frame.start) drawFrame(c, S.frame, lt, w, h);
    c.fillStyle = v.text;
    for (const l of S.lines) {
      if (lt < l.start) continue;
      const p = l.slide ? keyed(l.slide.keys, lt) : 1;
      c.save(); clipTo(c, l.clip, p, l);
      c.globalAlpha = level(l.alpha, lt); c.font = fontStack(FAMILY, l.weight, l.size);
      putText(c, l.value, l.x + (l.slide?.dx ?? 0) * (1 - p), l.y + (l.slide?.dy ?? 0) * (1 - p), l.align, S.rtl);
      c.restore();
    }
    if (S.pill && S.caption && lt >= S.pill.start) drawPill(c, S, lt, env);
    for (const q of S.hairlines) if (lt >= q.start) hairlines(c, HAIRLINES[q.file], lt - q.start, w, h);
    for (const q of S.trios) {
      const end = q.clips[q.clips.length - 1];
      if (lt < q.clips[0].start) continue;
      const clip = q.clips.find((k) => lt < k.end) ?? end, over = lt >= end.end;
      c.globalAlpha = over ? 1 : level(clip.alpha, lt);
      c.save(); c.translate(q.x, q.y); c.scale(q.s, q.s); trio(c, over ? (lt - end.start) % 2.5 : clip.from + (lt - clip.start) * clip.speed); c.restore();
    }
    c.globalAlpha = 1;
    for (const q of S.ticks) {
      const clip = q.clips.find((k) => lt < k.end) ?? q.clips[q.clips.length - 1];
      if (lt < clip.start) continue;
      c.save(); c.translate(q.x, q.y); c.scale(S.rtl ? -q.s : q.s, q.s); tick(c, clip.from + (lt - clip.start) * clip.speed); c.restore();
    }
    const mark = env.images.logo, box = S.logoBox;
    if (mark && box) {
      const iw = mark.naturalWidth || mark.width || 4, ih = mark.naturalHeight || mark.height || 1, k = Math.min(box.w / iw, box.h / ih);
      c.save(); c.translate(box.x, box.y); if (S.rtl) c.scale(-1, 1); c.drawImage(mark, (-iw * k) / 2, (-ih * k) / 2, iw * k, ih * k); c.restore();
    }
    if (S.legal) {
      const q = S.legal; c.save(); c.globalAlpha = note; c.fillStyle = v.text; c.font = fontStack(FAMILY, 500, q.size); c.shadowColor = 'rgba(8,20,32,.5)'; c.shadowBlur = 8;
      q.rows.forEach((s, i) => putText(c, s, w / 2, q.y + i * q.size * q.lead, 'center', S.rtl));
      c.restore();
    }
    c.restore();
  }

  function drawFrame(c, f, lt, w, h) {
    c.save();
    if (f.wipe) {
      const a = (f.wipe.angle * Math.PI) / 180, dx = Math.sin(a), dy = -Math.cos(a), far = w * 2 + h * 2;
      const spans = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => x * dx + y * dy), lo = Math.min(...spans), hi = Math.max(...spans);
      const at = lo + ((hi - lo) * keyed(f.wipe.keys, lt)) / 100;
      c.beginPath(); c.moveTo(dx * at - dy * far, dy * at + dx * far); c.lineTo(dx * at + dy * far, dy * at - dx * far);
      c.lineTo(dx * (at + far) + dy * far, dy * (at + far) - dx * far); c.lineTo(dx * (at + far) - dy * far, dy * (at + far) + dx * far); c.closePath(); c.clip();
    }
    c.lineWidth = f.stroke; c.strokeRect(f.x, f.y, f.w, f.h); c.restore();
  }

  function drawPill(c, S, lt, env) {
    const p = S.pill, cx = p.x + p.w / 2, k = p.w / 840.3;
    c.save();
    if (p.grow) { const g = keyed(p.grow, lt) / 100, gy = p.y + p.h / 2 - 140 * k; c.translate(cx, gy); c.scale(g, g); c.translate(-cx, -gy); }
    const x0 = cx + (level(p.open.left, lt) - 0.5) * 1920 * k, x1 = cx + (0.5 - level(p.open.right, lt)) * 1920 * k;
    c.beginPath(); c.rect(x0, 0, Math.max(0, x1 - x0), env.h); c.clip();
    c.lineWidth = p.stroke; c.beginPath(); c.roundRect(p.x - p.stroke / 2, p.y - p.stroke / 2, p.w + p.stroke, p.h + p.stroke, p.h);
    if (p.shade) { const ink = c.fillStyle; c.fillStyle = `rgba(8,18,30,${p.shade})`; c.fill(); c.fillStyle = ink; }
    c.stroke();
    c.font = fontStack(FAMILY, 400, S.caption.size);
    putText(c, S.caption.value, S.caption.x, S.caption.y, 'center', S.rtl);
    c.restore();
  }

  function draw(ctx, t, env) {
    const { w, h } = env, { sections, warm, cool } = env.film;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    let n = sections.length - 1; while (n > 0 && sections[n].start > t) n--;
    const S = sections[n], cut = n && S.cuts.find((k) => t >= k.start - 1e-6 && t < k.end);
    if (!cut) { ctx.save(); drawSection(ctx, S, t - S.start, env); ctx.restore(); } else {
      const P = sections[n - 1];
      ctx.save(); drawSection(ctx, P, t - P.start, env); ctx.restore();
      const shapes = MATTES[cut.file](cut.from + (t - cut.start) * cut.speed, w, h, cut.turn);
      if (shapes.length === 1) { ctx.save(); ctx.clip(shapes[0].path); drawSection(ctx, S, t - S.start, env); ctx.restore(); } else {
        if (!scratch || scratch.width !== w || scratch.height !== h) scratch = canvas(w, h);
        const g = scratch.getContext('2d'); g.save(); g.fillStyle = '#000'; g.fillRect(0, 0, w, h); drawSection(g, S, t - S.start, env); g.restore();
        for (const { path, share } of shapes) { ctx.save(); if (path) ctx.clip(path); ctx.globalAlpha = share; ctx.drawImage(scratch, 0, 0); ctx.restore(); }
      }
    }
    if (S.fadeOut) { const a = level(S.fadeOut, t); if (a < 1) { ctx.fillStyle = `rgba(0,0,0,${1 - a})`; ctx.fillRect(0, 0, w, h); } }
    if (t >= film.flash.start && t < film.flash.end) { ctx.globalAlpha = level(film.flash.alpha, t); ctx.fillStyle = film.flash.color; ctx.fillRect(0, 0, w, h); }
    const q = film.leaks.find((k) => t < k.end) ?? film.leaks[film.leaks.length - 1];
    ctx.globalAlpha = level(q.alpha, t); ctx.globalCompositeOperation = 'screen'; ctx.imageSmoothingEnabled = true;
    ctx.drawImage(leak(q.from + t - q.start, warm, cool), 0, 0, w, h);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }

  return { prepare, draw, check: (env) => env.film.issues };
}
