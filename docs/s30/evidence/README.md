# Evidencia E2E — Sesión 30

El registro de instalación limpia para E04 se documenta por separado en [E04-validacion-clon-limpio.md](E04-validacion-clon-limpio.md). Ese informe consolida los resultados reales obtenidos desde el clon independiente `D:\VALIDACION-NOVA-MARKET`, sin agregar capturas nuevas ni reutilizar las del flujo previo como si fueran esa ejecución.

Ejecución del 2026-12-12 contra Supabase local temporal, PostgreSQL real (puerto local 54322), API Express local (4101), Vite (5174) y Microsoft Edge automatizado por CDP (9339). No se utilizó Supabase alojado, base principal, pasarela de pago ni SUNAT.

## Capturas

- `01-login-pos.png`: login aceptado por Supabase Auth y entrada al POS.
- `02-pos-open-with-catalog.png`: POS autenticado con caja de prueba abierta.
- `03-pos-product-search.png`: producto ficticio de PostgreSQL mostrado en búsqueda.
- `04-pos-cart.png`: detalle de venta y total antes del cobro.
- `05-pos-payment.png`: modal de pago efectivo ficticio.
- `06-pos-receipt-confirmed.png`: venta confirmada y boleta generada localmente.
- `07-postgresql-query-result.png`: resultado renderizado de la consulta directa a PostgreSQL.
- `08-negative-http-results.png`: respuestas de escenarios negativos observadas en el backend real.

## Resultado verificado

El flujo principal fue: inicio de sesión con Supabase Auth local, validación de token en `/api/auth/me`, apertura de caja, búsqueda, venta, detalle, pago efectivo ficticio con `Idempotency-Key`, confirmación, descuento de inventario y comprobante local. PostgreSQL confirmó PAGADA, S/ 11.80 en venta/pago/comprobante, una unidad descontada, stock 4 inmediatamente después del flujo y un movimiento de salida. Se comprobó una sola fila de pago y una sola de comprobante para esa venta. El valor de la clave idempotente no aparece en evidencia.

Casos negativos: sin autenticación (401); reutilización de clave con otro contenido (409, sin pago duplicado); comprobante de venta impaga (409, cero comprobantes); anulación con pago aprobado (409); y comprobante de venta de otro cajero (404, cero comprobantes).

## Datos residuales del entorno aislado

La automatización tuvo varios intentos antes de completar el flujo. Se conservaron 12 perfiles ficticios de Auth creados durante esos intentos. Dos borradores de esos intentos quedaron `EN_PROCESO`: venta 1 sin detalles, venta 2 con un detalle; ambos tienen cero pagos y cero comprobantes. No pertenecen al flujo principal verificado. La limpieza mediante rutas requería iniciar sesión cambiando contraseñas de esas cuentas ficticias; la revisión automática rechazó esa alteración de credenciales, por lo que no se ejecutó. No se modificó ningún registro real ni se borró ningún contenedor o volumen.

Los conteos posteriores incluyen fixtures negativos deliberados. `postgres-verification.sql` contiene consultas de solo lectura; `postgres-verification.json` y `e2e-results.json` guardan resultados sin contraseñas, tokens ni valores de claves. El pago es local, sin proveedor financiero; el comprobante se genera localmente y no se envía a SUNAT.

## Mapeo de evidencias a E01-E06

Esta ejecución del 2026-12-12 se realizó con Supabase local temporal, PostgreSQL real (puerto 54322), API local (4101), Vite (5174) y Edge automatizado. No se usó Supabase alojado, producción, pasarela de pago ni SUNAT.

| Archivo | Entregable | Qué demuestra y fuente |
|---|---|---|
| `01-login-pos.png` | E01, E02, E03, E05 | Inicio Supabase Auth y entrada al POS; captura Edge. |
| `02-pos-open-with-catalog.png` | E01, E02, E03, E05 | POS autenticado/catálogo; captura Edge. |
| `03-pos-product-search.png` | E01, E02, E03, E05 | Búsqueda de producto local; captura Edge. |
| `04-pos-cart.png` | E01, E02, E03, E05 | Detalle y total; captura Edge. |
| `05-pos-payment.png` | E01, E02, E03, E05 | Formulario de pago efectivo; captura Edge. |
| `06-pos-receipt-confirmed.png` | E01, E02, E03, E05 | Venta confirmada/comprobante generado localmente; captura Edge. |
| `07-postgresql-query-result.png` | E01, E02, E03, E05 | Resultado de una consulta SQL a PostgreSQL local, renderizado en página; no es Supabase Studio. |
| `08-negative-http-results.png` | E02, E03, E05 | Respuestas HTTP negativas observadas en API local. |
| `e2e-results.json` | E01, E02, E03, E05 | Registro estructurado del automatizador Edge/API. |
| `postgres-verification.json` | E01, E02, E03, E05 | Resultado estructurado de consultas PostgreSQL. |
| `postgres-verification.sql` | E02, E05 | Consultas de verificación de solo lectura, no migración. |
| `negative-verification.html` | E02, E03, E05 | Presentación de resultados negativos. |
| `postgres-verification.html` | E01, E02, E05 | Presentación local del resultado SQL. |
| `test-results.md` | E03, E05 | Comandos y conteos registrados de suites automatizadas previas. |

La instalación limpia de E04 tiene su propio [informe](E04-validacion-clon-limpio.md); las capturas y resultados descritos en esta página corresponden a la ejecución E2E anterior, no a aquella instalación. E06 sigue **PENDIENTE DE REVISIÓN REAL** en [`../FICHA-REVISION-PARES.md`](../FICHA-REVISION-PARES.md). Esta ejecución no prueba producción ni Supabase alojado. Los 12 perfiles ficticios y dos ventas `EN_PROCESO` descritos arriba son residuos del entorno aislado, no evidencia de ventas completadas.
