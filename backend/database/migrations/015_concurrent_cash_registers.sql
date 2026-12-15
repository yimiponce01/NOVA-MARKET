-- NOVA MARKET: varias cajas abiertas a la vez, un turno por caja y un turno por cajero.
-- nova:requires public.caja, public.cierre_caja
--
--  * uq_turno_abierto (001) ya impide dos turnos abiertos en la misma caja; se conserva.
--  * Nuevo: un cajero solo puede tener un turno abierto. Así su turno, sus ventas y su
--    cierre se identifican sin ambigüedad cuando hay varias cajas abiertas.
--  * Se añade la caja CAJA-02 para que dos cajeros puedan trabajar a la vez. No se
--    modifica ni se borra ningún turno, venta ni movimiento histórico.
-- El ejecutor la aplica dentro de una transacción.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.cierre_caja WHERE estado = 'ABIERTA'
    GROUP BY id_usuario HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Hay cajeros con más de un turno abierto: ciérralos antes de aplicar 015.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_turno_abierto_usuario
  ON public.cierre_caja (id_usuario) WHERE estado = 'ABIERTA';

-- CAJA-01 solo se crea si falta (instalación nueva), para que conserve el primer id.
INSERT INTO public.caja (codigo, descripcion, estado)
VALUES ('CAJA-01', 'Caja principal', 'DISPONIBLE'), ('CAJA-02', 'Caja secundaria', 'DISPONIBLE')
ON CONFLICT (codigo) DO NOTHING;
