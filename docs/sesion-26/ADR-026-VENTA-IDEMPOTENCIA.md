# ADR-026 — Puerto de persistencia e idempotencia de creación de ventas

- Estado: **Aceptado e implementado en `main`**.
- Alcance: creación idempotente de borradores de venta en NOVA MARKET.

## Contexto y problema

La implementación anterior ya tenía `sales.service` y una transacción que bloqueaba el turno de caja y reutilizaba el borrador activo. Sin embargo, `POST /api/ventas` no exigía una clave persistente. Si la respuesta se perdía, el frontend no podía identificar inequívocamente el resultado de esa solicitud; la protección que `004_sales_payment_idempotency.sql` aplica a pagos no cubre la creación de venta.

La propuesta original de S26 contenía una numeración de migración incompatible con las migraciones 003 y 004 ya publicadas y pruebas que firmaban JWT propios. Se adaptó al historial vigente, a Supabase Auth y al flujo del POS.

## Alternativas

1. Mantener solo la reutilización del borrador activo: evita duplicados comunes, pero no permite distinguir replay idéntico de reutilización de clave con otro contenido.
2. Mantener claves en memoria: simple, pero no sobrevive reinicios y no coordina múltiples procesos.
3. Mover la operación y SQL al controlador: acoplaría HTTP con persistencia. La ruta actual ya delega en `sales.service`; el acoplamiento existente estaba en el SQL directo del servicio, no en una ausencia de servicio.
4. Crear un módulo de incidencias o copiar la rama completa: no corresponde al dominio autorizado y duplicaría políticas actuales.
5. Añadir un puerto de creación de ventas y persistencia transaccional PostgreSQL, conservando el servicio de ventas y sus contratos existentes: seleccionado.

## Decisión

`composition.js` inyecta `SaleRepository` en `sale-creation.service.js` a través del contrato `ISaleRepository`. El endpoint autenticado recibe `Idempotency-Key`; el servicio valida UUID y calcula una huella SHA-256. El repositorio almacena `(id_usuario, clave, huella, id_venta)` dentro de la transacción que bloquea el turno, reutiliza el borrador activo cuando corresponde, o crea venta y auditoría. La unicidad compuesta resuelve carreras y permite recuperar un replay. La migración nueva es `005_sale_creation_idempotency.sql`; no se cambian 001–004 ni se recupera autenticación JWT propia.

El POS persiste la clave y el identificador de caja antes de enviar la primera solicitud. Una respuesta perdida o recarga repite cuerpo y clave. La clave de pagos existente queda separada. La consulta `getSale` continúa incluyendo pagos y comprobante.

## Consecuencias

### Beneficios

- Distingue creación inicial, replay idéntico y clave reutilizada con otro contenido.
- PostgreSQL impone unicidad; la transacción evita asociaciones huérfanas.
- `FOR UPDATE` conserva la serialización con cierre de caja.
- Se conserva la política de borrador activo y el procesador de pagos existente.
- La tabla interna tiene RLS habilitado y no se expone a los roles de API Supabase.

### Costos y riesgos

- La aplicación requiere ejecutar la migración 005 en cada base antes de aceptar creación de ventas.
- La conexión backend debe usar el rol propietario de la tabla; un rol no propietario necesita una política de privilegios deliberada, no acceso directo de clientes.
- `localStorage` permite recuperar la operación en el mismo perfil del navegador; borrar datos del sitio elimina esa ayuda, aunque no la garantía servidor una vez conocida la clave.
- La garantía no cubre efectos externos distribuidos; el endpoint solo inicia/reutiliza el borrador y no ejecuta un cobro externo.

## Evidencias

- Contrato: [CONTRATO-VENTA.md](CONTRATO-VENTA.md).
- Puertos y secuencia: [componentes_s26.mmd](componentes_s26.mmd), [secuencias_s26.mmd](secuencias_s26.mmd).
- Pruebas y límites: [TRAZABILIDAD.md](TRAZABILIDAD.md), [evidencias/RESULTADOS-VALIDACION.md](evidencias/RESULTADOS-VALIDACION.md).

## Relación con versiones anteriores

Se conservan la autenticación Supabase de S29, la composición del procesador de pagos y sus feature flags de S25, el bloqueo/caja y las garantías de ventas, recuperación POS y comprobantes de S30. La separación por puerto amplía el `sales.service` existente; no parte de la afirmación histórica incorrecta de que antes no existía un servicio.
