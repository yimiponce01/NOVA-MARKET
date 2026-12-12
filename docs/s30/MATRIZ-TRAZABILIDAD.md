# Sesión 30 — Matriz de trazabilidad

No se encontraron identificadores RF/RNF formales específicos de PI4 en los artefactos revisados. Para evitar inventarlos, se traza con los códigos oficiales de entregable E01–E06 y subrequisitos descriptivos.

| Requisito | Implementación/interfaz | Contrato/persistencia | Prueba | Evidencia | Estado/límite |
|---|---|---|---|---|---|
| E01: app ejecutable y login | `frontend/src/pages/PosPage.jsx`, contexto Auth | Supabase Auth; `GET /api/auth/me`; `usuario.auth_user_id`, `rol` | Tests Auth; E2E local | `01-login-pos.png`, `e2e-results.json` | Verificado local, no producción |
| E01: venta GUI→API→datos→GUI | `PosPage.jsx` | Caja, productos, ventas, pagos, confirmar, comprobantes; tablas `venta`, `detalle_venta`, `pago`, `inventario`, `movimiento_inventario`, `comprobante` | Test flujo backend; E2E | Capturas 02–07, SQL/JSON | Venta local verificada |
| E02: contratos/validaciones POS | `PosPage.jsx`, `sales.routes.js` y rutas de caja/productos/comprobantes | Solicitudes/códigos en [E02](E02-CONTRATO.md) | Integration tests y HTTP negativo | Captura 08 y resultados JSON | Código y ejecución registrados |
| E02: propiedad, pago e idempotencia | `sales.service.js`, rutas/servicios de ventas y recibos | `venta.id_usuario`; `pago.idempotency_key`; migraciones 001/004 | Tests autorización/idempotencia/recuperación | `postgres-verification.json`, HTTP | Verificado; fallos de transacción usan pg-mem |
| E03: positivos y negativos | `backend/tests/integration.test.js`, `reports.test.js`, `producto.s29.test.js`; `frontend/src/test/app.test.jsx`, `posRecovery.test.jsx` | Scripts package.json | 43 backend y 9 frontend reportadas; alcance en [E03](E03-PRUEBAS.md) | `evidence/test-results.md`, resultados E2E | Resultados registrados; capas simuladas señaladas |
| E04: instalacion/configuracion | README, package manifests, `.env.example`, Compose y Supabase CLI | Migraciones 001-004 | Suites/build reportados; clon limpio pendiente | [README](../../README.md), [E04](E04-INSTALACION.md) | Documentacion actualizada; requiere commit con 004 y validacion desde clon limpio |
| E05: trazabilidad y decisiones | Esta matriz, [ADR-030](ADR-030.md); ADR-028/029 históricos | [API](../API.md), [arquitectura](../ARQUITECTURA.md) | Referencias cruzadas a suites/evidencia | Docs y capturas enlazadas | Documento completado; no se crearon RF/RNF nuevos |
| E06: revisión identificada | [Ficha de pares](FICHA-REVISION-PARES.md), formato inspirado en S29 | Versión sin commit pendiente de identificación por revisor | No hay revisión real aportada | No existe acta de revisión | Pendiente revisión humana; no aprobado |

Esta matriz no reemplaza las matrices históricas S28/S29, que permanecen sin cambios.
