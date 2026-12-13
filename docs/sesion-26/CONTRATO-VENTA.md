# Contrato de creación idempotente de venta

## Endpoint implementado

`POST /api/ventas` — requiere sesión Supabase Auth vinculada a un perfil NOVA MARKET activo con rol `CAJERO`.

### Solicitud

Encabezado obligatorio:

```http
Authorization: Bearer <access_token>
Idempotency-Key: <UUID>
Content-Type: application/json
```

Cuerpo:

```json
{"cashRegisterId": 1}
```

`cashRegisterId` debe ser un entero positivo. La identidad del cajero procede exclusivamente del middleware autenticado; el cliente no envía un identificador de usuario.

### Respuestas

- **201** primera resolución de esta clave y huella. `data` contiene el DTO de venta existente.
- **200** replay idéntico. `data` conserva el mismo identificador y representa el estado actual de esa misma venta, incluidos artículos, pagos y comprobante; no crea otra venta.
- **422 `VALIDATION_ERROR`** cuerpo inválido según el validador Zod actual.
- **400 `IDEMPOTENCY_KEY_REQUIRED`** encabezado ausente o valor que no sea UUID.
- **401** falta autenticación o token Supabase inválido/expirado.
- **403** identidad no vinculada, cuenta inactiva o rol no autorizado.
- **409 `IDEMPOTENCY_KEY_REUSED`** la misma identidad y clave se presentan con otro `cashRegisterId`.
- **409 `CASH_NOT_OPEN`** no hay turno abierto del cajero para esa caja.
- **500 `INTERNAL_ERROR`** fallo inesperado de persistencia; no devuelve SQL ni detalles internos.

Formato común de éxito:

```json
{"success":true,"data":{"id":123,"status":"EN_PROCESO","cashRegisterId":1,"items":[],"payments":[],"receipt":null},"message":"Venta iniciada."}
```

El DTO contiene otros campos calculados (cajero, caja, importes, IGV y saldo) según `sales.service.getSale`.

## Regla de idempotencia

La huella SHA-256 se calcula sobre JSON normalizado con el campo `cashRegisterId`. El registro tiene clave primaria `(id_usuario, clave)` y referencia a `venta.id_venta`. La huella distinta produce conflicto antes de crear otra venta. La misma clave de otro usuario es un espacio de claves separado.

La búsqueda de clave ocurre antes de exigir que el turno siga abierto, por lo que un replay recupera el mismo recurso aunque el turno se haya cerrado. El DTO refleja el estado actual de esa venta (no una instantánea inmutable del primer HTTP 201). Si no hay clave previa, el servicio bloquea el turno abierto `FOR UPDATE`; dentro de la misma transacción reconsulta la clave, localiza el borrador activo o crea venta y auditoría, y persiste la asociación de clave. Restricción única, transacción y resolución posterior al conflicto cubren las carreras concurrentes.

Una clave nueva no crea otro borrador cuando ya existe uno `EN_PROCESO` para el mismo usuario y caja: se asocia al borrador activo según la política preexistente. Cambiar de caja usa otro contenido; usar la misma clave con ese contenido produce 409. Una venta pagada/anulada deja de ser borrador activo, pero el replay de su clave original sigue apuntando a la respuesta original.

## Persistencia y errores

`005_sale_creation_idempotency.sql` crea `public.venta_idempotencia`, con clave primaria compuesta, FK a usuario y venta, `huella` de 64 caracteres e índice por venta. En fallo antes del commit, PostgreSQL revierte tanto la venta/auditoría como el registro de idempotencia. La tabla aplica RLS y no define políticas de acceso a clientes; sus permisos se revocan para `PUBLIC` y roles Supabase API existentes. El backend conecta mediante el rol propietario/migrador.

El contrato describe únicamente las conductas presentes en el código. No promete procesamiento asíncrono, entrega exactamente una vez fuera de PostgreSQL ni una pasarela de pagos.
