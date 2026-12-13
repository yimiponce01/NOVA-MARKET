# Matriz de trazabilidad S27

La actividad docente de prioridad se distingue del dominio productivo. No se declara implementada una clasificación de incidencias en NOVA MARKET.

| Requisito | Adaptación NOVA MARKET | Artefacto de diseño | Componente | Prueba | Evidencia | Estado / limitación |
|---|---|---|---|---|---|---|
| RF-PRIO-01 | No hay entidad ni operación de incidencias. No se crea prioridad ficticia para ventas/inventario. | ADR-027, decisión de alcance | Ninguno en producción | Ninguna; no aplica a flujo existente | Esta matriz | **No implementado literalmente.** Consultar al docente si exige adjuntar el caso didáctico aislado; no marcar completo. |
| RNF-CONT-01 | Mantener DTO, mensajes y errores de ventas/inventario refactorizados. | ADR-027; matriz antes/después | `sales.service.js`, `inventory.service.js`, reglas de dominio | `maintainability.s27.test.js`; flujo backend existente | Salida de suites registrada en `evidencias/RESULTADOS-VALIDACION.md` | **Verificado para las rutas/refactors probados.** No cubre contratos ajenos. |
| RNF-MANT-01 | Separar cálculos y clasificación de reglas de DB/transacciones; no extraer abstracciones vacías. | Diagrama y ADR-027 | `sale-pricing.js`, `inventory-movement.js`, servicios consumidores | Pruebas de helpers, `getSale` y prueba de movimiento PostgreSQL | Pruebas automatizadas | **Implementado y verificado.** `sales.service.js` aún coordina varios casos de uso. |
| RNF-TEST-01 | Paridad monetaria/inventario, límites, entradas inválidas de helpers y sustitución del repositorio real de ventas. | Contratos existentes y ADR-027 | Funciones de dominio y `createSaleCreationService` | Seis pruebas S27, suite backend, PG focal | Resultados exactos en evidencia | **Implementado parcialmente/verificado.** La sustitución corresponde al repositorio de creación S26, no a un proveedor alternativo de política monetaria. |

## Evidencia y verificación

Los comandos y límites de cada comprobación están en [RESULTADOS-VALIDACION.md](evidencias/RESULTADOS-VALIDACION.md). El test de PostgreSQL real usa una base aislada; las pruebas Node de integración usan `pg-mem`. No se adjuntan capturas de navegador porque no se ejecutó un E2E visual en esta tarea.
