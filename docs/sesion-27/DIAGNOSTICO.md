# Diagnóstico de mantenibilidad S27

## Base de comparación

- Antes: `main` en `3c14531ec59aa87ad3fdac1f39c23f5699c2bc20`, antes de portar los cambios S27.
- Después: cambios S27 descritos en este directorio; el identificador definitivo se obtiene del commit publicado.
- La rama original `origin/sesion-27` se usó como referencia selectiva, no se fusionó.

## Hallazgos

| Archivo / método | Responsabilidad antes | Problema concreto y consecuencia | Cambio | Riesgo y verificación |
|---|---|---|---|---|
| `backend/src/services/sales.service.js` — `getSale` | Consultar venta/detalles/pagos/comprobante y calcular impuestos, pagado y pendiente. | Persistencia/DTO y aritmética mezclados dificultaban probar reglas monetarias sin consultas. | Delegación a `sale-pricing.js`; mantiene consultas, orden y DTO. | Paridad de IGV y prueba de `getSale` con DB doble; recorrido de venta backend aprobado. |
| `sales.service.js` — `addPayment` | Validar saldo/efectivo y calcular vuelto dentro del flujo transaccional/idempotente. | Reglas monetarias estaban mezcladas con bloqueo, consulta, procesador e inserción. | Extrae validación y vuelto; el servicio traduce el resultado a `AppError`. | Se conserva el umbral y los mensajes/códigos; suite backend cubre pagos, reintentos y no duplicación. |
| `sales.service.js` — `confirmSale` | Iterar productos, comprobar stock, actualizar inventario, alertar y registrar movimiento. | La deducción completa era un bloque dentro de la coordinación de confirmación. | Extrae `deductStockForSale`; se mantiene dentro de la transacción y conserva locks SQL. | Suite backend y prueba PostgreSQL S26 de regresión; no se afirma una prueba concurrente nueva de venta/stock. |
| `sales.service.js` — `issueReceipt` | Seleccionar configuración, bloquearla, calcular serie/correlativo y persistir comprobante. | Asignación del correlativo estaba intercalada con validación, cliente y persistencia. | Extrae `allocateReceiptSeriesAndNumber`; el `SELECT ... FOR UPDATE` permanece en servicio/transacción. | Suite de flujo de comprobante; reintento recuperable según pruebas existentes. |
| `backend/src/services/inventory.service.js` — `createMovement` | Bloquear inventario, calcular stock, persistir movimiento, alertar y auditar. | Regla de cálculo no podía probarse aislada; a la vez, era esencial mantener coordinación transaccional. | `calculateNextStock` y clasificación se separan; consulta/lock y escritura siguen en servicio. | Prueba de integración PostgreSQL 16 valida escritura y rollback. |
| `backend/src/services/stock-alert.service.js` — `syncStockAlert` | Consultar inventario y decidir el tipo de alerta. | Regla de clasificación repetía una decisión de dominio dentro del adaptador SQL. | Usa `classifyStockAlert`; inserción y deduplicación permanecen en el servicio. | Cobertura de niveles cero/mínimo/normal y PostgreSQL aislado. |
| `backend/src/domain/product.js` | Estado inicial y estado de producto/stock. | Ya contenía reglas puras de producto y no requería duplicación. | Sin cambios. | Se conserva como frontera existente; test S29 pasa en suite completa. |

## Complejidad, nombres y acoplamiento

Los nuevos nombres (`calculateTaxBreakdown`, `calculatePaidAndPending`, `classifyMovement`) indican reglas concretas. La implementación reduce lógica inline en consumidores, pero los servicios aún coordinan varias operaciones y `sales.service.js` sigue siendo un módulo con múltiples casos de uso. No se afirma que quede totalmente desacoplado ni que la complejidad ciclomática haya bajado una cantidad medida: no hay herramienta de complejidad configurada y no se obtuvo esa métrica.

Las reglas de precios no importan `AppError`. Inventario lanza `InventoryRuleError`, que el servicio convierte al error HTTP ya usado. El dominio no conoce Express ni PostgreSQL. La validación externa continúa en Zod; los precondiciones de los helpers están documentados/protegidos adicionalmente.

## Alcance académico

La guía de S27 describe clasificación de incidencias. NOVA MARKET no posee ese dominio. Este diagnóstico se limita a refactorizaciones comprobables de ventas/inventario y declara RF-PRIO-01 no implementado literalmente. Se necesita consultar al docente si requiere que el ejercicio se adjunte aislado fuera de producción.
