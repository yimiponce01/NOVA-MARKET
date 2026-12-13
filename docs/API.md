# API REST

Base local: `http://localhost:4000/api`.

Todas las rutas protegidas requieren Authorization: Bearer <access_token> emitido por Supabase Auth. El backend valida el token con Supabase y deriva perfil, estado y rol de PostgreSQL. No existe endpoint de login propio.

| Módulo | Rutas principales | Roles |
|---|---|---|
| Auth | GET /auth/me | Identidad Supabase autenticada |
| Dashboard | `GET /dashboard/resumen` | Autenticado |
| Productos | `GET/POST /productos`, `PUT /productos/:id` | Internos / catálogo |
| Categorías | `GET/POST /categorias`, `PUT /categorias/:id` | Internos / catálogo |
| Caja | `GET /caja/estado`, `POST /caja/apertura`, `POST /caja/cierre` | Cajero |
| Cierres | `GET /caja/cierres`, `GET /caja/cierres/:id` | Administrador |
| Ventas | `POST /ventas`, items, pagos, confirmar, anular | Cajero |
| Comprobantes | POST /comprobantes | CAJERO; solo venta propia y PAGADA |
| Consulta de comprobantes | GET /comprobantes, GET /comprobantes/:id | CAJERO/ADMINISTRADOR |
| Inventario | `GET /inventario`, movimientos, alertas, lotes | Almacén |
| Proveedores | `GET/POST /proveedores`, `PUT /proveedores/:id` | Admin/Logística/Asistente |
| Órdenes | `GET/POST /ordenes-compra`, estado, recepción | Admin/Logística |
| Usuarios | `GET/POST /usuarios`, `PUT /usuarios/:id` | Administrador |
| Roles | `GET /roles` | Administrador |
| Reportes | `GET /reportes/:tipo` | Administrador |
| Configuración | `GET/PUT /configuracion` | Administrador |
| Auditoría | `GET /auditoria` | Administrador |
| Respaldos | `GET/POST /respaldos`, restaurar | Administrador |

## Recuperacion de ventas y pagos

- `GET /ventas/:id` devuelve el estado, los pagos y `receipt` (objeto o `null`) para que el cajero propietario recupere el proceso.
- Reintentar `POST /ventas` para el mismo cajero y caja reutiliza su borrador `EN_PROCESO`; una nueva venta requiere terminar o anular ese borrador.
- `POST /ventas/:id/pagos` requiere `Idempotency-Key` con un UUID. Repetir la misma solicitud con la misma clave devuelve el pago existente; reutilizarla con contenido distinto responde `409 IDEMPOTENCY_KEY_REUSED`. La clave se conserva en `pago.idempotency_key` mediante la migracion `004_sales_payment_idempotency.sql`.
- Repetir `POST /ventas/:id/confirmar` sobre una venta `PAGADA` devuelve su estado sin volver a descontar inventario ni crear movimientos.
- Repetir `POST /comprobantes` con el mismo tipo para una venta que ya tiene comprobante devuelve el existente. Cambiar el tipo responde `409 RECEIPT_ALREADY_ISSUED`.
- Una venta con pagos aprobados no puede anularse (`409 SALE_HAS_PAYMENT`). Un error de confirmacion revierte inventario, movimientos y cambio de estado dentro de la transaccion; el pago registrado se conserva para reintentar la confirmacion.
- Mientras una venta en proceso tenga un pago aprobado, no se pueden modificar ni retirar sus articulos (`409 SALE_HAS_PAYMENT`).

El POS usa el encabezado CORS Idempotency-Key (UUID); el backend permite Content-Type, Authorization e Idempotency-Key. El recorrido de campos, contratos JSON, errores y tablas está en [E02 — Contrato y persistencia](s30/E02-CONTRATO.md).

## Integraciones externas

- Tarjeta/Yape/Plin: responde `503 INTEGRATION_NOT_CONFIGURED` mientras `PAYMENT_GATEWAY_ENABLED=false`.
- SUNAT: los comprobantes quedan `GENERADO`; la respuesta incluye `externalStatus: INTEGRACION_NO_CONFIGURADA`.
- RENIEC: no existe consulta falsa; DNI y datos se validan localmente.
- Respaldo: responde `503` si falta `BACKUP_DIR` o los binarios PostgreSQL.
