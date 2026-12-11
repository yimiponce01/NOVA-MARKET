# Cambios S29 actualizados al HEAD

## Alcance de la comparación

El diff solicitado entre `b4880dd` y `114df80` incluyó cambios de backend en `backend/src` y `backend/tests`, no solo documentos. Por eso las salidas 01–04 conservan su valor histórico y la suite se volvió a ejecutar contra HEAD `114df80`; su resultado actual está en [05-suite-head-actual.txt](05-suite-head-actual.txt).

La suite 05 se ejecutó el 2026-12-11 con Node v22.24.0, comando `node --test --test-concurrency=1`, exit code 0: 23 pruebas, 23 aprobadas y 0 fallidas (`05-suite-head-actual.txt:1-4,156-164`). El árbol estaba **no limpio**; el encabezado guarda el `git status --short` observado (`05-suite-head-actual.txt:5-13`). No había modificaciones pendientes en `backend/src` ni `backend/tests`.

## Archivos del refactor entre commits

**Modificados:**

- `backend/.env.example`
- `backend/src/config/env.js`
- `backend/src/middlewares/errorHandler.js`
- `backend/src/routes/catalog.routes.js`
- `backend/src/services/catalog.service.js`

**Nuevos:**

- `backend/src/config/product-limits.js`
- `backend/src/domain/product.js`
- `backend/src/interfaces/IProductRepository.js`
- `backend/src/repositories/product.repository.js`
- `backend/src/validators/product.validator.js`
- `backend/tests/producto.s29.test.js`
- `docs/s29/ACTIVIDAD-A-DIAGNOSTICO.md`
- `docs/s29/ACTIVIDAD-B-PAQUETES.md`
- `docs/s29/ACTIVIDAD-C-CONTRATOS.md`
- `docs/s29/evidencia/01-baseline-antes.txt`
- `docs/s29/evidencia/02-pruebas-nuevas-fallan.txt`
- `docs/s29/evidencia/03-despues-todas-pasan.txt`
- `docs/s29/evidencia/04-cambios.md`

## `git diff --stat b4880dd 114df80`

```text
 backend/.env.example                            |   6 +
 backend/src/config/env.js                       |   2 +
 backend/src/config/product-limits.js            |  38 ++++
 backend/src/domain/product.js                   |  12 ++
 backend/src/interfaces/IProductRepository.js    |   3 +
 backend/src/middlewares/errorHandler.js         |   4 +-
 backend/src/repositories/product.repository.js  |  69 ++++++++
 backend/src/routes/catalog.routes.js           |  18 +-
 backend/src/services/catalog.service.js         |  34 ++--
 backend/src/validators/product.validator.js     |  20 +++
 backend/tests/producto.s29.test.js              | 222 ++++++++++++++++++++++++
 docs/s29/ACTIVIDAD-A-DIAGNOSTICO.md             |  80 +++++++++
 docs/s29/ACTIVIDAD-B-PAQUETES.md                | 168 ++++++++++++++++++
 docs/s29/ACTIVIDAD-C-CONTRATOS.md               | 208 ++++++++++++++++++++++
 docs/s29/evidencia/01-baseline-antes.txt        |  90 ++++++++++
 docs/s29/evidencia/02-pruebas-nuevas-fallan.txt | 190 ++++++++++++++++++++
 docs/s29/evidencia/03-despues-todas-pasan.txt   | 167 ++++++++++++++++++
 docs/s29/evidencia/04-cambios.md                |  62 +++++++
 18 files changed, 1361 insertions(+), 32 deletions(-)
```

Esta comparación confirma que cambiaron 9 archivos bajo `backend/src` y `backend/tests/producto.s29.test.js`. El `git diff --stat` normal del árbol de trabajo no incluye los documentos nuevos no rastreados; en el momento de la suite el único cambio versionado fuera de HEAD era una línea en el README raíz, además de los documentos listados en el encabezado de 05.

## Resultados por caso y líneas vigentes

Los nombres se transcriben de `backend/tests/producto.s29.test.js`; el resultado `ok` y el número de test se verifican en `05-suite-head-actual.txt`.

| Caso | Nombre exacto del test | Archivo y líneas actuales | Resultado en HEAD `114df80` |
|---|---|---|---|
| TC-01 | datos válidos crean producto ACTIVO, inventario, DTO y auditoría | `backend/tests/producto.s29.test.js:67-83` | Aprobado (`ok 13`; `05-suite-head-actual.txt:90-91`). |
| TC-02 | nombre ausente, vacío o en blanco devuelve 422 sin persistir | `backend/tests/producto.s29.test.js:86-98` | Aprobado (`ok 14`; `05-suite-head-actual.txt:96-97`). |
| TC-03 | nombre que supera el máximo devuelve 422 sin persistir | `backend/tests/producto.s29.test.js:100-108` | Aprobado (`ok 15`; `05-suite-head-actual.txt:102-103`). |
| TC-04 | descripción que supera el máximo devuelve 422 sin persistir | `backend/tests/producto.s29.test.js:110-118` | Aprobado (`ok 16`; `05-suite-head-actual.txt:108-109`). |
| TC-05 | categoría inexistente o inválida devuelve 422 sin persistir | `backend/tests/producto.s29.test.js:120-130` | Aprobado (`ok 17`; `05-suite-head-actual.txt:114-115`). |
| TC-06 | una falla de persistencia responde 500 genérico sin filtrar detalles internos | `backend/tests/producto.s29.test.js:132-170` | Aprobado con fake (`ok 18`; `05-suite-head-actual.txt:120-121`). |
| TC-07 | la validación de configuración rechaza límites inválidos e incoherentes | `backend/tests/producto.s29.test.js:172-190` | Aprobado (`ok 19`; `05-suite-head-actual.txt:126-127`). |
| Extra A | código duplicado responde 409 `DUPLICATE_CODE` | `backend/tests/producto.s29.test.js:192-198` | Aprobado (`ok 20`; `05-suite-head-actual.txt:132-133`). |
| Extra B | crear producto requiere token y rol autorizado | `backend/tests/producto.s29.test.js:200-205` | Aprobado (`ok 21`; `05-suite-head-actual.txt:138-139`). |
| Extra C | `active:false` en el alta no crea el producto inactivo | `backend/tests/producto.s29.test.js:207-214` | Aprobado (`ok 22`; `05-suite-head-actual.txt:144-145`). |
| Regla de dominio | calcula AGOTADO, STOCK_BAJO y DISPONIBLE sin HTTP ni base de datos | `backend/tests/producto.s29.test.js:216-221` | Aprobado (`ok 23`; `05-suite-head-actual.txt:150-151`). |

Conteo comprobado: 12 pruebas previas + 11 pruebas S29 (TC-01–TC-07, Extras A–C y regla unitaria) = 23; la suite actual pasó 23/23 (`05-suite-head-actual.txt:18-164`). En la corrida histórica previa a implementar, las 11 nuevas dieron 6 aprobadas y 5 fallidas (`02-pruebas-nuevas-fallan.txt:182-186`).

## Smoke y límites de verificación

No se ejecutó `test:smoke`: la comprobación TCP encontró API no disponible en `localhost:4000`; `localhost:5432` aceptó conexión. El smoke exige health HTTP 200 y que la API confirme PostgreSQL conectado (`backend/scripts/smoke.js:3-9`). Tampoco se validó este alta contra PostgreSQL real ni mediante E2E de navegador; la suite S29 usa pg-mem. La revisión de pares externa sigue pendiente (`FICHA-REVISION-PARES.md`).

El archivo histórico `04-cambios.md` no se reescribió. Sus números de línea para TC-07, Extras y regla de dominio quedaron obsoletos; esta tabla y la ejecución 05 lo reemplazan para resultados y ubicaciones actuales.
