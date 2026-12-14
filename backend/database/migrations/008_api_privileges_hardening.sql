-- NOVA MARKET 008: mínimo privilegio para las tablas de negocio (H1) y
-- search_path fijo en la función del trigger de inventario (H7).
-- nova:requires public.usuario, public.cliente, public.venta, public.pago, public.inventario, public.alerta_stock
--
-- El backend accede a PostgreSQL directamente con el rol dueño de las tablas
-- (el mismo que ejecuta las migraciones). El frontend usa Supabase solo para
-- Auth: ninguna tabla de negocio debe ser accesible por la Data API.
--   * Se revocan los privilegios de PUBLIC y de los roles de la Data API de
--     Supabase (anon, authenticated, service_role), solo si esos roles existen.
--   * Se activa RLS sin políticas (denegación por defecto) como segunda
--     barrera: aunque alguien vuelva a conceder privilegios, esos roles no
--     verán filas. RLS no se fuerza (sin FORCE), por lo que el dueño mantiene
--     su acceso.
--   * Antes de cambiar nada se comprueba que el rol que migra es dueño de
--     cada tabla o tiene BYPASSRLS/superusuario; si no, se aborta para no
--     bloquear al backend.
-- No modifica Supabase Auth, datos ni reglas comerciales.

DO $migration$
DECLARE
  nova_tables CONSTANT TEXT[] := ARRAY[
    'rol', 'usuario', 'cliente', 'categoria', 'producto', 'inventario',
    'movimiento_inventario', 'alerta_stock', 'proveedor', 'orden_compra',
    'detalle_orden_compra', 'lote', 'caja', 'cierre_caja', 'venta',
    'detalle_venta', 'pago', 'comprobante', 'reporte', 'auditoria',
    'configuracion', 'respaldo', 'venta_idempotencia',
    'felicitacion_cumpleanos', 'schema_migration'
  ];
  api_roles CONSTANT TEXT[] := ARRAY['anon', 'authenticated', 'service_role'];
  present_roles TEXT[] := ARRAY[]::TEXT[];
  privileged BOOLEAN;
  table_name TEXT;
  relation REGCLASS;
  owner_name TEXT;
  sequence_name TEXT;
  api_role TEXT;
BEGIN
  SELECT rolsuper OR rolbypassrls INTO privileged FROM pg_catalog.pg_roles WHERE rolname = current_user;

  FOREACH api_role IN ARRAY api_roles LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
      present_roles := present_roles || api_role;
    END IF;
  END LOOP;

  -- 1. Validación previa: el rol del backend no debe quedar bloqueado por RLS.
  FOREACH table_name IN ARRAY nova_tables LOOP
    relation := to_regclass(format('public.%I', table_name));
    CONTINUE WHEN relation IS NULL;
    SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO owner_name FROM pg_catalog.pg_class c WHERE c.oid = relation;
    IF owner_name <> current_user AND NOT privileged THEN
      RAISE EXCEPTION 'public.% pertenece a % y el rol % no es dueño ni tiene BYPASSRLS; RLS bloquearía al backend. Ejecuta la migración con el rol dueño.',
        table_name, owner_name, current_user;
    END IF;
  END LOOP;

  -- 2. Tablas y secuencias: sin privilegios para PUBLIC ni la Data API; RLS como barrera.
  FOREACH table_name IN ARRAY nova_tables LOOP
    relation := to_regclass(format('public.%I', table_name));
    CONTINUE WHEN relation IS NULL;
    EXECUTE format('REVOKE ALL ON TABLE %s FROM PUBLIC', relation);
    FOREACH api_role IN ARRAY present_roles LOOP
      EXECUTE format('REVOKE ALL ON TABLE %s FROM %I', relation, api_role);
    END LOOP;
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', relation);

    FOR sequence_name IN
      SELECT s.oid::regclass::text
      FROM pg_catalog.pg_depend d
      JOIN pg_catalog.pg_class s ON s.oid = d.objid AND s.relkind = 'S'
      WHERE d.refobjid = relation AND d.deptype IN ('a', 'i')
    LOOP
      EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC', sequence_name);
      FOREACH api_role IN ARRAY present_roles LOOP
        EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM %I', sequence_name, api_role);
      END LOOP;
    END LOOP;
  END LOOP;

  -- 3. Función del trigger de inventario (H7): sin EXECUTE para la Data API y
  --    search_path fijo; pg_temp va al final para que no pueda suplantar tablas.
  IF to_regprocedure('public.nova_actualizar_alerta_stock()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.nova_actualizar_alerta_stock() FROM PUBLIC;
    FOREACH api_role IN ARRAY present_roles LOOP
      EXECUTE format('REVOKE ALL ON FUNCTION public.nova_actualizar_alerta_stock() FROM %I', api_role);
    END LOOP;
    ALTER FUNCTION public.nova_actualizar_alerta_stock() SET search_path = pg_catalog, public, pg_temp;
  END IF;

  -- 4. Objetos futuros creados por este rol en public: sin concesiones
  --    automáticas a la Data API (Supabase las concede por defecto).
  FOREACH api_role IN ARRAY present_roles LOOP
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', api_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', api_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', api_role);
  END LOOP;
END
$migration$;
