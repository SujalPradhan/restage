import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const read = (file) => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return v && typeof v.token === 'string' ? v : null; } catch { return null; } };

// Asks the server on `port` who it is. Resolves to its token, '' for something else, or undefined when it does not answer in time.
const ask = (port) => new Promise((ok) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/health', agent: false, timeout: 3000 }, (res) => { res.resume(); ok(res.headers['x-restage-instance'] ?? ''); });
  req.on('timeout', () => { ok(undefined); req.destroy(); }).on('error', () => ok(''));
});

// Lets one server at a time use a data folder. A lock left by a server that is gone is replaced.
export class DataLock {
  constructor(dir) { this.file = path.join(dir, 'server.lock'); this.token = randomBytes(16).toString('hex'); }

  // `port` is the port this server already holds, so a lock that names it is left over.
  async held(lock, port) {
    if (lock.port === port || !alive(lock.pid)) return false;
    const who = await ask(lock.port);
    return who === undefined || who === lock.token;
  }

  async take(port) {
    const mine = JSON.stringify({ pid: process.pid, port, token: this.token });
    for (let unreadable = 0; ;) {
      try { fs.writeFileSync(this.file, mine, { flag: 'wx' }); return; } catch (e) { if (e.code !== 'EEXIST') throw e; }
      const lock = read(this.file);
      // A lock is empty for an instant while another server writes it.
      if (!lock && ++unreadable < 10) { await pause(50); continue; }
      if (lock && await this.held(lock, port)) throw Object.assign(new Error(`Another Restage server on port ${lock.port} is using this data folder. Stop it, or set RESTAGE_DATA to another folder.`), { code: 'DATA_IN_USE' });
      this.discard(lock);
    }
  }
  // Moves the old lock away first, so a lock that another server took in the meantime can be put back.
  discard(lock) {
    const aside = `${this.file}.${this.token}`;
    try { fs.renameSync(this.file, aside); } catch { return; }
    const moved = read(aside);
    if (moved && moved.token !== lock?.token) try { fs.writeFileSync(this.file, JSON.stringify(moved), { flag: 'wx' }); } catch {}
    fs.rmSync(aside, { force: true });
  }
  release() { if (read(this.file)?.token === this.token) fs.rmSync(this.file, { force: true }); }
}
