-- NOVA MARKET: vínculo de perfiles public.usuario con Supabase Auth en PostgreSQL
-- local (Docker), donde no existe el esquema auth de Supabase.
--
-- Arquitectura de doble servicio:
--   * Supabase Auth (remoto) autentica y emite/valida tokens.
--   * PostgreSQL local guarda perfiles, roles y el vínculo auth_user_id.
--
-- Es la parte de 003_supabase_auth.sql que no depende de auth.users:
-- columna auth_user_id UUID + índice único parcial. No crea la FK hacia
-- auth.users ni los triggers (imposibles sin el esquema auth); el backend
-- valida cada token contra Supabase Auth y el alta de perfiles la hace el
-- servicio de administración.
--
-- Idempotente y no destructiva: en una base donde 003 ya se aplicó no cambia
-- nada. No modifica filas existentes; el vínculo de cuentas se hace con
-- backend/scripts/link-auth-profiles.js.

ALTER TABLE public.usuario
  ADD COLUMN IF NOT EXISTS auth_user_id UUID;

DO $$
DECLARE
  profile_auth_id_type oid;
  profile_auth_id_attnum smallint;
BEGIN
  SELECT a.atttypid, a.attnum INTO profile_auth_id_type, profile_auth_id_attnum
  FROM pg_attribute AS a
  WHERE a.attrelid = 'public.usuario'::regclass
    AND a.attname = 'auth_user_id'
    AND NOT a.attisdropped;

  IF profile_auth_id_type IS DISTINCT FROM 'uuid'::regtype::oid THEN
    RAISE EXCEPTION 'public.usuario.auth_user_id debe ser UUID; tipo encontrado: %',
      COALESCE(format_type(profile_auth_id_type, NULL), 'columna ausente');
  END IF;

  -- Mismo índice que 003: único y parcial (auth_user_id IS NOT NULL).
  IF NOT EXISTS (
    SELECT 1
    FROM pg_index AS i
    WHERE i.indrelid = 'public.usuario'::regclass
      AND i.indisunique AND i.indisvalid AND i.indisready
      AND i.indnkeyatts = 1 AND i.indnatts = 1
      AND i.indkey[0] = profile_auth_id_attnum
      AND i.indpred IS NOT NULL
      AND regexp_replace(lower(pg_get_expr(i.indpred, i.indrelid)), '[[:space:]()]', '', 'g')
        = 'auth_user_idisnotnull'
  ) THEN
    IF to_regclass('public.uq_usuario_auth_user_id') IS NOT NULL THEN
      RAISE EXCEPTION 'uq_usuario_auth_user_id ya existe con una definicion incompatible';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.usuario
      WHERE auth_user_id IS NOT NULL
      GROUP BY auth_user_id
      HAVING count(*) > 1
    ) THEN
      RAISE EXCEPTION 'Hay auth_user_id duplicados en public.usuario; no se creo el indice unico';
    END IF;
    CREATE UNIQUE INDEX uq_usuario_auth_user_id
      ON public.usuario(auth_user_id)
      WHERE auth_user_id IS NOT NULL;
  END IF;
END;
$$;
