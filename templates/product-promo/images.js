// Prepares uploaded pictures and logos: finds the visible area, sizes it, and caches the result.
const INK = '#17181c', PAPER = '#ffffff';
const facts = new WeakMap();

export function look(image) {
  if (facts.has(image)) return facts.get(image);
  const w = image.naturalWidth || 300, h = image.naturalHeight || 150, k = Math.min(1, 256 / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
  const info = { box: [0, 0, w, h], opaque: false, light: false, blank: false, sizes: new Map() };
  const c = Object.assign(document.createElement('canvas'), { width: cw, height: ch }), ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, cw, ch);
  try {
    const { data } = ctx.getImageData(0, 0, cw, ch);
    let x0 = cw, y0 = ch, x1 = -1, y1 = -1, solid = 0, sum = 0;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const n = (y * cw + x) * 4;
      if (data[n + 3] < 24) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      solid++;
      sum += 0.2126 * data[n] + 0.7152 * data[n + 1] + 0.0722 * data[n + 2];
    }
    info.blank = !solid;
    if (solid) {
      const pad = 1 / k;
      const left = Math.max(0, x0 / k - pad), top = Math.max(0, y0 / k - pad);
      info.box = [left, top, Math.min(w, (x1 + 1) / k + pad) - left, Math.min(h, (y1 + 1) / k + pad) - top];
      info.opaque = solid > cw * ch * 0.98;
      info.light = sum / solid > 190;
    }
  } catch { info.opaque = true; }
  facts.set(image, info);
  return info;
}

function render(image, key, w, h, paint) {
  const { sizes } = look(image);
  if (!sizes.has(key)) {
    if (sizes.size > 12) sizes.clear();
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.ceil(w)), height: Math.max(1, Math.ceil(h)) });
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    paint(ctx, canvas);
    sizes.set(key, { canvas, w, h });
  }
  return sizes.get(key);
}

// Cut-outs are fitted whole. Photos without transparency fill the round frame the original placeholder uses.
export function picture(image, boxW, boxH) {
  const { box: [sx, sy, sw, sh], opaque } = look(image);
  if (opaque) {
    const d = Math.min(boxW, boxH), k = Math.max(d / sw, d / sh);
    return render(image, `round${d}`, d, d, (ctx) => {
      ctx.arc(d / 2, d / 2, d / 2, 0, 2 * Math.PI);
      ctx.clip();
      ctx.drawImage(image, sx, sy, sw, sh, (d - sw * k) / 2, (d - sh * k) / 2, sw * k, sh * k);
    });
  }
  const k = Math.min(boxW / sw, boxH / sh, Math.sqrt((0.74 * boxW * boxH) / (sw * sh))), w = sw * k, h = sh * k;
  return render(image, `fit${w}x${h}`, w, h, (ctx) => ctx.drawImage(image, sx, sy, sw, sh, 0, 0, w, h));
}

// 'light' is the one-colour version over the video, 'dark' is the full logo on the closing screen.
export function logoArt(image, { area, w: maxW, h: maxH }, scale, tone) {
  const { box: [sx, sy, sw, sh], opaque, light } = look(image);
  const k = Math.min(maxW / sw, maxH / sh, Math.sqrt(area / (sw * sh))) * scale, w = sw * k, h = sh * k;
  const tint = opaque ? null : tone === 'light' ? PAPER : light ? INK : null;
  return render(image, `${tone}${w}`, w, h, (ctx, canvas) => {
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, w, h);
    if (tint) {
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  });
}
