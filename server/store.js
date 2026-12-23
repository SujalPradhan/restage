import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// One JSON file per record, held in memory and written through.
export class Store {
  // `check` tells whether a loaded record has the fields the server relies on.
  constructor(dir, prefix, check) {
    this.dir = dir; this.prefix = prefix; this.check = check; this.items = new Map();
    this.pattern = new RegExp(`^${prefix}_[0-9a-f]{16}$`);
    fs.mkdirSync(dir, { recursive: true });
  }
  load() {
    for (const name of fs.readdirSync(this.dir)) {
      const id = name.replace(/\.json$/, '');
      if (!name.endsWith('.json') || !this.pattern.test(id)) continue;
      let item; try { item = JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8')); } catch {}
      if (isObject(item) && item.id === id && typeof item.createdAt === 'string' && this.check(item)) this.items.set(id, item); else console.error(`Skipped unreadable record ${name}`);
    }
  }
  newId() { return `${this.prefix}_${randomBytes(8).toString('hex')}`; }
  get(id) { return this.pattern.test(id) ? this.items.get(id) : undefined; }
  list() { return [...this.items.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)); }
  save(item) {
    const file = path.join(this.dir, `${item.id}.json`);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(item)); fs.renameSync(`${file}.tmp`, file);
    this.items.set(item.id, item);
    return item;
  }
}
