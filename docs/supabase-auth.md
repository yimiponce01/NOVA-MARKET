# MODIFICACIÓN 29: Supabase Auth

Supabase Auth gestiona alta de cuenta, confirmación de correo, inicio y cierre de sesión, renovación de sesión y recuperación de contraseña. PostgreSQL conserva los perfiles y roles en `public.usuario` y `public.rol`. El backend acepta solo access tokens que Supabase Auth valida y deriva `id_usuario`, estado y rol del perfil vinculado.

## Variables

En `frontend/.env`:

```env
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<publishable-or-anon-key>
VITE_API_URL=http://localhost:4000/api
```

En `backend/.env`:

```env
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_ANON_KEY=<publishable-or-anon-key>
SUPABASE_SERVICE_ROLE_KEY=<secret-key>
```

`SUPABASE_SERVICE_ROLE_KEY` es solo del backend y se necesita para crear o modificar cuentas desde la administración. No poner claves secretas en variables `VITE_*`. La conexión PostgreSQL sigue usando `DATABASE_URL` o las variables `DB_*`; las configuraciones local/Supabase existentes se conservan.

## Aplicar la migración

1. Comprueba que el catálogo `public.rol` conserva sus filas actuales.
2. Ejecuta `corepack pnpm migrate` desde `backend` contra la base de Supabase ya configurada.
3. La migración `003_supabase_auth.sql` añade el vínculo UUID, conserva los perfiles y roles, crea TRABAJADOR solo si falta y enlaza por correo los perfiles con una identidad Auth cuyo correo ya esté confirmado.
4. Los nuevos registros de Auth crean un perfil `ACTIVO` con rol TRABAJADOR en el mismo flujo de base de datos. La contraseña no se guarda en `public.usuario`.
5. Revisa los perfiles cuyo `auth_user_id` siga vacío. Si un administrador existente no tiene una identidad Auth, invítalo o permite que se registre con el mismo correo; la confirmación enlazará ese perfil conservando su `id_rol`. Para perfiles sin correo, valida manualmente la identidad antes de enlazar el UUID. No cambies `id_rol` al enlazar.

No se cambia el rol del administrador ni de los demás usuarios existentes. La reversión manual documentada está en `backend/database/rollback/003_supabase_auth.sql`; revisa los datos creados después de la migración antes de ejecutarla.

## Auth, correo y URL permitidas

En Supabase Dashboard → Authentication → URL Configuration:

- Site URL: URL principal publicada.
- Redirect URLs: `http://localhost:5173/login`, `http://localhost:5173/restablecer-contrasena` y las rutas equivalentes del dominio de producción.
- Habilita confirmación de correo para altas públicas.
- Configura SMTP de producción y personaliza las plantillas **Confirm signup** y **Reset Password**. Incluye el enlace de Supabase (`{{ .ConfirmationURL }}`) para conservar el token de un solo uso.

El alta pública no permite elegir rol. El trigger de PostgreSQL asigna TRABAJADOR, sin leer el rol de metadatos. El restablecimiento requiere una sesión de recuperación válida y actualiza la contraseña en Auth.

## Administración y permisos

La pantalla administrativa crea las identidades con Supabase Admin API y actualiza el perfil con el rol seleccionado por un administrador autenticado. Solo el backend lee la clave de servicio. Usuarios TRABAJADOR pueden consultar existencias, alertas y lotes de vencimiento; las mutaciones y la atención de alertas siguen requiriendo los roles de almacén actuales.

## RLS y API

La migración no habilita ni relaja RLS y no inserta filas en `auth.users` por SQL. El trigger se ejecuta como función `SECURITY DEFINER`, asigna un rol fijo y no es invocable como función RPC. El frontend solo usa Auth endpoints; las tablas de negocio se consultan mediante el backend. Los endpoints de negocio conservan sus middlewares de autenticación y autorización por rol.

Antes de aplicarla en Supabase, revisa el estado y las políticas existentes con:

```sql
SELECT c.relname AS tabla, c.relrowsecurity AS rls_habilitado,
       c.relforcerowsecurity AS rls_forzado
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN ('usuario', 'rol');

SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename IN ('usuario', 'rol');
```

La política de acceso usada por la API depende de su conexión directa a PostgreSQL. No agregues políticas `USING (true)` ni permisos de escritura para `anon` o `authenticated` sobre roles.

## Alcance de perfiles históricos

Los hashes bcrypt históricos permanecen en `contrasena_hash` por compatibilidad con el esquema y registros. Ningún endpoint de login los verifica: la API de login propio fue retirada. Un perfil sin UUID enlazado no puede entrar al sistema hasta que su identidad Auth se cree y se vincule correctamente. No se recrea ni elimina el usuario administrador.

Para un perfil que no puede enlazarse por correo, primero valida el UUID desde Supabase Auth y después actualiza solo ese perfil: `UPDATE public.usuario SET auth_user_id = '<uuid-verificado>' WHERE id_usuario = <id-verificado> AND auth_user_id IS NULL;` Comprueba que la consulta afectó una sola fila.
