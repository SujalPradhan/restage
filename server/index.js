import { createApp } from './app.js';

const app = await createApp();
try {
  const port = await app.listen();
  console.log(`Restage is running at http://localhost:${port}`);
  if (!app.renders.chrome) console.log('Server rendering is off: Google Chrome was not found. Set CHROME_PATH to turn it on.');
} catch (e) {
  console.error(e.code === 'EADDRINUSE' ? `Port ${app.config.port} is in use. Set PORT to another number.` : e.code === 'DATA_IN_USE' ? e.message : e);
  process.exit(1);
}
let closing = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { if (closing) process.exit(1); closing = true; await app.close(); process.exit(0); });
