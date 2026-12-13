# Diagramas S26

Los diagramas describen la creación de ventas que existe en el código de NOVA MARKET. No representan el caso de incidencias como una funcionalidad implementada.

## Componentes y dependencias

[Abrir diagrama de componentes](componentes_s26.mmd).

- `sales.routes.js` es el adaptador HTTP: aplica Supabase Auth y autorización CAJERO y traduce el encabezado/cuerpo al servicio de aplicación.
- `composition.js` construye `SaleRepository` e inyecta la implementación del puerto `ISaleRepository` en `sale-creation.service.js`.
- El servicio de aplicación valida la clave UUID y genera la huella SHA-256; no conoce SQL.
- `SaleRepository` implementa el puerto y mantiene transacción, bloqueo de turno, reutilización del borrador, asociación de clave y auditoría.
- `sales.service.getSale` conserva el DTO existente y consulta venta, artículos, pagos y comprobante. Esta parte del servicio anterior todavía consulta PostgreSQL directamente; el diagrama no pretende que el módulo completo ya esté detrás del puerto.
- La flecha discontinua de `SaleRepository` hacia `ISaleRepository` significa implementación del puerto definido por la aplicación. La composición elige el adaptador.

## Secuencia

[Abrir diagrama de secuencia](secuencias_s26.mmd).

El flujo muestra autenticación, clave/huella, transacción, replay, conflicto por contenido, borrador existente, auditoría, persistencia y respuesta. La concurrencia de creación con la misma clave se serializa con el turno; los errores de PostgreSQL provocan rollback y se exponen con respuesta HTTP genérica. El bloqueo `FOR UPDATE` compartido con el cierre de caja impide que una creación comprometida cruce un cierre completado.

Los diagramas son modelos de diseño contrastados con `sales.routes.js`, `composition.js`, el servicio de creación y el repositorio. No son capturas ni resultados de ejecución por sí solos; las pruebas reales están enlazadas en [trazabilidad](TRAZABILIDAD.md) y [resultados](evidencias/RESULTADOS-VALIDACION.md).
