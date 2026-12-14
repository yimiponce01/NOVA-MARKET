-- NOVA MARKET 013: trazabilidad de inventario, devoluciones de pagos y SKU automático.
-- nova:requires public.movimiento_inventario
-- nova:requires public.pago
-- nova:requires public.cierre_caja
-- nova:requires public.reporte
--
-- 1. movimiento_inventario.direccion / stock_resultante: cada movimiento indica si
--    suma (ENTRADA) o resta (SALIDA) stock y el saldo que dejó. Las filas previas de
--    INGRESO y SALIDA_VENTA se completan con su dirección (determinada por el tipo);
--    los AJUSTE previos quedan con direccion NULL porque su sentido no se guardó y no
--    puede deducirse. stock_resultante queda NULL en todas las filas previas.
-- 2. devolucion_pago: devolución trazable de un pago APROBADO de una venta que no pudo
--    completarse. El pago original NO se modifica ni se elimina (historial intacto);
--    UNIQUE(id_pago) impide devolver dos veces el mismo pago.
-- 3. producto_sku_seq: secuencia para códigos NM-000001 cuando el usuario no escribe uno.
--    No modifica los códigos existentes; codigo_barra conserva su UNIQUE.
-- 4. Índice para consultar el historial de reportes por fecha.

ALTER TABLE public.movimiento_inventario ADD COLUMN IF NOT EXISTS direccion VARCHAR(10);
ALTER TABLE public.movimiento_inventario ADD COLUMN IF NOT EXISTS stock_resultante INTEGER;

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'ck_movimiento_direccion') THEN
    ALTER TABLE public.movimiento_inventario ADD CONSTRAINT ck_movimiento_direccion
      CHECK (direccion IS NULL OR direccion IN ('ENTRADA', 'SALIDA'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'ck_movimiento_stock_resultante') THEN
    ALTER TABLE public.movimiento_inventario ADD CONSTRAINT ck_movimiento_stock_resultante
      CHECK (stock_resultante IS NULL OR stock_resultante >= 0);
  END IF;
END
$constraints$;

UPDATE public.movimiento_inventario SET direccion = 'ENTRADA'
  WHERE direccion IS NULL AND tipo_movimiento = 'INGRESO';
UPDATE public.movimiento_inventario SET direccion = 'SALIDA'
  WHERE direccion IS NULL AND tipo_movimiento = 'SALIDA_VENTA';

COMMENT ON COLUMN public.movimiento_inventario.direccion IS 'ENTRADA suma stock, SALIDA lo resta. NULL solo en AJUSTE anteriores a la migración 013 (sentido no registrado).';
COMMENT ON COLUMN public.movimiento_inventario.stock_resultante IS 'Stock del producto tras el movimiento. NULL en movimientos anteriores a la migración 013.';

CREATE TABLE IF NOT EXISTS public.devolucion_pago (
  id_devolucion BIGSERIAL PRIMARY KEY,
  id_venta BIGINT NOT NULL REFERENCES public.venta(id_venta),
  id_pago BIGINT NOT NULL REFERENCES public.pago(id_pago),
  id_usuario INTEGER NOT NULL REFERENCES public.usuario(id_usuario),
  id_cierre INTEGER REFERENCES public.cierre_caja(id_cierre),
  monto NUMERIC(10,2) NOT NULL CHECK (monto > 0),
  metodo_pago VARCHAR(15) NOT NULL CHECK (metodo_pago IN ('EFECTIVO','TARJETA','YAPE','PLIN')),
  motivo VARCHAR(150) NOT NULL CHECK (char_length(btrim(motivo)) >= 3),
  fecha TIMESTAMP NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_devolucion_pago UNIQUE (id_pago)
);
CREATE INDEX IF NOT EXISTS idx_devolucion_venta ON public.devolucion_pago(id_venta);
CREATE INDEX IF NOT EXISTS idx_devolucion_cierre ON public.devolucion_pago(id_cierre);

CREATE SEQUENCE IF NOT EXISTS public.producto_sku_seq START WITH 1 MINVALUE 1 NO CYCLE;

CREATE INDEX IF NOT EXISTS idx_reporte_fecha ON public.reporte(fecha_generacion DESC, id_reporte DESC);

DO $migration$
DECLARE
  api_roles CONSTANT TEXT[] := ARRAY['anon', 'authenticated', 'service_role'];
  privileged BOOLEAN;
  owner_name TEXT;
  api_role TEXT;
BEGIN
  -- Mismo criterio que 008, 010 y 012: RLS sin FORCE no debe bloquear al rol del backend.
  SELECT rolsuper OR rolbypassrls INTO privileged FROM pg_catalog.pg_roles WHERE rolname = current_user;
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO owner_name
  FROM pg_catalog.pg_class c WHERE c.oid = 'public.devolucion_pago'::regclass;
  IF owner_name <> current_user AND NOT privileged THEN
    RAISE EXCEPTION 'public.devolucion_pago pertenece a % y el rol % no es dueño ni tiene BYPASSRLS; ejecuta la migración con el rol dueño.',
      owner_name, current_user;
  END IF;

  ALTER TABLE public.devolucion_pago ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public.devolucion_pago FROM PUBLIC;
  REVOKE ALL ON SEQUENCE public.devolucion_pago_id_devolucion_seq FROM PUBLIC;
  REVOKE ALL ON SEQUENCE public.producto_sku_seq FROM PUBLIC;
  FOREACH api_role IN ARRAY api_roles LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.devolucion_pago FROM %I', api_role);
      EXECUTE format('REVOKE ALL ON SEQUENCE public.devolucion_pago_id_devolucion_seq FROM %I', api_role);
      EXECUTE format('REVOKE ALL ON SEQUENCE public.producto_sku_seq FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;

COMMENT ON TABLE public.devolucion_pago IS 'Devoluciones trazables de pagos aprobados de ventas que no pudieron completarse. El pago original se conserva.';
COMMENT ON SEQUENCE public.producto_sku_seq IS 'Correlativo de SKU automáticos NM-000001; se saltan los códigos ya usados.';
