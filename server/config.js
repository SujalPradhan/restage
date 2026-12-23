import path from 'node:path';
import { fileURLToPath } from 'node:url';

const list = (s) => (s ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
const number = (s, fallback, min, max) => { const n = Number(s); return s && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function readConfig(env = process.env) {
  return {
    port: number(env.PORT, 4173, 0, 65535),
    data: path.resolve(ROOT, env.RESTAGE_DATA || 'data'),
    originals: path.resolve(ROOT, 'originals'),
    apiKey: env.RESTAGE_API_KEY || '',
    hosts: list(env.RESTAGE_ALLOWED_HOSTS),
    chrome: env.CHROME_PATH || '',
    chromeFlags: (env.CHROME_FLAGS ?? '').split(/\s+/).filter(Boolean),
    concurrency: number(env.RESTAGE_CONCURRENCY, 2, 1, 4),
    renderTimeout: number(env.RESTAGE_RENDER_TIMEOUT, 600, 1, 7200) * 1000,
    webhookHosts: list(env.RESTAGE_WEBHOOK_HOSTS),
    webhookSecret: env.RESTAGE_WEBHOOK_SECRET || '',
  };
}
