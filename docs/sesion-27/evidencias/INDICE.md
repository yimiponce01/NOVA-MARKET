# Índice de evidencias S27

No se fabricaron capturas. Las evidencias son código versionado, pruebas ejecutadas y documentación relacionada.

| N.º | Evidencia solicitada | Evidencia real | Estado |
|---:|---|---|---|
| 01 | Diagnóstico inicial | [`DIAGNOSTICO.md`](../DIAGNOSTICO.md), basado en `main` antes del cambio (`3c14531…`) y revisión del diff de `origin/sesion-27`. | Disponible como análisis documental. |
| 02 | Código antes | Archivos en el commit base: `git show 3c14531:backend/src/services/sales.service.js` y `git show 3c14531:backend/src/services/inventory.service.js`. | Reproducible desde Git; no se adjunta captura. |
| 03 | Código después | Helpers `backend/src/domain/sale-pricing.js`, `backend/src/domain/inventory-movement.js` y delegación desde los servicios. | Disponible en el repositorio. |
| 04 | Pruebas de paridad | `backend/tests/maintainability.s27.test.js`; seis casos de prueba S27 ejecutados. | Resultado en [`RESULTADOS-VALIDACION.md`](RESULTADOS-VALIDACION.md). |
| 05 | Casos límite | Pagos en centavos, saldo completo, vuelto, stock cero/mínimo, insuficiencia y entradas directas inválidas; además, validación HTTP de tipo/cantidad en `integration.test.js`. | Ejecutados en suite backend y PostgreSQL focal. |
| 06 | Sustitución de dependencias | Prueba `S27 creación de ventas permite sustituir el puerto de persistencia mediante fake`, sobre `createSaleCreationService` y el contrato real `ISaleRepository`. | Ejecutada en pruebas S27. |
| 07 | Resultado de pruebas | Conteos de Node Test Runner, Vitest y PostgreSQL con comandos exactos. | [`RESULTADOS-VALIDACION.md`](RESULTADOS-VALIDACION.md). |
| 08 | Build | Salida de `corepack pnpm build`: build aprobado, advertencia de chunk 504.65 kB. | Registrada en [`RESULTADOS-VALIDACION.md`](RESULTADOS-VALIDACION.md); no se guardó log bruto. |
| 09 | Diagrama | [`diagrama_componentes.mmd`](../diagrama_componentes.mmd). | Archivo disponible; revisión manual, sin parser Mermaid instalado. |
| 10 | Matriz antes/después | [`MATRIZ-ANTES-DESPUES.md`](../MATRIZ-ANTES-DESPUES.md). | Disponible; comparación cualitativa, sin métricas inventadas. |

La evidencia de navegador manual no se obtuvo en esta tarea. La revisión por pares requiere que un compañero complete la ficha correspondiente; permanece pendiente.
