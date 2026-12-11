import { assertRuntimeEnv, env } from './config/env.js';

async function start() {
  try {
    assertRuntimeEnv();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  const { default: app } = await import('./app.js');
  const port = env.port;
  app.listen(port, () => console.log(`NOVA API escuchando en http://localhost:${port}`));
}

await start();
