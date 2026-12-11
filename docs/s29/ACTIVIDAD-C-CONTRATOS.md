# Actividad C – DTO y contratos

Este documento separa el contrato HTTP actual, el comando de aplicación propuesto y la persistencia. Los límites actuales se verificaron en `productSchema` (`backend/src/routes/catalog.routes.js:11-22`); los campos de salida se verificaron en `mapProduct` (`backend/src/services/catalog.service.js:5-18`).

## 1. DTO de entrada — `POST /api/productos`

**Estado actual verificado.** El body se valida antes de llamar al servicio; `validate` coloca en `req.body` el valor ya parseado por Zod (`backend/src/routes/catalog.routes.js:28-29`; `backend/src/validators/validate.js:3-9`). Los campos y restricciones se detallan en la tabla de límites de la sección 5.

| Campo | Tipo después de validar | Obligatorio |
|---|---|---|
| `categoryId` | entero positivo | Sí |
| `code` | string | Sí |
| `name` | string | Sí |
| `description` | string, `null` u omitido | No |
| `price` | número mayor que 0 | Sí |
| `minimumStock` | entero no negativo | Sí |
| `maximumStock` | entero positivo, `null` u omitido | No |
| `initialStock` | entero no negativo u omitido | No |
| `location` | string, `null` u omitido | No |
| `active` | boolean u omitido | No |

Zod convierte a número `categoryId`, `price` y los campos de stock que usan `z.coerce.number()`; el comando recibirá esos valores convertidos, no necesariamente el tipo original enviado por JSON (`backend/src/routes/catalog.routes.js:12,16-19`).

**Ejemplo de body** (ilustrativo; se asume que `categoryId` corresponde a una categoría existente):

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
  "location": "A-02",
  "active": true
}
```

## 2. Comando del caso de uso

**Propuesta.** `CreateProductCommand` contiene los diez campos de producto ya parseados y validados, sin `req`, `res`, headers ni rutas. La aplicación puede normalizar valores por defecto mediante `domain/product.js`; el controller arma el actor a partir de `req.user.sub` y `req.ip`, tal como hoy hace el handler de ruta (`backend/src/routes/catalog.routes.js:28-29`). La firma propuesta es `createProduct(command, actor)`, manteniendo actor separado de los datos editables del producto.

Las propiedades del comando conservan tipo y obligatoriedad del DTO de entrada (ver sección 1): `categoryId: number` y `code`, `name`, `price`, `minimumStock` requeridos; `description?: string | null`, `maximumStock?: number | null`, `initialStock?: number`, `location?: string | null` y `active?: boolean`. Las restricciones de rango permanecen en la sección 5.

| Contexto del actor | Tipo | Obligatorio |
|---|---|---|
| `userId` | number, claim `sub` del usuario autenticado | Sí |
| `ip` | string, IP observada por Express | Sí |

`sub` proviene de `id_usuario`, que es serial/entero en el esquema y se firma en el token de login (`backend/database/migrations/001_initial_schema.sql:9`; `backend/src/services/auth.service.js:17`). La ruta lo pasa junto a `req.ip` (`backend/src/routes/catalog.routes.js:29`).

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
    "active": true
  },
  "actor": {
    "userId": 7,
    "ip": "192.0.2.10"
  }
}
```

`actor.userId` y `actor.ip` no deben aceptarse del body: hoy se derivan de la sesión autenticada y de Express (`backend/src/routes/catalog.routes.js:26-29`). El contrato del caso de uso debería tratarlos como metadatos de auditoría, no como propiedades de producto.

## 3. DTO de salida

**Estado actual verificado.** `mapProduct` transforma las columnas en nombres de API en inglés y calcula `status` (`backend/src/services/catalog.service.js:5-18`). La ruta crea un sobre `{ success, data, message }` y responde HTTP 201 (`backend/src/routes/catalog.routes.js:28-29`; `backend/src/utils/response.js:1-3`).

| Campo | Tipo | Obligatorio en la respuesta |
|---|---|---|
| `id` | entero | Sí |
| `code` | string | Sí |
| `name` | string | Sí |
| `description` | string o `null` | Sí |
| `categoryId` | entero | Sí |
| `category` | string | Sí |
| `price` | número | Sí |
| `stock` | entero | Sí |
| `minimumStock` | entero | Sí |
| `maximumStock` | entero o `null` | Sí |
| `location` | string o `null` | Sí |
| `status` | `AGOTADO`, `STOCK_BAJO` o `DISPONIBLE` | Sí |
| `active` | boolean | Sí |

**Ejemplo 201** (respuesta ilustrativa para stock 8 y mínimo 3):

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

`AppError` almacena `status`, `code` y `details` opcionalmente (`backend/src/utils/AppError.js:1-7`). El middleware produce `success:false`, `data:null`, `message` y `code`; agrega `details` cuando está definido (`backend/src/middlewares/errorHandler.js:1-10`). Las filas marcadas **brecha** son diferencias entre el contrato solicitado y el comportamiento actual.

| HTTP | Código/contrato esperado | Comportamiento actual verificado |
|---|---|---|
| 422 | `VALIDATION_ERROR`, mensaje de validación y `details` con errores por campo. | Se crea `AppError` 422 con `result.error.flatten()`; el handler incluye sus detalles (`backend/src/validators/validate.js:3-6`; `backend/src/middlewares/errorHandler.js:4-9`). |
| 409 | `DUPLICATE_CODE`, mensaje seguro y sin detalle SQL. | El servicio traduce `23505` del alta a `AppError(..., 409, 'DUPLICATE_CODE')` (`backend/src/services/catalog.service.js:48-50`). |
| 404 | `PRODUCT_NOT_FOUND` cuando se solicita un producto inexistente. | Se usa al actualizar un id inexistente, y el helper `listProductById` también tiene una comprobación 404 (`backend/src/services/catalog.service.js:64,75-80`); no es la respuesta actual para una categoría inexistente durante el alta. |
| 500 | `INTERNAL_ERROR`, mensaje genérico, sin stack ni trazas en el JSON. | El mensaje es genérico y el stack no se añade al JSON (`backend/src/middlewares/errorHandler.js:2-10`), pero `code` copia `error.code` cuando exista (`backend/src/middlewares/errorHandler.js:8`). **Brecha:** una falla PostgreSQL no traducida puede exponer su SQLSTATE en `code`, en vez de `INTERNAL_ERROR`. |
| 500 esperado para FK fallida | Mensaje genérico; el contrato de validación de categoría debería identificar `categoryId` (idealmente 422 para referencia inválida). | **Brecha confirmada por inspección estática:** `producto.id_categoria` tiene FK a `categoria.id_categoria` (`backend/database/migrations/001_initial_schema.sql:41-44`); el servicio solo captura `23505` y vuelve a lanzar otros errores (`backend/src/services/catalog.service.js:48-50`). El handler asigna 500 si no hay `status` y conserva `error.code` (`backend/src/middlewares/errorHandler.js:2,7-9`), por lo que un `23503` de FK sigue la ruta 500 y no da error claro por campo. No se ejecutó una petición contra la base de datos para reproducirlo. |

**Ejemplo actual de 422** (el texto de cada error lo genera Zod):

```json
{
  "success": false,
  "data": null,
  "message": "Los datos enviados no son válidos.",
  "code": "VALIDATION_ERROR",
  "details": {
    "formErrors": [],
    "fieldErrors": {
      "name": ["<mensaje generado por Zod>"]
    }
  }
}
```

**Ejemplo de 500 esperado por contrato:** el cuerpo contiene el mensaje genérico y no debe incluir stack. En el comportamiento actual, el código puede ser distinto de `INTERNAL_ERROR` si la dependencia entrega `error.code` (`backend/src/middlewares/errorHandler.js:2-10`).

## 5. Tabla de límites y reglas por campo

Límites y transformaciones provienen de `productSchema` (`backend/src/routes/catalog.routes.js:11-22`); defaults y estado inicial provienen de `createProduct` (`backend/src/services/catalog.service.js:41-45`). La última columna indica el nombre esperado en `details.fieldErrors`, cuyo objeto se obtiene con `flatten()` (`backend/src/validators/validate.js:4-6`).

| Campo | Obligatorio / tipo validado | Mínimo y máximo | Valor por defecto actual | Error esperado | Campo devuelto en validación |
|---|---|---|---|---|---|
| `categoryId` | Sí; entero positivo (`number` con coerción). | Entero `> 0`; no se valida existencia en Zod. | Ninguno. | No entero/positivo: 422 `VALIDATION_ERROR`. Categoría inexistente: **brecha**, FK no traducida, flujo 500 / SQLSTATE `23503` (ver sección 4). | `categoryId` para error Zod; la FK no devuelve hoy un campo en `details`. |
| `code` | Sí; string recortado con `trim`. | 1 a 20 caracteres. | Ninguno. | Formato/largo: 422; duplicado: 409 `DUPLICATE_CODE` (`backend/src/services/catalog.service.js:49`). | `code`. |
| `name` | Sí; string recortado con `trim`. | 2 a 100 caracteres. | Ninguno. | 422 `VALIDATION_ERROR`. | `name`. |
| `description` | No; string, `null` u omitido. | Máximo 255 caracteres; no se configura mínimo ni `trim`. | `null` al persistir si se omite o queda vacío (`backend/src/services/catalog.service.js:43`). | Tipo o exceso de longitud: 422. | `description`. |
| `price` | Sí; número con coerción. | Estrictamente mayor que 0; sin máximo Zod. | Ninguno. | 422 `VALIDATION_ERROR`; la base también impone `CHECK (precio_venta > 0)` (`backend/database/migrations/001_initial_schema.sql:47`). | `price`. |
| `minimumStock` | Sí; entero con coerción. | Entero desde 0; sin máximo Zod. | Ninguno en el contrato de entrada; la columna DB tiene default 0 (`backend/database/migrations/001_initial_schema.sql:48`). | 422 `VALIDATION_ERROR`; la base también exige `>= 0`. | `minimumStock`. |
| `maximumStock` | No; entero positivo con coerción, `null` u omitido. | Si se informa, entero `> 0`; sin máximo Zod. | `null` al persistir si se omite (`backend/src/services/catalog.service.js:45`). | 422 `VALIDATION_ERROR`. | `maximumStock`. |
| `initialStock` | No; entero no negativo con coerción. | Entero desde 0; sin máximo Zod. | 0 (`backend/src/services/catalog.service.js:45`; también existe default 0 en DB, `backend/database/migrations/001_initial_schema.sql:56`). | 422 `VALIDATION_ERROR`. | `initialStock`. |
| `location` | No; string, `null` u omitido. | Máximo 50 caracteres; no se configura mínimo ni `trim`. | `null` al persistir si se omite o queda vacío (`backend/src/services/catalog.service.js:45`). | 422 `VALIDATION_ERROR`. | `location`. |
| `active` | No; boolean. | No aplica. | Activo (`estado='ACTIVO'`) excepto si se envía explícitamente `false`, que crea inactivo (`backend/src/services/catalog.service.js:43`). **Brecha** frente al requisito de estado inicial siempre `ACTIVO`. | Tipo distinto de boolean: 422 `VALIDATION_ERROR`. | `active`. |

La base impone límites compatibles en `codigo_barra`, `nombre` y `descripcion` (`backend/database/migrations/001_initial_schema.sql:44-46`); `stock_maximo` es nullable sin `CHECK` en el esquema mostrado (`backend/database/migrations/001_initial_schema.sql:58`).

## 6. Mapeo explícito de entrada a salida

La tabla se basa en los `INSERT` y `SELECT` de `backend/src/services/catalog.service.js:41-47,75-80`, en `mapProduct` (`backend/src/services/catalog.service.js:5-18`) y en las columnas definidas por la migración (`backend/database/migrations/001_initial_schema.sql:41-59`). El comando es **propuesto**; las otras asignaciones reflejan el mapeo actual.

| DTO de entrada | Comando propuesto | Entidad/fila y columna real | DTO de salida |
|---|---|---|---|
| `categoryId` | `categoryId` | `producto.id_categoria` (FK a `categoria.id_categoria`). | `categoryId`; el nombre unido `categoria.nombre` se devuelve como `category`. |
| `code` | `code` | `producto.codigo_barra` | `code` |
| `name` | `name` | `producto.nombre` | `name` |
| `description` | `description` | `producto.descripcion` | `description` |
| `price` | `price` | `producto.precio_venta` | `price` |
| `minimumStock` | `minimumStock` | `producto.stock_minimo` e `inventario.stock_minimo` | `minimumStock` |
| `maximumStock` | `maximumStock` | `inventario.stock_maximo` | `maximumStock` |
| `initialStock` | `initialStock` (default 0) | `inventario.stock_actual` | `stock`; `status` se calcula con stock y mínimo. |
| `location` | `location` | `inventario.ubicacion` | `location` |
| `active` | `active` (default true) | `producto.estado`: `ACTIVO` o `INACTIVO` | `active` boolean |
| No aplica al body | `actor.userId`, `actor.ip` | `auditoria.id_usuario`, `auditoria.ip` | No se devuelve como campo de producto. |
| Generado en persistencia/lectura | No aplica | `producto.id_producto`; `categoria.nombre` obtenida por JOIN | `id`, `category` |

El código de alta inserta `producto` y `inventario` y luego `listProductById` une categoría e inventario para generar el DTO (`backend/src/services/catalog.service.js:41-47,75-80`). La auditoría usa `id_usuario` e `ip` (`backend/src/services/audit.service.js:1-4`; `backend/database/migrations/001_initial_schema.sql:217-224`).

## 7. Justificación de DTO

La interfaz web no debe depender de filas persistentes: el esquema SQL usa `codigo_barra`, `nombre`, `id_categoria`, `precio_venta` y `stock_actual` (`backend/database/migrations/001_initial_schema.sql:43-48,55-59`), mientras el mapper y el consumidor React usan `code`, `name`, `categoryId`, `price` y `stock` (`backend/src/services/catalog.service.js:5-18`; `frontend/src/pages/InventoryPage.jsx:43-44`). El frontend también envía el body en inglés (`frontend/src/pages/InventoryPage.jsx:32-34`). El DTO desacopla esos nombres y evita que cambios de columnas o campos internos se propaguen al cliente; además permite exponer solo la información aprobada para la API.

## 8. Correspondencia con los casos de prueba

La prueba actual de catálogo crea una categoría válida y un producto válido, comprueba 201, relación, stock y ubicación, y luego actualiza/busca el producto (`backend/tests/integration.test.js:116-148`).

| Caso | Campo o contrato que verifica | Respuesta esperada | Cobertura actual en `backend/tests/integration.test.js` |
|---|---|---|---|
| TC-01 | Body válido, asociación con categoría, salida con stock. | 201 y DTO de producto. | **Cubierto:** alta con categoría existente y 201; además comprueba categoría, stock y ubicación (`backend/tests/integration.test.js:120-138`). No verifica todos los campos del DTO. |
| TC-02 | `name` nulo o en blanco; no persistencia. | 422 `VALIDATION_ERROR`, error en `name`; sin fila creada. | **Falta:** el caso de producto de `backend/tests/integration.test.js:116-148` solo manda un nombre válido. |
| TC-03 | `name` sobre 100 caracteres; no persistencia. | 422 `VALIDATION_ERROR`, error en `name`; sin fila creada. | **Falta:** no se prueba el límite de `name` (`backend/src/routes/catalog.routes.js:14`; `backend/tests/integration.test.js:116-148`). |
| TC-04 | `description` sobre 255 caracteres; no persistencia. | 422 `VALIDATION_ERROR`, error en `description`; sin fila creada. | **Falta:** no se prueba el límite de `description` (`backend/src/routes/catalog.routes.js:15`; `backend/tests/integration.test.js:116-148`). |
| TC-05 | `categoryId` inválido o referencia inexistente. | Error claro en `categoryId` (422 para entrada inválida; definir/normalizar respuesta para FK). | **Falta:** solo se crea categoría primero y se envía su id (`backend/tests/integration.test.js:120-125`). La FK y el manejo no traducido dejan la referencia inexistente como brecha (`backend/database/migrations/001_initial_schema.sql:43`; `backend/src/services/catalog.service.js:48-50`). |
| TC-06 | Falla simulada del repositorio/dependencia y contrato de error. | 500, mensaje genérico y sin trazas; idealmente `INTERNAL_ERROR`. | **Falta:** no se simula una falla de dependencia en la prueba de productos (`backend/tests/integration.test.js:116-148`). El handler da mensaje genérico, pero puede devolver `error.code` (`backend/src/middlewares/errorHandler.js:2-9`). |
| TC-07 | `assertRuntimeEnv` con configuración inválida antes del listen. | Rechazo al arrancar. | **Falta:** la suite fija valores válidos y carga `app.js` (`backend/tests/integration.test.js:14-29`); no prueba `server.js` con valores inválidos (`backend/src/server.js:2-6`; `backend/src/config/env.js:20-26`). |
