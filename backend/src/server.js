import { assertRuntimeEnv, getSafeConfigSummary } from './config/env.js';

async function start() {
  let config;
  try {
    config = assertRuntimeEnv();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  const { default: app } = await import('./app.js');
  const port = config.port;
  app.listen(port, () => {
    console.log(`NOVA API escuchando en http://localhost:${port}`, JSON.stringify(getSafeConfigSummary(config)));
  });
}

await start();
