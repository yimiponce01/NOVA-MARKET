import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

export const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Archivo que se superpone a backend/.env según el destino elegido. */
export const TARGET_ENV_FILES = Object.freeze({
  docker: '.env.local',
  supabase: '.env.supabase',
});

const TARGET_ARGUMENT = '--db-target=';

export function readTargetArgument(argv = process.argv) {
  const argument = argv.find((value) => String(value).startsWith(TARGET_ARGUMENT));
  return argument ? argument.slice(TARGET_ARGUMENT.length).trim().toLowerCase() : '';
}

function readEnvFile(filePath) {
  try {
    return dotenv.parse(fs.readFileSync(filePath));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`No se pudo leer ${path.basename(filePath)}: ${error.code || error.message}`);
  }
}

/**
 * Carga la configuración por capas sin depender del orden accidental de dotenv:
 *   1. backend/.env (valores comunes: Supabase Auth, CORS, claves…).
 *   2. .env.local (docker) o .env.supabase (supabase), que reemplaza a 1.
 *   3. Las variables ya presentes en el proceso siempre ganan.
 * El destino sale de --db-target=…, luego de DB_TARGET del proceso y por último
 * de DB_TARGET en backend/.env. Con DOTENV_CONFIG_PATH se carga solo ese archivo.
 * Nunca registra valores.
 */
export function loadEnvironment({ env = process.env, argv = process.argv, root = BACKEND_ROOT } = {}) {
  const cliTarget = readTargetArgument(argv);
  if (cliTarget) env.DB_TARGET = cliTarget;

  if (env.DOTENV_CONFIG_PATH) {
    const single = readEnvFile(path.resolve(root, env.DOTENV_CONFIG_PATH)) || {};
    for (const [key, value] of Object.entries(single)) if (env[key] === undefined) env[key] = value;
    return { target: String(env.DB_TARGET || '').toLowerCase(), files: Object.keys(single).length ? [env.DOTENV_CONFIG_PATH] : [] };
  }

  const files = [];
  const base = readEnvFile(path.join(root, '.env'));
  if (base) files.push('.env');
  const target = String(env.DB_TARGET || base?.DB_TARGET || '').trim().toLowerCase();
  const overlayName = TARGET_ENV_FILES[target];
  const overlay = overlayName ? readEnvFile(path.join(root, overlayName)) : null;
  if (overlay) files.push(overlayName);

  const merged = { ...(base || {}), ...(overlay || {}) };
  if (target) merged.DB_TARGET = target;
  for (const [key, value] of Object.entries(merged)) {
    if (env[key] === undefined) env[key] = value;
  }
  return { target, files };
}
