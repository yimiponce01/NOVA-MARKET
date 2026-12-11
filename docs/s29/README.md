# Sesión 29 - Registrar producto

Guía de cierre reproducible para la refactorización de `POST /api/productos` en NOVA MARKET. El alcance es solo alta de producto; el backend conserva Node/Express y PostgreSQL. La ruta sigue autenticando, autorizando, validando y delegando el caso de uso compuesto (`backend/src/routes/catalog.routes.js:15-18`; `backend/src/composition.js:1-6`).

## Relación con S25–S29

- **S25 - Configuración:** configuración externa validada; los límites de producto tienen defaults y comprobación de enteros positivos/coherencia (`backend/src/config/product-limits.js:1-25`; `backend/src/config/env.js:21-28`).
- **S26 - Contrato del caso de uso:** entrada validada, comando y actor separados, y DTO de salida; el actor se forma desde la identidad autenticada y `req.ip` (`backend/src/routes/catalog.routes.js:17-18`; `backend/src/services/catalog.service.js:39-65`).
- **S27 - Separación de responsabilidades:** validador, dominio, servicio, composición, puerto y repositorios diferenciados (`backend/src/validators/product.validator.js:6-20`; `backend/src/domain/product.js:1-12`; `backend/src/interfaces/IProductRepository.js:1-3`; `backend/src/composition.js:1-6`; `backend/src/repositories/product.repository.js:6-68`; `backend/src/repositories/audit.repository.js:1-4`).
- **S28 - No introducir patrones sin necesidad:** el refactor no reorganiza ventas, inventario ni el catálogo completo; se conserva el alcance del alta (`backend/src/services/catalog.service.js:22-37,67-117`).
- **S29 - Estructura, DTO, validación y trazabilidad:** este README, la matriz, el ADR, las pruebas y la evidencia enlazada documentan el modelo y su ejecución.

## Niveles de estado

1. **Modelo documentado:** aparece en Actividades A–C, matriz o ADR; no prueba por sí mismo el código.
2. **Código compilado/ejecutado:** el código Node se cargó y ejecutó en las pruebas; el backend no tiene un paso de compilación independiente en esta evidencia.
3. **Prueba superada:** assertions reportadas como `ok` por el runner; si usan `pg-mem`, se indica como prueba en memoria y no como PostgreSQL real.
4. **Flujo simulado o no verificado:** fake de repositorio, UI no recorrida en navegador o backend/base real no probados en esta sesión.

## Requisitos del entorno

- Node.js 20 o superior; la evidencia 09 y la ejecución posterior usaron Node.js v22.24.0 (`evidencia/09-baseline-correcciones.txt:1-4`; `evidencia/10-despues-correcciones.txt:1-4`).
- El `packageManager` del backend declara pnpm 10.34.3 (`backend/package.json:5`), invocable normalmente con Corepack.
- Docker/PostgreSQL no se requieren para la suite S29 basada en `pg-mem` (`backend/tests/producto.s29.test.js:8,25`); Docker se necesita si se quiere levantar PostgreSQL para un smoke.
- Las pruebas fijan `DOTENV_CONFIG_PATH` a una ruta inexistente para no cargar configuración local. No se leyó ni publicó ningún `.env`.

## Ejecutar las pruebas

### Comandos de la verificación actual

Desde PowerShell, desde la raíz del repositorio. En una copia limpia, instala primero las dependencias desde `backend` con `corepack pnpm install` (no se reinstalaron en esta ejecución; `node_modules` ya estaba presente). La prueba se ejecuta con el Node disponible en `PATH`:

```powershell
Set-Location backend
$env:DOTENV_CONFIG_PATH = Join-Path $env:TEMP 'nova-market-s29-nonexistent-dotenv'
node --test --test-concurrency=1
```

La línea base previa a C1–C5 y la ejecución posterior están registradas completas en [09-baseline-correcciones.txt](evidencia/09-baseline-correcciones.txt) y [10-despues-correcciones.txt](evidencia/10-despues-correcciones.txt), con hora, comando, Node, commit base y `git status --short`. Ambas suites dieron **23/23, 0 fallidas**. El código corregido está en un árbol de trabajo basado en `52327dc`, sin commit; `114df80` es solo el commit probado por la evidencia histórica 05 (`evidencia/05-suite-head-actual.txt:4`).

Para ejecutar solo el archivo S29, desde `backend` y conservando la variable de aislamiento:

```powershell
node --test --test-concurrency=1 tests/producto.s29.test.js
```

El archivo contiene 11 pruebas S29: TC-01–TC-07, Extras A–C y regla de dominio. El comando de archivo aislado se ejecutó durante esta revisión; para la ejecución reproducible documentada, ejecutar de nuevo junto con el comando de suite completa.

### Alternativa documentada en `docs/PRUEBAS.md`

```powershell
cd backend
corepack pnpm test
```

Es la alternativa descrita en `docs/PRUEBAS.md:7-10`; **no fue el comando ejecutado en S29**. Los pendientes registran que Corepack no pudo crear su caché en AppData en una ejecución local anterior (`docs/PENDIENTES.md:42`). No se atribuye a ese comando un resultado S29.

`corepack pnpm test:smoke` requiere API y PostgreSQL activos (`docs/PRUEBAS.md:8-10`; `backend/package.json:14`). No se ejecutó en S29; la verificación de disponibilidad y el motivo constan en [evidencia/07-cambios-actualizados.md](evidencia/07-cambios-actualizados.md). `docs/PENDIENTES.md:18-23,42` conserva un resultado de smoke anterior; no es una verificación de esta sesión.

## Árbol de paquetes relevante tras el refactor

```text
backend/src/
├── config/
│   └── product-limits.js             # límites externos validados
├── composition.js                    # construye el adaptador y servicio de alta
├── domain/
│   └── product.js                    # defaults y regla pura de stock
├── interfaces/
│   └── IProductRepository.js         # puerto createProduct
├── repositories/
│   ├── audit.repository.js           # inserción SQL de auditoría
│   └── product.repository.js         # persistencia y mapeo de columnas
├── routes/
│   └── catalog.routes.js             # POST/PUT y permisos de catálogo
├── services/
│   ├── audit.service.js               # reexporta el adaptador para otros servicios
│   └── catalog.service.js            # alta inyectada; mapProduct para list/update
└── validators/
    └── product.validator.js          # esquemas de creación y actualización
```

Roles/rutas, composición, servicio, puerto y adaptador se observan en `backend/src/routes/catalog.routes.js:12,15-24`, `backend/src/composition.js:1-6`, `backend/src/services/catalog.service.js:39-65`, `backend/src/interfaces/IProductRepository.js:1-3` y `backend/src/repositories/product.repository.js:6-68`. `ProductRepository` solo se construye en `composition.js`; `repositories/` no importa `services/`. Para los diagramas de paquetes, ver [diagrama actual](ACTIVIDAD-B-PAQUETES.md#diagrama-mermaid-del-estado-actual) y [diagrama propuesto](ACTIVIDAD-B-PAQUETES.md#diagrama-mermaid-de-la-propuesta).

**Diferencias respecto de la propuesta de [Actividad B](ACTIVIDAD-B-PAQUETES.md):** no se creó `controllers/catalog.controller.js`; la ruta usa el punto de composición, sin controller separado (`backend/src/routes/catalog.routes.js:9,17-18`). El puerto real usa `createProduct`, no `createWithInitialInventory` (`backend/src/interfaces/IProductRepository.js:1-3`). La fábrica recibe obligatoriamente el repositorio por inyección; la composición construye el adaptador (`backend/src/services/catalog.service.js:39`; `backend/src/composition.js:1-6`).

## Resultado y pruebas S29

La línea base original fue **12/12** (`evidencia/01-baseline-antes.txt:82-86`); las 11 pruebas S29 nuevas antes de implementar fueron **6 aprobadas y 5 fallidas** (`evidencia/02-pruebas-nuevas-fallan.txt:182-186`). En el árbol basado en `52327dc`, la línea base de correcciones y la suite final fueron **23/23**: 12 pruebas previas más 11 S29 (`evidencia/09-baseline-correcciones.txt`; `evidencia/10-despues-correcciones.txt`).

Casos nuevos (títulos idénticos a los tests y a la evidencia 05):

- TC-01 datos válidos crean producto ACTIVO, inventario, DTO y auditoría; ahora afirma el JSON completo (`backend/tests/producto.s29.test.js:106-143`).
- TC-02 nombre nulo, ausente, vacío o en blanco devuelve 422 sin persistir (`backend/tests/producto.s29.test.js:145-157`); TC-03 nombre largo, TC-04 descripción larga y TC-05 categoría inválida/inexistente (`backend/tests/producto.s29.test.js:159-189`).
- TC-06 falla simulada devuelve 500 genérico sin detalles; TC-07 inicia procesos con configuración inválida y conserva los asserts unitarios (`backend/tests/producto.s29.test.js:191-267`).
- Extra A código duplicado responde 409 `DUPLICATE_CODE`; Extra B requiere token y rol autorizado; Extra C `active:false` no desactiva el alta (`backend/tests/producto.s29.test.js:270-292`).
- Regla de dominio calcula `AGOTADO`, `STOCK_BAJO` y `DISPONIBLE` sin HTTP ni base (`backend/tests/producto.s29.test.js:294-300`).

Los tests de API usan Supertest y `pg-mem`; la prueba de dominio no usa HTTP ni base de datos (`backend/tests/producto.s29.test.js:8,9,25,294-300`). No se probó PostgreSQL real, no se ejecutó smoke en S29 y no hay E2E de navegador; la revisión externa está pendiente (`evidencia/11-cambios-correcciones.md`; `FICHA-REVISION-PARES.md`). No es un despliegue de producción. Las integraciones SUNAT, RENIEC y pagos externos permanecen fuera del alcance, según D04 (`docs/PENDIENTES.md:47`; `docs/AUDITORIA-FUNCIONAL.md:52`). D03 sigue pendiente; no se afirma que F04 esté resuelto ni se cambió la lista de roles (`docs/PENDIENTES.md:46`; `backend/src/routes/catalog.routes.js:12,15,17-18`). El refactor cubre el alta, no listados/actualizaciones/categorías ni otros módulos (`backend/src/services/catalog.service.js:22-37,67-117`). El PUT con categoría positiva inexistente sigue dando 500 genérico en la prueba temporal con pg-mem, fuera del alcance modificado (`evidencia/11-cambios-correcciones.md`).

## Variables nuevas de límites

| Variable | Default | Uso |
|---|---:|---|
| `PRODUCT_CODE_MIN` | 1 | Largo mínimo de código |
| `PRODUCT_CODE_MAX` | 20 | Largo máximo de código |
| `PRODUCT_NAME_MIN` | 2 | Largo mínimo de nombre |
| `PRODUCT_NAME_MAX` | 100 | Largo máximo de nombre |
| `PRODUCT_DESCRIPTION_MAX` | 255 | Largo máximo de descripción |
| `PRODUCT_LOCATION_MAX` | 50 | Largo máximo de ubicación |

Defaults implementados en `backend/src/config/product-limits.js:1-7` y documentados sin valores secretos en `backend/.env.example:16-21`. La validación rechaza valores que no sean enteros positivos y mínimos mayores que máximos (`backend/src/config/product-limits.js:10-25`); `assertRuntimeEnv()` la ejecuta antes de importar `app.js` (`backend/src/config/env.js:21-28`; `backend/src/server.js:1-18`). TC-07 inicia `node src/server.js` con `PRODUCT_NAME_MAX=cien` y con mínimo mayor que máximo; el proceso sale con error limpio y sin el mensaje de escucha, y conserva la prueba unitaria de `assertRuntimeEnv()` (`backend/tests/producto.s29.test.js:66-103,231-267`).

## Diferencias entre documentos de análisis y código vigente

Actividad C se actualizó al contrato vigente. Las evidencias históricas 01–08 no se reescribieron; 05 documenta el commit `114df80`. Esta revisión parte de `52327dc`, con los cambios locales detallados en [11-cambios-correcciones.md](evidencia/11-cambios-correcciones.md). La línea base previa a estas correcciones y la suite final están en las evidencias nuevas 09 y 10.

## Índice

- [Actividad A - Diagnóstico](ACTIVIDAD-A-DIAGNOSTICO.md)
- [Actividad B - Paquetes y dependencias](ACTIVIDAD-B-PAQUETES.md)
- [Actividad C - DTO y contratos](ACTIVIDAD-C-CONTRATOS.md)
- [Matriz de trazabilidad](MATRIZ-TRAZABILIDAD.md)
- [ADR-029](ADR-029.md)
- [Ficha de revisión por pares](FICHA-REVISION-PARES.md)
- [Autoevaluación y rúbrica](AUTOEVALUACION-RUBRICA.md)
- [Carpeta de evidencia](evidencia/)
