# Matriz de trazabilidad - Sesión 26

| Requisito | Componente | Prueba o evidencia |
|---|---|---|
| Separar entrada, aplicación y persistencia | `sales.routes.js`, `sale-creation.service.js`, `ISaleRepository.js`, `sale.repository.js`, `composition.js` | Integración de `POST /api/ventas`; código y [diagrama de dependencias](DIAGRAMAS.md#dependencias). |
| Validar solicitud en backend | Zod de la ruta y `validateIdempotencyKey` | Integración: cuerpo inválido devuelve `422 VALIDATION_ERROR`; clave ausente y formato inválido devuelven 400/422. |
| Autorización existente por rol | `authenticate` y `authorize('CAJERO')` | Integración: llamada con rol de almacén devuelve `403 FORBIDDEN`. |
| Resultado solo tras persistencia | `SaleRepository.createDraft` transaccional | Integración: respuesta 201, DTO con ID persistido; migración y secuencia normal documentadas. |
| Evitar duplicado por repetición equivalente | `venta_idempotencia`, índice único por usuario y clave | `pg-mem`: repetición secuencial. PostgreSQL real: dos POST concurrentes devuelven el mismo ID, con una fila de venta y una de idempotencia (`backend/tests/postgres/validate-sale-idempotency.mjs`). |
| Rechazar clave usada con otra operación | Huella SHA-256 de `cashRegisterId` y conflicto de aplicación | `pg-mem` y PostgreSQL real: misma clave con otra caja devuelve `409 IDEMPOTENCY_KEY_REUSED`; los conteos no aumentan. |
| Rollback y error público sin detalle técnico | Transacción y `errorHandler` común | Integración aislada: persistencia simulada devuelve 500 genérico, se conserva error solo en logger. |
| Configuración obligatoria validada antes del arranque | `assertRuntimeEnv()` y `server.js` | `backend/tests/producto.s29.test.js`: TC-07 comprueba configuración inválida al iniciar. |
| Secretos fuera de código y control de versiones | `.gitignore`, `.env.example`, validación de entorno | Inspección de configuración: `.env`/`.env.*` ignorados y excepción solo para `.env.example`; ejemplos sin valores secretos. |
| Mantener integraciones externas veraces | Caso de uso sin llamadas a proveedores | El flujo no configura ni afirma aceptación externa; el resto de pagos/comprobantes conserva su estado existente. |
| Documentar contrato, secuencias y decisión | `CONTRATO-VENTA.md`, `DIAGRAMAS.md`, `ADR-026-VENTA-IDEMPOTENCIA.md` | Documentos enlazados desde este README y matriz. |

La ejecución real y su limpieza de fixtures están descritas en el [README de Sesión 26](README.md#evidencia-postgresql-real). La prueba concurrente real no es una prueba de carga.
