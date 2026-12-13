# E02 — Contrato de servicio y persistencia del POS

El frontend usa `frontend/src/pages/PosPage.jsx` y el cliente HTTP compartido. Las rutas están bajo `/api` y requieren `Authorization: Bearer <access_token>` salvo indicación. El backend deriva identidad del token Supabase validado y de `public.usuario`/`public.rol`; no acepta un usuario remitido en el cuerpo como prueba de propiedad.

| Paso/acción | Solicitud y respuesta observadas en el código | Validación/autorización | Persistencia relacionada |
|---|---|---|---|
| Identidad | `GET /auth/me`; devuelve perfil autenticado | Token Supabase validado por backend | `usuario.auth_user_id`, relación con `rol` |
| Caja | `GET /caja/estado`; `POST /caja/apertura` con `{cashRegisterId,initialAmount}`; apertura devuelve 201 | Cajero y datos validados | Caja/turno y auditoría |
| Catálogo | `GET /productos`; respuesta consumida por búsqueda | Requiere sesión | `producto`, inventario relacionado |
| Crear/reanudar venta | `POST /ventas` con `{cashRegisterId}`; creación 201. `GET /ventas/:id` recupera estado, pagos y `receipt` | Cajero, caja abierta; borrador `EN_PROCESO` del mismo cajero/caja se reutiliza | `venta(id_usuario,id_caja,total,estado)` |
| Agregar artículo | `POST /ventas/:id/items` con `{productId,quantity}`; respuesta satisfactoria | Venta editable y usuario propietario | `detalle_venta`; recalcula total |
| Pagar | `POST /ventas/:id/pagos`, `{method,amount,receivedAmount?,reference?}` y encabezado UUID `Idempotency-Key`; pago nuevo 201 | Importe y vuelto validados; métodos externos no configurados responden 503 | `pago.idempotency_key`; repetición idéntica recupera resultado, contenido distinto: 409 `IDEMPOTENCY_KEY_REUSED` |
| Confirmar | `POST /ventas/:id/confirmar`; repetición sobre pagada no duplica efectos | Debe existir pago aprobado por el total | Transacción marca `venta.estado=PAGADA`, reduce inventario y crea `movimiento_inventario` `SALIDA_VENTA`, referencia `VENTA-{id}` |
| Comprobante | `POST /comprobantes` con `{saleId,type,client?}`; creación 201 | CAJERO; solo venta propia y pagada. Desconocida/ajena: 404; impaga: 409. El GET de consulta conserva roles vigentes | `comprobante`; generación local, sin SUNAT |

El envelope exitoso es `{success:true,data,message}` y el de error `{success:false,data:null,message,code}`; errores de validación pueden incluir `details`. CORS permite `Idempotency-Key`. El [API general](../API.md) enumera rutas adicionales.

## Recorrido de persistencia verificado

`PosPage.jsx → cliente HTTP → rutas Express (ventas, caja, productos, comprobantes) → servicios → consultas SQL/repositorios existentes → PostgreSQL`. No se afirma una capa repository uniforme. La evidencia E2E y `postgres-verification.sql` registran venta, detalle, pago, inventario, movimiento y comprobante. Definiciones del esquema en `backend/database/migrations/001_initial_schema.sql`, `003_supabase_auth.sql` y `004_sales_payment_idempotency.sql`.

## Respuestas negativas documentadas

La evidencia HTTP local incluye: sin autenticación 401; idempotencia con contenido diferente 409; comprobante impago 409; cancelación con pago aprobado 409; venta ajena al cajero 404. Los resultados están en `evidence/e2e-results.json` y `evidence/postgres-verification.json`.
