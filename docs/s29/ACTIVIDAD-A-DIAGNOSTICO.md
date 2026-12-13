# Actividad A – Diagnóstico

> **Nota de continuidad:** este documento conserva el diagnóstico del corte pre-refactor `b4880dd`. No describe el estado vigente. Las correcciones de validación del PUT, semántica de `null` y persistencia real están en el código actual y se verificaron en [evidencia 12](evidencia/12-cierre-correcciones-postgres.md); véase también Actividad C y la matriz actualizada.

> **Corte histórico:** este diagnóstico describe el código previo al refactor, verificado en el árbol de trabajo sobre `b4880dd`. Las citas de código de esta actividad son de ese estado; no describen el commit de la evidencia 05 (`114df80`) ni el árbol actual basado en `52327dc`, con correcciones locales sin commit. El contrato vigente está en Actividad C y las ejecuciones actuales en las evidencias 09–11. Los resultados históricos de `evidencia/04-cambios.md` quedaron superados por [evidencia/07-cambios-actualizados.md](evidencia/07-cambios-actualizados.md).

## Contexto breve

Se analiza el caso de uso **registrar producto**, expuesto por `POST /api/productos` (`backend/src/routes/catalog.routes.js:28-29`).
El endpoint aplica autorización y validación, y delega la creación al servicio de catálogo (`backend/src/routes/catalog.routes.js:28-29`).
El diagnóstico contrasta dónde viven esas responsabilidades y qué dificulta probarlas por separado.

## Tabla principal

| # | Responsabilidad mezclada | Dónde está hoy (archivo:líneas) | Clasificación | Ubicación propuesta | Justificación / riesgo | Consecuencia para la prueba |
|---|---|---|---|---|---|---|
| 1 | La definición del esquema de producto y la lista de roles están en el módulo que también configura las rutas HTTP. | `backend/src/routes/catalog.routes.js:10-15,28-29` | validación | `backend/src/validators/product.validator.js` para el esquema exportado; conservar en `catalog.routes.js` la composición del endpoint y la autorización. | El esquema queda privado dentro del archivo de rutas, mezclando el contrato de entrada con la configuración de transporte. Además, el caso exige nombre, descripción y categoría, pero el esquema actual también exige `code`, `price` y `minimumStock` (`backend/src/routes/catalog.routes.js:13-17`). | No se puede importar y probar el esquema de producto como unidad independiente: está declarado como constante local de rutas. Para cubrir hoy los límites desde el exterior se termina probando el endpoint completo, con autenticación y configuración de la aplicación. |
| 2 | El servicio de aplicación ejecuta SQL transaccional para producto e inventario, registra auditoría y traduce el código de error de PostgreSQL `23505` a un error HTTP de dominio. | `backend/src/services/catalog.service.js:1,38-50`; `backend/src/services/audit.service.js:1-4` | infraestructura | `backend/src/interfaces/IProductRepository.js` y `backend/src/repositories/product.repository.js`; mantener en `catalog.service.js` la coordinación del caso de uso y recibir el repositorio como dependencia. | El servicio depende directamente de `transaction` y ejecuta sentencias SQL; la auditoría también recibe la conexión y ejecuta su `INSERT`. La conversión de un código propio de PostgreSQL dentro del servicio ata el caso de uso al adaptador actual. | No se puede probar el caso de uso con un repositorio falso sin interceptar módulos/importaciones de base de datos. Para comprobar alta, inventario, auditoría y errores se depende de una base de datos o de una prueba de integración. |
| 3 | El mapeo de filas de PostgreSQL a producto se mezcla con reglas de estado de inventario y valores por defecto de creación. | `backend/src/services/catalog.service.js:5-18,43-45` | dominio | Regla pura en `backend/src/domain/Product.js` (o `backend/src/domain/product.js`) y conversión de columnas en el repositorio de productos. | `mapProduct` usa nombres de columnas de persistencia (`stock_actual`, `estado`) y a la vez decide `AGOTADO`, `STOCK_BAJO` o `DISPONIBLE`. En la creación, el servicio asigna stock cero si falta el inicial y ACTIVO salvo que `active` sea explícitamente `false`; por ello, el estado no es incondicionalmente ACTIVO. | La regla de estado no está aislada ni exportada: para probarla se necesita preparar filas con forma de PostgreSQL y pasar por el flujo que usa `mapProduct`. En el test de integración revisado no hay un caso independiente para los valores por defecto. |

## Evidencia citada

**Fila 1 — `backend/src/routes/catalog.routes.js:10-15`**

```js
const managementRoles = ['ADMINISTRADOR', 'ASISTENTE_ADMINISTRATIVO', 'ENCARGADO_INVENTARIO'];
const productSchema = z.object({
  categoryId: z.coerce.number().int().positive(),
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(2).max(100),
  description: z.string().max(255).optional().nullable(),
```

**Fila 2 — `backend/src/services/catalog.service.js:41-46`**

```js
      const product = await db.query(`INSERT INTO producto(id_categoria,codigo_barra,nombre,descripcion,precio_venta,stock_minimo,estado)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [input.categoryId, input.code, input.name, input.description || null, input.price, input.minimumStock, input.active === false ? 'INACTIVO' : 'ACTIVO']);
      await db.query(`INSERT INTO inventario(id_producto,stock_actual,stock_minimo,stock_maximo,ubicacion)
        VALUES ($1,$2,$3,$4,$5)`, [product.rows[0].id_producto, input.initialStock || 0, input.minimumStock, input.maximumStock || null, input.location || null]);
      await audit(db, { ...actor, action: 'PRODUCTO_CREADO', description: `Producto ${input.code} creado` });
```

**Fila 3 — `backend/src/services/catalog.service.js:13-18`**

```js
  stock: Number(row.stock_actual ?? 0),
  minimumStock: Number(row.stock_minimo_inventario ?? row.stock_minimo ?? 0),
  maximumStock: row.stock_maximo == null ? null : Number(row.stock_maximo),
  location: row.ubicacion,
  status: Number(row.stock_actual) === 0 ? 'AGOTADO' : Number(row.stock_actual) <= Number(row.stock_minimo_inventario) ? 'STOCK_BAJO' : 'DISPONIBLE',
  active: row.estado === 'ACTIVO',
```

## Comparación con el modelo bueno

En login, la ruta construye `AuthController` con `AuthService` y `UserRepository` (`backend/src/routes/auth.routes.js:8-10`); el controlador delega en el servicio (`backend/src/controllers/auth.controller.js:1-9`), y `AuthService` obtiene al usuario mediante `findByLogin` (`backend/src/services/auth.service.js:6-12`). Existe además el contrato `IUserRepository` (`backend/src/interfaces/IUserRepository.js:1-4`) y el adaptador SQL separado (`backend/src/repositories/user.repository.js:1-10`). Como precisión, la ruta inyecta la implementación concreta y `UserRepository` no declara implementar la interfaz: el contrato está presente, pero no se hace cumplir explícitamente en ese flujo. En productos, la ruta llama funciones exportadas del servicio (`backend/src/routes/catalog.routes.js:28-29`); a diferencia de `AuthService`, `catalog.service.js` importa directamente `query` y `transaction` y ejecuta SQL dentro de `createProduct` (`backend/src/services/catalog.service.js:1,38-47`), sin recibir un repositorio como dependencia.

## Relación con requisitos

- **RNF-01 — no revelar detalles internos:** cumplimiento parcial. El middleware devuelve un mensaje genérico cuando el estado es 500, pero copia `error.code` a la respuesta cuando existe; el servicio también inspecciona el código PostgreSQL `23505` (`backend/src/middlewares/errorHandler.js:1-9`; `backend/src/services/catalog.service.js:48-50`). Conviene verificar que errores no traducidos no expongan códigos internos.
- **RNF-02 — cambiar adaptadores de persistencia por contrato:** afectado. `catalog.service.js` importa directamente `query` y `transaction` (`backend/src/services/catalog.service.js:1`) y ejecuta SQL; el contrato de repositorio disponible en el código revisado es el de usuarios (`backend/src/interfaces/IUserRepository.js:1-4`).
- **RNF-03 — configuración externa validada:** parcialmente cubierto. `server.js` invoca `assertRuntimeEnv()` antes de escuchar (`backend/src/server.js:1-6`) y esa función verifica credenciales de base de datos y longitud mínima del secreto JWT (`backend/src/config/env.js:20-26`). Sin embargo, puerto y puerto de base de datos se convierten a número sin una validación de rango o formato (`backend/src/config/env.js:5,10`); la suite de integración fija valores válidos y no prueba el rechazo al arrancar (`backend/tests/integration.test.js:14-29`).

## Brechas de prueba

La prueba de productos existente crea primero una categoría, registra un producto válido y comprueba 201, relación, stock y ubicación; luego actualiza y busca el producto (`backend/tests/integration.test.js:116-148`).

- **TC-01 — datos válidos → 201:** cubierto por el alta del producto y la aserción de estado 201 (`backend/tests/integration.test.js:124-138`).
- **TC-02 — nombre nulo o en blanco → 422 y no persiste:** no cubierto. El esquema sí exige nombre no vacío tras `trim` (`backend/src/routes/catalog.routes.js:14`), pero la prueba de integración no envía esos valores ni comprueba ausencia de persistencia.
- **TC-03 — nombre mayor al límite → 422 y no persiste:** no cubierto. El máximo está definido en 100 caracteres (`backend/src/routes/catalog.routes.js:14`), pero no se prueba el rechazo ni la no persistencia.
- **TC-04 — descripción mayor al límite → 422 y no persiste:** no cubierto. El máximo está definido en 255 caracteres (`backend/src/routes/catalog.routes.js:15`), pero no se prueba el rechazo ni la no persistencia.
- **TC-05 — categoría inexistente o inválida → error con campo claro:** no cubierto. La validación exige que `categoryId` sea entero positivo (`backend/src/routes/catalog.routes.js:12`), y la prueba usa el ID de una categoría recién creada (`backend/tests/integration.test.js:120-125`); no comprueba una categoría inexistente ni que el error identifique el campo.
- **TC-06 — falla simulada de dependencia → 500 sin detalles internos:** no cubierto en la prueba de productos (`backend/tests/integration.test.js:116-148`). El middleware sí define un mensaje genérico para 500 (`backend/src/middlewares/errorHandler.js:2-9`), pero no se simula la falla ni se verifica la respuesta.
- **TC-07 — configuración inválida → rechazo al arrancar:** no cubierto. La suite define `DATABASE_URL` y un `JWT_SECRET` válido y carga `app.js`, no prueba el arranque del servidor con configuración inválida (`backend/tests/integration.test.js:14-29`; `backend/src/server.js:1-6`).
- **Caso adicional esperado, código duplicado → 409:** tampoco se ejercita en el test de productos existente (`backend/tests/integration.test.js:116-148`), aunque el servicio traduce `23505` a 409 (`backend/src/services/catalog.service.js:48-50`).

## Dudas o supuestos no verificados

- El caso de uso indicado no menciona `code`, `price` ni `minimumStock`, pero el esquema actual los exige (`backend/src/routes/catalog.routes.js:13-17`). Se asume que siguen siendo datos requeridos para registrar un producto; hace falta confirmar si el contrato académico debe sustituir o complementar esos campos.
- El requisito dice estado inicial ACTIVO; el esquema admite `active` opcional y el servicio permite crear con `active: false` (`backend/src/routes/catalog.routes.js:21`; `backend/src/services/catalog.service.js:43`). No se verificó si ese comportamiento es intencional.
- No se verificó aquí cómo responde la base de datos ante una categoría inexistente ni si la restricción de clave foránea está habilitada en todos los entornos. El código de ruta solo valida que el identificador sea entero positivo (`backend/src/routes/catalog.routes.js:12`).
- No se ejecutó la suite: el entregable es documental y el diagnóstico se basó en la lectura de los archivos citados.
