import 'dotenv/config';
import { getSafeConfigSummary, loadAppConfig } from './app-config.js';

// Keep imports safe for tests that install their own process configuration.
// The server always replaces this value with a strictly validated config.
export let env = loadAppConfig(process.env, { strict: false });

export { getSafeConfigSummary, loadAppConfig };

export function assertRuntimeEnv(source = process.env) {
  const validated = loadAppConfig(source);
  env = validated;
  return validated;
}
