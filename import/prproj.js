// Premiere Pro projects and Motion Graphics Templates made in Premiere Pro, as scenes.
import { ImportError } from './errors.js';
import { openProject, readModel } from './premiere/model.js';
import { toScene } from './premiere/scene.js';
import { openZip } from './zip.js';

const damaged = (cause) => { const e = new ImportError('This Premiere Pro project is damaged and cannot be opened.', { code: 'damaged', hint: 'Open it in Premiere Pro, save it under a new name and try again.' }); e.cause = cause; return e; };

export async function readPrproj(bytes, { onStep } = {}) {
  try {
    onStep?.({ id: 'open', state: 'run' });
    const table = await openProject(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    onStep?.({ id: 'read', state: 'run' });
    const model = readModel(table);
    if (!model.sequences.length) throw new ImportError('This project has no sequences in it.', { code: 'empty', hint: 'Open it in Premiere Pro, put your clips in a sequence and save.' });
    onStep?.({ id: 'layers', state: 'run' });
    return await toScene(model, onStep);
  } catch (e) {
    throw e instanceof ImportError ? e : damaged(e);
  }
}

// bytes: the project.prgraphic inside a .mogrt. definition: its parsed definition.json.
export async function readPrgraphic(bytes, definition, options = {}) {
  let project = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (project[0] === 0x50 && project[1] === 0x4b) {
    const { entries } = await openZip(project), hit = entries.find((e) => /\.prproj$/i.test(e.path)) ?? entries.find((e) => /\.prgraphic$/i.test(e.path));
    if (!hit) throw new ImportError('This template does not hold a Premiere Pro project.', { code: 'not-premiere' });
    project = await hit.read();
  }
  const scene = await readPrproj(project, options);
  const text = (v) => (typeof v === 'string' ? v : v?.strDB?.[0]?.str ?? v?.str ?? '');
  const name = text(definition?.capsuleName) || text(definition?.capsuleNameLocalized);
  if (name && scene.comps[scene.main]) scene.comps[scene.main].name = name;
  return scene;
}
