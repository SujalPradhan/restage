import { execFileSync } from 'node:child_process';

export function inspect(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file], { maxBuffer: 1 << 26 }));
  const v = j.streams.find((s) => s.codec_type === 'video'), a = j.streams.find((s) => s.codec_type === 'audio'), [n, d] = v.avg_frame_rate.split('/').map(Number);
  return { codec: v.codec_name, pixels: v.pix_fmt, width: v.width, height: v.height, frames: +v.nb_read_frames, declared: +v.nb_frames, fps: n / d, seconds: +j.format.duration, audio: a && { codec: a.codec_name, rate: +a.sample_rate, channels: a.channels, seconds: +a.duration } };
}
// One decoded frame as RGB bytes. Decodes from the start, so the frame number is exact.
export const frame = (file, n, width, height) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n}),scale=${width}:${height}:flags=area`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
export const loudness = (file) => { const b = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 1 << 28 }); let s = 0; for (let i = 0; i + 1 < b.length; i += 2) s += (b.readInt16LE(i) / 32768) ** 2; return Math.sqrt(s / (b.length / 2)); };
export const distance = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
// Of the pixels that tell picture `yes` from picture `no`, the share where `got` sides with `yes`.
export function sides(got, yes, no, level = 40) {
  let n = 0, hit = 0;
  for (let i = 0; i < got.length; i += 3) { const gap = Math.abs(yes[i] - no[i]) + Math.abs(yes[i + 1] - no[i + 1]) + Math.abs(yes[i + 2] - no[i + 2]); if (gap < level * 3) continue; n++; const d = (p) => Math.abs(got[i] - p[i]) + Math.abs(got[i + 1] - p[i + 1]) + Math.abs(got[i + 2] - p[i + 2]); if (d(yes) < d(no)) hit++; }
  return { n, share: n ? hit / n : 0 };
}
// Runs in the page: the template's current canvas as RGB at the given size.
export const canvasBytes = (page, canvasExpr, width, height) => page.evalFor(30_000, `(() => { const c = ${canvasExpr}, o = document.createElement('canvas'); o.width = ${width}; o.height = ${height}; const x = o.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.fillStyle = '#000'; x.fillRect(0, 0, ${width}, ${height}); x.drawImage(c, 0, 0, ${width}, ${height}); const d = x.getImageData(0, 0, ${width}, ${height}).data; let s = ''; for (let i = 0; i < d.length; i += 4) s += String.fromCharCode(d[i], d[i + 1], d[i + 2]); return btoa(s); })()`).then((s) => Buffer.from(s, 'base64'));
