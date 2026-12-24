import { ImportError } from './errors.js';
import { importProject } from './index.js';

let control, resume;
self.onmessage = async ({ data }) => {
  if (data.type === 'abort') return control?.abort();
  if (data.type === 'resume') return resume?.();
  const onInspect = data.inspect ? (id, found) => new Promise((resolve) => {
    resume = resolve;
    self.postMessage({ type: 'inspect', id, found });
  }) : undefined;
  control = new AbortController();
  try {
    const pkg = await importProject(data.files, { ...data.options, onInspect, signal: control.signal, onStep: (step) => self.postMessage({ type: 'step', step }) });
    self.postMessage({ type: 'done', pkg });
  } catch (e) {
    self.postMessage({ type: 'fail', aborted: e?.name === 'AbortError', known: e instanceof ImportError, message: String(e?.message ?? e), code: e?.code, hint: e?.hint });
  }
};
