// node render.mjs <products|scenes>/<name> <out.png> [--size WxH] [--spp N] [--from N] [--seconds N] [--exposure X] [--denoise K] [--edge K]
// The image is saved every minute, and rendering stops at the time limit. --from picks up at a later sample, for averaging runs.
// Needs ffmpeg and Chrome (the CHROME env var overrides its location).
import {spawn} from "node:child_process";
import {readFile, mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, dirname} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [name, out, ...rest] = process.argv.slice(2);
const opt = (k, d) => { const i = rest.indexOf("--" + k); return i < 0 ? d : rest[i + 1]; };
const product = name.startsWith("products/");
const [w, h] = opt("size", product ? "1200x1200" : "1920x1080").split("x").map(Number);
const read = f => readFile(join(here, f), "utf8");
const src = await read(name + ".glsl");
const setting = (k, d) => +opt(k, src.match(new RegExp(`//\\s*${k}\\s+([\\d.]+)`))?.[1] ?? d);
const spp = setting("spp", 500);
const scene = product ? await read("studio.glsl") + src : "#define CLAMP 20.\n" + await read("sky.glsl") + src.replace("//CITY", await read("city.glsl"));
const code = (await read("core.glsl")).replace("//SCENE", () => scene);

const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = await mkdtemp(join(tmpdir(), "tracer-"));
const chrome = spawn(process.env.CHROME || (process.platform === "darwin" ? mac : "google-chrome"),
  ["--headless=new", "--remote-debugging-port=0", "--user-data-dir=" + profile, "--no-first-run", "--enable-gpu", "about:blank"], {stdio: ["ignore", "ignore", "pipe"]});
try {
  let log = "";
  const url = await new Promise(r => chrome.stderr.on("data", d => { const m = (log += d).match(/ws:\/\/\S+/); if (m) r(m[0]); }));
  const ws = new WebSocket(url), pending = new Map(); let id = 0;
  await new Promise(r => ws.onopen = r);
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending.get(d.id)(d); pending.delete(d.id); } };
  const call = (method, params, sessionId) => new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(method + " got no answer in 60s")), 60000);
    pending.set(++id, d => { clearTimeout(timer); done(d); });
    ws.send(JSON.stringify({id, method, params, sessionId}));
  });
  const {result: {targetId}} = await call("Target.createTarget", {url: pathToFileURL(join(here, "tracer.html")).href});
  const {result: {sessionId}} = await call("Target.attachToTarget", {targetId, flatten: true});
  const run = async e => { const {result: r} = await call("Runtime.evaluate", {expression: e}, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  while (!await run("document.readyState=='complete'&&!!window.start")) await new Promise(r => setTimeout(r, 50));
  const t0 = Date.now(), took = () => ((Date.now() - t0) / 1e3).toFixed(1) + "s";
  await run(`start(${JSON.stringify(code)},${w},${h})`);
  const from = +opt("from", 0), limit = +opt("seconds", 600) * 1e3;
  await run(`S.n=S.from=${from}`);
  const look = JSON.stringify({exposure: setting("exposure", 1), film: product ? 0 : 1, passes: +opt("passes", 3), k: setting("denoise", 1), edge: setting("edge", 1)});
  const save = async () => {
    const raw = Buffer.from(await run(`finish(${look})`), "base64");
    const ff = spawn("ffmpeg", ["-y", "-v", "fatal", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${w}x${h}`, "-i", "-", "-frames:v", "1", out], {stdio: ["pipe", "inherit", "inherit"]});
    ff.stdin.end(raw);
    await new Promise(r => ff.on("close", r));
  };
  let n = from, saved = Date.now();
  while (n < from + spp && Date.now() - t0 < limit) {
    n = await run(`step(400,${from + spp})`);
    if (Date.now() - saved > 60000) { await save(); saved = Date.now(); console.log(name, n - from, "spp so far", took()); }
    await new Promise(r => setTimeout(r, 20));
  }
  await save();
  console.log(name, n - from, "spp", took());
  ws.close();
} finally {
  chrome.kill("SIGKILL");
  if (chrome.exitCode === null && chrome.signalCode === null) await new Promise(r => chrome.on("exit", r));
  await rm(profile, {recursive: true, force: true, maxRetries: 5}).catch(() => {});
}
