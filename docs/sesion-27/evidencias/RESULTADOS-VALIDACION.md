# Evidencia de validación S27

**Fecha de ejecución:** 2026-12-12 (America/Lima).
**Rama:** `main`.
**Base antes de S27:** `3c14531ec59aa87ad3fdac1f39c23f5699c2bc20`.
**Base PostgreSQL real:** instancia exclusiva de pruebas `nova_market_test`, PostgreSQL 16, conexión por `127.0.0.1:55432`; no se imprimen credenciales.

## Comandos y resultados

| Comando | Resultado | Alcance y límite |
|---|---|---|
| `node --check` sobre helpers, servicios, pruebas backend e harness JavaScript S27 | Aprobado antes de las suites | Sintaxis JavaScript; no acredita por sí sola ejecución funcional. |
| `node --test tests/maintainability.s27.test.js` | **6 aprobadas, 0 fallidas** | Paridad IGV, acumulación en céntimos, reglas de pago, movimientos/alertas, DTO real de `getSale`, sustitución del puerto mediante fake. |
| `corepack pnpm test` en `backend` | **67 aprobadas, 0 fallidas, 0 omitidas** | Incluye integración con `pg-mem`, ventas, inventario, pagos, reportes, autenticación y regresiones. Los mensajes `simulated isolated-test database failure` y registros de rechazo de auth son escenarios negativos deliberados cuyos tests pasaron. |
| `corepack pnpm test` en `frontend` | **13 aprobadas, 0 fallidas** | Vitest; no es E2E de navegador real. |
| `corepack pnpm build` en `frontend` | **Aprobado** | Vite produjo build. Advertencia existente: chunk JS de 504.65 kB minificado supera el umbral de 500 kB. |
| `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tests\postgres\test-s27.ps1` desde `backend` | **Aprobado** | PostgreSQL 16 real aislado: servicio aplica movimiento y alerta, registra auditoría, y un ajuste que dejaría stock negativo revierte sin movimiento/auditoría extra. Fixtures se limpian al final. No ejecuta migraciones. |
| `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tests\postgres\test.ps1` desde `backend` | **Aprobado** | Regresión existente: reportes, catálogo y creación idempotente; verifica bloqueo de cierre de caja/creación concurrente, replay y rollback en DB aislada. El reporte confirmó cero fixtures para su rollback y los validadores informaron limpieza de fixtures. |

## Límites de evidencia

- Los tests de backend oficiales utilizan principalmente `pg-mem`; los dos comandos PostgreSQL se reportan separadamente como base real aislada.
- El harness `test.ps1` tiene un fallback que aplica migraciones aisladas si faltan; esta ejecución no mostró eventos `Migration applied`, y la migración 005 ya estaba registrada. No se ejecutaron migraciones en esta validación.
- El test PostgreSQL S27 no es de concurrencia y no mide rendimiento.
- No se ejecutó un nuevo flujo manual ni E2E de navegador del POS.
- No se generaron capturas; no se presentan capturas ficticias.
- No se ejecutaron migraciones, seeds ni pruebas contra producción/Supabase Cloud.
- No se realizó revisión por pares. Nombre, fecha y veredicto de un compañero quedan pendientes.
- Los documentos de guía, código docente y plantillas indicados por nombre no estaban disponibles en los adjuntos inspeccionables durante esta ejecución; la valoración académica se basa en los requisitos incluidos en el encargo y debe cotejarse con el material oficial.
- No había validador Mermaid instalado/configurado; se revisó manualmente la sintaxis y las referencias del diagrama, pero no se ejecutó un parser Mermaid.

## Autoevaluación preliminar

**16/20, provisional**: pertinencia técnica 6/7; completitud/coherencia 5/6; trazabilidad/evidencia 3/4; reproducibilidad/revisión 2/3. No se concede cumplimiento literal a RF-PRIO-01; la revisión humana sigue pendiente. Esta puntuación no es calificación del docente.
