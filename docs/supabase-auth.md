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

`SUPABASE_SERVICE_ROLE_KEY` es solo del backend y se necesita para crear o modificar cuentas desde la administración. No pongas claves secretas en variables `VITE_*`. El backend acepta `SUPABASE_PUBLISHABLE_KEY` y, por compatibilidad, `SUPABASE_ANON_KEY`; si ambas existen, usa primero `SUPABASE_PUBLISHABLE_KEY`. La conexión PostgreSQL usa `DATABASE_URL` con prioridad sobre `DB_*`.

Las variables del frontend y backend deben apuntar al mismo proyecto. El DB URL debe apuntar al Postgres de ese proyecto, que contiene `auth.users`. El PostgreSQL genérico de Compose no contiene Supabase Auth.

## Aplicar las migraciones

`backend/scripts/migrate.js` no acepta un nombre de archivo ni un modo parcial: aplica todos los `.sql` no registrados en `public.schema_migration`, en orden lexicográfico. Cada SQL y su registro se confirman juntos en una transacción. Revisa el destino de `DATABASE_URL` (prioridad) o `DB_*` y su historial antes de ejecutarlo.

En una instancia Supabase nueva, `corepack pnpm migrate` desde `backend` aplica 001 (esquema), 002 (función y trigger de inventario), 003 (vinculación Supabase Auth) y 004 (idempotencia de pagos), en ese orden. La 003 requiere `auth.users`. No uses el ejecutor con PostgreSQL estándar ni contra una base existente cuyo esquema e historial no se hayan conciliado.

Para desarrollo local, inicia Supabase CLI (`supabase start`), configura el DB URL y API URL de esa misma instancia en `backend/.env`, y configura la API URL y clave publicable/anon correspondiente en `frontend/.env`. Para un proyecto alojado, configura la conexión PostgreSQL y API URL del mismo proyecto. Los pasos están en [README](../README.md#entorno-local-completo-con-supabase-auth). No uses la clave de servicio en Vite.

La migración `003_supabase_auth.sql` añade el vínculo UUID, conserva los perfiles y roles, crea TRABAJADOR solo si falta y enlaza por correo los perfiles con una identidad Auth cuyo correo ya esté confirmado. La 004 agrega la clave de idempotencia a `public.pago`, tabla creada por 001. Los nuevos registros de Auth crean un perfil `ACTIVO` con rol TRABAJADOR; la contraseña no se guarda en `public.usuario`.

Desde la migración `014_two_roles_cashier_signup.sql` el sistema tiene solo dos roles, **ADMINISTRADOR** y **CAJERO**. Los perfiles con otro rol pasan a CAJERO, los demás roles se eliminan y una restricción impide crear roles nuevos. Toda cuenta registrada recibe CAJERO, y el registro ya **no** vincula la cuenta a un perfil existente por coincidir el correo: el alta se rechaza. Antes de 014, con la confirmación de correo desactivada, cualquiera podía registrarse con el correo de un perfil sin vincular y heredar su rol.

Para vincular un perfil existente sin `auth_user_id`, un administrador usa `backend/scripts/link-auth-profiles.js` después de validar la identidad. No cambies `id_rol` al enlazar.

No se cambia el rol del administrador ni de los demás usuarios existentes. La reversión manual documentada está en `backend/database/rollback/003_supabase_auth.sql`; revisa los datos creados después de la migración antes de ejecutarla.

## Auth, correo y URL permitidas

En Supabase Dashboard → Authentication → URL Configuration:

- Site URL: URL principal publicada.
- Redirect URLs: `http://localhost:5173/login`, `http://localhost:5173/restablecer-contrasena` y las rutas equivalentes del dominio de producción.
- Habilita confirmación de correo para altas públicas.
- Configura SMTP de producción y personaliza las plantillas **Confirm signup** y **Reset Password**. Incluye el enlace de Supabase (`{{ .ConfirmationURL }}`) para conservar el token de un solo uso.

El alta pública no permite elegir rol. El trigger de PostgreSQL asigna CAJERO, sin leer el rol de los metadatos; si no puede crear el perfil, el alta en Auth también falla. El restablecimiento requiere la sesión del enlace de recuperación (`frontend/src/services/passwordRecovery.js`) y actualiza la contraseña en Auth; esa sesión no da acceso a la aplicación y se cierra al terminar.

## Administración y permisos

La pantalla administrativa crea las identidades con Supabase Admin API y actualiza el perfil con el rol seleccionado por un administrador autenticado. Solo el backend lee la clave de servicio. Solo un administrador puede cambiar el rol de una cuenta. ADMINISTRADOR accede a todo: dashboard y reportes, usuarios y roles, configuración, auditoría, almacén, inventario, proveedores y órdenes, caja y clientes. CAJERO accede al punto de venta, la apertura y el cierre de caja, los comprobantes, el historial de ventas y los clientes.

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
