# Evidencia de cambios - Sesión 29

## Archivos creados

- `backend/src/config/product-limits.js`
- `backend/src/domain/product.js`
- `backend/src/interfaces/IProductRepository.js`
- `backend/src/repositories/product.repository.js`
- `backend/src/validators/product.validator.js`
- `backend/tests/producto.s29.test.js`
- `docs/s29/evidencia/01-baseline-antes.txt`
- `docs/s29/evidencia/02-pruebas-nuevas-fallan.txt`
- `docs/s29/evidencia/03-despues-todas-pasan.txt`
- `docs/s29/evidencia/04-cambios.md`

## Archivos modificados

- `backend/.env.example`
- `backend/src/config/env.js`
- `backend/src/middlewares/errorHandler.js`
- `backend/src/routes/catalog.routes.js`
- `backend/src/services/catalog.service.js`

`ACTIVIDAD-A-DIAGNOSTICO.md`, `ACTIVIDAD-B-PAQUETES.md` y `ACTIVIDAD-C-CONTRATOS.md` se conservaron sin cambios. No se leyó ni modificó ningún `.env` real.

## `git diff --stat`

```text
 backend/.env.example                    |  6 ++++++
 backend/src/config/env.js               |  2 ++
 backend/src/middlewares/errorHandler.js |  4 ++--
 backend/src/routes/catalog.routes.js    | 18 +++--------------
 backend/src/services/catalog.service.js | 34 ++++++++++++++++++---------------
 5 files changed, 32 insertions(+), 32 deletions(-)
```

Este comando no incluye archivos nuevos no rastreados; se enumeran arriba.

## Resultados de pruebas

La línea base original fue **12 aprobadas, 0 fallidas**. Antes de implementar, la nueva suite fue **6 aprobadas, 5 fallidas**; fallaron la categoría inexistente, el fake/inyección de persistencia, la validación de configuración, `active:false` y la regla de dominio aún inexistente. Después, la suite completa fue **23 aprobadas, 0 fallidas**.

| Caso | Prueba (`backend/tests/producto.s29.test.js`) | ANTES | DESPUÉS |
|---|---:|---|---|
| TC-01 | línea 67 | Aprobada | Aprobada |
| TC-02 | línea 86 | Aprobada | Aprobada |
| TC-03 | línea 100 | Aprobada | Aprobada |
| TC-04 | línea 110 | Aprobada | Aprobada |
| TC-05 | línea 120 | Fallida: categoría inexistente respondía 500 | Aprobada |
| TC-06 | línea 132 | Fallida: no existía fábrica para inyectar el fake | Aprobada |
| TC-07 | línea 168 | Fallida: no existía validación de límites | Aprobada |
| Extra A - código duplicado | línea 188 | Aprobada | Aprobada |
| Extra B - token y rol | línea 196 | Aprobada | Aprobada |
| Extra C - `active:false` | línea 203 | Fallida: el alta guardaba `INACTIVO` | Aprobada |
| Regla de dominio de stock | línea 212 | Fallida: no existía módulo de dominio | Aprobada |

## Notas de validación

- pg-mem produjo un error de clave foránea sin `code: '23503'` (código `undefined`). Por eso el repositorio consulta la existencia de la categoría dentro de la misma transacción antes de insertar, y conserva además la traducción de `23503` para PostgreSQL.
- Las respuestas HTTP 500 usan mensaje y código genéricos y omiten `details`; el registro del error interno se conserva en el servidor.
- La API y PostgreSQL no estaban levantados en `localhost:4000`; no se ejecutó `test:smoke`.
- `git diff --check` terminó sin errores.
