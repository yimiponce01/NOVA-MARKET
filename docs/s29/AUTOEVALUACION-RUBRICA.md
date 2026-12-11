# Autoevaluación y rúbrica S29

La valoración es interna y conservadora. “Código ejecutado” no significa prueba en producción; las pruebas funcionales usan `pg-mem` (`backend/tests/producto.s29.test.js:8,25`). El commit base observado es `52327dc`; las correcciones evaluadas siguen sin commit. La línea base y la suite después de C1–C5 pasaron 23/23 (`evidencia/09-baseline-correcciones.txt`; `evidencia/10-despues-correcciones.txt`). La evidencia histórica 05 corresponde al commit `114df80`, no al árbol de trabajo evaluado. No hubo prueba PostgreSQL real, smoke ni revisión externa.

## Lista de cotejo final

| Criterio | Estado | Evidencia y evaluación |
|---|---|---|
| El dominio no depende de presentación ni infraestructura. | **Cumple** | `backend/src/domain/product.js:1-12` contiene funciones puras sin imports; la regla de stock se prueba sin HTTP/base (`backend/tests/producto.s29.test.js:294-300`). |
| Entrada y salida usan DTO con mapeo explícito. | **Cumple** | El esquema está en `backend/src/validators/product.validator.js:6-20`; el repositorio mapea SQL a un registro neutro (`backend/src/repositories/product.repository.js:49-68`) y el servicio arma la salida DTO (`backend/src/services/catalog.service.js:39-65`). TC-01 compara el JSON completo (`backend/tests/producto.s29.test.js:106-143`). |
| La validación distingue errores previsibles de fallos internos. | **Parcial** | Zod produce 422 con campo identificable (`backend/src/validators/validate.js:3-9`; TC-02–TC-05, `backend/tests/producto.s29.test.js:145-189`); el repositorio mapea duplicado y FK en POST (`backend/src/repositories/product.repository.js:70-82`); 500 oculta detalles en JSON (`backend/src/middlewares/errorHandler.js:1-11`; TC-06, `backend/tests/producto.s29.test.js:191-229`). El PUT no refactorizado con categoría inexistente responde 500 `INTERNAL_ERROR` en una prueba temporal con pg-mem (evidencia 11); no se validó SQLSTATE contra PostgreSQL real. |
| La configuración es externa y el ejemplo no contiene valores secretos. | **Cumple para el arranque probado** | Límites/defaults están en `backend/src/config/product-limits.js:1-38`, se comprueban desde `assertRuntimeEnv()` (`backend/src/config/env.js:21-29`) antes de importar `app.js` (`backend/src/server.js:1-18`) y se documentan sin valores secretos (`backend/.env.example:16-21`). TC-07 lanza dos procesos con límites inválidos, verifica el error limpio y mantiene asserts unitarios (`backend/tests/producto.s29.test.js:231-267`). No se probó toda variable ni configuración de despliegue. |
| La matriz está completa y las pruebas son reproducibles. | **Parcial** | [Matriz de trazabilidad](MATRIZ-TRAZABILIDAD.md) contiene F15/F16/F17/F28/F04-F33/F37 y RNF-01/02/03. Baseline de correcciones y suite actual pasaron 23/23 (`evidencia/09-baseline-correcciones.txt`; `evidencia/10-despues-correcciones.txt`). La cobertura funcional usa pg-mem, el PUT temporal es una simulación y no se probó PostgreSQL real. |
| El README ofrece comandos probados y declara los límites de la demostración. | **Parcial** | [README S29](README.md#ejecutar-las-pruebas) documenta el comando Node y las salidas 09/10. En esta ejecución las dependencias ya estaban instaladas; Corepack no se ejecutó ahora (`docs/PRUEBAS.md:7-10`). PostgreSQL real, smoke y E2E no se verificaron; la revisión externa está pendiente (`evidencia/11-cambios-correcciones.md`; `FICHA-REVISION-PARES.md`). |

## Estimación de 20 puntos

| Dimensión | Puntaje estimado | Justificación y faltante para el máximo |
|---|---:|---|
| Pertinencia técnica | **6/7** | Servicio solo por inyección; composition root único; repositorio mapea registro neutro y dominio calcula el estado (`backend/src/composition.js:1-6`; `backend/src/services/catalog.service.js:39-65`; `backend/src/repositories/product.repository.js:49-68`). Se resta por contrato JavaScript sin tipos y falta de segundo adaptador productivo; el PUT no refactorizado conserva 500 para categoría inexistente. |
| Completitud y coherencia | **5/6** | Los documentos y casos se actualizaron para C1–C5 y el PUT conocido; A/B siguen como snapshots históricos y C refleja el comportamiento actual. D03 sigue pendiente; módulos de ventas, inventario y abastecimiento permanecen sin refactorizar. |
| Trazabilidad y evidencia | **3/4** | Las salidas 09 y 10 registran 23/23 y el detalle del PUT temporal aparece en 11. Falta evidencia S29 contra PostgreSQL real; 04–08 permanecen como registros históricos y no se reescribieron. |
| Reproducibilidad y revisión | **2/3** | Las suites se repitieron desde backend con Node v22.24.0; la ficha externa sigue vacía. El punto restante depende de la revisión de otro equipo. |
| **Total** | **16/20** | Estimación conservadora del árbol sin commit; no es una calificación externa. |

## Pendientes y riesgos priorizados

1. **Probar el flujo S30 contra PostgreSQL real y GUI → API → servicio → repositorio → base:** la suite S29 usa pg-mem y no prueba navegador (`backend/tests/producto.s29.test.js:8,9,25,106-143`; evidencia 11).
2. **Obtener revisión de otro equipo:** llenar [la ficha](FICHA-REVISION-PARES.md), registrar observaciones y veredicto. La revisión externa pendiente es el único componente que puede elevar reproducibilidad/revisión de 2/3 a 3/3.
3. **Resolver D03 sin cambiar roles por suposición:** la equivalencia de roles de almacén/logística sigue pendiente y F04 no se declara resuelto (`docs/PENDIENTES.md:46`; permisos actuales en `backend/src/routes/catalog.routes.js:12,15,17-18`).
4. **Definir si se corrige el PUT no refactorizado:** hoy una categoría positiva inexistente produce 500 `INTERNAL_ERROR` en pg-mem; se documentó sin cambiar el código del PUT (evidencia 11; `backend/src/services/catalog.service.js:67-94`).
5. **Completar cobertura de atributos y límites:** probar contra PostgreSQL real los campos F15/F17/F28, cada variable de configuración e integración de auditoría; TC-01 ya comprueba JSON completo en memoria (`backend/tests/producto.s29.test.js:106-143,231-267`).
6. **Refactorizar en sesiones futuras ventas, inventario y abastecimiento:** están fuera del alcance S29.
7. **Mantener separadas las evidencias históricas:** 01–08 no se reescribieron; 09 es baseline, 10 suite posterior y 11 resumen de cambios/verificación temporal.
8. **No asumir integraciones externas ni smoke:** D04 mantiene SUNAT/RENIEC/pagos externos fuera del alcance (`docs/PENDIENTES.md:47`); smoke no ejecutado.
