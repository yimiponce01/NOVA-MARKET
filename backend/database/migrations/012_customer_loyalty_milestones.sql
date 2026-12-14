-- NOVA MARKET 012: registro de reconocimientos de fidelidad (hitos de compras).
-- nova:requires public.cliente
--
-- Cada fila indica que el cliente ya recibió la celebración de un hito
-- (500, 1000, 1500, 2000 compras pagadas acumuladas). La restricción UNIQUE
-- impide celebrar dos veces el mismo hito, también con consultas simultáneas.
-- El contador de compras NO se guarda ni se modifica aquí: se calcula siempre
-- desde public.venta. compras_al_reconocer solo documenta el valor observado.
-- No modifica datos existentes ni concede privilegios.

CREATE TABLE IF NOT EXISTS public.reconocimiento_fidelidad (
  id_reconocimiento BIGSERIAL PRIMARY KEY,
  id_cliente INTEGER NOT NULL
    REFERENCES public.cliente(id_cliente) ON DELETE CASCADE,
  hito INTEGER NOT NULL CHECK (hito >= 500 AND hito % 500 = 0),
  compras_al_reconocer INTEGER NOT NULL,
  reconocido_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_reconocimiento_cliente_hito UNIQUE (id_cliente, hito),
  CONSTRAINT ck_reconocimiento_compras CHECK (compras_al_reconocer >= hito)
);

DO $migration$
DECLARE
  api_roles CONSTANT TEXT[] := ARRAY['anon', 'authenticated', 'service_role'];
  privileged BOOLEAN;
  owner_name TEXT;
  api_role TEXT;
BEGIN
  -- Mismo criterio que 008 y 010: RLS sin FORCE no debe bloquear al rol del backend.
  SELECT rolsuper OR rolbypassrls INTO privileged FROM pg_catalog.pg_roles WHERE rolname = current_user;
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO owner_name
  FROM pg_catalog.pg_class c WHERE c.oid = 'public.reconocimiento_fidelidad'::regclass;
  IF owner_name <> current_user AND NOT privileged THEN
    RAISE EXCEPTION 'public.reconocimiento_fidelidad pertenece a % y el rol % no es dueño ni tiene BYPASSRLS; ejecuta la migración con el rol dueño.',
      owner_name, current_user;
  END IF;

  ALTER TABLE public.reconocimiento_fidelidad ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public.reconocimiento_fidelidad FROM PUBLIC;
  REVOKE ALL ON SEQUENCE public.reconocimiento_fidelidad_id_reconocimiento_seq FROM PUBLIC;
  FOREACH api_role IN ARRAY api_roles LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.reconocimiento_fidelidad FROM %I', api_role);
      EXECUTE format('REVOKE ALL ON SEQUENCE public.reconocimiento_fidelidad_id_reconocimiento_seq FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;

COMMENT ON TABLE public.reconocimiento_fidelidad IS 'Hitos de fidelidad ya celebrados por cliente. El contador de compras se calcula desde venta; esta tabla solo evita repetir la celebración.';
