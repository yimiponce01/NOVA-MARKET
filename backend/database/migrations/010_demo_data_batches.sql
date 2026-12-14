-- NOVA MARKET 010: lotes de datos DEMO.
-- nova:requires public.usuario, public.cliente, public.categoria, public.producto, public.proveedor, public.orden_compra, public.lote, public.caja, public.cierre_caja, public.venta, public.movimiento_inventario
--
-- Identifica de forma inequívoca los registros de demostración para que nunca
-- se presenten como información comercial real:
--   * lote_datos_demo registra cada lote (GENERADO por scripts/demo-data.js o
--     HEREDADO: filas DEMO-SEED creadas antes de esta migración).
--   * Las tablas raíz reciben id_lote_demo (NULL = dato real). Las tablas hijas
--     se identifican por su padre: detalle_venta, pago y comprobante por venta;
--     inventario y alerta_stock por producto; detalle_orden_compra por orden.
--   * ON DELETE RESTRICT: un lote no puede borrarse mientras tenga filas.
-- Solo añade estructura: no clasifica, inserta ni modifica datos. Las columnas
-- nuevas son NULL, así que todo lo existente sigue contando como real hasta que
-- se clasifique explícitamente.
-- Seguridad (igual que 008): RLS sin FORCE y sin privilegios para PUBLIC ni
-- para los roles de la Data API de Supabase, si existen.

CREATE TABLE IF NOT EXISTS public.lote_datos_demo (
  id_lote_demo SERIAL PRIMARY KEY,
  etiqueta VARCHAR(60) NOT NULL UNIQUE,
  tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('GENERADO', 'HEREDADO')),
  semilla VARCHAR(60),
  descripcion VARCHAR(255) NOT NULL,
  parametros JSONB,
  creado_en TIMESTAMP NOT NULL DEFAULT NOW()
);

DO $migration$
DECLARE
  marked_tables CONSTANT TEXT[] := ARRAY[
    'usuario', 'cliente', 'categoria', 'producto', 'proveedor', 'orden_compra',
    'lote', 'caja', 'cierre_caja', 'venta', 'movimiento_inventario'
  ];
  api_roles CONSTANT TEXT[] := ARRAY['anon', 'authenticated', 'service_role'];
  privileged BOOLEAN;
  owner_name TEXT;
  table_name TEXT;
  api_role TEXT;
BEGIN
  -- Mismo criterio que 008: RLS no debe bloquear al rol del backend.
  SELECT rolsuper OR rolbypassrls INTO privileged FROM pg_catalog.pg_roles WHERE rolname = current_user;
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO owner_name
  FROM pg_catalog.pg_class c WHERE c.oid = 'public.lote_datos_demo'::regclass;
  IF owner_name <> current_user AND NOT privileged THEN
    RAISE EXCEPTION 'public.lote_datos_demo pertenece a % y el rol % no es dueño ni tiene BYPASSRLS; ejecuta la migración con el rol dueño.',
      owner_name, current_user;
  END IF;

  FOREACH table_name IN ARRAY marked_tables LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS id_lote_demo INT REFERENCES public.lote_datos_demo(id_lote_demo) ON DELETE RESTRICT',
      table_name);
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I (id_lote_demo) WHERE id_lote_demo IS NOT NULL',
      'idx_' || table_name || '_lote_demo', table_name);
  END LOOP;

  ALTER TABLE public.lote_datos_demo ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public.lote_datos_demo FROM PUBLIC;
  REVOKE ALL ON SEQUENCE public.lote_datos_demo_id_lote_demo_seq FROM PUBLIC;
  FOREACH api_role IN ARRAY api_roles LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.lote_datos_demo FROM %I', api_role);
      EXECUTE format('REVOKE ALL ON SEQUENCE public.lote_datos_demo_id_lote_demo_seq FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;

COMMENT ON TABLE public.lote_datos_demo IS 'Lotes de datos de demostración. Las filas con id_lote_demo no son ventas ni datos comerciales reales.';
