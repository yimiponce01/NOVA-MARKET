# Pruebas y resultados

## Tests unitarios de Strategy

`backend/tests/reports.test.js` usa `node:test` y funciones ejecutoras simuladas. Sus seis casos comprueban: la consulta/tipo de cada estrategia; filtros de fecha para ventas y caja; despacho, historial y contrato de respuesta; tipo desconocido; propagación de fallo de consulta; y propagación de fallo al insertar historial. Estos casos tienen aserciones en el código. No se ejecutaron durante esta actualización documental.

## Integración HTTP

`backend/tests/integration.test.js` construye la base de prueba con `pg-mem` y usa Supertest. El test `factura exige RUC y respaldo no finge integración` también solicita reportes de inventario, ventas, productos y caja, y comprueba respuestas, agregados, historial, tipo desconocido y autorización. El archivo contiene 12 casos `test(...)`. `pg-mem` no equivale a PostgreSQL real.

El conteo 18/18 reportado previamente corresponde a la combinación de los 6 casos de `backend/tests/reports.test.js` y 12 de `backend/tests/integration.test.js`. Los archivos y aserciones están presentes; no hay un log archivado de esa ejecución en `docs/s28/` ni se ejecutó de nuevo aquí. Para reproducir ambos archivos, desde `backend`:

```powershell
node --test tests/reports.test.js tests/integration.test.js
```

El paquete define `npm test` como `node --test --test-concurrency=1`; esa suite descubre además `producto.s29.test.js`, por lo que no debe confundirse el conteo específico 18/18 con un conteo total de toda la suite actual.

## Suite independiente de productos de S29

El conteo previamente reportado de 11/11 corresponde a `backend/tests/producto.s29.test.js`, suite de la Sesión 29 sobre creación de productos, límites, validaciones y reglas de stock. El archivo contiene 11 casos `test(...)`. No prueba `ProductsReportStrategy` ni forma parte del resultado 18/18 de reportes e integración. No se encontró salida archivada que confirme el resultado y no se volvió a ejecutar en esta tarea.

## Pruebas frontend y build Vite

El encargo reportó previamente 5/5 pruebas frontend y build Vite correcto. Son verificaciones del frontend, no cobertura de las estrategias backend. `frontend/package.json` declara `npm test` (`vitest run`) y `npm run build` (`vite build`). No hay log de esas ejecuciones archivado en `docs/s28/`; no se ejecutaron durante esta actualización documental.

## Validación con PostgreSQL 16 real

`backend/tests/postgres/validate-reports.mjs` apunta de forma protegida a la base aislada `nova_market_test`, usuario de prueba y puerto 55432. Aplica migraciones a esa base, crea fixtures en una transacción y revierte al terminar. El script contiene aserciones para las cuatro estrategias, filtros temporales, agregados, historial, tipo desconocido, fallos de consulta e inserción y rollback de fixtures. La guía está en `backend/tests/postgres/README.md`; la ejecución se inicia con `./test.ps1` desde `backend/tests/postgres` después de preparar el entorno.

El encargo reportó previamente una validación contra PostgreSQL 16 real de las cuatro estrategias y filtros temporales. El validador y sus aserciones existen, pero no se encontró un log archivado de esa corrida y no se ejecutó durante esta tarea. Por ello, el resultado se identifica como reportado previamente, no como confirmado aquí.

## Resumen de procedencia

| Resultado informado | Alcance correcto | Evidencia en el repositorio | Estado de ejecución para esta documentación |
|---|---|---|---|
| 18/18 | `reports.test.js` (6) + `integration.test.js` (12) | Archivos y aserciones presentes | Reportado previamente; sin log archivado; no reejecutado. |
| 11/11 | Suite S29 `producto.s29.test.js` | Archivo con 11 casos, no relacionado con Strategy de reportes | Reportado previamente; sin log archivado; no reejecutado. |
| 5/5 | Pruebas frontend | Script `vitest run` disponible | Reportado previamente; sin log archivado aquí; no reejecutado. |
| Build Vite correcto | Compilación frontend `vite build` | Script `build` disponible | Reportado previamente; sin log archivado aquí; no reejecutado. |
| PostgreSQL 16: cuatro estrategias y fechas | Validador de reportes con fixtures aislados | Script y aserciones presentes | Reportado previamente; sin log archivado; no reejecutado. |

La disponibilidad de una prueba y sus aserciones no demuestra por sí sola que haya pasado. No se afirma ejecución E2E de navegador ni una nueva ejecución de ninguna prueba.
