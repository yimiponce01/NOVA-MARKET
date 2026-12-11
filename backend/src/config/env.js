import 'dotenv/config';
import { assertProductLimits } from './product-limits.js';

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 4000),

  databaseUrl: process.env.DATABASE_URL || (process.env.DB_PASSWORD
    ? `postgresql://${encodeURIComponent(process.env.DB_USER || 'nova_user')}:${encodeURIComponent(process.env.DB_PASSWORD)}@${process.env.DB_HOST || 'localhost'}:${process.env.DB_PORT || 5432}/${process.env.DB_NAME || 'nova_market'}`
    : ''),

  databaseSsl: process.env.DATABASE_SSL === 'true',
  dbPoolMax: Number(process.env.DB_POOL_MAX || 10),

  dbHost: process.env.DB_HOST || 'localhost',
  dbPort: Number(process.env.DB_PORT || 5432),
  dbName: process.env.DB_NAME || 'nova_market',
  dbUser: process.env.DB_USER || 'nova_user',
  dbPassword: process.env.DB_PASSWORD || '',

  supabaseUrl: (process.env.SUPABASE_URL || '').replace(/\/$/, ''),
  supabaseAnonKey: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '',
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',

  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),

  backupDir: process.env.BACKUP_DIR || '',
};

export function assertRuntimeEnv() {
  if (!env.databaseUrl && !env.dbPassword) {
    throw new Error('Configura DATABASE_URL o DB_PASSWORD en el entorno del backend.');
  }

  if (!env.supabaseUrl || !env.supabaseAnonKey) {
    throw new Error('Configura SUPABASE_URL y SUPABASE_ANON_KEY en el entorno del backend.');
  }
  const isPublishableKey = /^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(env.supabaseAnonKey);
  const isLegacyAnonJwt = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(env.supabaseAnonKey);
  if (!isPublishableKey && !isLegacyAnonJwt) {
    throw new Error('SUPABASE_ANON_KEY no tiene el formato de una clave publicable/anon de Supabase.');
  }
  assertProductLimits();
}
