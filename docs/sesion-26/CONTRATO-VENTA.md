# Contrato: iniciar una venta

## Operación

`POST /api/ventas`

Requiere JWT válido y rol `CAJERO`. La caja solicitada debe tener un turno `ABIERTA` del mismo cajero. La aplicación valida el cuerpo y el encabezado antes de invocar el servicio.

### Solicitud

```http
Authorization: Bearer <JWT>
Content-Type: application/json
Idempotency-Key: <8-128 caracteres A-Z, a-z, 0-9, punto, guion, guion bajo o dos puntos>
```

```json
{ "cashRegisterId": 1 }
```

La huella de la operación se calcula sobre el identificador de caja validado. Si la entrada del caso de uso crece, cada campo que afecte su resultado debe añadirse a esa huella.

### Éxito

HTTP `201`, con el sobre JSON común de la API. `data` es el DTO de venta ya persistido: `id`, `status`, `date`, `cashRegisterId`, `cashRegister`, `cashier`, `total`, `taxable`, `tax`, `paid`, `pending`, `items` y `payments`. La respuesta conserva el mismo DTO de venta que consumía el POS.

Una repetición equivalente del mismo usuario y clave devuelve el mismo `id` y estado actual de la venta, no crea otra venta ni otra auditoría. Incluye `Idempotency-Replayed: true`; la primera respuesta no incluye ese encabezado. La repetición mantiene el estado HTTP `201` para no cambiar el contrato existente.

### Errores esperados

| HTTP | `code` | Condición |
|---:|---|---|
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | Falta `Idempotency-Key`. |
| 401 | `AUTH_REQUIRED` / `INVALID_TOKEN` | Falta o no es válido el JWT. |
| 403 | `FORBIDDEN` | El rol no es `CAJERO`. |
| 409 | `CASH_NOT_OPEN` | No hay turno abierto de esa caja para el cajero. |
| 409 | `IDEMPOTENCY_KEY_REUSED` | La clave ya existe para el usuario, con otra entrada. |
| 422 | `VALIDATION_ERROR` | El cuerpo no cumple el esquema de entrada. |
| 422 | `IDEMPOTENCY_KEY_INVALID` | La clave no cumple longitud o caracteres permitidos. |
| 500 | `INTERNAL_ERROR` | Error de persistencia u otro error inesperado. Respuesta genérica sin detalle técnico. |

Otros fallos de autenticación y enrutamiento siguen el formato de errores ya usado por la API.

## Límites y garantías

- La precondición es una sesión de caja abierta; la venta nueva queda en `EN_PROCESO`, con totales iniciales cero.
- Clave y huella se guardan en `venta_idempotencia`, identificadas por usuario y clave. La venta, actualización de la relación idempotente y auditoría se confirman en una sola transacción PostgreSQL.
- Un fallo antes del `COMMIT` revierte todos esos registros; no se responde éxito antes del `COMMIT`.
- La garantía cubre el inicio de la venta, no las llamadas posteriores de artículos, pagos, confirmación ni comprobantes.
- Reutilizar la misma clave no equivale a idempotencia si cambia el usuario o si la operación solicitada difiere; un cuerpo distinto bajo la misma clave se rechaza.
- Los logs pueden contener errores internos; su acceso y retención deben protegerse. No se devuelven SQL, stack traces ni configuración sensible al cliente.
- Yape, Plin, tarjetas, SUNAT y RENIEC no se activan ni simulan en este caso de uso.
