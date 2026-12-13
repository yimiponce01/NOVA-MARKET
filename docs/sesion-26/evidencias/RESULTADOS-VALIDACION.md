# Evidencia de validación S26

Los resultados siguientes corresponden a comandos ejecutados en el árbol de trabajo de esta integración. No son capturas de navegador ni una aprobación por pares.

| Comprobación | Comando | Resultado observado |
|---|---|---|
| Suite backend completa | `corepack.cmd pnpm test` desde `backend` | 61 pruebas aprobadas, 0 fallidas; incluye configuración, Auth, pagos, CSV, catálogo, reportes y ventas. |
| API/integración backend | Incluida en `corepack.cmd pnpm test` desde `backend` | 31 pruebas de integración aprobadas; incluye creación inicial, replay 200, conflicto 409, clave ausente/inválida y error de persistencia sin filtrado. |
| Suite frontend completa | `corepack.cmd pnpm test` desde `frontend` | 3 archivos, 13 pruebas aprobadas; incluye recuperación tras respuesta perdida y aislamiento de la clave por usuario. |
| Recuperación POS | `.\node_modules\.bin\vitest.cmd run src/test/posRecovery.test.jsx` desde `frontend` | 1 archivo, 4 pruebas aprobadas; comprueba reintento tras recarga con la misma clave y que otra cuenta no recupere la operación pendiente. |
| Integración real PostgreSQL 16 | `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tests\postgres\test.ps1` desde `backend` | Exit code 0. Reportes, productos e idempotencia de ventas pasaron contra `nova_market_test` por loopback `127.0.0.1:55432`. |
| Migración y seguridad DB | Incluida en el comando PostgreSQL aislado | `005_sale_creation_idempotency.sql` se aplicó y registró; se verificaron RLS, ausencia de privilegios a PUBLIC/roles API, replay, huella conflictiva, clave por usuario, reutilización de borrador, solicitudes simultáneas, serialización con cierre de caja y rollback. |

El primer intento de la prueba PostgreSQL encontró que el código fixture excedía `caja.codigo VARCHAR(10)`; se redujo únicamente el identificador ficticio y se repitió el harness completo, que terminó exitosamente. El primer uso del emulador `pg-mem` mostró su falta de soporte para RLS/`DO` y `char_length`; el test emulado omite esos fragmentos/relaja solo esa aserción en memoria, mientras PostgreSQL real ejecuta la migración completa.

## Referencias de verificación

- Solicitud inicial, replay, conflicto de contenido y validación de clave: `backend/tests/integration.test.js`, test `creación idempotente repite el resultado y rechaza reutilizar la clave con otro contenido` y test `creación idempotente requiere una clave UUID válida`.
- Reintento idéntico simultáneo, clave separada por usuario, borrador activo, bloqueo de caja y rollback tras fallo de escritura: `backend/tests/postgres/validate-sale-idempotency.mjs`. El harness consulta PostgreSQL para comprobar conteos y estados antes de limpiar sus fixtures.
- Respuesta perdida y recarga, continuidad de la misma clave, y aislamiento entre dos usuarios de un navegador: `frontend/src/test/posRecovery.test.jsx`.
- Respuesta con comprobante recuperado y no duplicación de efectos: pruebas existentes de ventas/comprobantes en `backend/tests/integration.test.js` y recuperación POS en `frontend/src/test/posRecovery.test.jsx`.
- Restricciones de configuración: suite backend completa (`backend/tests/config.test.js` y pruebas de arranque existentes).
- Arquitectura/diagrama y matriz: `DIAGRAMAS.md`, `componentes_s26.mmd`, `secuencias_s26.mmd` y `TRAZABILIDAD.md`.

Estas referencias permiten reproducir las aserciones; no se presentan como capturas HTTP ni como exportaciones de filas que no se conservaron.

## Limitaciones

- No se ejecutó Playwright ni un navegador real para este cambio. El reintento tras recarga se verificó mediante Vitest/jsdom.
- El backend de prueba utiliza el simulador de identidad Supabase ya existente; no se probó una cuenta Supabase Cloud.
- PostgreSQL es una base de pruebas aislada; no se ejecutó la migración contra Supabase alojado ni contra datos de demostración.
- La validación de permisos directos de los roles anon/authenticated/service_role depende de la presencia de esos roles del proyecto; el harness comprueba RLS y la migración ejecuta `REVOKE` solo para roles existentes.
- La revisión académica humana por pares continúa pendiente.
