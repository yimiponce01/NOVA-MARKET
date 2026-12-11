# Contratos y responsabilidades

## Módulo administrativo

`backend/src/services/admin.service.js` es un módulo JavaScript compuesto por funciones exportadas y constantes module-scoped; no declara una clase `AdminService`. La operación relacionada con reportes tiene la firma real:

```js
export async function report(type, filters, userId, queryExecutor = query)
```

El módulo consulta el registro, solicita las filas a la estrategia, inserta el historial con el ejecutor recibido y devuelve `{ type, generatedAt, rows }`. El endpoint que la invoca es `GET /api/reportes/:tipo` en `backend/src/routes/admin.routes.js`.

## Registro de estrategias

`reportStrategies` es una constante `Map` definida en el módulo administrativo, no una clase:

```js
const reportStrategies = new Map([
  ['ventas', new SalesReportStrategy()],
  ['productos', new ProductsReportStrategy()],
  ['inventario', new InventoryReportStrategy()],
  ['caja', new CashReportStrategy()],
]);
```

El servicio usa `reportStrategies.get(type)`. Si no encuentra valor, lanza `AppError` con estado 404 y código `REPORT_NOT_FOUND` antes de ejecutar consultas.

## Clase base `ReportStrategy`

`backend/src/services/reports/report-strategy.contract.js` declara una clase JavaScript ordinaria. El constructor guarda `type`; `async generate(_filters, _queryExecutor)` lanza `Error` si una subclase no lo sobrescribe. Es un contrato convencional documentado por la clase base, no una interfaz ni una clase abstracta formal del lenguaje.

## Estrategias concretas

Las clases concretas extienden la base y cada constructor llama `super()` con su tipo:

- `SalesReportStrategy`: `constructor()` y `async generate(filters, queryExecutor)`; genera ventas pagadas agrupadas por día y soporta `from` y `to`.
- `ProductsReportStrategy`: `constructor()` y `async generate(_filters, queryExecutor)`; agrega unidades e importes por producto, incluyendo productos sin ventas.
- `InventoryReportStrategy`: `constructor()` y `async generate(_filters, queryExecutor)`; obtiene datos de stock, categoría, precio y valorización.
- `CashReportStrategy`: `constructor()` y `async generate(filters, queryExecutor)`; obtiene cierres y pagos por método, filtrando por fecha de apertura.

Cada estrategia ejecuta su propia consulta mediante el argumento `queryExecutor` y devuelve `result.rows`. Ventas y caja aplican límite inferior inclusivo y límite superior exclusivo del día siguiente para que `to` incluya el día completo. Productos e inventario ignoran el argumento de filtros.

## Función ejecutora SQL

`queryExecutor` es una función inyectada con la firma compatible con `query(text, params)` de `backend/src/config/database.js`; no es una clase ni un adaptador. En producción, el valor predeterminado de `report` es la función importada `query`. Las estrategias no importan ni llaman directamente a `query`: reciben la función y la invocan con SQL parametrizado. Las pruebas pueden pasar una función falsa y la validación PostgreSQL puede pasar `client.query.bind(client)`.

El mismo `queryExecutor` sirve para dos operaciones del módulo `report`: la estrategia lo usa para generar filas y luego el servicio lo usa para:

```sql
INSERT INTO reporte(id_usuario,nombre,tipo,descripcion) VALUES ($1,$2,$3,$4)
```

El INSERT recibe `userId`, `Reporte de ${type}`, `type.toUpperCase()` y el conteo `Registros generados: ${rows.length}`.

## Resultado y errores

La respuesta interna tiene la forma:

```js
{ type, generatedAt: new Date().toISOString(), rows }
```

- Tipo desconocido: `REPORT_NOT_FOUND` (404), sin invocar el ejecutor ni insertar historial.
- Fallo de generación: el error se propaga y no se intenta el INSERT de historial.
- Fallo del INSERT: el error se propaga y no se devuelve una respuesta exitosa.
- El middleware HTTP transforma los errores según el contrato general de la API.

## Ejemplo

```js
const result = await report('ventas', { from: '2026-01-01' }, 42, queryExecutor);
// { type: 'ventas', generatedAt: '…', rows: [...] }
```
