import { loadEnvironment } from './env-loader.js';
import { getSafeConfigSummary, loadAppConfig } from './app-config.js';

// Carga backend/.env + el archivo del destino (DB_TARGET) antes de leer la configuración.
export const loadedEnvironment = loadEnvironment();

// Keep imports safe for tests that install their own process configuration.
// The server always replaces this value with a strictly validated config.
export let env = loadAppConfig(process.env, { strict: false });

export { getSafeConfigSummary, loadAppConfig };

export function assertRuntimeEnv(source = process.env) {
  const validated = loadAppConfig(source);
  env = validated;
  return validated;
}
