# Actividad C – DTO y contratos

## Alcance y estado

Este documento describe el contrato **vigente** de `POST /api/productos` en el árbol de trabajo basado en `52327dc`; los cambios aún no tienen commit y su ejecución se registra en `evidencia/10-despues-correcciones.txt`. `114df80` identifica únicamente el commit de la evidencia histórica 05. La ruta aplica autorización y validación, forma el actor y delega la creación al servicio compuesto (`backend/src/routes/catalog.routes.js:12,15,17-18`; `backend/src/composition.js:1-6`). Los esquemas reales están en `product.validator.js`; el caso de uso en `catalog.service.js` (`backend/src/validators/product.validator.js:6-20`; `backend/src/services/catalog.service.js:39-65`).

## 1. DTO de entrada — `POST /api/productos`

El esquema de creación contiene nueve campos y **no declara `active`** (`backend/src/validators/product.validator.js:6-16`). Extra C confirma que enviar `active:false` no hace que el alta cree un producto inactivo (`backend/tests/producto.s29.test.js:285-292`). La validación Zod se aplica en la ruta y los fallos producen 422 con errores de campo (`backend/src/routes/catalog.routes.js:17-18`; `backend/src/validators/validate.js:3-9`).

| Campo | Tipo validado | Obligatorio |
|---|---|---|
| `categoryId` | entero positivo, con coerción a número | Sí |
| `code` | string con `trim` | Sí |
| `name` | string con `trim` | Sí |
| `description` | string, `null` u omitido | No |
| `price` | número mayor que 0, con coerción | Sí |
| `minimumStock` | entero no negativo, con coerción | Sí |
| `maximumStock` | entero positivo, `null` u omitido; con coerción | No |
| `initialStock` | entero no negativo u omitido; con coerción | No |
| `location` | string, `null` u omitido | No |

`active` es propio del esquema de actualización, no del de alta (`backend/src/validators/product.validator.js:18-20`). El objeto Zod de creación no lo incluye y la prueba Extra C verifica el resultado observable.

**Ejemplo de body válido** (se presupone una categoría existente):

```json
{
  "categoryId": 12,
  "code": "BEB-00012",
  "name": "Bebida de avena",
  "description": "Presentación de un litro",
  "price": 8.5,
  "minimumStock": 3,
  "maximumStock": 30,
  "initialStock": 8,
  "location": "A-02"
}
```

## 2. Comando del caso de uso y actor

La fábrica `createCatalogService({ productRepository })` exige recibir el puerto por inyección; la única composición concreta construye `ProductRepository` (`backend/src/services/catalog.service.js:39-65`; `backend/src/composition.js:1-6`). El servicio recibe los campos validados, agrega `initialStock` por defecto y el estado inicial ACTIVO. Calcula el estado de stock al armar la salida desde el registro neutro que retorna el repositorio (`backend/src/services/catalog.service.js:41-64`; `backend/src/domain/product.js:1-12`; `backend/src/repositories/product.repository.js:49-68`).

| Propiedad del comando | Tipo | Obligatorio |
|---|---|---|
| `categoryId` | number entero positivo | Sí |
| `code` | string | Sí |
| `name` | string | Sí |
| `description` | string o `null` | No |
| `price` | number > 0 | Sí |
| `minimumStock` | entero ≥ 0 | Sí |
| `maximumStock` | entero > 0 o `null` | No |
| `initialStock` | entero ≥ 0; el servicio usa 0 si se omite | No en la entrada |
| `location` | string o `null` | No |
| `status` | literal `ACTIVO` | Lo agrega el servicio |

El actor no se toma del body. La ruta arma `{ userId, ip }` con `req.user.sub` y `req.ip`, y lo pasa por separado al servicio (`backend/src/routes/catalog.routes.js:17-18`).

```json
{
  "command": {
    "categoryId": 12,
    "code": "BEB-00012",
    "name": "Bebida de avena",
    "description": "Presentación de un litro",
    "price": 8.5,
    "minimumStock": 3,
    "maximumStock": 30,
    "initialStock": 8,
    "location": "A-02",
    "status": "ACTIVO"
  },
  "actor": {
    "userId": 7,
    "ip": "192.0.2.10"
  }
}
```

## 3. DTO de salida

En el alta, `ProductRepository` convierte columnas de base de datos a un registro en inglés; el servicio arma el DTO y calcula `status`. `mapProduct` permanece para listado y actualización. La ruta usa el sobre de `ok` y responde 201 (`backend/src/repositories/product.repository.js:49-68`; `backend/src/services/catalog.service.js:6-20,39-65`; `backend/src/routes/catalog.routes.js:17-18`; `backend/src/utils/response.js:1-3`).

| Campo | Tipo | Obligatorio |
|---|---|---|
| `id` | entero | Sí |
| `code`, `name`, `category` | string | Sí |
| `description` | string o `null` | Sí |
| `categoryId` | entero | Sí |
| `price` | number | Sí |
| `stock`, `minimumStock` | entero | Sí |
| `maximumStock` | entero o `null` | Sí |
| `location` | string o `null` | Sí |
| `status` | `AGOTADO`, `STOCK_BAJO` o `DISPONIBLE` | Sí |
| `active` | boolean; para el alta resulta `true` | Sí |

**Ejemplo ilustrativo de respuesta 201:**

```json
{
  "success": true,
  "data": {
    "id": 27,
    "code": "BEB-00012",
    "name": "Bebida de avena",
    "description": "Presentación de un litro",
    "categoryId": 12,
    "category": "Bebidas",
    "price": 8.5,
    "stock": 8,
    "minimumStock": 3,
    "maximumStock": 30,
    "location": "A-02",
    "status": "DISPONIBLE",
    "active": true
  },
  "message": "Producto creado."
}
```

## 4. DTO de error y estados HTTP

El middleware devuelve `success:false`, `data:null`, `message` y `code`; sólo añade `details` para errores que no sean 500. Un 500 siempre tiene `INTERNAL_ERROR` y el mensaje genérico, aunque el error original se registra en el servidor (`backend/src/middlewares/errorHandler.js:1-10`).

| HTTP | Código / cuerpo | Comportamiento actual |
|---|---|---|
| 422 | `VALIDATION_ERROR`, mensaje de validación y `details` | Zod devuelve errores por campo, por ejemplo `name` (`backend/src/validators/validate.js:3-9`). Una categoría inexistente en POST se consulta dentro de la transacción y se convierte a 422 con `details.fieldErrors.categoryId`; existe además traducción de SQLSTATE `23503` (`backend/src/repositories/product.repository.js:8-20,70-82`). TC-05 lo cubre en pg-mem (`backend/tests/producto.s29.test.js:179-189`). |
| 409 | `DUPLICATE_CODE` | El repositorio traduce SQLSTATE `23505` (`backend/src/repositories/product.repository.js:70-73`); Extra A verifica la respuesta (`backend/tests/producto.s29.test.js:270-276`). |
| 404 | `PRODUCT_NOT_FOUND` | Aplica a lectura/actualización de un producto inexistente; no es una respuesta prevista del alta (`backend/src/services/catalog.service.js:73,88`). |
| 500 | `INTERNAL_ERROR`, `Error interno del servidor.`; sin `details` en JSON | El código y mensaje originales de infraestructura no se devuelven en el cuerpo. TC-06 inyecta un fake y comprueba la respuesta (`backend/src/middlewares/errorHandler.js:2-9`; `backend/tests/producto.s29.test.js:191-229`). |

El error del fake de TC-06 incluye texto SQL, una columna y `code: '23503'`; la prueba verifica que esos datos no aparecen en el JSON y que el código expuesto es `INTERNAL_ERROR` (`backend/tests/producto.s29.test.js:191-229`).

## 5. Límites y reglas por campo

Los límites se leen de `product-limits.js`; sus valores predeterminados son externos configurables y `assertRuntimeEnv()` se ejecuta antes de importar la aplicación (`backend/src/config/product-limits.js:1-38`; `backend/src/config/env.js:21-29`; `backend/src/server.js:1-18`).

| Campo | Obligatorio / tipo | Mínimo y máximo | Default de alta | Error y campo identificado |
|---|---|---|---|---|
| `categoryId` | Sí; entero positivo, coercible | `> 0`; sin máximo Zod | Ninguno | 422 `VALIDATION_ERROR`, `categoryId`; referencia inexistente: 422 con `details.fieldErrors.categoryId`. |
| `code` | Sí; string, trim | 1–20 caracteres por defecto; `PRODUCT_CODE_MIN/MAX` configurables | Ninguno | 422 en formato/largo, `code`; duplicado 409 `DUPLICATE_CODE`. |
| `name` | Sí; string, trim | 2–100 caracteres por defecto; `PRODUCT_NAME_MIN/MAX` configurables | Ninguno | 422 `VALIDATION_ERROR`, `name`. |
| `description` | No; string, `null` u omitido | Máximo 255 por defecto; `PRODUCT_DESCRIPTION_MAX` configurable | Persiste como `null` si se omite o está vacío | 422 `VALIDATION_ERROR`, `description`. |
| `price` | Sí; number coercible | Mayor que 0; sin máximo Zod | Ninguno | 422 `VALIDATION_ERROR`, `price`; la columna DB agrega `CHECK (precio_venta > 0)` (`backend/database/migrations/001_initial_schema.sql:47`). |
| `minimumStock` | Sí; entero ≥ 0 coercible | Sin máximo Zod | Ninguno en entrada | 422 `VALIDATION_ERROR`, `minimumStock`. |
| `maximumStock` | No; entero > 0, `null` u omitido | Sin máximo Zod | `null` al persistir si se omite | 422 `VALIDATION_ERROR`, `maximumStock`. |
| `initialStock` | No; entero ≥ 0 coercible | Sin máximo Zod | 0 (`backend/src/domain/product.js:1,4-6`) | 422 `VALIDATION_ERROR`, `initialStock`. |
| `location` | No; string, `null` u omitido | Máximo 50 por defecto; `PRODUCT_LOCATION_MAX` configurable | `null` al persistir si se omite o está vacío | 422 `VALIDATION_ERROR`, `location`. |
| `active` | No forma parte del esquema de creación; sí es opcional en actualización | No aplica a POST | El estado del producto nuevo es ACTIVO | Se ignora al crear; Extra C comprueba que `active:false` no cambia el estado (`backend/src/validators/product.validator.js:6-20`; `backend/tests/producto.s29.test.js:285-292`). |

Variables nuevas y defaults: `PRODUCT_CODE_MIN=1`, `PRODUCT_CODE_MAX=20`, `PRODUCT_NAME_MIN=2`, `PRODUCT_NAME_MAX=100`, `PRODUCT_DESCRIPTION_MAX=255`, `PRODUCT_LOCATION_MAX=50` (`backend/src/config/product-limits.js:1-7`; `backend/.env.example:16-21`). La configuración rechaza límites no enteros/positivos e incoherencias entre mínimos y máximos antes de cargar `app.js`; TC-07 prueba dos arranques reales (`PRODUCT_NAME_MAX=cien` y `PRODUCT_NAME_MIN=101` con máximo 100), verifica salida limpia con nombre de variable y sin mensaje de escucha, y conserva asserts unitarios (`backend/src/config/product-limits.js:10-25`; `backend/src/server.js:3-18`; `backend/tests/producto.s29.test.js:231-267`).

## 6. Mapeo de DTO a comando, persistencia y salida

Los `INSERT`/`SELECT` y el mapeo de columnas a un registro neutro se realizan en el adaptador PostgreSQL; el servicio no lee nombres de columnas SQL (`backend/src/repositories/product.repository.js:23-68`; `backend/src/services/catalog.service.js:39-65`; `backend/database/migrations/001_initial_schema.sql:41-59`).

| DTO de entrada | Comando de aplicación | Fila / columna real | DTO de salida |
|---|---|---|---|
| `categoryId` | `categoryId` | `producto.id_categoria` (FK a `categoria.id_categoria`) | `categoryId`; `category` viene de `categoria.nombre` |
| `code` | `code` | `producto.codigo_barra` | `code` |
| `name` | `name` | `producto.nombre` | `name` |
| `description` | `description` | `producto.descripcion` | `description` |
| `price` | `price` | `producto.precio_venta` | `price` |
| `minimumStock` | `minimumStock` | `producto.stock_minimo`, `inventario.stock_minimo` | `minimumStock` |
| `maximumStock` | `maximumStock` | `inventario.stock_maximo` | `maximumStock` |
| `initialStock` | `initialStock`, default 0 | `inventario.stock_actual` | `stock`; `status` se calcula usando stock y mínimo |
| `location` | `location` | `inventario.ubicacion` | `location` |
| No está en el body | `status: ACTIVO` | `producto.estado` | `active: true` |
| No está en el body | `actor.userId`, `actor.ip` | `auditoria.id_usuario`, `auditoria.ip` | No se expone en el DTO de producto |

El repositorio registra `PRODUCTO_CREADO` con el actor mediante el adaptador de auditoría y devuelve un registro neutro; el servicio forma el DTO (`backend/src/repositories/product.repository.js:46-68`; `backend/src/repositories/audit.repository.js:1-4`; `backend/src/services/audit.service.js:1`; `backend/src/services/catalog.service.js:48-64`).

## 7. Justificación de DTO

La API y el registro que cruza el puerto usan nombres en inglés (`code`, `name`, `categoryId`, `price`, `stock`), mientras PostgreSQL conserva nombres como `codigo_barra`, `nombre`, `id_categoria`, `precio_venta` y `stock_actual` (`backend/src/repositories/product.repository.js:49-68`; `backend/src/services/catalog.service.js:48-64`; `backend/database/migrations/001_initial_schema.sql:43-59`). Entregar directamente una fila acoplaría el frontend a nombres y columnas internas; el mapeo dentro del repositorio desacopla al servicio del esquema.

## 8. Correspondencia con pruebas vigentes

Las 11 pruebas S29 añadidas se ejecutan junto con las 12 pruebas previas: la línea base antes de estas correcciones y la suite después de C1–C5 registran 23 aprobadas y 0 fallidas (`evidencia/09-baseline-correcciones.txt`; `evidencia/10-despues-correcciones.txt`). El backend de prueba usa pg-mem; estos resultados no equivalen a una ejecución de persistencia contra PostgreSQL real (`backend/tests/producto.s29.test.js:8,25`).

| Caso | Nombre exacto en la prueba | Cobertura y resultado en el árbol de trabajo (base 52327dc) |
|---|---|---|
| TC-01 | `TC-01 datos válidos crean producto ACTIVO, inventario, DTO y auditoría` | Aprobado; compara el JSON completo de la respuesta 201 (`backend/tests/producto.s29.test.js:106-143`). |
| TC-02 | `TC-02 nombre nulo, ausente, vacío o en blanco devuelve 422 sin persistir` | Aprobado; incluye null, faltante, vacío y espacios, error `name` y sin filas nuevas (`backend/tests/producto.s29.test.js:145-157`). |
| TC-03 | `TC-03 nombre que supera el máximo devuelve 422 sin persistir` | Aprobado; 101 caracteres (`backend/tests/producto.s29.test.js:159-167`). |
| TC-04 | `TC-04 descripción que supera el máximo devuelve 422 sin persistir` | Aprobado; 256 caracteres (`backend/tests/producto.s29.test.js:169-177`). |
| TC-05 | `TC-05 categoría inexistente o inválida devuelve 422 sin persistir` | Aprobado; referencia inexistente, 0, negativo y texto; error `categoryId` (`backend/tests/producto.s29.test.js:179-189`). |
| TC-06 | `TC-06 una falla de persistencia responde 500 genérico sin filtrar detalles internos` | Aprobado con fake de persistencia (`backend/tests/producto.s29.test.js:191-229`). |
| TC-07 | `TC-07 el arranque real rechaza límites inválidos antes de escuchar y conserva la validación unitaria` | Aprobado; dos procesos hijos comprueban mensajes limpios y no escucha, más validación unitaria (`backend/tests/producto.s29.test.js:231-267`). |
| Extra A | `Extra A código duplicado responde 409 DUPLICATE_CODE` | Aprobado (`backend/tests/producto.s29.test.js:270-276`). |
| Extra B | `Extra B crear producto requiere token y rol autorizado` | Aprobado; 401 sin token y 403 para CAJERO (`backend/tests/producto.s29.test.js:278-283`). |
| Extra C | `Extra C active:false en el alta no crea el producto inactivo` | Aprobado (`backend/tests/producto.s29.test.js:285-292`). |
| Dominio | `regla de dominio calcula AGOTADO, STOCK_BAJO y DISPONIBLE sin HTTP ni base de datos` | Aprobado como prueba unitaria; forma parte de las 11 nuevas (`backend/tests/producto.s29.test.js:294-300`). |

El test de integración preexistente también crea una categoría y producto válidos y verifica relación, stock/ubicación y actualización; no cubre por sí solo todos los nuevos casos (`backend/tests/integration.test.js:116-148`). Una comprobación temporal fuera del repositorio confirma que el PUT con categoría positiva inexistente termina en 500 `INTERNAL_ERROR` bajo pg-mem; ese flujo no fue modificado ni se probó contra PostgreSQL real (detalle en `evidencia/11-cambios-correcciones.md`).

## Cambios respecto a la versión previa

- La entrada POST ya no incluye `active`; el alta siempre establece ACTIVO y un `active:false` enviado se ignora.
- Los límites usan configuración externa validada y defaults documentados; el nombre conserva 2–100, descripción 255 y código 1–20 por defecto.
- La categoría inexistente ahora responde 422 con `categoryId`; el duplicado responde 409 `DUPLICATE_CODE`.
- Todo 500 devuelve `INTERNAL_ERROR` y el mensaje genérico, sin detalles de infraestructura en el JSON.
- El repositorio traduce errores PostgreSQL, mientras el servicio delega por `IProductRepository`; la validación de categoría previa también cubre la diferencia de SQLSTATE observada en pg-mem.
- `composition.js` crea el adaptador concreto; el servicio solo recibe la interfaz por inyección. El repositorio devuelve un registro neutro en inglés y la auditoría usa `repositories/audit.repository.js`, reexportado por el servicio para los otros módulos.
- TC-02 ahora incluye `name:null`; TC-07 prueba arranques reales fallidos con los dos límites inválidos solicitados y mantiene la prueba unitaria.
- `evidencia/04-cambios.md` conserva líneas históricas y quedó superada por 07. La evidencia 05 sigue siendo histórica para el commit `114df80`; los cambios actuales sobre la base `52327dc` se documentan en `evidencia/09-baseline-correcciones.txt`, `evidencia/10-despues-correcciones.txt` y `evidencia/11-cambios-correcciones.md`.
