# Sesión 30 — Entregables y evidencias

Estado documental preparado a partir del árbol de trabajo y de las evidencias locales fechadas el 2026-12-12. Este paquete no declara cerrada la sesión: E06 requiere revisión humana real y el resto conserva las limitaciones de entorno descritas en cada documento.

| Entregable | Estado | Documento/evidencia |
|---|---|---|
| E01 Aplicación ejecutable | COMPLETADO Y VERIFICADO en entorno local aislado | [E01](E01-APLICACION.md), [capturas E2E](evidence/README.md) |
| E02 Contrato y persistencia | COMPLETADO Y VERIFICADO por inspección y evidencia E2E | [E02](E02-CONTRATO.md) |
| E03 Pruebas positivas y negativas | COMPLETADO Y VERIFICADO con alcance delimitado | [E03](E03-PRUEBAS.md), [resultados registrados](evidence/test-results.md) |
| E04 README e instalacion | DOCUMENTACION ACTUALIZADA; CLON LIMPIO PENDIENTE DE VALIDACION | [README raiz](../../README.md), [E04](E04-INSTALACION.md) |
| E05 Matriz y ADR-030 | COMPLETADO Y VERIFICADO documentalmente | [matriz](MATRIZ-TRAZABILIDAD.md), [ADR-030](ADR-030.md) |
| E06 Revisión por pares | PENDIENTE DE REVISIÓN HUMANA | [ficha](FICHA-REVISION-PARES.md) |

## Límites del registro

- La ejecución E2E fue local con Supabase local, backend, Vite y Edge; no se usó Supabase alojado ni producción.
- El flujo principal verificó una venta pagada de S/ 11.80, un pago, una boleta y un movimiento de salida. La evidencia SQL también registra stock final 2 después de escenarios negativos; el stock inmediatamente tras la venta principal fue 4.
- El entorno aislado conservó 12 perfiles ficticios de Auth y dos borradores `EN_PROCESO` residuales. No se limpiaron ni se alteraron credenciales.
- Las suites automatizadas usan `pg-mem` y mocks según el artefacto; no se presentan como E2E.
- Corepack tuvo problemas de permisos y acceso a caché/registro. Se ejecutaron los binarios equivalentes disponibles, no una instalación nueva.
- El build terminó correctamente con advertencia de tamaño de bundle.
- E06 queda abierto hasta que un revisor real complete nombre, fecha, versión, hallazgos y veredicto.

La [matriz](MATRIZ-TRAZABILIDAD.md) reúne requisito, implementación, prueba y evidencia. El [índice de evidencias](evidence/README.md) describe el origen de cada archivo. Las matrices y ADR S28/S29 permanecen como documentos históricos sin cambios.
La documentacion de E04 ya incluye clonacion PowerShell, puertos coherentes y configuracion local. Sigue sin aprobarse: hay que publicar un commit que incluya `backend/database/migrations/004_sales_payment_idempotency.sql` y completar la instalacion desde ese clon limpio.
