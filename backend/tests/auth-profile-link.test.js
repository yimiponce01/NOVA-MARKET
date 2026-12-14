import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { newDb } from 'pg-mem';
import { planLinks } from '../scripts/link-auth-profiles.js';

const confirmed = '2026-01-01T00:00:00Z';
const authUsers = [
  { id: 'a-cajero', email: 'Demo.Cajero@nova.test', email_confirmed_at: confirmed },
  { id: 'a-admin', email: 'admin.real@example.test', email_confirmed_at: confirmed },
  { id: 'a-pendiente', email: 'pendiente@nova.test', email_confirmed_at: null },
];
const profile = (id_usuario, usuario, correo, auth_user_id = null) => ({ id_usuario, usuario, correo, auth_user_id });

test('vínculo automático solo con correo confirmado, único y sin distinguir mayúsculas', () => {
  const { plan } = planLinks(authUsers, [
    profile(1, 'admin', 'admin@nova.test'),
    profile(22, 'demo_cajero', 'demo.cajero@nova.test'),
    profile(30, 'pendiente', 'pendiente@nova.test'),
    profile(13, 'yimi', null),
  ]);
  assert.deepEqual(plan.map((entry) => [entry.usuario, entry.authUserId, entry.via]), [['demo_cajero', 'a-cajero', 'correo']]);
});

test('no sobrescribe vínculos existentes ni reutiliza una cuenta Auth ya vinculada', () => {
  const { plan, skipped } = planLinks(authUsers, [
    profile(22, 'demo_cajero', 'demo.cajero@nova.test', 'a-otra'),
    profile(13, 'yimi', null),
    profile(14, 'copia', null, 'a-admin'),
  ], new Map([['yimi', 'admin.real@example.test'], ['demo_cajero', 'demo.cajero@nova.test']]));
  assert.deepEqual(plan, []);
  assert.deepEqual(skipped.map((entry) => entry.reason).sort(), ['la cuenta Auth ya está vinculada a otro perfil', 'ya vinculado']);
});

test('vínculo explícito exige cuenta Auth confirmada y perfil existente', () => {
  const profiles = [profile(13, 'yimi', null)];
  assert.deepEqual(planLinks(authUsers, profiles, new Map([['yimi', 'admin.real@example.test']])).plan.map((entry) => [entry.id_usuario, entry.authUserId, entry.via]), [[13, 'a-admin', 'explicito']]);
  assert.equal(planLinks(authUsers, profiles, new Map([['yimi', 'pendiente@nova.test']])).plan.length, 0);
  assert.equal(planLinks(authUsers, profiles, new Map([['nadie', 'admin.real@example.test']])).skipped[0].reason, 'perfil inexistente');
});

test('correo repetido en perfiles locales no se vincula automáticamente', () => {
  const { plan } = planLinks(authUsers, [profile(1, 'a', 'demo.cajero@nova.test'), profile(2, 'b', 'DEMO.CAJERO@nova.test')]);
  assert.deepEqual(plan, []);
});

test('migración 007 no depende de auth.users, no es destructiva y no toca filas', async () => {
  const sql = await fs.readFile(new URL('../database/migrations/007_local_auth_profile_link.sql', import.meta.url), 'utf8');
  const code = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
  assert.doesNotMatch(code, /auth\.users/);
  assert.doesNotMatch(code, /\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i);
  assert.match(code, /ADD COLUMN IF NOT EXISTS auth_user_id UUID/);
  assert.match(code, /CREATE UNIQUE INDEX uq_usuario_auth_user_id[\s\S]+WHERE auth_user_id IS NOT NULL/);
});

test('columna auth_user_id UUID con índice único parcial: admite varios NULL y rechaza duplicados', async () => {
  // pg-mem no ejecuta bloques DO; se valida el resultado esperado de 007.
  const pool = new (newDb().adapters.createPg().Pool)();
  await pool.query(`CREATE TABLE usuario (id_usuario serial primary key, usuario varchar(50) unique not null);
    ALTER TABLE usuario ADD COLUMN IF NOT EXISTS auth_user_id UUID;
    CREATE UNIQUE INDEX uq_usuario_auth_user_id ON usuario(auth_user_id) WHERE auth_user_id IS NOT NULL;`);
  await pool.query(`INSERT INTO usuario(usuario) VALUES ('a'),('b')`);
  await pool.query(`UPDATE usuario SET auth_user_id='00000000-0000-4000-8000-000000000001' WHERE usuario='a'`);
  await assert.rejects(pool.query(`UPDATE usuario SET auth_user_id='00000000-0000-4000-8000-000000000001' WHERE usuario='b'`));
});
