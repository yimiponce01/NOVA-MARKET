import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checksumOf, ENVIRONMENT_ONLY, HISTORICAL_REQUIREMENTS, loadMigrations, normalizeSql, parseRequirements, verifyIntegrity,
} from '../scripts/migration-runner.js';

const directory = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'database', 'migrations');

test('el manifiesto cubre todas las migraciones y coincide con los archivos (001-007 sin cambios)', async () => {
  const { migrations, manifest } = await loadMigrations(directory);
  assert.deepEqual(Object.keys(manifest).sort(), migrations.map((m) => m.name));
  assert.deepEqual(verifyIntegrity(migrations, manifest, new Map()), []);
  assert.ok(migrations.some((m) => m.name === '008_api_privileges_hardening.sql'));
  assert.ok(migrations.some((m) => m.name === '009_performance_indexes.sql'));
});

test('el hash ignora BOM y CRLF pero detecta cualquier otro cambio', () => {
  const sql = 'CREATE TABLE x (id int);\nSELECT 1;\n';
  assert.equal(checksumOf(sql), checksumOf(`\uFEFF${sql.replace(/\n/g, '\r\n')}`));
  assert.notEqual(checksumOf(sql), checksumOf(`${sql} `));
  assert.equal(normalizeSql('a\r\nb\rc'), 'a\nb\nc');
});

test('verifyIntegrity informa archivos alterados, faltantes y distintos de lo aplicado', () => {
  const migrations = [
    { name: '001.sql', checksum: 'a', expected: 'a' },
    { name: '002.sql', checksum: 'b', expected: 'x' },
    { name: '003.sql', checksum: 'c', expected: null },
  ];
  const manifest = { '001.sql': 'a', '002.sql': 'x', '009.sql': 'z' };
  const applied = new Map([
    ['001.sql', { checksum: 'otro' }],
    ['004.sql', { checksum: null }],
  ]);
  const problems = verifyIntegrity(migrations, manifest, applied).join('\n');
  assert.match(problems, /002\.sql: el archivo no coincide/);
  assert.match(problems, /003\.sql: no figura/);
  assert.match(problems, /009\.sql: figura en checksums\.json pero el archivo no existe/);
  assert.match(problems, /001\.sql: difiere de la versi\u00f3n aplicada/);
  assert.match(problems, /004\.sql: est\u00e1 registrada como aplicada pero el archivo no existe/);
  assert.deepEqual(verifyIntegrity([{ name: '001.sql', checksum: 'a', expected: 'a' }], { '001.sql': 'a' }, new Map([['001.sql', { checksum: null }]])), []);
});

test('requisitos: directivas en cabecera, históricas y 003 exclusiva de Supabase', async () => {
  assert.deepEqual(parseRequirements('-- nova:requires public.a, public.b\n-- nova:requires auth.users\nSELECT 1;'), ['public.a', 'public.b', 'auth.users']);
  assert.deepEqual(ENVIRONMENT_ONLY['003_supabase_auth.sql'].relations, ['auth.users']);
  const { migrations } = await loadMigrations(directory);
  const byName = Object.fromEntries(migrations.map((m) => [m.name, m.requires]));
  assert.deepEqual(byName['007_local_auth_profile_link.sql'], HISTORICAL_REQUIREMENTS['007_local_auth_profile_link.sql']);
  assert.ok(byName['008_api_privileges_hardening.sql'].includes('public.inventario'));
  assert.ok(byName['009_performance_indexes.sql'].includes('public.movimiento_inventario'));
});

test('008 comprueba la existencia de roles y la propiedad de las tablas antes de cambiar privilegios', () => {
  const sql = fs.readFileSync(path.join(directory, '008_api_privileges_hardening.sql'), 'utf8');
  assert.match(sql, /FROM pg_catalog\.pg_roles WHERE rolname = api_role/);
  assert.match(sql, /no es dueño ni tiene BYPASSRLS/);
  assert.doesNotMatch(sql, /\bGRANT\b/, '008 no concede privilegios');
  assert.doesNotMatch(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /SET search_path = pg_catalog, public, pg_temp/);
});

test('010 y 011 declaran requisitos, no conceden privilegios ni modifican datos', async () => {
  const { migrations } = await loadMigrations(directory);
  const byName = Object.fromEntries(migrations.map((m) => [m.name, m.requires]));
  assert.ok(byName['010_demo_data_batches.sql'].includes('public.venta'));
  assert.ok(byName['010_demo_data_batches.sql'].includes('public.movimiento_inventario'));
  assert.deepEqual(byName['011_customer_loyalty_index.sql'], ['public.venta']);

  const sql010 = fs.readFileSync(path.join(directory, '010_demo_data_batches.sql'), 'utf8');
  assert.match(sql010, /FROM pg_catalog\.pg_roles WHERE rolname = api_role/);
  assert.match(sql010, /ENABLE ROW LEVEL SECURITY/);
  assert.doesNotMatch(sql010, /FORCE ROW LEVEL SECURITY/);
  assert.doesNotMatch(sql010, /\bGRANT\b/);
  assert.doesNotMatch(sql010, /\b(INSERT INTO|UPDATE public|DELETE FROM|TRUNCATE)\b/i, '010 solo añade estructura');
  assert.match(sql010, /ON DELETE RESTRICT/);

  const sql011 = fs.readFileSync(path.join(directory, '011_customer_loyalty_index.sql'), 'utf8')
    .split('\n').filter((line) => !line.startsWith('--')).join('\n').trim();
  assert.match(sql011, /^CREATE INDEX IF NOT EXISTS idx_venta_cliente_pagada/);
  assert.equal(sql011.split(';').filter((part) => part.trim()).length, 1, '011 contiene una única sentencia');
});
