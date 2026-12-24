import { Mp4Writer } from './mp4.js';

const RATE = 48000, CHANNELS = 2, AUDIO_BITRATE = 192000, QUEUE = 4, STALL = 30000;

const fail = (code, message, cause) => Object.assign(new Error(message, { cause }), { code });
const stopIf = (signal) => { if (signal?.aborted) throw signal.reason ?? new DOMException('Export cancelled', 'AbortError'); };

export function canExport() {
  if (globalThis.isSecureContext === false) return { ok: false, reason: 'Video export needs a secure page. Open the app over https or on localhost.' };
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return { ok: false, reason: 'This browser cannot make video files. Use a current version of Chrome, Edge or Safari.' };
  return { ok: true, reason: '' };
}

function timing(fps) {
  const film = Math.round(fps * 1.001);
  if (Math.abs(fps - film / 1.001) < 0.002 && Math.abs(fps - Math.round(fps)) > 0.001) return { timescale: film * 1000, delta: 1001 };
  return { timescale: Math.round(fps * 1000), delta: 1000 };
}

async function videoConfigs(width, height, fps) {
  const load = Math.ceil(width / 16) * Math.ceil(height / 16) * fps;
  const level = load <= 245760 ? '28' : load <= 522240 ? '2a' : '33';
  const bitrate = Math.round(Math.min(40e6, Math.max(4e6, width * height * fps * 0.17)));
  const found = [];
  for (const hardwareAcceleration of ['no-preference', 'prefer-software']) {
    for (const profile of ['6400', '4d00', '42e0']) {
      const config = { codec: `avc1.${profile}${level}`, width, height, framerate: fps, bitrate, bitrateMode: 'variable', latencyMode: 'quality', hardwareAcceleration, avc: { format: 'avc' } };
      if ((await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported) found.push(config);
    }
  }
  if (!found.length) throw fail('UNSUPPORTED', `This browser cannot encode H.264 video at ${width}x${height}. Use a current version of Chrome, Edge or Safari.`);
  return found;
}

// Resolves when the encoder has taken work off its queue. Timers only guard against an encoder that stops responding.
function room(encoder, signal, broken) {
  return new Promise((ok, no) => {
    const end = (fn, v) => { clearTimeout(timer); encoder.removeEventListener('dequeue', go); signal?.removeEventListener('abort', stop); fn(v); };
    const go = () => end(ok), stop = () => end(no, signal.reason);
    const timer = setTimeout(() => end(no, fail('ENCODER', 'The video encoder stopped responding')), STALL);
    encoder.addEventListener('dequeue', go); signal?.addEventListener('abort', stop);
    broken.then((e) => end(no, e));
    if (signal?.aborted) stop();
  });
}

const breathe = () => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });

async function encodeAudio(config, channels, signal) {
  const samples = [];
  let description, error;
  const encoder = new AudioEncoder({
    output(chunk, meta) {
      const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
      const d = meta?.decoderConfig?.description;
      if (d && !description) description = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d).slice();
      samples.push({ data, duration: config.codec === 'opus' ? Math.round((chunk.duration ?? 20000) * RATE / 1e6) : 1024 });
    },
    error(e) { error = e; },
  });
  try {
    encoder.configure(config);
    const total = channels[0].length;
    for (let at = 0; at < total; at += RATE) {
      stopIf(signal);
      if (error) throw error;
      const n = Math.min(RATE, total - at), data = new Float32Array(n * CHANNELS);
      channels.forEach((c, i) => data.set(c.subarray(at, at + n), i * n));
      const block = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: CHANNELS, timestamp: Math.round(at * 1e6 / RATE), data });
      encoder.encode(block); block.close();
    }
    await encoder.flush();
    if (error) throw error;
  } catch (e) {
    stopIf(signal);
    throw fail('AUDIO', 'The soundtrack could not be encoded', error ?? e);
  } finally { if (encoder.state !== 'closed') encoder.close(); }
  return { samples, description };
}

// Encoders add silence before the first sample. The amount differs by platform, so it is measured with a short pulse.
let delay;
function aacDelay(config) {
  return delay ??= (async () => {
    const at = 6000, pulse = Float32Array.from({ length: 96 }, (_, i) => Math.sin(i * i * 0.012) * Math.sin(Math.PI * i / 96) * 0.8);
    const input = new Float32Array(16384); input.set(pulse, at);
    const { samples, description } = await encodeAudio(config, [input, input]);
    const heard = new Float32Array(samples.length * 1024 + 8192);
    let n = 0;
    const decoder = new AudioDecoder({ output(a) { const f = new Float32Array(a.numberOfFrames); a.copyTo(f, { planeIndex: 0, format: 'f32-planar' }); heard.set(f, n); n += f.length; a.close(); }, error() {} });
    decoder.configure({ codec: config.codec, sampleRate: RATE, numberOfChannels: CHANNELS, description });
    samples.forEach((s, i) => decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(i * 1024e6 / RATE), data: s.data })));
    await decoder.flush(); decoder.close();
    let best = 0, found = 1024;
    for (let d = 0; d < 6000; d++) {
      let sum = 0;
      for (let i = 0; i < pulse.length; i++) sum += pulse[i] * heard[at + d + i];
      if (sum > best) { best = sum; found = d; }
    }
    return found;
  })().catch(() => 1024);
}

async function soundtrack(url, seconds, signal) {
  if (typeof AudioEncoder === 'undefined') throw fail('UNSUPPORTED', 'This browser cannot add sound to a video. Remove the soundtrack, or use a current version of Chrome or Edge.');
  let config;
  for (const codec of ['mp4a.40.2', 'opus']) {
    const c = { codec, sampleRate: RATE, numberOfChannels: CHANNELS, bitrate: AUDIO_BITRATE };
    if ((await AudioEncoder.isConfigSupported(c).catch(() => null))?.supported) { config = c; break; }
  }
  if (!config) throw fail('UNSUPPORTED', 'This browser cannot encode AAC or Opus sound.');
  let file;
  try {
    const r = await fetch(url, { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    file = await r.arrayBuffer();
  } catch (e) { stopIf(signal); throw fail('AUDIO', 'The soundtrack could not be loaded', e); }
  const length = Math.ceil(seconds * RATE), tail = 4096;
  const ctx = new OfflineAudioContext(CHANNELS, length + tail, RATE);
  let source;
  try { source = await ctx.decodeAudioData(file); } catch (e) { throw fail('AUDIO', 'The soundtrack is not an audio file this browser can read', e); }
  if (!source.length) throw fail('AUDIO', 'The soundtrack is empty');
  stopIf(signal);
  const node = new AudioBufferSourceNode(ctx, { buffer: source, loop: source.duration < seconds });
  const gain = new GainNode(ctx), fade = Math.min(1.5, seconds / 4);
  gain.gain.setValueAtTime(1, Math.max(0, seconds - fade));
  gain.gain.linearRampToValueAtTime(0, seconds);
  node.connect(gain).connect(ctx.destination); node.start();
  const mix = await ctx.startRendering();
  const { samples, description } = await encodeAudio(config, [mix.getChannelData(0), mix.getChannelData(1)], signal);
  const opus = config.codec === 'opus';
  const skip = opus ? (description?.length >= 12 ? description[10] | description[11] << 8 : 312) : await aacDelay(config);
  return { codec: opus ? 'opus' : 'aac', sampleRate: RATE, channels: CHANNELS, bitrate: AUDIO_BITRATE, description: description ?? new Uint8Array([0x11, 0x90]), skip, samples };
}

async function encodeVideo(template, config, { frames, audio, onProgress, signal, time }) {
  const { width, height } = config, source = template.canvas;
  const writer = new Mp4Writer({ width, height, ...time, groupFrames: Math.max(1, Math.round(config.framerate / 2)) });
  if (audio) writer.setAudio(audio);
  // Drawing over black gives transparent areas a defined colour.
  const flat = new OffscreenCanvas(width, height), ctx = flat.getContext('2d', { alpha: false });
  const stamp = (i) => Math.round(i * time.delta * 1e6 / time.timescale);
  let meta, done = 0, error, broke;
  const broken = new Promise((ok) => { broke = ok; });
  const encoder = new VideoEncoder({
    output(chunk, m) {
      if (m?.decoderConfig?.description) meta ??= m.decoderConfig;
      const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
      writer.addVideo(data, Math.round(chunk.timestamp * time.timescale / 1e6 / time.delta), chunk.type === 'key');
      done++;
    },
    error(e) { error = fail('ENCODER', 'The video encoder failed', e); broke(error); },
  });
  try {
    encoder.configure(config);
    const keyEvery = Math.round(config.framerate * 2);
    let shown = 0;
    for (let i = 0; i < frames; i++) {
      stopIf(signal);
      if (error) throw error;
      await template.ready?.(i * time.delta / time.timescale);
      template.seek(i * time.delta / time.timescale);
      if (source.width !== width || source.height !== height) throw fail('CHANGED', 'The format changed during export. Try again.');
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, width, height);
      ctx.drawImage(source, 0, 0);
      const frame = new VideoFrame(flat, { timestamp: stamp(i), duration: stamp(i + 1) - stamp(i) });
      encoder.encode(frame, { keyFrame: i % keyEvery === 0 }); frame.close();
      while (encoder.encodeQueueSize >= QUEUE) await room(encoder, signal, broken);
      if (done > shown) { shown = done; onProgress?.(0.02 + 0.97 * done / frames); await breathe(); }
    }
    await Promise.race([encoder.flush(), broken.then((e) => { throw e; }), new Promise((_, no) => signal?.addEventListener('abort', () => no(signal.reason), { once: true }))]);
    stopIf(signal);
    if (error) throw error;
    if (done !== frames || !meta) throw fail('ENCODER', `The encoder returned ${done} of ${frames} frames`);
    const d = meta.description;
    const description = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d);
    return writer.finish({ description, colorSpace: meta.colorSpace });
  } finally { if (encoder.state !== 'closed') encoder.close(); }
}

// Renders `template` from its first to its last frame and restores its time afterwards.
export async function exportVideo(template, { audioUrl, onProgress, signal } = {}) {
  const able = canExport();
  if (!able.ok) throw fail('UNSUPPORTED', able.reason);
  stopIf(signal);
  const started = performance.now(), back = template.time;
  const { width, height } = template.canvas, time = timing(template.fps);
  const fps = time.timescale / time.delta, frames = Math.max(1, Math.round(template.duration * fps)), seconds = frames / fps;
  onProgress?.(0);
  try {
    const configs = await videoConfigs(width, height, fps);
    const audio = audioUrl ? await soundtrack(audioUrl, seconds, signal) : null;
    let blob, last;
    for (const config of configs) {
      try { blob = await encodeVideo(template, config, { frames, audio, onProgress, signal, time }); break; } catch (e) {
        stopIf(signal);
        if (e.code === 'CHANGED' || !(e.code === 'ENCODER' || e instanceof DOMException)) throw e;
        last = e;
      }
    }
    if (!blob) throw last;
    onProgress?.(1);
    return { blob, ext: 'mp4', mime: 'video/mp4', seconds, frames, fps, width, height, audio: audio?.codec ?? null, elapsed: (performance.now() - started) / 1000 };
  } finally { template.seek(back ?? 0); }
}
