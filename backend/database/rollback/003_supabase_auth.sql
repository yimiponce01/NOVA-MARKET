-- Reversión opcional de MODIFICACION 29. Ejecutar manualmente, no forma parte
-- del directorio aplicado automáticamente por scripts/migrate.js.
-- Conserva filas TRABAJADOR y perfiles para no borrar datos.
BEGIN;
DROP TRIGGER IF EXISTS nova_auth_user_profile ON auth.users;
DROP TRIGGER IF EXISTS nova_auth_user_confirm_profile ON auth.users;
DROP FUNCTION IF EXISTS public.nova_create_worker_profile();
DROP FUNCTION IF EXISTS public.nova_link_verified_auth_user();
DROP INDEX IF EXISTS public.uq_usuario_auth_user_id;
ALTER TABLE public.usuario DROP CONSTRAINT IF EXISTS usuario_auth_user_id_fkey;
ALTER TABLE public.usuario DROP COLUMN IF EXISTS auth_user_id;
DELETE FROM public.rol AS r
WHERE r.nombre = 'TRABAJADOR'
  AND NOT EXISTS (SELECT 1 FROM public.usuario AS u WHERE u.id_rol = r.id_rol);
COMMIT;
