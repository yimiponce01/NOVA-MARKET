# Sesión 30 — Entregables y evidencias

Estado documental y evidencias locales actualizados el 2026-12-12. E04 quedó completado tras la instalación limpia y el recorrido funcional desde un clon independiente. E06 sigue pendiente de una revisión humana real; los demás entregables conservan los límites indicados en cada documento.

| Entregable | Estado | Documento/evidencia |
|---|---|---|
| E01 Aplicación ejecutable | COMPLETADO Y VERIFICADO en entorno local aislado | [E01](E01-APLICACION.md), [capturas E2E](evidence/README.md) |
| E02 Contrato y persistencia | COMPLETADO Y VERIFICADO por inspección y evidencia E2E | [E02](E02-CONTRATO.md) |
| E03 Pruebas positivas y negativas | COMPLETADO Y VERIFICADO con alcance delimitado | [E03](E03-PRUEBAS.md), [resultados registrados](evidence/test-results.md) |
| E04 README e instalación reproducible | COMPLETADO Y VERIFICADO en clon limpio, commit base `6c4f046` | [README raíz](../../README.md), [E04](E04-INSTALACION.md), [informe de validación](evidence/E04-validacion-clon-limpio.md) |
| E05 Matriz y ADR-030 | COMPLETADO Y VERIFICADO documentalmente | [matriz](MATRIZ-TRAZABILIDAD.md), [ADR-030](ADR-030.md) |
| E06 Revisión por pares | PENDIENTE DE REVISIÓN HUMANA | [ficha](FICHA-REVISION-PARES.md) |

## Límites del registro

- La ejecución E2E fue local con Supabase local, backend, Vite y Edge; no se usó Supabase alojado ni producción.
- El flujo principal verificó una venta pagada de S/ 11.80, un pago, una boleta y un movimiento de salida. La evidencia SQL también registra stock final 2 después de escenarios negativos; el stock inmediatamente tras la venta principal fue 4.
- El entorno aislado conservó 12 perfiles ficticios de Auth y dos borradores `EN_PROCESO` residuales. No se limpiaron ni se alteraron credenciales.
- Las suites automatizadas usan `pg-mem` y mocks según el artefacto; no se presentan como E2E.
- Corepack tuvo problemas de permisos y acceso a caché/registro. Se ejecutaron los binarios equivalentes disponibles, no una instalación nueva.
- El build terminó correctamente con advertencia de tamaño de bundle.
- E04 se validó desde `D:\VALIDACION-NOVA-MARKET` en el commit base `6c4f04666467a88cdc7f7be5757d263758c49c31`: migraciones, Auth, flujo POS, persistencia PostgreSQL, suites, smoke y build. El [informe E04](evidence/E04-validacion-clon-limpio.md) distingue cada evidencia y las incidencias.
- E06 queda abierto hasta que un revisor real complete nombre, fecha, versión, hallazgos y veredicto.

La [matriz](MATRIZ-TRAZABILIDAD.md) reúne requisito, implementación, prueba y evidencia. El [índice de evidencias](evidence/README.md) describe el origen de cada archivo. Las matrices y ADR S28/S29 permanecen como documentos históricos sin cambios.
La documentacion de E04 ya incluye clonacion PowerShell, puertos coherentes y configuracion local. Sigue sin aprobarse: hay que publicar un commit que incluya `backend/database/migrations/004_sales_payment_idempotency.sql` y completar la instalacion desde ese clon limpio.
