# Matriz de trazabilidad S26

Esta matriz adapta requisitos docentes de registro/seguimiento de incidencias al dominio autorizado de ventas. No representa una implementación literal de incidencias.

| Requisito docente | Adaptación NOVA MARKET | Componente | Contrato/regla | Prueba | Evidencia |
|---|---|---|---|---|---|
| RF-01 Registro | Registrar o recuperar un borrador de venta | POS, `POST /api/ventas`, `sale-creation.service.js`, `SaleRepository` | `CONTRATO-VENTA.md`; caja abierta y borrador activo | `integration.test.js`: primera creación y política de borrador; `validate-sale-idempotency.mjs`: PostgreSQL | `evidencias/RESULTADOS-VALIDACION.md` |
| RF-02 Seguimiento | Devolver identificador y estado de la venta | `sales.service.getSale` | DTO `data.id`, `data.status`, artículos, pagos y recibo | prueba de recuperación POS y pruebas de venta | resultado JSON verificado por aserciones automatizadas |
| RNF-02 Idempotencia | Evitar ventas duplicadas tras retry | Servicio de aplicación, puerto, repositorio y migración 005 | `Idempotency-Key`, huella y clave primaria `(id_usuario, clave)` | replay, conflicto, usuario/caja, concurrencia y rollback PostgreSQL | salida real del harness PG16 |
| RNF-SEG Seguridad | No devolver SQL/infraestructura al cliente | `authenticate`, autorización CAJERO, `errorHandler` y errores de aplicación | identidad Supabase; errores 4xx controlados y 500 genérico | integración: rol/autenticación; PG: fallo de persistencia rollback | pruebas ejecutadas y código HTTP comprobado |
| RNF-CONF Configuración | Validar perfiles y configuración existente | `config/env.js` de S25 y `.env.example` vigente | mantener reglas centralizadas; no reintroducir `JWT_SECRET` | pruebas de configuración existentes dentro de la suite backend | suite backend; no se agregan variables ficticias |

## Distinción de evidencia

- `backend/tests/integration.test.js`: API/controladores sobre `pg-mem`; no acredita concurrencia real.
- `backend/tests/postgres/validate-sale-idempotency.mjs`: repositorio y migración en PostgreSQL aislado por loopback; prueba unicidad/concurrencia, bloqueo de caja, conflicto y rollback.
- `frontend/src/test/posRecovery.test.jsx`: prueba de componente/jsdom; simula pérdida de respuesta del servidor y verifica reuso de la clave tras montar de nuevo. No es E2E de navegador real.
- Revisión por pares: pendiente; no hay veredicto humano registrado.
