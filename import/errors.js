// An import problem described for the person who uploaded the file.
export class ImportError extends Error {
  constructor(message, { code = 'unreadable', hint = '' } = {}) { super(message); this.name = 'ImportError'; this.code = code; this.hint = hint; }
}
