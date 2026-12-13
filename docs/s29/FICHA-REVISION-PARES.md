# Ficha de revisión por pares - Sesión 29

> **Versión candidata para revisión:** cierre S29 publicado en `main`; el revisor debe anotar el hash exacto que clone. Las referencias anteriores a `52327dc` y las limitaciones descritas antes de la corrección son históricas y quedan sustituidas por [evidencia 12](evidencia/12-cierre-correcciones-postgres.md). El PUT con categoría inexistente ahora responde 422 y la integración PostgreSQL aislada fue ejecutada. No hay todavía nombre, fecha, observación ni veredicto de un compañero; E06/revisión por pares permanece pendiente.

## Datos de revisión

| Dato | Completar por los equipos |
|---|---|
| Equipo autor | [pendiente completar] |
| Equipo revisor (otro grupo) | [pendiente completar] |
| Fecha de revisión | [pendiente completar] |
| Versión revisada | Commit de cierre S29 que el compañero clone; registrar aquí su hash completo durante la revisión. |
| Referencia de evidencias S29 | Cortes historicos: 01-11. Correccion integral y resultados vigentes: evidencia 12. Suites: producto 13/13, reportes 6/6, regresion 1/1 e integracion PostgreSQL aislada aprobada. |

No completar esta ficha en nombre del equipo revisor. El veredicto, las observaciones, la fecha de revisión y las firmas quedan vacíos hasta la revisión real.

## Decisiones que requieren revisión

1. **Puerto, composición y registro neutral.** Confirmar que el servicio exige el repositorio inyectado, que solo `composition.js` crea `ProductRepository` y que el adaptador devuelve campos en inglés sin filtrar columnas SQL (`backend/src/interfaces/IProductRepository.js:1-3`; `backend/src/composition.js:1-6`; `backend/src/services/catalog.service.js:39-65`; `backend/src/repositories/product.repository.js:49-68`).
2. **Categoría inexistente en POST y PUT.** POST y PUT rechazan la categoría no existente con 422 y `categoryId`. El PUT también se comprobó contra PostgreSQL real aislado; los errores no persistieron producto ni auditoría (`backend/src/services/catalog.service.js`; `evidencia/12-cierre-correcciones-postgres.md`).
3. **Estado inicial, auditoría y campo `active`.** Confirmar que POST ignora `active:false`, crea ACTIVO y registra `PRODUCTO_CREADO` a través del adaptador de auditoría (`backend/src/validators/product.validator.js:6-20`; `backend/src/domain/product.js:1-12`; `backend/src/repositories/audit.repository.js:1-4`; `backend/tests/producto.s29.test.js:285-292`).

## Pasos de verificación para el equipo revisor

1. Clonar el repositorio en una copia de revisión, registrar el commit real revisado y mantener cualquier `.env` local fuera de Git.
2. Comprobar Node.js 20+ y pnpm 10.34.3 vía Corepack (`backend/package.json:5`). En una copia limpia, instalar dependencias desde `backend` con `corepack pnpm install`. No crear ni copiar un `.env` real.
3. Ejecutar las suites y comandos especificos vigentes indicados en `docs/s29/README.md` y evidencia 12. Las salidas 09/10 son historicas (23/23), no el resultado del cierre actual.
4. Ejecutar `node --test --test-concurrency=1 tests/producto.s29.test.js` desde `backend` (13/13 en el cierre). Para PostgreSQL real aislado, ejecutar el comando documentado en `backend/tests/postgres/README.md`; verificar host/puerto/base/usuario antes de hacerlo.
5. Abrir ambos diagramas Mermaid de paquetes en [Actividad B](ACTIVIDAD-B-PAQUETES.md): estado actual y propuesta.
6. Leer `backend/src/domain/product.js` y comprobar que contiene solo constantes/funciones puras, sin imports de rutas, Express, `pg` o base de datos (`backend/src/domain/product.js:1-12`).
7. Seguir el registro neutro de `ProductRepository` y el DTO que arma el servicio; `mapProduct` solo se usa en list/update (`backend/src/repositories/product.repository.js:49-68`; `backend/src/services/catalog.service.js:6-20,39-65`; `backend/src/routes/catalog.routes.js:17-18`).
8. Revisar TC-06 y comprobar que un 500 no incluye SQL, SQLSTATE, nombres de tabla/columna, stack ni `details` (`backend/src/middlewares/errorHandler.js:1-11`; `backend/tests/producto.s29.test.js:191-229`).
9. Distinguir pg-mem de PostgreSQL real y revisar los límites del harness aislado: loopback 127.0.0.1:55432, DB `nova_market_test`, fixtures ficticios y sin auth.users. La integración no equivale a E2E de navegador ni a autenticación real.

## Observaciones del otro equipo

| # | Observación concreta | Archivo:línea | Gravedad | Corrección del equipo autor | Estado |
|---|---|---|---|---|---|
|  |  |  |  |  |  |

## Veredicto del equipo revisor

- [ ] Favorable
- [ ] Favorable con observaciones
- [ ] Requiere cambios

Nombre y firma del revisor: [pendiente completar]  
Fecha: [pendiente completar]
