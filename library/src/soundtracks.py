"""python soundtracks.py <out_dir>: renders calm.m4a and drive.m4a. Needs numpy and ffmpeg.
Notes, delays and reverb wrap around the end of the buffer, so both tracks loop without a seam."""
import re, subprocess, sys
import numpy as np

SR = 48000
TAU = 2 * np.pi
rng = np.random.default_rng(7)
hz = lambda m: 440 * 2 ** ((m - 69) / 12)


class Track:
    def __init__(self, bpm, bars):
        self.beat = 60 / bpm
        self.n = round(bars * 4 * self.beat * SR)
        self.freq = np.fft.rfftfreq(self.n, 1 / SR)

    def bus(self):
        return np.zeros((2, self.n))

    def add(self, bus, sound, beat, gain=1.0, pan=0.0):
        """Place a mono or stereo sound at a beat with constant-power panning."""
        s = np.atleast_2d(sound)
        i = (int(beat * self.beat * SR) + np.arange(s.shape[1])) % self.n
        a = (pan + 1) * np.pi / 4
        for c, g in enumerate((np.cos(a), np.sin(a))):
            np.add.at(bus[c], i, s[min(c, len(s) - 1)] * gain * g * 1.414)

    def eq(self, bus, low=0, high=0, order=2):
        g = np.ones_like(self.freq)
        if low:
            g = g / np.sqrt(1 + (low / np.maximum(self.freq, 1)) ** (2 * order))
        if high:
            g = g / np.sqrt(1 + (self.freq / high) ** (2 * order))
        return np.fft.irfft(np.fft.rfft(bus) * g, self.n)

    def air(self, bus, start, db):
        """High shelf that reaches full gain two octaves above start."""
        x = np.clip(np.log2(np.maximum(self.freq, 1) / start) / 2, 0, 1)
        return np.fft.irfft(np.fft.rfft(bus) * 10 ** (db * x / 20), self.n)

    def reverb(self, bus, seconds, damp, predelay=.02):
        t = np.arange(int(seconds * 1.5 * SR)) / SR
        out = np.zeros((2, self.n))
        for lo, hi, scale in ((200, 900, 1), (900, 3200, .75), (3200, damp, .4)):
            ir = np.zeros((2, self.n))
            p = int(predelay * SR)
            ir[:, p:p + len(t)] = rng.normal(size=(2, len(t))) * np.exp(-6.9 * t / (seconds * scale)) * np.minimum(t / .012, 1)
            ir = self.eq(ir, lo, hi)
            ir /= np.sqrt((ir ** 2).sum())
            out += np.fft.irfft(np.fft.rfft(bus) * np.fft.rfft(ir), self.n) * scale
        return out

    def echo(self, bus, beats, feedback=.45, taps=6):
        out, d = np.zeros_like(bus), int(beats * self.beat * SR)
        for k in range(1, taps + 1):
            out += np.roll(bus[::-1] if k % 2 else bus, k * d, 1) * feedback ** k
        return self.eq(out, 300, 3500)

    def duck(self, depth, release, beats):
        """Gain curve that dips on each listed beat."""
        g = np.ones(self.n)
        t = np.arange(int(release * SR)) / SR
        dip = 1 - depth * (1 - t / release) ** 2 * np.minimum(t / .006, 1)
        for b in beats:
            i = (int(b * self.beat * SR) + np.arange(len(t))) % self.n
            g[i] = np.minimum(g[i], dip)
        return g


def piano(m, dur, vel=.7, felt=1.0):
    t = np.arange(int((dur + 1.6) * SR)) / SR
    f, out = hz(m), np.zeros((2, len(t)))
    for n in range(1, 15):
        fn = n * f * np.sqrt(1 + .00035 * n * n)
        if fn > 9000:
            break
        a = n ** -(1.15 + .75 * felt - .5 * vel) * (1 - .35 * (n % 7 == 0))
        life = (4.2 * (220 / f) ** .45) / (1 + .42 * (n - 1))
        for c in (0, 1):
            d = 1 + (c - .5) * .0009 * rng.uniform(.6, 1.4)
            out[c] += a * np.sin(TAU * fn * d * t + rng.uniform(0, .6)) * (.7 * np.exp(-t / life) + .3 * np.exp(-t / (life * .22)))
    knock = rng.normal(size=len(t)) * np.exp(-t / .012)
    knock = np.convolve(knock, np.hanning(70) / 35, "same") * .25
    env = np.minimum(t / (.003 + .004 * felt), 1) * np.where(t > dur, np.exp(-(t - dur) / .28), 1)
    return (out + knock) * env * vel


def pad(notes, dur, bright=1.0, attack=1.2, release=1.8):
    t = np.arange(int((dur + release) * SR)) / SR
    out = np.zeros((2, len(t)))
    for m in notes:
        for v in range(5):
            f = hz(m) * 2 ** ((v - 2) * 5.5 / 1200)
            ph = TAU * f * t + .5 * np.sin(TAU * (.13 + .04 * v) * t + rng.uniform(0, TAU))
            s = np.zeros_like(t)
            for n in range(1, 13):
                if n * f > 6000:
                    break
                sweep = np.exp(-n * (.42 - .10 * np.sin(TAU * t / (dur * 2))) / bright)
                s += np.sin(n * ph + rng.uniform(0, TAU)) * sweep
            p = (v / 4) * .8 + .1
            out[0] += s * np.sqrt(1 - p)
            out[1] += s * np.sqrt(p)
    env = np.sin(np.clip(t / attack, 0, 1) * np.pi / 2) ** 2 * np.cos(np.clip((t - dur) / release, 0, 1) * np.pi / 2) ** 2
    return out * env / np.sqrt(len(notes) * 5)


def bass(m, dur, growl=.3):
    t = np.arange(int((dur + .12) * SR)) / SR
    f = hz(m)
    s = np.sin(TAU * f * t) + sum(growl * np.sin(TAU * n * f * t) / n ** .8 * np.exp(-t * (3 + 2.2 * n)) for n in range(2, 12))
    return np.tanh(s * .9) * np.minimum(t / .006, 1) * np.where(t > dur, np.exp(-(t - dur) / .03), 1)


def string(m, dur=.6, bright=.5):
    """Plucked string: a noise burst in a damped feedback comb."""
    f, n = hz(m), int(dur * SR)
    p = SR / f - .5
    k = int(p)
    a = (1 - (p - k)) / (1 + (p - k))
    exc = np.convolve(rng.uniform(-1, 1, k + 2), np.ones(max(1, int(6 - 5 * bright))) / max(1, int(6 - 5 * bright)), "same")
    exc -= exc.mean()
    out = np.zeros(n)
    ring, x1, y1, last = list(exc[:k]), 0., 0., 0.
    loss = .5 ** (1 / (f * dur * .22))
    for i in range(n):
        x = ring[i % k]
        out[i] = x
        lp = loss * .5 * (x + last)
        last = x
        y1 = a * lp + x1 - a * y1
        x1 = lp
        ring[i % k] = y1
    t = np.arange(n) / SR
    return out * np.exp(-t / (dur * .5)) * np.minimum((dur - t) / .02, 1)


def kick(punch=1.0):
    t = np.arange(int(.38 * SR)) / SR
    ph = TAU * (47 * t + 95 * .028 * (1 - np.exp(-t / .028)))
    s = np.sin(ph) * np.exp(-t / .13) + punch * .16 * rng.normal(size=len(t)) * np.exp(-t / .0025)
    return np.tanh(s * 1.4) * np.minimum((.38 - t) / .05, 1) * np.minimum(t / .001, 1)


def noise_hit(dur, lo, hi, attack=.001):
    n = int(dur * 5 * SR)
    t = np.arange(n) / SR
    f = np.fft.rfftfreq(n, 1 / SR)
    x = np.fft.irfft(np.fft.rfft(rng.normal(size=n)) / np.sqrt((1 + (lo / np.maximum(f, 1)) ** 6) * (1 + (f / hi) ** 6)), n)
    return x / x.std() * np.minimum(t / attack, 1) * np.exp(-t / dur)


def clap():
    s = np.zeros(int(.5 * SR))
    for d, g in ((0, .6), (.011, .7), (.023, 1)):
        h = noise_hit(.012 if d < .02 else .075, 900, 6500)[:len(s) - int(d * SR)]
        s[int(d * SR):int(d * SR) + len(h)] += h * g
    return s


def calm():
    k = Track(84, 16)
    keys, pads, low, perc, bell = (k.bus() for _ in range(5))
    chords = [(38, [57, 61, 64, 66]), (35, [57, 61, 62, 66]), (43, [59, 62, 66, 69]), (45, [57, 59, 62, 64])] * 4
    chords[14] = (40, [55, 59, 62, 66])
    order = [0, 2, 1, 3, 2, 1, 3, 2]
    tune = {17: 78, 19: 76, 20: 73, 23.5: 74, 25: 74, 27.5: 71, 28.5: 76, 33: 78, 34.5: 81, 36: 76, 39: 73, 41: 74, 43.5: 78, 44.5: 76,
            49: 78, 51: 76, 52: 73, 55: 69, 57: 71, 59: 74, 60: 71}
    for b, (root, ch) in enumerate(chords):
        full = 4 <= b < 14
        k.add(pads, pad([c - 12 for c in ch[:2]] + ch, 4 * k.beat, .85 + .25 * full), b * 4 - .3, .11)
        for s in range(8):
            v = (.62 if s % 4 == 0 else .42) + rng.uniform(-.05, .05)
            k.add(keys, piano(ch[order[s]] + (12 if s in (3, 6) else 0), .9, v), b * 4 + s / 2 + rng.uniform(-.012, .016), .17, (s % 4 - 1.5) * .22)
        k.add(keys, piano(root, 3.4, .55), b * 4, .19, -.1)
        k.add(low, bass(root if root > 37 else root + 12, 2.5 * k.beat, .12), b * 4, .16)
        k.add(low, bass(root if root > 37 else root + 12, 1.1 * k.beat, .12), b * 4 + 2.75, .12)
        if full:
            for q in (0, 2.5):
                k.add(perc, kick(.2), b * 4 + q, .20)
            for q in (1, 3):
                k.add(perc, noise_hit(.045, 700, 3800, .003), b * 4 + q, .022, .15)
            for s in range(8):
                k.add(perc, noise_hit(.028, 5000, 11000, .009), b * 4 + s / 2 + .02 * (s % 2), .010 + .006 * (s % 2), -.3)
    for beat, m in tune.items():
        k.add(bell, piano(m, 1.6, .62, .7), beat, .20, .12)
    wet = k.reverb(k.eq(keys, 180) * .5 + pads * .5 + bell * .9 + perc * .15, 2.6, 7000)
    music = k.eq(keys, 70, 9000) + k.eq(pads, 150, 6000) + bell + k.echo(bell, .75) * .5 + wet * .36
    return k, k.air(music, 700, 8) + k.eq(low, 32, 900) * .8 + k.eq(perc, 38) * 1.5


def drive():
    k = Track(128, 24)
    keys, pads, low, drum, hats, pluck, lead = (k.bus() for _ in range(7))
    chords = [(42, [57, 61, 64, 66]), (38, [57, 61, 62, 66]), (45, [57, 61, 64, 69]), (40, [56, 59, 64, 66])]
    riff = [0, 2, 1, 3, 2, 1, 3, 1, 0, 2, 3, 1, 2, 3, 1, 2]
    strings = {m: [string(m, .55, b) for b in (.35, .8)] for m in {c + 12 for _, ch in chords for c in ch}}
    hook = [(0, 76), (.75, 73), (1.5, 76), (2.5, 78), (4, 76), (4.75, 73), (5.5, 69), (8, 76), (8.75, 73), (9.5, 76), (10.5, 81), (12, 80), (13.5, 76), (14.5, 71)]
    kicks = []
    for b in range(24):
        root, ch = chords[b % 4]
        at, lift, rest = b * 4, 8 <= b < 16, 16 <= b < 20
        k.add(pads, pad([ch[0] - 12] + ch, 4 * k.beat, 1.5 if lift else 1.0, .25, .5), at, .13)
        for q in ((0, 1.5, 3) if lift else (0, 2.5)):
            for c in ch:
                k.add(keys, piano(c, .55, .72, .3), at + q + rng.uniform(0, .01), .085, (c % 5 - 2) * .15)
        for s in range(16):
            v = (1 if s % 4 == 0 else .62) * rng.uniform(.88, 1.08)
            k.add(pluck, strings[ch[riff[s]] + 12][s % 4 == 0], at + s / 4, .20 * v * (.7 if rest else 1), .45 * (-1) ** s)
        if not rest:
            for s in range(8):
                k.add(low, bass(root - (12 if root > 43 else 0) + (12 if s == 7 else 0), .40 * k.beat, .42), at + s / 2, .23)
        else:
            k.add(low, bass(root, 3.6 * k.beat, .2), at, .17)
        for q in range(4):
            if not rest and not (b == 23 and q == 3):
                kicks.append(at + q)
                k.add(drum, kick(), at + q, .46)
            if q % 2 and not rest:
                k.add(drum, clap(), at + q, .060)
            if b >= 4 and not rest:
                k.add(hats, noise_hit(.045, 6500, 13000), at + q + .5, .036, .2)
        if b >= 2:
            for s in range(16):
                k.add(hats, noise_hit(.018, 7000, 14000, .005), at + s / 4, (.013 if s % 2 else .008) * rng.uniform(.8, 1.2), -.35)
    for start in (32, 48):
        for q, m in hook:
            for c, d in ((m, .11), (m - 12, .06)):
                k.add(lead, piano(c, .7, .8, .1), start + q, d * .95, .05)
    n = int(8 * k.beat * SR)
    f = np.linspace(0, 1, n)
    k.add(hats, k_filter(rng.normal(size=(2, n)), 2500, 9000) * f ** 3 * np.minimum((1 - f) * 40, 1), 72, .045)
    for b in (0, 32, 80):
        k.add(hats, noise_hit(.75, 3500, 10000), b, .030)
    g = k.duck(.62, .30, kicks)
    wet = k.reverb(keys * .6 + pads * .4 + pluck * .45 + lead * .9 + k.eq(drum, 500) * .5 + hats * .15, 1.7, 8000)
    music = k.eq(keys, 160) + k.eq(pads, 190, 6500) + k.eq(pluck, 230, 8000) + lead + k.echo(lead, .75) * .45 + k.echo(pluck, .75, .35) * .3 + wet * .30
    return k, level(k.air(music, 700, 7) * (.45 + .55 * g) * 1.15 + k.air(k.eq(low, 36, 2600), 200, 6) * g * .68 + k.eq(drum, 32) * .72 + hats * 1.7, .6)


def k_filter(x, lo, hi):
    f = np.fft.rfftfreq(x.shape[1], 1 / SR)
    return np.fft.irfft(np.fft.rfft(x) / np.sqrt((1 + (lo / np.maximum(f, 1)) ** 4) * (1 + (f / hi) ** 4)), x.shape[1])


def limit(x, ceiling):
    """Look-ahead limiter that also wraps around the loop."""
    w = int(.004 * SR)
    need = np.minimum(1, ceiling / np.maximum(np.abs(x).max(0), 1e-9))
    for s in (1, 2, 4, 8, 16, 32, 64, 128, w - 255 if w > 255 else 1):
        need = np.minimum(need, np.minimum(np.roll(need, s), np.roll(need, -s)))
    h = np.zeros(x.shape[1])
    win = np.hanning(2 * w + 1)
    h[:w + 1], h[-w:] = win[w:], win[:w]
    return x * np.fft.irfft(np.fft.rfft(need) * np.fft.rfft(h / h.sum()), x.shape[1])


def level(x, amount, seconds=3):
    """Slow gain ride towards the average loudness, wrapping around the loop."""
    n = x.shape[1]
    t = np.minimum(np.arange(n), n - np.arange(n)) / SR
    h = np.exp(-.5 * (t / (seconds / 2)) ** 2)
    power = np.maximum(np.fft.irfft(np.fft.rfft((x ** 2).mean(0)) * np.fft.rfft(h / h.sum()), n), 1e-9)
    return x * (power.mean() / power) ** (amount / 2)


def encode(x, path):
    raw = ["-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-"]
    lufs = lambda y: float(re.findall(r"I:\s+(-?[\d.]+) LUFS", subprocess.run(["ffmpeg", "-hide_banner", *raw, "-af", "ebur128", "-f", "null", "-"],
                           input=y.T.astype("<f4").tobytes(), capture_output=True).stderr.decode())[-1])
    gain = 1.0
    for _ in range(4):
        y = limit(x * gain, 10 ** (-2 / 20))
        gain *= 10 ** ((-16 - lufs(y)) / 20)
    y = limit(x * gain, 10 ** (-2 / 20))
    y[:, :96] *= np.linspace(0, 1, 96)
    y[:, -288:] *= np.linspace(1, 0, 288)
    subprocess.run(["ffmpeg", "-y", "-v", "error", *raw, "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", path], input=y.T.astype("<f4").tobytes(), check=True)
    print(path.split("/")[-1], f"{y.shape[1] / SR:.3f}s", lufs(y), "LUFS")


if __name__ == "__main__":
    for make in (calm, drive):
        k, mix = make()
        encode(mix / np.abs(mix).max(), f"{sys.argv[1]}/{make.__name__}.m4a")
