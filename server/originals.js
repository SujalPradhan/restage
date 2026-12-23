import fs from 'node:fs';
import path from 'node:path';
import { ApiError, missing } from './errors.js';
import { sendFile } from './http.js';

// The published videos the templates were made from. They are optional and stay on this computer.
export class Originals {
  constructor(dir, catalog) { this.dir = dir; this.catalog = catalog; }

  file(id) { return path.join(this.dir, `${id}.mp4`); }
  has(id) { try { return fs.lstatSync(this.file(id)).isFile(); } catch { return false; } }
  ids() { return this.catalog.ids().filter((id) => this.has(id)); }

  async send(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw Object.assign(new ApiError(405, 'METHOD', 'Only GET works here'), { allow: 'GET, HEAD' });
    const id = this.ids().find((x) => pathname === `/originals/${x}.mp4`);
    if (!id) throw missing('Video');
    await sendFile(req, res, this.file(id), { 'cross-origin-resource-policy': 'same-origin' });
  }
}
