# Cambios de correcciones S29

> **Adenda:** el informe siguiente es un corte histórico anterior a la corrección integral. El hallazgo C6 ya fue corregido, el contrato del repositorio se amplió y se incorporaron pruebas PostgreSQL aisladas. No usar sus afirmaciones “sin commit”, “no PostgreSQL real” o “PUT 500” como estado vigente. Ver [evidencia 12](12-cierre-correcciones-postgres.md).

## Estado y validación final

- Commit base observado: `52327dc`. Los cambios de código y documentos permanecen sin commit.
- Suite final: `node --test --test-concurrency=1` desde `backend/`, Node `v22.24.0`: **23 aprobadas, 0 fallidas**. Salida completa y estado previo del árbol: [10-despues-correcciones.txt](10-despues-correcciones.txt).
- El árbol no estaba limpio al ejecutar la suite. No se ejecutó smoke contra una API/PostgreSQL real; la suite funcional usa `pg-mem`.
- El primer intento del comando auxiliar para capturar la suite falló al analizar un operador ternario no compatible con Windows PowerShell; el error ocurrió antes de ejecutar pruebas. Se corrigió el script de captura y la ejecución final registrada terminó con código 0.
- Auditoría documental: muestra estratificada de **40 referencias**, de Actividad C, ADR, README, Matriz, Autoevaluación y Ficha. **40/40** apuntaron a archivos existentes y líneas dentro de rango; la lectura de las líneas confirmó la afirmación citada. No quedaron referencias incorrectas en la muestra. Se actualizaron referencias de rutas al estado actual (`catalog.routes.js`: roles en línea 12 y alta en líneas 17–18) y de `catalog.service.js` para la estructura tras la extracción.

## Archivos creados y modificados

**Creados para las correcciones**

- `backend/src/composition.js`
- `backend/src/repositories/audit.repository.js`
- `docs/s29/evidencia/09-baseline-correcciones.txt`
- `docs/s29/evidencia/10-despues-correcciones.txt`
- `docs/s29/evidencia/11-cambios-correcciones.md` (este informe)

**Modificados**

- Backend: `backend/src/server.js`, `backend/src/routes/catalog.routes.js`, `backend/src/services/catalog.service.js`, `backend/src/services/audit.service.js`, `backend/src/repositories/product.repository.js`, `backend/tests/producto.s29.test.js`.
- Documentación: `docs/s29/ACTIVIDAD-A-DIAGNOSTICO.md`, `ACTIVIDAD-B-PAQUETES.md`, `ACTIVIDAD-C-CONTRATOS.md`, `ADR-029.md`, `AUTOEVALUACION-RUBRICA.md`, `FICHA-REVISION-PARES.md`, `MATRIZ-TRAZABILIDAD.md` y `README.md`.
- No se modificaron las evidencias históricas 01–08. El informe 08 ya existía en el árbol y no se editó.

`git diff --stat` (archivos rastreados; no incluye archivos nuevos no rastreados):

```text
 backend/src/repositories/product.repository.js | 20 +++++-
 backend/src/routes/catalog.routes.js           |  3 +-
 backend/src/server.js                          | 20 ++++--
 backend/src/services/audit.service.js          |  5 +-
 backend/src/services/catalog.service.js        | 26 +++++---
 backend/tests/producto.s29.test.js             | 86 ++++++++++++++++++++++++--
 docs/s29/ACTIVIDAD-A-DIAGNOSTICO.md            |  2 +-
 docs/s29/ACTIVIDAD-B-PAQUETES.md               |  2 +-
 docs/s29/ACTIVIDAD-C-CONTRATOS.md              | 66 ++++++++++----------
 docs/s29/ADR-029.md                            | 46 +++++++-------
 docs/s29/AUTOEVALUACION-RUBRICA.md              | 39 ++++++------
 docs/s29/FICHA-REVISION-PARES.md                | 22 +++----
 docs/s29/MATRIZ-TRAZABILIDAD.md                 | 47 ++++++-------
 docs/s29/README.md                              | 56 +++++++++--------
 14 files changed, 279 insertions(+), 161 deletions(-)
```

`git diff --stat -- backend` reportó 6 archivos rastreados, 135 inserciones y 25 eliminaciones. Además se crearon los dos archivos backend listados arriba; Git no los incluye en el diff estadístico hasta que estén añadidos al índice.

## Hallazgo → cambio → prueba/evidencia

| Hallazgo | Cambio aplicado | Prueba y referencia comprobable |
|---|---|---|
| C1 — límites inválidos fallaban al importar el validador | `server.js` invoca `assertRuntimeEnv()` y solo importa `app.js` después de pasar la validación; ante error imprime el mensaje y termina con código no cero. TC-07 ejecuta procesos hijo con `PRODUCT_NAME_MAX=cien` y límites incoherentes, además conserva los asserts unitarios. | `backend/src/server.js:1-14`; helper de proceso hijo `backend/tests/producto.s29.test.js:66-94`; TC-07 `:231-267`; salida de suite en evidencia 10. |
| C2 — TC-02 no cubría `name: null` | Se añadió `null` a los casos ausente, vacío y blanco; todos verifican 422, campo `name` y ausencia de persistencia. | `backend/tests/producto.s29.test.js:145-157`; suite final en evidencia 10. |
| C3 — el servicio construía el adaptador concreto | `createCatalogService({ productRepository })` exige inyección; `composition.js` es el punto que importa y construye `ProductRepository`. El fake de TC-06 se inyecta directamente. | `backend/src/services/catalog.service.js:39-65`; `backend/src/composition.js:1-6`; `backend/tests/producto.s29.test.js:191-229`. `rg` de `backend/src` confirmó que `ProductRepository` solo se construye/importa desde la composición y se declara en su adaptador. |
| C4 — el servicio recibía columnas SQL | `ProductRepository.createProduct` transforma la fila en registro inglés; el servicio arma el DTO y calcula `status`. Se contrastó el DTO con `mapProduct` del commit base `52327dc` (`backend/src/services/catalog.service.js:6-21`): conserva los mismos campos, conversiones y regla de `status`. TC-01 compara el cuerpo JSON completo esperado, incluidos campos, valores y sobre. | `backend/src/repositories/product.repository.js:49-68`; `backend/src/services/catalog.service.js:39-65`; `backend/tests/producto.s29.test.js:106-143`. |
| C5 — el repositorio de producto importaba `services/` para auditoría | La inserción SQL de auditoría se trasladó a `repositories/audit.repository.js`; `audit.service.js` reexporta la función para conservar a sus consumidores. El adaptador de producto ya importa el repositorio de auditoría. | `backend/src/repositories/audit.repository.js:1-4`; `backend/src/services/audit.service.js:1`; `backend/src/repositories/product.repository.js:4,46`. La búsqueda de imports confirmó que ningún archivo en `repositories/` importa `services/`. Suite final: evidencia 10. |
| C6 — categoría inexistente en PUT (solo verificación) | No se modificó el PUT. En una copia temporal se envió una categoría positiva inexistente: bajo `pg-mem` el `UPDATE` viola la FK y devuelve 500 `INTERNAL_ERROR`, no 422. La primera generación del test temporal falló por quoting; se corrigió el harness y la segunda ejecución pasó 12/12. Ambas copias se eliminaron. | Camino sin cambio: `backend/src/services/catalog.service.js:67-94`. Resultado de ejecución temporal reproducido durante esta tarea; no es una prueba permanente ni evidencia de PostgreSQL real. |

## Alcance no modificado

La comprobación de estado y diff confirmó que no se modificaron frontend, migraciones ni `.env`; `git diff --stat -- backend` refleja solo los cambios del backend indicados. Las correcciones mantienen los permisos/rutas y el contrato HTTP del alta. TC-01 verifica el JSON completo y el sobre existente; no se observó un cambio en la API externa.

El comportamiento de PUT con categoría inexistente queda como límite conocido; ventas, inventario y abastecimiento permanecen sin refactorizar. PostgreSQL real, smoke y E2E de navegador no se verificaron.
