import { createPictures } from './frames.js';

// Messages: { id, open: { blob, mov, alpha } }, { id, n } for one frame, { id, close }.
const open = new Map();
self.onmessage = async ({ data: { id, open: file, n, close } }) => {
  if (file) { open.set(id, createPictures(file.blob, file.mov, file.alpha)); return; }
  if (close) { open.delete(id); return; }
  try {
    const picture = await open.get(id)(n);
    self.postMessage({ id, n, picture }, [picture]);
  } catch { self.postMessage({ id, n, picture: null }); }
};
