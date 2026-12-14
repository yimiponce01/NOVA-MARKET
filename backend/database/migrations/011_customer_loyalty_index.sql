-- NOVA MARKET 011: índice para el contador anual de fidelización.
-- nova:requires public.venta
--
-- El contador cuenta las ventas PAGADAS de un cliente dentro del año de Lima:
--   WHERE id_cliente = $1 AND estado = 'PAGADA' AND fecha_hora >= $2 AND fecha_hora < $3
-- El índice parcial solo contiene ventas pagadas con cliente, por lo que es
-- pequeño frente a la tabla completa (la mayoría de ventas de mostrador no
-- identifica cliente). También sirve a los análisis por cliente.
-- No crea tablas ni modifica datos. La meta (500 compras) vive en el backend;
-- no se implementan felicitaciones ni recompensas.

CREATE INDEX IF NOT EXISTS idx_venta_cliente_pagada
  ON public.venta (id_cliente, fecha_hora)
  WHERE estado = 'PAGADA' AND id_cliente IS NOT NULL;
