# Matriz de trazabilidad S29 — productos

Esta matriz refleja el código y verificaciones del cierre S29. Las evidencias 01–11 se conservan; sus afirmaciones de estado son históricas cuando difieren de la evidencia 12. Los números de línea de código se omiten aquí para evitar referencias frágiles; las rutas indican los artefactos comprobados.

| Requisito / regla | Interfaz / contrato | Implementación | Prueba ejecutada | Evidencia y estado |
|---|---|---|---|---|
| Crear producto válido y persistir inventario inicial | `POST /api/productos`, esquema de creación y DTO | `backend/src/routes/catalog.routes.js`; `backend/src/validators/product.validator.js`; `backend/src/services/catalog.service.js`; `backend/src/repositories/product.repository.js` | TC-01 en `producto.s29.test.js`; PostgreSQL real en harness aislado | Evidencia 10 y 12. **Verificado** en memoria y PostgreSQL aislado. |
| Categoría debe existir al crear | `categoryId`; HTTP 422 `VALIDATION_ERROR` | Repositorio de creación; validación previa/FK | TC-05; prueba PostgreSQL de categoría inexistente | Evidencia 10 y 12. **Verificado**, sin persistencia/auditoría ante rechazo. |
| Categoría debe existir al actualizar | `PUT /api/productos/:id`; 422 con error de `categoryId` | `backend/src/services/catalog.service.js`; consulta de categoría y traducción de FK | Prueba PUT con ID positivo inexistente, contra servicio/repositorio y PostgreSQL | Evidencia 12. **Verificado**, no crea auditoría ni cambia producto. |
| Producto inexistente al actualizar | PUT; 404 `PRODUCT_NOT_FOUND` | `backend/src/services/catalog.service.js` | Cubierto por contrato de servicio existente/revisión del flujo; no se reporta una nueva prueba PostgreSQL dedicada para este caso | Evidencia 12 no afirma una ejecución específica. **Implementado; prueba dedicada no ejecutada**. |
| Actualizar campos con valores | PUT; validación del esquema de actualización | `backend/src/validators/product.validator.js`; `catalog.service.js`; repositorio | Prueba unitaria/servicio y persistencia en PostgreSQL | Evidencia 12. **Verificado**. |
| Campo omitido conserva valor; `null` limpia solo columnas anulables | Contrato de actualización; campos nullable explícitos | `product.validator.js`; actualización dinámica allowlisted en `catalog.service.js`; columnas confirmadas en `001_initial_schema.sql` | PG: omission conserva; null produce SQL NULL; null en obligatorio 422 | Evidencia 12. **Verificado**. |
| Error de unicidad no deja cambios parciales | PUT; 409 `DUPLICATE_CODE` | Manejo transaccional y mapeo de error de catálogo | PG: colisión de código, producto/auditoría sin cambios | Evidencia 12. **Verificado**. |
| Contrato de repositorio explícito y desacoplado | JSDoc para entradas, actor, salida y errores; sin TypeScript | `backend/src/interfaces/IProductRepository.js`; composición existente | Sintaxis y uso por servicio/repositorio | `node --check`; Evidencia 12. **Verificado documental y ejecutablemente**, no hay chequeo estático de tipos. |
| Permisos y auditoría del alta se conservan | Actor autenticado separado del body | Middleware/ruta, servicio y repositorio/auditoría existentes | Extras de permisos y auditoría en pruebas de producto; integración PG valida inserción de auditoría para creación | Evidencias 10 y 12. **Verificado en alcance probado**; no se alteró lista de roles. |
| Cuatro estrategias de reportes no regresionan | Contratos de reportes existentes | Report service / strategies actuales | `reports.test.js` 6/6 y harness PG de reportes | Evidencia 12. **Verificado**. |
| Aislamiento y reproducibilidad | Script PostgreSQL guardado en `backend/tests/postgres/` | `test.ps1`, `validate-products.mjs`, harness de reportes | Windows PowerShell con `-ExecutionPolicy Bypass` solo por proceso; loopback 127.0.0.1:55432, DB/user de test | Evidencia 12. **Verificado** para esta ejecución; no es E2E ni autenticación Supabase. |
| Revisión por pares | Ficha con campos de revisor, fecha, commit y resultado | `FICHA-REVISION-PARES.md` | No se simula revisión humana | **Pendiente** de compañero real. |

## Registro de comandos y conteos

| Suite / comprobación | Comando desde `backend` | Resultado real |
|---|---|---|
| Productos S29 | `node --test --test-concurrency=1 tests/producto.s29.test.js` | 13 aprobadas, 0 fallidas, 0 omitidas |
| Reportes | `node --test --test-concurrency=1 tests/reports.test.js` | 6 aprobadas, 0 fallidas |
| Regresión de catálogo | `node --test --test-concurrency=1 --test-name-pattern="categorías y productos" tests/integration.test.js` | 1 aprobada |
| PostgreSQL aislado (productos + reportes) | `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests/postgres/test.ps1` | Aprobado; ver evidencia 12. Sin migraciones recién ejecutadas, seeds ni conexión a bases productivas/demo. |
| Sintaxis JavaScript afectado | `node --check` para los cinco archivos listados en evidencia 12 | Aprobado |

## Fuentes funcionales

Los códigos funcionales F15, F16, F17, F28 y RNF-01/02/03 se originan en `docs/AUDITORIA-FUNCIONAL.md` y en la documentación histórica de S29. La cobertura indicada arriba se restringe a los flujos de producto comprobados; no implica que el catálogo entero, roles de todos los módulos, E2E o integraciones externas estén completos.
