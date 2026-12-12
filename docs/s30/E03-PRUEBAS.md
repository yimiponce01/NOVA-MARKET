# E03 — Pruebas positivas y negativas

**Estado:** COMPLETADO Y VERIFICADO para los comandos y artefactos registrados; cada prueba conserva el alcance de su entorno. Un test con `pg-mem` o mocks no se etiqueta como E2E.

| Escenario | Automatizada | Ejecución navegador/API/PostgreSQL | Evidencia/alcance |
|---|---|---|---|
| Venta completada y comprobante | `flujo completo de apertura, venta, pago, inventario, comprobante y cierre` | Sí, POS local | Capturas 01–07 y JSON; PostgreSQL local |
| Comprobante de venta propia | Test Supertest `cajero emite comprobante de su propia venta pagada` | Sí, caso principal | Venta principal respondió 201 |
| Venta ajena, inexistente o impaga | Tests Supertest de autorización y venta no pagada/inexistente | Sí, respuestas HTTP locales | Venta ajena 404; impaga 409; cero comprobantes rechazados |
| Pago repetido con misma clave | Test backend de reintento de pago | En flujo E2E se observó una clave y un pago, pero no se registró reintento idéntico aislado | pg-mem/Supertest más persistencia real inicial |
| Clave con contenido diferente | Test backend y escenario HTTP negativo | Sí | 409 `IDEMPOTENCY_KEY_REUSED`, un pago |
| Confirmación reintentada/rollback | Test backend de fallo y reintento | No en navegador E2E | Supertest/pg-mem |
| Venta pagada sin comprobante recuperable | Test backend y `posRecovery.test.jsx` | No como E2E real | Frontend usa mock de `useApi` |
| Error de emisión y reintentos | Test backend | No | Supertest/pg-mem |
| Cancelación con pago aprobado | Test backend | Sí, HTTP negativo local | 409 `SALE_HAS_PAYMENT` |
| Auth y roles | Integración backend y `app.test.jsx` | E2E valida cuenta CAJERO local; no se registra administrador en browser | Auth frontend simula proveedor en unit tests |
| Recuperación visual del POS | Dos pruebas `posRecovery.test.jsx` | No E2E real | JSDOM, API simulada |
| Reportes | Seis pruebas en `reports.test.js` | No PostgreSQL real | Unitarias de estrategia/servicio |

## Comandos y resultados registrados

- Backend, desde `backend`: `node --test --test-concurrency=1` — 43 aprobadas, 0 fallidas. Equivale al script `pnpm test` de `backend/package.json`.
- Frontend, desde `frontend`: `vitest run` — 9 aprobadas, 0 fallidas. Equivale al script `pnpm test`.
- Build, desde `frontend`: `vite build` — completado con advertencia de chunk mayor a 500 kB.
- Corepack encontró problemas de permisos en caché y acceso al registro; se ejecutaron binarios ya instalados equivalentes, sin instalación adicional.

Estos conteos proceden del informe de ejecución anterior; no se ejecutaron suites durante este trabajo documental. La salida completa por test no está archivada aquí. Detalle: [evidence README](evidence/README.md) y [registro de pruebas](evidence/test-results.md).
