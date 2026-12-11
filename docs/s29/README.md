# Sesión 29 - Registrar producto

Guía de cierre reproducible para la refactorización de `POST /api/productos` en NOVA MARKET. El alcance es solo alta de producto; el backend conserva Node/Express y PostgreSQL. La ruta sigue autenticando, autorizando, validando y delegando el caso de uso (`backend/src/routes/catalog.routes.js:14-17`).

## Relación con S25–S29

- **S25 - Configuración:** configuración externa validada; los límites de producto tienen defaults y comprobación de enteros positivos/coherencia (`backend/src/config/product-limits.js:1-25`; `backend/src/config/env.js:21-28`).
- **S26 - Contrato del caso de uso:** entrada validada, comando y actor separados, y DTO de salida; el actor se forma desde la identidad autenticada y `req.ip` (`backend/src/routes/catalog.routes.js:16-17`; `backend/src/services/catalog.service.js:42-48`).
- **S27 - Separación de responsabilidades:** validador, dominio, servicio, puerto y repositorio diferenciados (`backend/src/validators/product.validator.js:6-20`; `backend/src/domain/product.js:1-12`; `backend/src/interfaces/IProductRepository.js:1-3`; `backend/src/repositories/product.repository.js:6-68`).
- **S28 - No introducir patrones sin necesidad:** el refactor no reorganiza ventas, inventario ni el catálogo completo; se conserva el alcance del alta (`backend/src/services/catalog.service.js:23-37,59-106`).
- **S29 - Estructura, DTO, validación y trazabilidad:** este README, la matriz, el ADR, las pruebas y la evidencia enlazada documentan el modelo y su ejecución.

## Niveles de estado

1. **Modelo documentado:** aparece en Actividades A–C, matriz o ADR; no prueba por sí mismo el código.
2. **Código compilado/ejecutado:** el código Node se cargó y ejecutó en las pruebas; el backend no tiene un paso de compilación independiente en esta evidencia.
3. **Prueba superada:** assertions reportadas como `ok` por el runner; si usan `pg-mem`, se indica como prueba en memoria y no como PostgreSQL real.
4. **Flujo simulado o no verificado:** fake de repositorio, UI no recorrida en navegador o backend/base real no probados en esta sesión.

## Requisitos del entorno

- Node.js 20 o superior; la suite en HEAD se ejecutó con Node.js v22.24.0 (`evidencia/05-suite-head-actual.txt:1-4`).
- El `packageManager` del backend declara pnpm 10.34.3 (`backend/package.json:5`), invocable normalmente con Corepack.
- Docker/PostgreSQL no se requieren para la suite S29 basada en `pg-mem` (`backend/tests/producto.s29.test.js:4,20`); Docker se necesita si se quiere levantar PostgreSQL para un smoke.
- En esta ejecución se usó `DOTENV_CONFIG_PATH` apuntando a una ruta inexistente, para que las pruebas no cargaran configuración local real. No se leyó ni se publicó ningún `.env`.

## Ejecutar las pruebas

### Comando verificado en la evidencia S29

Desde PowerShell, desde la raíz. La ejecución registrada usó Node 22.24.0 desde el directorio temporal indicado:

```powershell
$env:PATH = 'C:\Users\Franco Andre\AppData\Local\Temp\copilot-s29-node-22.24.0\node-v22.24.0-win-x64;' + $env:PATH
$env:DOTENV_CONFIG_PATH='C:\__s29_dotenv_disabled__'
Set-Location backend
node --test --test-concurrency=1
```

El comando, versión, commit, estado del árbol y salida completa se guardaron en `evidencia/05-suite-head-actual.txt:1-16`. En HEAD `114df80` se ejecutaron 23 pruebas: 23 aprobadas, 0 fallidas (`evidencia/05-suite-head-actual.txt:156-164`). El árbol estaba **no limpio** por README y documentos sin confirmar; no había cambios pendientes en backend (`evidencia/05-suite-head-actual.txt:5-13`).

Para ejecutar solo el archivo S29, desde `backend` y conservando la misma variable de aislamiento:

```powershell
node --test --test-concurrency=1 tests/producto.s29.test.js
```

Ese comando se ejecutó en esta revisión con 11/11 aprobadas; los 11 casos también aparecen dentro de la salida completa persistida.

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
├── domain/
│   └── product.js                    # defaults y regla pura de stock
├── interfaces/
│   └── IProductRepository.js         # puerto createProduct
├── repositories/
│   └── product.repository.js         # persistencia y traducción de errores
├── routes/
│   └── catalog.routes.js             # POST/PUT y permisos de catálogo
├── services/
│   └── catalog.service.js            # caso de uso/fábrica y mapProduct
└── validators/
    └── product.validator.js          # esquemas de creación y actualización
```

Roles/rutas, servicio, puerto y adaptador se observan en `backend/src/routes/catalog.routes.js:11,14-18`, `backend/src/services/catalog.service.js:40-56`, `backend/src/interfaces/IProductRepository.js:1-3` y `backend/src/repositories/product.repository.js:6-68`. Para los diagramas de paquetes, ver [diagrama actual](ACTIVIDAD-B-PAQUETES.md#diagrama-mermaid-del-estado-actual) y [diagrama propuesto](ACTIVIDAD-B-PAQUETES.md#diagrama-mermaid-de-la-propuesta).

**Diferencias respecto de la propuesta de [Actividad B](ACTIVIDAD-B-PAQUETES.md):** no se creó `controllers/catalog.controller.js`; la ruta llama directamente al servicio (`backend/src/routes/catalog.routes.js:16-17`). El puerto real usa `createProduct`, no `createWithInitialInventory` (`backend/src/interfaces/IProductRepository.js:1-3`). El servicio crea `ProductRepository` por defecto, por lo que la inyección existe pero el composition root no está desacoplado (`backend/src/services/catalog.service.js:4,40,53`).

## Resultado y pruebas S29

La línea base pre-cambio fue **12/12** (`evidencia/01-baseline-antes.txt:82-86`). Las 11 pruebas nuevas antes de implementar fueron **6 aprobadas y 5 fallidas** (`evidencia/02-pruebas-nuevas-fallan.txt:182-186`). En HEAD `114df80`, la suite fue **23/23**: 12 pruebas previas más 11 S29 (`evidencia/05-suite-head-actual.txt:17-164`).

Casos nuevos (títulos idénticos a los tests y a la evidencia 05):

- TC-01 datos válidos crean producto ACTIVO, inventario, DTO y auditoría (`backend/tests/producto.s29.test.js:67-83`).
- TC-02 nombre ausente, vacío o en blanco devuelve 422 sin persistir; TC-03 nombre que supera el máximo; TC-04 descripción que supera el máximo; TC-05 categoría inexistente o inválida (`backend/tests/producto.s29.test.js:86-130`).
- TC-06 una falla de persistencia responde 500 genérico sin filtrar detalles internos; TC-07 la validación de configuración rechaza límites inválidos e incoherentes (`backend/tests/producto.s29.test.js:132-190`).
- Extra A código duplicado responde 409 `DUPLICATE_CODE`; Extra B crear producto requiere token y rol autorizado; Extra C `active:false` en el alta no crea el producto inactivo (`backend/tests/producto.s29.test.js:192-214`).
- Regla de dominio calcula `AGOTADO`, `STOCK_BAJO` y `DISPONIBLE` sin HTTP ni base de datos (`backend/tests/producto.s29.test.js:216-221`).

Los tests de API usan Supertest y `pg-mem`; la prueba de dominio no usa HTTP ni base de datos (`backend/tests/producto.s29.test.js:4,20,216-221`). No se probó PostgreSQL real, no se ejecutó smoke en S29 y no hay E2E de navegador; la revisión externa está pendiente (`evidencia/07-cambios-actualizados.md`; `FICHA-REVISION-PARES.md`). No es un despliegue de producción. Las integraciones SUNAT, RENIEC y pagos externos permanecen fuera del alcance, según D04 (`docs/PENDIENTES.md:47`; `docs/AUDITORIA-FUNCIONAL.md:52`). D03 sigue pendiente; no se afirma que F04 esté resuelto ni se cambió la lista de roles (`docs/PENDIENTES.md:46`; `backend/src/routes/catalog.routes.js:11,16-17`). El refactor cubre el alta, no listados/actualizaciones/categorías ni otros módulos (`backend/src/services/catalog.service.js:23-37,59-106`).

## Variables nuevas de límites

| Variable | Default | Uso |
|---|---:|---|
| `PRODUCT_CODE_MIN` | 1 | Largo mínimo de código |
| `PRODUCT_CODE_MAX` | 20 | Largo máximo de código |
| `PRODUCT_NAME_MIN` | 2 | Largo mínimo de nombre |
| `PRODUCT_NAME_MAX` | 100 | Largo máximo de nombre |
| `PRODUCT_DESCRIPTION_MAX` | 255 | Largo máximo de descripción |
| `PRODUCT_LOCATION_MAX` | 50 | Largo máximo de ubicación |

Defaults implementados en `backend/src/config/product-limits.js:1-7` y documentados sin valores secretos en `backend/.env.example:16-21`. La validación rechaza valores que no sean enteros positivos y mínimos mayores que máximos (`backend/src/config/product-limits.js:10-25`); `assertRuntimeEnv()` la ejecuta (`backend/src/config/env.js:21-28`; `backend/src/server.js:2-6`). TC-07 comprueba valor no entero y relación min/max (`backend/tests/producto.s29.test.js:172-190`).

## Diferencias entre documentos de análisis y código vigente

Actividad C se actualizó al contrato vigente. La evidencia histórica `evidencia/04-cambios.md` conserva líneas de prueba obsoletas y quedó superada por [evidencia/07-cambios-actualizados.md](evidencia/07-cambios-actualizados.md). Las ejecuciones históricas 01–03 se hicieron con cambios sin confirmar sobre `b4880dd`; el código backend cambió hasta `114df80`, por eso la suite se repitió (`evidencia/05-suite-head-actual.txt:4-14`).

## Índice

- [Actividad A - Diagnóstico](ACTIVIDAD-A-DIAGNOSTICO.md)
- [Actividad B - Paquetes y dependencias](ACTIVIDAD-B-PAQUETES.md)
- [Actividad C - DTO y contratos](ACTIVIDAD-C-CONTRATOS.md)
- [Matriz de trazabilidad](MATRIZ-TRAZABILIDAD.md)
- [ADR-029](ADR-029.md)
- [Ficha de revisión por pares](FICHA-REVISION-PARES.md)
- [Autoevaluación y rúbrica](AUTOEVALUACION-RUBRICA.md)
- [Carpeta de evidencia](evidencia/)
