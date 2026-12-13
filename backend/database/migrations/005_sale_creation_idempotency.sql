CREATE TABLE public.venta_idempotencia (
  id_usuario INTEGER NOT NULL REFERENCES public.usuario(id_usuario) ON DELETE CASCADE,
  clave UUID NOT NULL,
  huella VARCHAR(64) NOT NULL CHECK (char_length(huella) = 64),
  id_venta BIGINT NOT NULL REFERENCES public.venta(id_venta) ON DELETE CASCADE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT pk_venta_idempotencia PRIMARY KEY (id_usuario, clave)
);

CREATE INDEX idx_venta_idempotencia_venta
  ON public.venta_idempotencia (id_venta);

ALTER TABLE public.venta_idempotencia ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.venta_idempotencia FROM PUBLIC;

DO $migration$
DECLARE
  api_role TEXT;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.venta_idempotencia FROM %I', api_role);
    END IF;
  END LOOP;
END
$migration$;
