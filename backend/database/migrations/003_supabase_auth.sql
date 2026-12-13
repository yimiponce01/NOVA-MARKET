-- NOVA MARKET: enlaza perfiles public.usuario con cuentas de Supabase Auth.
-- El ejecutor backend/scripts/migrate.js envuelve este archivo en una transaccion.
-- No ejecutar este archivo fuera de una transaccion.

-- Fallar antes de modificar el esquema si quedaron objetos de un intento previo.
DO $$
BEGIN
  IF to_regclass('public.usuario') IS NULL THEN
    RAISE EXCEPTION 'No existe public.usuario';
  END IF;
  IF to_regclass('public.rol') IS NULL THEN
    RAISE EXCEPTION 'No existe public.rol';
  END IF;
  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'No existe auth.users; esta migracion requiere Supabase Auth';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'auth.users'::regclass
      AND tgname IN ('nova_auth_user_profile', 'nova_auth_user_confirm_profile')
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Ya existe un trigger de NOVA MARKET en auth.users; revisar el estado antes de continuar';
  END IF;
  IF to_regprocedure('public.nova_create_worker_profile()') IS NOT NULL
     OR to_regprocedure('public.nova_link_verified_auth_user()') IS NOT NULL THEN
    RAISE EXCEPTION 'Ya existe una funcion de NOVA MARKET para Supabase Auth; revisar el estado antes de continuar';
  END IF;
END;
$$;

-- Agregar el rol solo si falta. Si ya existe, conservar su fila y estado.
INSERT INTO public.rol (nombre, descripcion, estado)
VALUES ('TRABAJADOR', 'Acceso inicial de trabajadores registrados', 'ACTIVO')
ON CONFLICT (nombre) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.rol
    WHERE nombre = 'TRABAJADOR' AND estado = 'ACTIVO'
  ) THEN
    RAISE EXCEPTION 'El rol TRABAJADOR ya existe, pero no esta ACTIVO; no se modifico el rol existente';
  END IF;
END;
$$;

-- No convertir silenciosamente una columna preexistente de tipo distinto.
ALTER TABLE public.usuario
  ADD COLUMN IF NOT EXISTS auth_user_id UUID;

DO $$
DECLARE
  profile_auth_id_type oid;
BEGIN
  SELECT a.atttypid INTO profile_auth_id_type
  FROM pg_attribute AS a
  WHERE a.attrelid = 'public.usuario'::regclass
    AND a.attname = 'auth_user_id'
    AND NOT a.attisdropped;

  IF profile_auth_id_type IS DISTINCT FROM 'uuid'::regtype::oid THEN
    RAISE EXCEPTION 'public.usuario.auth_user_id debe ser UUID; tipo encontrado: %',
      COALESCE(format_type(profile_auth_id_type, NULL), 'columna ausente');
  END IF;
END;
$$;

-- Validar o crear una FK equivalente hacia auth.users(id), con borrado restringido.
DO $$
DECLARE
  profile_auth_id_attnum smallint;
  auth_id_attnum smallint;
  named_fk record;
  equivalent_fk_exists boolean;
BEGIN
  SELECT attnum INTO profile_auth_id_attnum
  FROM pg_attribute
  WHERE attrelid = 'public.usuario'::regclass
    AND attname = 'auth_user_id'
    AND NOT attisdropped;

  SELECT attnum INTO auth_id_attnum
  FROM pg_attribute
  WHERE attrelid = 'auth.users'::regclass
    AND attname = 'id'
    AND NOT attisdropped;

  IF auth_id_attnum IS NULL OR (
    SELECT atttypid FROM pg_attribute
    WHERE attrelid = 'auth.users'::regclass AND attname = 'id' AND NOT attisdropped
  ) IS DISTINCT FROM 'uuid'::regtype::oid THEN
    RAISE EXCEPTION 'auth.users.id debe existir y ser UUID';
  END IF;

  SELECT c.contype, c.confrelid, c.conkey, c.confkey, c.confdeltype, c.convalidated
  INTO named_fk
  FROM pg_constraint AS c
  WHERE c.conrelid = 'public.usuario'::regclass
    AND c.conname = 'usuario_auth_user_id_fkey';

  IF FOUND THEN
    IF named_fk.contype <> 'f'
      OR named_fk.confrelid <> 'auth.users'::regclass
      OR named_fk.conkey <> ARRAY[profile_auth_id_attnum]::smallint[]
      OR named_fk.confkey <> ARRAY[auth_id_attnum]::smallint[]
      OR named_fk.confdeltype <> 'r'
      OR NOT named_fk.convalidated THEN
      RAISE EXCEPTION 'usuario_auth_user_id_fkey ya existe con una definicion incompatible';
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_constraint AS c
    WHERE c.conrelid = 'public.usuario'::regclass
      AND c.contype = 'f'
      AND c.confrelid = 'auth.users'::regclass
      AND c.conkey = ARRAY[profile_auth_id_attnum]::smallint[]
      AND c.confkey = ARRAY[auth_id_attnum]::smallint[]
      AND c.confdeltype = 'r'
      AND c.convalidated
  ) INTO equivalent_fk_exists;

  IF NOT equivalent_fk_exists THEN
    IF EXISTS (
      SELECT 1
      FROM public.usuario AS u
      LEFT JOIN auth.users AS a ON a.id = u.auth_user_id
      WHERE u.auth_user_id IS NOT NULL AND a.id IS NULL
    ) THEN
      RAISE EXCEPTION 'Hay auth_user_id sin cuenta correspondiente en auth.users; no se creo la FK';
    END IF;

    ALTER TABLE public.usuario
      ADD CONSTRAINT usuario_auth_user_id_fkey
      FOREIGN KEY (auth_user_id)
      REFERENCES auth.users(id)
      ON DELETE RESTRICT;
  END IF;
END;
$$;

-- Validar el índice nombrado si ya existe; si no, comprobar duplicados antes de crearlo.
DO $$
DECLARE
  profile_auth_id_attnum smallint;
  existing_index record;
  equivalent_index_exists boolean;
BEGIN
  SELECT attnum INTO profile_auth_id_attnum
  FROM pg_attribute
  WHERE attrelid = 'public.usuario'::regclass
    AND attname = 'auth_user_id'
    AND NOT attisdropped;

  IF to_regclass('public.uq_usuario_auth_user_id') IS NOT NULL THEN
    SELECT i.indrelid, i.indisunique, i.indisvalid, i.indisready,
      i.indnkeyatts, i.indnatts, i.indkey[0] AS key_attnum,
      i.indpred IS NOT NULL AS is_partial,
      regexp_replace(lower(pg_get_expr(i.indpred, i.indrelid)), '[[:space:]()]', '', 'g') AS predicate
    INTO existing_index
    FROM pg_class AS idx
    JOIN pg_namespace AS ns ON ns.oid = idx.relnamespace
    JOIN pg_index AS i ON i.indexrelid = idx.oid
    WHERE ns.nspname = 'public'
      AND idx.relname = 'uq_usuario_auth_user_id';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'uq_usuario_auth_user_id existe, pero no es un indice valido';
    END IF;
    IF existing_index.indrelid <> 'public.usuario'::regclass
      OR NOT existing_index.indisunique
      OR NOT existing_index.indisvalid
      OR NOT existing_index.indisready
      OR existing_index.indnkeyatts <> 1
      OR existing_index.indnatts <> 1
      OR existing_index.key_attnum <> profile_auth_id_attnum
      OR NOT existing_index.is_partial
      OR existing_index.predicate <> 'auth_user_idisnotnull' THEN
      RAISE EXCEPTION 'uq_usuario_auth_user_id ya existe con una definicion incompatible';
    END IF;
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.usuario
      WHERE auth_user_id IS NOT NULL
      GROUP BY auth_user_id
      HAVING count(*) > 1
    ) THEN
      RAISE EXCEPTION 'Hay auth_user_id duplicados en public.usuario; no se creo el indice unico';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM pg_class AS idx
      JOIN pg_namespace AS ns ON ns.oid = idx.relnamespace
      JOIN pg_index AS i ON i.indexrelid = idx.oid
      WHERE ns.nspname = 'public'
        AND i.indrelid = 'public.usuario'::regclass
        AND i.indisunique AND i.indisvalid AND i.indisready
        AND i.indnkeyatts = 1 AND i.indnatts = 1
        AND i.indkey[0] = profile_auth_id_attnum
        AND i.indpred IS NOT NULL
        AND regexp_replace(lower(pg_get_expr(i.indpred, i.indrelid)), '[[:space:]()]', '', 'g')
          = 'auth_user_idisnotnull'
    ) INTO equivalent_index_exists;

    IF NOT equivalent_index_exists THEN
      CREATE UNIQUE INDEX uq_usuario_auth_user_id
        ON public.usuario(auth_user_id)
        WHERE auth_user_id IS NOT NULL;
    END IF;
  END IF;
END;
$$;

-- Vincular solo correos unicos en public.usuario y en cuentas Auth confirmadas.
-- Solo se escribe auth_user_id; no se cambia ningun otro dato ni rol existente.
UPDATE public.usuario AS u
SET auth_user_id = a.id
FROM auth.users AS a
WHERE u.auth_user_id IS NULL
  AND u.correo IS NOT NULL
  AND lower(u.correo) = lower(a.email)
  AND a.email_confirmed_at IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.usuario AS other
    WHERE other.auth_user_id = a.id
  )
  AND (
    SELECT count(*) FROM public.usuario AS matches
    WHERE lower(matches.correo) = lower(u.correo)
  ) = 1
  AND (
    SELECT count(*) FROM auth.users AS confirmed
    WHERE confirmed.email_confirmed_at IS NOT NULL
      AND lower(confirmed.email) = lower(u.correo)
  ) = 1;

-- A new Auth user with no matching legacy profile gets the active TRABAJADOR role.
-- Never trust a role supplied in user_metadata. Matching legacy profiles keep their role.
CREATE FUNCTION public.nova_create_worker_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  worker_role_id integer;
  first_name text;
  last_name text;
  email_match_count integer;
BEGIN
  SELECT count(*) INTO email_match_count
  FROM public.usuario AS u
  WHERE u.auth_user_id IS NULL
    AND NEW.email IS NOT NULL
    AND lower(u.correo) = lower(NEW.email);

  IF email_match_count > 1 THEN
    RAISE EXCEPTION 'El correo coincide con mas de un perfil NOVA MARKET';
  ELSIF email_match_count = 1 THEN
    -- A verified match may link an existing administrator, without changing its role.
    IF NEW.email_confirmed_at IS NOT NULL THEN
      UPDATE public.usuario AS u
      SET auth_user_id = NEW.id
      WHERE u.auth_user_id IS NULL AND lower(u.correo) = lower(NEW.email);
    END IF;
    RETURN NEW;
  END IF;

  SELECT r.id_rol INTO worker_role_id
  FROM public.rol AS r
  WHERE r.nombre = 'TRABAJADOR' AND r.estado = 'ACTIVO';

  IF worker_role_id IS NULL THEN
    RAISE EXCEPTION 'El rol TRABAJADOR no esta configurado como ACTIVO';
  END IF;

  first_name := NULLIF(left(trim(coalesce(NEW.raw_user_meta_data ->> 'nombre', '')), 60), '');
  last_name := NULLIF(left(trim(coalesce(NEW.raw_user_meta_data ->> 'apellido', '')), 60), '');
  IF first_name IS NULL OR last_name IS NULL OR NEW.email IS NULL THEN
    RAISE EXCEPTION 'Nombre, apellido y correo son obligatorios';
  END IF;

  INSERT INTO public.usuario
    (auth_user_id, id_rol, nombre, apellido, correo, usuario, contrasena_hash, estado)
  VALUES
    (NEW.id, worker_role_id, first_name, last_name, NEW.email,
     'wrk_' || left(replace(NEW.id::text, '-', ''), 26),
     'SUPABASE_AUTH_ONLY', 'ACTIVO');

  RETURN NEW;
END;
$$;

-- On first email confirmation, link a unique legacy profile if signup was unconfirmed.
CREATE FUNCTION public.nova_link_verified_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  profile_match_count integer;
  confirmed_auth_match_count integer;
BEGIN
  IF NEW.email_confirmed_at IS NULL
    OR OLD.email_confirmed_at IS NOT NULL
    OR NEW.email IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT count(*) INTO profile_match_count
  FROM public.usuario AS u
  WHERE u.auth_user_id IS NULL AND lower(u.correo) = lower(NEW.email);

  SELECT count(*) INTO confirmed_auth_match_count
  FROM auth.users AS a
  WHERE a.email_confirmed_at IS NOT NULL AND lower(a.email) = lower(NEW.email);

  IF profile_match_count > 1 OR confirmed_auth_match_count <> 1 THEN
    IF profile_match_count > 1 THEN
      RAISE EXCEPTION 'El correo verificado coincide con mas de un perfil NOVA MARKET';
    END IF;
    RETURN NEW;
  ELSIF profile_match_count = 1 THEN
    UPDATE public.usuario AS u
    SET auth_user_id = NEW.id
    WHERE u.auth_user_id IS NULL AND lower(u.correo) = lower(NEW.email);
  END IF;

  RETURN NEW;
END;
$$;

-- These functions are invoked by their triggers, not directly by API roles.
REVOKE ALL ON FUNCTION public.nova_create_worker_profile() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.nova_link_verified_auth_user() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER nova_auth_user_profile
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.nova_create_worker_profile();

CREATE TRIGGER nova_auth_user_confirm_profile
  AFTER UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.nova_link_verified_auth_user();
