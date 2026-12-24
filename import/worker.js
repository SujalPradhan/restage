import { ImportError } from './errors.js';
import { importProject } from './index.js';

let control;
self.onmessage = async ({ data }) => {
  if (data.type === 'abort') return control?.abort();
  control = new AbortController();
  try {
    const pkg = await importProject(data.files, { ...data.options, signal: control.signal, onStep: (step) => self.postMessage({ type: 'step', step }) });
    self.postMessage({ type: 'done', pkg });
  } catch (e) {
    self.postMessage({ type: 'fail', aborted: e?.name === 'AbortError', known: e instanceof ImportError, message: String(e?.message ?? e), code: e?.code, hint: e?.hint });
  }
};
