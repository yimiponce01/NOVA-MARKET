# Evidencia 12 — cierre técnico S29 y PostgreSQL aislado

## Alcance y entorno

Validación de las correcciones de catálogo S29 en el árbol de trabajo de `main`, iniciado desde `3b52f99744432509398d45eb79cd6898bd5d9817`. La integración PostgreSQL utilizó el entorno de pruebas que ya estaba activo; no se inició, detuvo ni eliminó contenedor alguno.

Node.js observado durante la validación: `v24.19.0`.

- Contenedor: `nova-market-reports-pg-test-db`; Compose project `nova-market-reports-test`.
- PostgreSQL de prueba: loopback `127.0.0.1:55432`, base `nova_market_test`, usuario dedicado `nova_market_test_user`; volumen aislado `nova-market-reports-pg-test-data`.
- El harness comprueba identidad de host, puerto, base, usuario y registros de migración 001, 002 y 004. 003 se omite intencionalmente porque esta base no contiene `auth.users`.
- No se usaron secretos del proyecto, `.env`, Supabase Cloud, base principal ni base de demostración. No se ejecutaron migraciones ni seeds durante esta validación.

## Correcciones cubiertas

1. En `PUT /api/productos/:id`, se comprueba la existencia del producto y de la categoría antes de actualizar. Un producto ausente responde 404; una categoría positiva inexistente responde 422 con error de `categoryId`. La protección FK traduce también un fallo de referencia a error controlado.
2. Se comprobó el esquema de `001_initial_schema.sql`: descripción, máximo de inventario y ubicación permiten NULL; los campos obligatorios no. En el PUT, campo omitido conserva el dato; `null` explícito limpia únicamente los campos anulables; un campo obligatorio con `null` se rechaza.
3. `IProductRepository.js` ahora describe parámetros, estructuras, resultados y errores con JSDoc, manteniendo JavaScript, la inyección actual y el adaptador existente.
4. Los rechazos por categoría y unicidad no dejan cambios parciales ni filas de auditoría indebidas. El código de unicidad duplicado se comprueba mediante una operación real que falla dentro de la transacción.

## Pruebas y comandos ejecutados

Desde `backend`:

| Comando | Resultado |
|---|---|
| `$env:DOTENV_CONFIG_PATH = Join-Path $env:TEMP 'nova-market-s29-nonexistent-dotenv'; node --test --test-concurrency=1 tests/producto.s29.test.js` (se elimina la variable al finalizar) | **13 aprobadas, 0 fallidas, 0 omitidas.** Evita cargar configuración local. Incluye pruebas de ruta con pg-mem para categoría inexistente, PUT válido, omisión/null y rechazo de null obligatorio. |
| `node --test --test-concurrency=1 tests/reports.test.js` | **6 aprobadas.** Se mantienen operativas las cuatro estrategias de reportes. |
| `node --test --test-concurrency=1 --test-name-pattern="categorías y productos" tests/integration.test.js` | **1 aprobada.** Regresión de integración de catálogo preexistente seleccionada por patrón. |
| `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests/postgres/test.ps1` | **Aprobado.** Integración de reportes y productos contra PostgreSQL aislado. El script informó PASS para las comprobaciones listadas abajo. |

El harness PostgreSQL informó PASS para: identidad/aislamiento y nulabilidad del esquema; creación de producto, inventario inicial, auditoría y DTO; rechazo de categoría inexistente al crear y actualizar sin cambios de producto/auditoría; actualización normal persistida; omisión conserva los valores; null persiste como SQL NULL solo en columnas anulables; colisión de código revierte cambios/auditoría; limpieza de fixtures al finalizar. La parte de reportes ejecutó los cuatro tipos y comprobaciones de historial/errores; sus fixtures quedaron revertidos. El harness confirmó cero fixtures residuales.

El primer intento de invocar `test.ps1` directamente fue bloqueado por la política de ejecución de scripts de PowerShell de la máquina. Se usó el bypass **solo para ese proceso** mediante `-ExecutionPolicy Bypass`; no se cambió política global ni se desactivaron controles del sistema. El comando reproducible en Windows se documenta en `backend/tests/postgres/README.md`.

Comprobación de sintaxis, todas aprobadas con `node --check`:

- `src/services/catalog.service.js`
- `src/validators/product.validator.js`
- `src/interfaces/IProductRepository.js`
- `tests/producto.s29.test.js`
- `tests/postgres/validate-products.mjs`

## Límites

- No se ejecutó la suite backend completa; se ejecutaron las suites y regresiones pertinentes a S29 y las cuatro estrategias de reportes.
- No se ejecutó E2E de navegador, pruebas con autenticación Supabase ni flujo contra un entorno productivo.
- El usuario/fecha/veredicto de revisión por pares siguen pendientes; esta evidencia técnica no sustituye la revisión humana.
- La guía DOCX, el código docente ZIP y las plantillas ZIP citadas por la auditoría no estuvieron disponibles en el repositorio de trabajo. La autoevaluación usa la rúbrica y criterios facilitados en la solicitud, sin afirmar cotejo literal de esos archivos.
