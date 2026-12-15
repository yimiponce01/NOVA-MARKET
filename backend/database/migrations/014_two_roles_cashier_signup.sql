-- NOVA MARKET: el sistema queda con dos roles, ADMINISTRADOR y CAJERO (ids 1 y 2 en local y producción).
-- nova:requires public.rol, public.usuario
--
--  * Los perfiles que tenían otro rol pasan a CAJERO. No se borra ningún usuario ni
--    perfil, y no cambian sus correos, sus nombres, su estado ni su vínculo con Auth.
--  * Los demás roles se eliminan. Ningún id se renumera y las secuencias no cambian.
--  * Una restricción impide volver a crear otros roles.
--  * En Supabase (si existe auth.users), toda cuenta nueva recibe CAJERO y el alta ya
--    no vincula la cuenta a un perfil existente por coincidir el correo. Con la
--    confirmación de correo desactivada, cualquiera podía registrarse con el correo de
--    un perfil sin vincular (por ejemplo, un administrador) y heredar su rol. Para
--    vincular un perfil existente se usa backend/scripts/link-auth-profiles.js.
-- El ejecutor la aplica dentro de una transacción.

-- Los roles se identifican por nombre. Donde ya existen (local y producción: 1 y 2)
-- conservan su id. En una instalación nueva sin roles se crean aquí (quedan 1 y 2).
-- Ningún id se renumera y no se reinicia ninguna secuencia.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE confrelid = 'public.rol'::regclass AND contype = 'f'
      AND conrelid <> 'public.usuario'::regclass
  ) THEN
    RAISE EXCEPTION 'Hay claves foráneas hacia public.rol fuera de public.usuario; revisar antes de continuar';
  END IF;
END;
$$;

INSERT INTO public.rol (nombre, descripcion, estado)
SELECT v.nombre, v.descripcion, 'ACTIVO'
FROM (VALUES (1, 'ADMINISTRADOR', 'Supervisión general y configuración'),
             (2, 'CAJERO', 'Ventas, pagos, comprobantes y caja')) AS v(orden, nombre, descripcion)
WHERE NOT EXISTS (SELECT 1 FROM public.rol AS r WHERE r.nombre = v.nombre)
ORDER BY v.orden;

-- Ambos roles quedan activos: el alta de cuentas y el login dependen de ellos.
UPDATE public.rol SET estado = 'ACTIVO' WHERE nombre IN ('ADMINISTRADOR', 'CAJERO') AND estado <> 'ACTIVO';

UPDATE public.usuario
SET id_rol = (SELECT id_rol FROM public.rol WHERE nombre = 'CAJERO')
WHERE id_rol NOT IN (SELECT id_rol FROM public.rol WHERE nombre IN ('ADMINISTRADOR', 'CAJERO'));

DELETE FROM public.rol WHERE nombre NOT IN ('ADMINISTRADOR', 'CAJERO');

ALTER TABLE public.rol
  ADD CONSTRAINT rol_solo_administrador_cajero CHECK (nombre IN ('ADMINISTRADOR', 'CAJERO'));

DO $$
BEGIN
  IF to_regclass('auth.users') IS NULL THEN
    RETURN;  -- PostgreSQL local sin Supabase Auth: no hay triggers de alta.
  END IF;
  IF to_regprocedure('public.nova_create_worker_profile()') IS NULL
     OR to_regprocedure('public.nova_link_verified_auth_user()') IS NULL THEN
    RAISE EXCEPTION 'Faltan las funciones de alta de Supabase Auth (migración 003)';
  END IF;

  EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.nova_create_worker_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $body$
DECLARE
  cashier_role_id integer;
  first_name text;
  last_name text;
BEGIN
  -- El rol nunca se toma de user_metadata: toda cuenta nueva es CAJERO.
  IF NEW.email IS NULL THEN
    RAISE EXCEPTION 'El correo es obligatorio';
  END IF;
  -- No heredar un perfil existente por coincidir el correo: se rechaza el alta.
  IF EXISTS (SELECT 1 FROM public.usuario AS u WHERE lower(u.correo) = lower(NEW.email)) THEN
    RAISE EXCEPTION 'El correo ya pertenece a un perfil de NOVA MARKET';
  END IF;

  SELECT r.id_rol INTO cashier_role_id
  FROM public.rol AS r
  WHERE r.nombre = 'CAJERO' AND r.estado = 'ACTIVO';
  IF cashier_role_id IS NULL THEN
    RAISE EXCEPTION 'El rol CAJERO no está configurado como ACTIVO';
  END IF;

  first_name := NULLIF(left(trim(coalesce(NEW.raw_user_meta_data ->> 'nombre', '')), 60), '');
  last_name := NULLIF(left(trim(coalesce(NEW.raw_user_meta_data ->> 'apellido', '')), 60), '');
  IF first_name IS NULL OR last_name IS NULL THEN
    RAISE EXCEPTION 'Nombre, apellido y correo son obligatorios';
  END IF;

  -- Si falla la inserción, falla también el alta en auth.users (misma transacción).
  INSERT INTO public.usuario
    (auth_user_id, id_rol, nombre, apellido, correo, usuario, contrasena_hash, estado)
  VALUES
    (NEW.id, cashier_role_id, first_name, last_name, NEW.email,
     'wrk_' || left(replace(NEW.id::text, '-', ''), 26),
     'SUPABASE_AUTH_ONLY', 'ACTIVO');

  RETURN NEW;
END;
$body$
$fn$;

  EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.nova_link_verified_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $body$
BEGIN
  -- Confirmar el correo ya no vincula perfiles existentes (ver la cabecera de 014).
  RETURN NEW;
END;
$body$
$fn$;

  REVOKE ALL ON FUNCTION public.nova_create_worker_profile() FROM PUBLIC, anon, authenticated, service_role;
  REVOKE ALL ON FUNCTION public.nova_link_verified_auth_user() FROM PUBLIC, anon, authenticated, service_role;
END;
$$;
