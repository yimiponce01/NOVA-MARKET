// Vincula perfiles locales (public.usuario) con cuentas de Supabase Auth.
//
// Uso:
//   node scripts/link-auth-profiles.js                    -> simulación (no escribe)
//   node scripts/link-auth-profiles.js --apply            -> aplica vínculos por correo
//   node scripts/link-auth-profiles.js --link yimi=correo@dominio --apply
//
// Reglas (las mismas de 003_supabase_auth.sql):
//   * Solo se escribe auth_user_id cuando está vacío; no cambia rol, estado,
//     contraseñas ni ningún otro dato.
//   * Vínculo automático: correo confirmado en Supabase Auth, único en Auth y
//     único en public.usuario (sin distinguir mayúsculas).
//   * Vínculo explícito (--link usuario=correo): para perfiles sin correo
//     coincidente; la cuenta Auth debe existir, estar confirmada y no estar
//     vinculada a otro perfil.
// Las cuentas Auth se leen con la Admin API (SUPABASE_SERVICE_ROLE_KEY).
import { assertRuntimeEnv, env } from '../src/config/env.js';
import { pathToFileURL } from 'node:url';
import { closePool, transaction } from '../src/config/database.js';

export function planLinks(authUsers, profiles, explicitLinks = new Map()) {
  const lower = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');
  const confirmed = authUsers.filter((user) => user.email && user.email_confirmed_at);
  const linkedAuthIds = new Set(profiles.filter((profile) => profile.auth_user_id).map((profile) => profile.auth_user_id));
  const plan = [];
  const skipped = [];

  for (const [username, email] of explicitLinks) {
    const profile = profiles.find((candidate) => candidate.usuario === username);
    const accounts = confirmed.filter((user) => lower(user.email) === lower(email));
    if (!profile) { skipped.push({ username, reason: 'perfil inexistente' }); continue; }
    if (profile.auth_user_id) { skipped.push({ username, reason: 'ya vinculado' }); continue; }
    if (accounts.length !== 1) { skipped.push({ username, reason: 'cuenta Auth confirmada no encontrada o ambigua' }); continue; }
    if (linkedAuthIds.has(accounts[0].id)) { skipped.push({ username, reason: 'la cuenta Auth ya está vinculada a otro perfil' }); continue; }
    plan.push({ id_usuario: profile.id_usuario, usuario: username, authUserId: accounts[0].id, email: accounts[0].email, via: 'explicito' });
    linkedAuthIds.add(accounts[0].id);
  }

  for (const profile of profiles) {
    if (profile.auth_user_id || !profile.correo || plan.some((entry) => entry.id_usuario === profile.id_usuario)) continue;
    const sameEmailProfiles = profiles.filter((candidate) => lower(candidate.correo) === lower(profile.correo));
    const accounts = confirmed.filter((user) => lower(user.email) === lower(profile.correo));
    if (sameEmailProfiles.length !== 1 || accounts.length !== 1) continue;
    if (linkedAuthIds.has(accounts[0].id)) { skipped.push({ username: profile.usuario, reason: 'la cuenta Auth ya está vinculada a otro perfil' }); continue; }
    plan.push({ id_usuario: profile.id_usuario, usuario: profile.usuario, authUserId: accounts[0].id, email: accounts[0].email, via: 'correo' });
    linkedAuthIds.add(accounts[0].id);
  }
  return { plan, skipped };
}

async function listAuthUsers() {
  const users = [];
  for (let page = 1; page <= 50; page += 1) {
    const response = await fetch(`${env.supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=200`, {
      headers: { apikey: env.supabaseServiceRoleKey, Authorization: `Bearer ${env.supabaseServiceRoleKey}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Supabase Auth Admin API respondió HTTP ${response.status}.`);
    const body = await response.json();
    users.push(...(body.users || []));
    if (!body.users || body.users.length < 200) break;
  }
  return users;
}

function parseArgs(argv) {
  const explicitLinks = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--link') {
      const [username, email] = String(argv[index + 1] || '').split('=');
      if (!username || !email) throw new Error('--link requiere usuario=correo');
      explicitLinks.set(username, email);
      index += 1;
    }
  }
  return { apply: argv.includes('--apply'), explicitLinks };
}

async function main() {
  assertRuntimeEnv();
  if (!env.supabaseServiceRoleKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY es necesaria para leer las cuentas de Supabase Auth.');
  const { apply, explicitLinks } = parseArgs(process.argv.slice(2));
  const authUsers = await listAuthUsers();

  await transaction(async (db) => {
    const column = await db.query(`SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='usuario' AND column_name='auth_user_id'`);
    if (!column.rowCount) throw new Error('Falta public.usuario.auth_user_id: ejecuta primero pnpm migrate (007).');
    const profiles = (await db.query(`SELECT u.id_usuario, u.usuario, u.correo, u.estado, u.auth_user_id::text AS auth_user_id, r.nombre AS rol
      FROM public.usuario u JOIN public.rol r ON r.id_rol=u.id_rol ORDER BY u.id_usuario FOR UPDATE OF u`)).rows;
    const { plan, skipped } = planLinks(authUsers, profiles, explicitLinks);

    console.log(`Cuentas Supabase Auth: ${authUsers.length}. Perfiles locales: ${profiles.length}.`);
    for (const entry of plan) {
      const profile = profiles.find((candidate) => candidate.id_usuario === entry.id_usuario);
      console.log(`${apply ? 'VINCULAR' : 'SE VINCULARÍA'}: ${entry.usuario} (${profile.rol}, ${profile.estado}) -> ${entry.email} [${entry.via}]`);
      if (apply) {
        const result = await db.query('UPDATE public.usuario SET auth_user_id=$2 WHERE id_usuario=$1 AND auth_user_id IS NULL', [entry.id_usuario, entry.authUserId]);
        if (result.rowCount !== 1) throw new Error(`No se pudo vincular ${entry.usuario}; no se aplicó ningún cambio.`);
      }
    }
    for (const entry of skipped) console.log(`OMITIDO: ${entry.username} (${entry.reason})`);
    for (const profile of profiles.filter((candidate) => !candidate.auth_user_id && !plan.some((entry) => entry.id_usuario === candidate.id_usuario))) {
      console.log(`SIN VÍNCULO: ${profile.usuario} (${profile.rol}) correo=${profile.correo ?? '—'}`);
    }
    if (!apply && plan.length) console.log('Simulación: añade --apply para escribir los vínculos.');
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().finally(closePool).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
