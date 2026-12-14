-- NOVA MARKET: datos de cumpleaños y registro de felicitaciones.
-- Compatible con instalaciones donde fecha_nacimiento ya existe.

ALTER TABLE public.cliente
  ADD COLUMN IF NOT EXISTS fecha_nacimiento DATE,
  ADD COLUMN IF NOT EXISTS datos_verificados BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS verificado_en TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS consentimiento_datos_en TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.felicitacion_cumpleanos (
  id_felicitacion BIGSERIAL PRIMARY KEY,
  id_cliente INTEGER NOT NULL
    REFERENCES public.cliente(id_cliente) ON DELETE CASCADE,
  fecha_local DATE NOT NULL,
  creada_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_felicitacion_cliente_fecha
    UNIQUE (id_cliente, fecha_local)
);