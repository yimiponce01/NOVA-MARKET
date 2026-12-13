# Sesión 29 - Registrar producto

Guía de cierre reproducible para la refactorización de `POST /api/productos` en NOVA MARKET. El alcance es solo alta de producto; el backend conserva Node/Express y PostgreSQL. La ruta sigue autenticando, autorizando, validando y delegando el caso de uso compuesto (`backend/src/routes/catalog.routes.js:15-18`; `backend/src/composition.js:1-6`).

## Relación con S25–S29

- **S25 - Configuración:** configuración externa validada; los límites de producto tienen defaults y comprobación de enteros positivos/coherencia (`backend/src/config/product-limits.js:1-25`; `backend/src/config/env.js:21-28`).
- **S26 - Contrato del caso de uso:** entrada validada, comando y actor separados, y DTO de salida; el actor se forma desde la identidad autenticada y `req.ip` (`backend/src/routes/catalog.routes.js:17-18`; `backend/src/services/catalog.service.js:39-65`).
- **S27 - Separación de responsabilidades:** validador, dominio, servicio, composición, puerto y repositorios diferenciados (`backend/src/validators/product.validator.js:6-20`; `backend/src/domain/product.js:1-12`; `backend/src/interfaces/IProductRepository.js:1-3`; `backend/src/composition.js:1-6`; `backend/src/repositories/product.repository.js:6-68`; `backend/src/repositories/audit.repository.js:1-4`).
- **S28 - No introducir patrones sin necesidad:** el refactor no reorganiza ventas, inventario ni el catálogo completo; se conserva el alcance del alta (`backend/src/services/catalog.service.js:22-37,67-117`).
- **S29 - Estructura, DTO, validación y trazabilidad:** este README, la matriz, el ADR, las pruebas y la evidencia enlazada documentan el modelo y su ejecución.

## Actualización de cierre técnico S29

Las secciones históricas que indican que el árbol basado en `52327dc` seguía sin commit, que no se probó PostgreSQL real o que el PUT con categoría inexistente devolvía 500 fueron superadas por la corrección integral descrita en [evidencia 12](evidencia/12-cierre-correcciones-postgres.md). La revisión actual se ejecuta sobre `main`; el hash definitivo se identifica en el commit de esta publicación. Las evidencias originales 01–11 se conservan como registros históricos.

- `PUT /api/productos/:id` verifica producto y categoría antes del `UPDATE`: producto inexistente → 404; categoría inexistente → 422 con `categoryId`; una violación de FK también se traduce a error controlado.
- En campos anulables, omitir conserva el dato y enviar `null` lo limpia. Los campos obligatorios no aceptan `null`. La nulabilidad se contrastó con `001_initial_schema.sql`.
- `IProductRepository.js` documenta operaciones, parámetros, resultado y errores con JSDoc, sin introducir TypeScript ni cambiar la inyección de dependencias.
- La prueba de servicio/repositorio contra PostgreSQL real se ejecutó en la base aislada `nova_market_test`, ya existente en el contenedor `nova-market-reports-pg-test-db`, por loopback `127.0.0.1:55432`. Verificó creación, categoría inválida, actualización, omisión/null, persistencia, rollback y limpieza de fixtures; no usó la base principal/de demostración.
- Verificaciones ejecutadas: producto S29 13/13; reportes 6/6; regresión de catálogo 1/1; integración PostgreSQL aislada aprobada para productos y cuatro estrategias de reportes; `node --check` de los JavaScript afectados. No se ejecutó la suite backend completa ni E2E de navegador en esta corrección.

Comando PostgreSQL comprobado en Windows, desde `backend/tests/postgres`: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File test.ps1`. El bypass aplica solo al proceso y no cambia la política global. Comandos y resultados están en [evidencia 12](evidencia/12-cierre-correcciones-postgres.md).

## Niveles de estado

1. **Modelo documentado:** aparece en Actividades A–C, matriz o ADR; no prueba por sí mismo el código.
2. **Código compilado/ejecutado:** el código Node se cargó y ejecutó en las pruebas; el backend no tiene un paso de compilación independiente en esta evidencia.
3. **Prueba superada:** assertions reportadas como `ok` por el runner; si usan `pg-mem`, se indica como prueba en memoria y no como PostgreSQL real.
4. **Flujo simulado o no verificado:** fake de repositorio, UI no recorrida en navegador o backend/base real no probados en esta sesión.

## Requisitos del entorno

- Node.js 20 o superior. Las evidencias históricas 09/10 usaron v22.24.0; la validación de cierre registrada en evidencia 12 usó Node.js v24.19.0.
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

Las evidencias 09 y 10 registran ejecuciones históricas de la suite completa (23/23) en un árbol basado en `52327dc`. No representan el conteo de esta corrección. El estado posterior y sus comandos están en evidencia 12; la evidencia 05 corresponde al commit histórico `114df80`.

Para ejecutar solo el archivo S29, desde `backend` y conservando la variable de aislamiento:

```powershell
$env:DOTENV_CONFIG_PATH = Join-Path $env:TEMP 'nova-market-s29-nonexistent-dotenv'
node --test --test-concurrency=1 tests/producto.s29.test.js
Remove-Item Env:DOTENV_CONFIG_PATH -ErrorAction SilentlyContinue
```

El archivo contiene ahora 13 pruebas S29. Los 11 casos TC-01–TC-07, Extras A–C y regla de dominio pertenecen al primer corte; las dos pruebas nuevas de PUT se describen en evidencia 12.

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

La línea base original fue **12/12** (`evidencia/01-baseline-antes.txt:82-86`); las 11 pruebas S29 nuevas antes de implementar fueron **6 aprobadas y 5 fallidas** (`evidencia/02-pruebas-nuevas-fallan.txt:182-186`). Los conteos de 23/23 en evidencias 09/10 son históricos. Las pruebas ejecutadas para el cierre actual se reportan en evidencia 12.

Casos nuevos (títulos idénticos a los tests y a la evidencia 05):

- TC-01 datos válidos crean producto ACTIVO, inventario, DTO y auditoría; ahora afirma el JSON completo (`backend/tests/producto.s29.test.js:106-143`).
- TC-02 nombre nulo, ausente, vacío o en blanco devuelve 422 sin persistir (`backend/tests/producto.s29.test.js:145-157`); TC-03 nombre largo, TC-04 descripción larga y TC-05 categoría inválida/inexistente (`backend/tests/producto.s29.test.js:159-189`).
- TC-06 falla simulada devuelve 500 genérico sin detalles; TC-07 inicia procesos con configuración inválida y conserva los asserts unitarios (`backend/tests/producto.s29.test.js:191-267`).
- Extra A código duplicado responde 409 `DUPLICATE_CODE`; Extra B requiere token y rol autorizado; Extra C `active:false` no desactiva el alta (`backend/tests/producto.s29.test.js:270-292`).
- Regla de dominio calcula `AGOTADO`, `STOCK_BAJO` y `DISPONIBLE` sin HTTP ni base (`backend/tests/producto.s29.test.js:294-300`).

Los tests HTTP usan Supertest y `pg-mem`; además, la evidencia 12 incluye integración real aislada con PostgreSQL para crear y actualizar productos. No se ejecutó E2E de navegador ni se probó producción; la revisión externa está pendiente. No es un despliegue productivo. Integraciones SUNAT, RENIEC y pagos externos siguen fuera del alcance (D04); D03 también permanece pendiente y no se cambió la lista de roles. S29 refactoriza el alta y corrige el PUT existente, pero no reorganiza los demás módulos del catálogo, ventas, inventario ni abastecimiento.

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

Actividad C describe el contrato del alta y su adenda documenta el PUT actual. Las evidencias históricas 01–11 se conservaron; 12 registra el cierre técnico y las validaciones más recientes.

## Índice

- [Actividad A - Diagnóstico](ACTIVIDAD-A-DIAGNOSTICO.md)
- [Actividad B - Paquetes y dependencias](ACTIVIDAD-B-PAQUETES.md)
- [Actividad C - DTO y contratos](ACTIVIDAD-C-CONTRATOS.md)
- [Matriz de trazabilidad](MATRIZ-TRAZABILIDAD.md)
- [ADR-029](ADR-029.md)
- [Ficha de revisión por pares](FICHA-REVISION-PARES.md)
- [Autoevaluación y rúbrica](AUTOEVALUACION-RUBRICA.md)
- [Carpeta de evidencia](evidencia/)
