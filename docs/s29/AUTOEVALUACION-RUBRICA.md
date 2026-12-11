# Autoevaluación y rúbrica S29

La valoración es interna y conservadora. “Código ejecutado” no significa prueba en producción; las pruebas funcionales usan `pg-mem` (`backend/tests/producto.s29.test.js:4,20`). La suite se ejecutó sobre HEAD `114df80` y dio 23/23; el árbol estaba no limpio por documentos, sin cambios pendientes en backend (`evidencia/05-suite-head-actual.txt:4-14,156-164`). La revisión externa sigue pendiente.

## Lista de cotejo final

| Criterio | Estado | Evidencia y evaluación |
|---|---|---|
| El dominio no depende de presentación ni infraestructura. | **Cumple** | `backend/src/domain/product.js:1-12` contiene funciones puras sin imports; la regla de stock se prueba sin HTTP/base (`backend/tests/producto.s29.test.js:216-221`). |
| Entrada y salida usan DTO con mapeo explícito. | **Cumple** | El esquema está en `backend/src/validators/product.validator.js:6-20`; `mapProduct` transforma columnas a nombres de API (`backend/src/services/catalog.service.js:7-21`) y la ruta responde el mapeo (`backend/src/services/catalog.service.js:48`; `backend/src/routes/catalog.routes.js:16-17`). TC-01 verifica parte de la salida (`backend/tests/producto.s29.test.js:67-83`). |
| La validación distingue errores previsibles de fallos internos. | **Parcial** | Zod produce 422 con campo identificable (`backend/src/validators/validate.js:3-9`; TC-02–TC-05, `backend/tests/producto.s29.test.js:86-130`); el repositorio mapea duplicado y FK (`backend/src/repositories/product.repository.js:55-68`); 500 oculta detalles en el JSON (`backend/src/middlewares/errorHandler.js:2-9`; TC-06, `backend/tests/producto.s29.test.js:132-170`). La traducción SQLSTATE no se probó contra PostgreSQL real. |
| La configuración es externa y el ejemplo no contiene valores secretos. | **Parcial** | Límites y defaults están en `backend/src/config/product-limits.js:1-38`, se comprueban desde `assertRuntimeEnv()` (`backend/src/config/env.js:21-28`) y se documentan sin valores secretos (`backend/.env.example:16-21`). TC-07 comprueba un valor no entero y min>max (`backend/tests/producto.s29.test.js:172-190`), pero no inicia un proceso servidor ni prueba cada variable. |
| La matriz está completa y las pruebas son reproducibles. | **Cumple para el alcance documental S29** | [Matriz de trazabilidad](MATRIZ-TRAZABILIDAD.md) contiene F15/F16/F17/F28/F04-F33/F37 y RNF-01/02/03. Baseline, ejecución roja y suite HEAD constan en `evidencia/01-baseline-antes.txt:82-86`, `evidencia/02-pruebas-nuevas-fallan.txt:182-186` y `evidencia/05-suite-head-actual.txt:156-164`. La cobertura funcional sigue siendo parcial. |
| El README ofrece comandos probados y declara los límites de la demostración. | **Cumple para el comando Node** | [README S29](README.md#ejecutar-las-pruebas) reproduce el comando usado en `evidencia/05-suite-head-actual.txt:1-16`, que produjo 23/23 (`evidencia/05-suite-head-actual.txt:156-164`). `corepack pnpm test` es una alternativa documentada, no ejecutada (`docs/PRUEBAS.md:7-10`). PostgreSQL real, smoke y E2E no se verificaron; la revisión externa está pendiente (`evidencia/07-cambios-actualizados.md`; `FICHA-REVISION-PARES.md`). |

## Estimación de 20 puntos

| Dimensión | Puntaje estimado | Justificación y faltante para el máximo |
|---|---:|---|
| Pertinencia técnica | **5/7** | La separación mejora pruebas y oculta fallos internos; TC-06 y dominio tienen casos aislados. No llega al máximo porque el servicio importa/instancia el adaptador concreto (`backend/src/services/catalog.service.js:4,40,53`) y no hay prueba contra PostgreSQL real. |
| Completitud y coherencia | **5/6** | Los documentos ahora reflejan el contrato y código actuales; A/B se identifican como snapshots históricos y C está actualizada. Falta resolver D03 y completar validación real de persistencia/camino GUI; F04 no se declara resuelto. |
| Trazabilidad y evidencia | **3/4** | Baseline y ejecución roja se conservan; el resultado vigente se repitió en HEAD (`evidencia/01-baseline-antes.txt:82-86`; `evidencia/02-pruebas-nuevas-fallan.txt:182-186`; `evidencia/05-suite-head-actual.txt:156-164`). Falta evidencia S29 de PostgreSQL real; `evidencia/04-cambios.md` queda como registro histórico y está superada por 07. |
| Reproducibilidad y revisión | **2/3** | El comando Node y la salida completa del HEAD están documentados; el smoke no se ejecutó. La ficha externa sigue vacía. El punto restante de esta dimensión depende del dictamen de otro equipo. |
| **Total** | **15/20** | Estimación conservadora y provisional, no calificación externa. |

## Pendientes y riesgos priorizados

1. **Demostrar en S30 GUI → API → servicio → repositorio → PostgreSQL real** con alta, inventario, auditoría y respuesta DTO; la suite actual usa pg-mem (`backend/tests/producto.s29.test.js:4,20,67-83`; `evidencia/07-cambios-actualizados.md`).
2. **Obtener revisión de otro equipo:** llenar [la ficha](FICHA-REVISION-PARES.md), registrar observaciones y veredicto. Hasta entonces, el puntaje de reproducibilidad/revisión es provisional; este es el único componente que depende directamente de la revisión externa.
3. **Evaluar composición estricta del puerto:** extraer la creación por defecto de `ProductRepository` a un composition root para que el servicio no importe infraestructura (`backend/src/services/catalog.service.js:4,40,53`).
4. **Resolver D03 sin cambiar roles por suposición:** la equivalencia de roles de almacén/logística sigue pendiente y F04 no se declara resuelto (`docs/PENDIENTES.md:46`; permisos actuales en `backend/src/routes/catalog.routes.js:11,16-17`).
5. **Completar cobertura de atributos y límites:** probar expresamente salida/persistencia de description, price, minimum/maximum stock, location, campos de auditoría e inválidos de cada variable configurada (TC-01 y TC-07 actuales: `backend/tests/producto.s29.test.js:67-83,172-190`).
6. **Conservar los registros históricos diferenciados:** `evidencia/04-cambios.md` no se reescribió; quedó superada por `evidencia/07-cambios-actualizados.md`.
7. **No asumir integraciones externas ni smoke en esta sesión:** D04 mantiene SUNAT/RENIEC/pagos externos deshabilitados (`docs/PENDIENTES.md:47`); smoke S29 no se ejecutó (`evidencia/07-cambios-actualizados.md`).
