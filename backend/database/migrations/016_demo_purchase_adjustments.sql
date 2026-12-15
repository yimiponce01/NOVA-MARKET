-- NOVA MARKET 016: ajustes DEMO (ficticios) del contador anual de compras.
-- nova:requires public.cliente
--
-- Cada fila suma una cantidad FICTICIA, de demostración, al contador anual que
-- muestra la ficha del cliente: compras reales (public.venta) + ajuste DEMO.
-- No es una venta: no interviene en caja, ingresos, stock, pagos, reportes ni en
-- los hitos de fidelidad. UNIQUE(id_cliente, anio) impide duplicar el ajuste.
-- La tabla se crea vacía; los ajustes se registran con scripts/demo-purchase-adjustment.js.
-- Reversión: database/rollback/016_demo_purchase_adjustments.sql.

CREATE TABLE IF NOT EXISTS public.ajuste_compras_demo (
  id_ajuste BIGSERIAL PRIMARY KEY,
  id_cliente INTEGER NOT NULL
    REFERENCES public.cliente(id_cliente) ON DELETE CASCADE,
  anio INTEGER NOT NULL CHECK (anio BETWEEN 2000 AND 9999),
  cantidad INTEGER NOT NULL CHECK (cantidad > 0),
  tipo VARCHAR(20) NOT NULL DEFAULT 'DEMO_FICTICIO' CHECK (tipo = 'DEMO_FICTICIO'),
  motivo VARCHAR(250) NOT NULL,
  fecha_referencia DATE NOT NULL,
  registrado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_ajuste_compras_demo UNIQUE (id_cliente, anio)
);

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
  FROM pg_catalog.pg_class c WHERE c.oid = 'public.ajuste_compras_demo'::regclass;
  IF owner_name <> current_user AND NOT privileged THEN
    RAISE EXCEPTION 'public.ajuste_compras_demo pertenece a % y el rol % no es dueño ni tiene BYPASSRLS; ejecuta la migración con el rol dueño.',
      owner_name, current_user;
  END IF;

  ALTER TABLE public.ajuste_compras_demo ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public.ajuste_compras_demo FROM PUBLIC;
  REVOKE ALL ON SEQUENCE public.ajuste_compras_demo_id_ajuste_seq FROM PUBLIC;
  FOREACH api_role IN ARRAY api_roles LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.ajuste_compras_demo FROM %I', api_role);
      EXECUTE format('REVOKE ALL ON SEQUENCE public.ajuste_compras_demo_id_ajuste_seq FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;

COMMENT ON TABLE public.ajuste_compras_demo IS 'DEMO/FICTICIO: cantidades de demostración sumadas al contador anual de compras del cliente. No son ventas.';
