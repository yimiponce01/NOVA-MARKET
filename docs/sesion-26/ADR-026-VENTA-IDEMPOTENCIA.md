# ADR-026: contrato y persistencia idempotente al iniciar ventas

- **Estado:** aceptado e implementado para `POST /api/ventas`.
- **Fecha:** 2026-12-11.

## Contexto

La creación de venta existente ya usaba una transacción, pero la ruta invocaba un módulo de servicio acoplado a SQL y los reintentos HTTP podían abrir ventas borrador duplicadas. El backend usa Express, PostgreSQL, Node Test Runner, Zod, Supertest y un patrón local de interfaces/adaptadores.

## Alternativas

1. Dejar la lógica SQL en la ruta y tratar las claves solo como encabezado: no previene duplicados ni coordina correctamente el reintento concurrente.
2. Guardar la clave antes o después de crear la venta en una transacción distinta: un fallo intermedio deja una operación incompleta y no garantiza atomicidad.
3. Delegar el inicio a un servicio de aplicación y un repositorio PostgreSQL; guardar clave, huella, venta y auditoría dentro de una transacción única: elegida.

## Decisión

`POST /api/ventas` valida el cuerpo y exige `Idempotency-Key`. Un servicio de aplicación recibe comando y actor; calcula una huella SHA-256 de los campos de negocio y depende del contrato `ISaleRepository`. El adaptador serializa claves repetidas mediante la restricción única `(id_usuario, clave)`. Clave, huella, alta de venta, referencia de venta y auditoría se confirman atómicamente. Si la huella no coincide, se devuelve 409; ante una repetición equivalente se devuelve la venta existente.

La ruta conserva autenticación/rol `CAJERO` y el sobre JSON de errores existente. El POS genera y conserva la clave para reintentar una misma solicitud y CORS admite la cabecera. La configuración de secretos requerida sigue validándose antes de escuchar; `.env` y `.env.*` están ignorados por Git, con excepción de `.env.example`.

## Consecuencias

- La aplicación no decide detalles SQL; la persistencia se concentra en `SaleRepository`.
- La migración `003_sale_idempotency.sql` es necesaria antes de usar este endpoint.
- La política es por usuario y clave; los reintentos equivalentes no duplican venta ni auditoría.
- No se elimina automáticamente el registro idempotente; un futuro proceso de retención deberá preservar el período de reintento requerido.
- El registro de venta queda cubierto, no el resto del flujo de edición, pago o confirmación.
- Los errores internos continúan en logs protegidos y la respuesta 500 es genérica.
- Integraciones de pagos/SUNAT/RENIEC no forman parte de esta decisión.
- La suite pg-mem valida el contrato funcional y la respuesta pública, pero no acredita concurrencia del motor. La suite PostgreSQL aislada verificó dos POST concurrentes, un único registro persistido y conflicto por contenido distinto; no es una prueba de estrés.
