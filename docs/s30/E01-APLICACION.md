# E01 — Aplicación básica ejecutable

**Estado:** COMPLETADO Y VERIFICADO en el entorno local aislado documentado. No implica verificación de una instalación limpia ni de producción.

## Entorno observado

La ejecución registrada el 2026-12-12 usó Supabase local (PostgreSQL en puerto 54322), backend Express en `http://localhost:4101`, Vite en `http://localhost:5174` y Edge headless automatizado. No hubo proveedor de pagos ni envío a SUNAT.

Para reproducir en una copia preparada: iniciar Docker Desktop, levantar Supabase local con Supabase CLI, configurar frontend y backend con URL/clave publicable del mismo proyecto local y conexión PostgreSQL local, aplicar migraciones solo en una base local aislada, arrancar backend y frontend y abrir el POS con una cuenta de prueba vinculada a perfil. Comandos y distinción de entornos: [README](../../README.md) y [E04](E04-INSTALACION.md). No reproducir contra una base compartida.

## Recorrido observado

La captura `01-login-pos.png` y `e2e-results.json` registran login aceptado por Supabase Auth, `/api/auth/me` con 200 y acceso a `/pos`. Las capturas 02–06 muestran apertura/catálogo, búsqueda, carrito, pago en efectivo y comprobante confirmado. La venta principal fue ID 3, una unidad por S/ 11.80. La consulta PostgreSQL confirma estado `PAGADA`, un pago `APROBADO`, una BOLETA `B099-00000001`, un movimiento de salida, una clave idempotente y stock 4 inmediatamente tras esa venta.

`postgres-verification.json` informa stock actual 2 en la verificación posterior porque los casos negativos/fixtures también consumieron unidades. No se debe confundir ese conteo posterior con el valor inmediatamente posterior al flujo principal. La evidencia no demuestra emisión fiscal: SUNAT está fuera del flujo.

## Artefactos

Ver el [índice de evidencias E2E](evidence/README.md), que identifica capturas y fuentes. Son resultados reales del ejercicio previo; no se crearon capturas nuevas para este documento.
