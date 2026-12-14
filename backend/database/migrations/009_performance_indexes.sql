-- NOVA MARKET 009: índices de rendimiento (H6).
-- nova:requires public.pago, public.comprobante, public.venta, public.movimiento_inventario
--
-- Cada índice se crea solo si no existe ya un índice válido, no parcial, cuyas
-- primeras columnas sean las mismas (evita duplicados con otro nombre).
--   pago(id_venta)               pagos de una venta, anulación, cuadre de caja.
--   comprobante(id_venta)        emisión y consulta del comprobante de una venta.
--   venta(estado, fecha_hora)    reportes y panel: estado='PAGADA' por rango de fechas.
--   movimiento_inventario(fecha) listado reciente sin filtro de producto.
-- Descartado: venta(id_cliente). Ninguna consulta filtra por ese campo y no se
-- borran clientes; solo añadiría costo de escritura.
-- Los índices se crean dentro de la transacción del migrador (sin CONCURRENTLY):
-- bloquean escrituras en la tabla mientras se construyen.

CREATE FUNCTION pg_temp.nova_create_index_if_missing(index_name TEXT, target REGCLASS, columns TEXT[])
RETURNS VOID LANGUAGE plpgsql AS $function$
DECLARE
  wanted SMALLINT[] := ARRAY[]::SMALLINT[];
  column_name TEXT;
  column_number SMALLINT;
BEGIN
  FOREACH column_name IN ARRAY columns LOOP
    SELECT a.attnum INTO column_number FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = target AND a.attname = column_name AND NOT a.attisdropped;
    IF column_number IS NULL THEN
      RAISE EXCEPTION 'La columna % no existe en %', column_name, target;
    END IF;
    wanted := wanted || column_number;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_index i
    WHERE i.indrelid = target AND i.indisvalid AND i.indpred IS NULL AND i.indexprs IS NULL
      AND (i.indkey::SMALLINT[])[0:array_length(wanted, 1) - 1] = wanted
  ) THEN
    RAISE NOTICE 'Índice equivalente a %(%) ya existe; se omite %', target, array_to_string(columns, ', '), index_name;
    RETURN;
  END IF;
  EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %s (%s)', index_name, target,
    (SELECT string_agg(format('%I', c), ', ') FROM unnest(columns) AS c));
END
$function$;

SELECT pg_temp.nova_create_index_if_missing('idx_pago_venta', 'public.pago', ARRAY['id_venta']);
SELECT pg_temp.nova_create_index_if_missing('idx_comprobante_venta', 'public.comprobante', ARRAY['id_venta']);
SELECT pg_temp.nova_create_index_if_missing('idx_venta_estado_fecha', 'public.venta', ARRAY['estado', 'fecha_hora']);
SELECT pg_temp.nova_create_index_if_missing('idx_mov_fecha', 'public.movimiento_inventario', ARRAY['fecha']);

DROP FUNCTION pg_temp.nova_create_index_if_missing(TEXT, REGCLASS, TEXT[]);
