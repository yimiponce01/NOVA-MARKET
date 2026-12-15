-- Reversión de 016. Ejecutar manualmente; no la aplica scripts/migrate.js.
-- Despliega antes un backend que no consulte ajuste_compras_demo.
-- Solo elimina los ajustes DEMO: no toca ventas, clientes ni ningún dato real.
BEGIN;
DROP TABLE IF EXISTS public.ajuste_compras_demo;
DELETE FROM public.schema_migration WHERE nombre = '016_demo_purchase_adjustments.sql';
COMMIT;
