# Ficha de revisión por pares - Sesión 29

## Datos de revisión

| Dato | Completar por los equipos |
|---|---|
| Equipo autor | [pendiente completar] |
| Equipo revisor (otro grupo) | [pendiente completar] |
| Fecha de revisión | [pendiente completar] |
| Versión revisada | Commit base `52327dc`; correcciones locales sin commit, descritas en `evidencia/11-cambios-correcciones.md` |
| Referencia de las evidencias S29 | Línea base/ejecución roja: `b4880dd` (`evidencia/01-baseline-antes.txt:4`; `evidencia/02-pruebas-nuevas-fallan.txt:4`). Evidencia histórica 05: commit `114df80`. Correcciones actuales: baseline 09 y suite posterior 10, ambas 23/23 y con árbol de trabajo no limpio |

No completar esta ficha en nombre del equipo revisor. El veredicto, las observaciones, la fecha de revisión y las firmas quedan vacíos hasta la revisión real.

## Decisiones que requieren revisión

1. **Puerto, composición y registro neutral.** Confirmar que el servicio exige el repositorio inyectado, que solo `composition.js` crea `ProductRepository` y que el adaptador devuelve campos en inglés sin filtrar columnas SQL (`backend/src/interfaces/IProductRepository.js:1-3`; `backend/src/composition.js:1-6`; `backend/src/services/catalog.service.js:39-65`; `backend/src/repositories/product.repository.js:49-68`).
2. **Categoría inexistente en POST y PUT.** POST devuelve 422 con `categoryId`; el PUT no refactorizado respondió 500 `INTERNAL_ERROR` en una comprobación temporal con pg-mem. Evaluar si el límite queda aceptado; no se probó PostgreSQL real (`backend/src/repositories/product.repository.js:8-20,70-82`; `backend/src/services/catalog.service.js:67-94`; `evidencia/11-cambios-correcciones.md`).
3. **Estado inicial, auditoría y campo `active`.** Confirmar que POST ignora `active:false`, crea ACTIVO y registra `PRODUCTO_CREADO` a través del adaptador de auditoría (`backend/src/validators/product.validator.js:6-20`; `backend/src/domain/product.js:1-12`; `backend/src/repositories/audit.repository.js:1-4`; `backend/tests/producto.s29.test.js:285-292`).

## Pasos de verificación para el equipo revisor

1. Clonar el repositorio en una copia de revisión, registrar el commit real revisado y mantener cualquier `.env` local fuera de Git.
2. Comprobar Node.js 20+ y pnpm 10.34.3 vía Corepack (`backend/package.json:5`). En una copia limpia, instalar dependencias desde `backend` con `corepack pnpm install`. No crear ni copiar un `.env` real.
3. Ejecutar la suite desde `backend` con el comando de [README S29](README.md#ejecutar-las-pruebas); 09 registra la baseline y 10 la suite tras C1–C5, ambas 23/23. `corepack pnpm test` es una alternativa de `docs/PRUEBAS.md:7-10`, no ejecutada en esta verificación.
4. Ejecutar solo `tests/producto.s29.test.js` desde `backend` y confirmar los 11 casos, incluyendo TC-01–TC-07, Extras A–C y la regla de dominio. La suite S29 usa pg-mem, no PostgreSQL real (`backend/tests/producto.s29.test.js:8,25`; `evidencia/10-despues-correcciones.txt`).
5. Abrir ambos diagramas Mermaid de paquetes en [Actividad B](ACTIVIDAD-B-PAQUETES.md): estado actual y propuesta.
6. Leer `backend/src/domain/product.js` y comprobar que contiene solo constantes/funciones puras, sin imports de rutas, Express, `pg` o base de datos (`backend/src/domain/product.js:1-12`).
7. Seguir el registro neutro de `ProductRepository` y el DTO que arma el servicio; `mapProduct` solo se usa en list/update (`backend/src/repositories/product.repository.js:49-68`; `backend/src/services/catalog.service.js:6-20,39-65`; `backend/src/routes/catalog.routes.js:17-18`).
8. Revisar TC-06 y comprobar que un 500 no incluye SQL, SQLSTATE, nombres de tabla/columna, stack ni `details` (`backend/src/middlewares/errorHandler.js:1-11`; `backend/tests/producto.s29.test.js:191-229`).
9. Distinguir pg-mem de PostgreSQL real. No se verificó PostgreSQL real, no se ejecutó smoke ni E2E; ver `evidencia/11-cambios-correcciones.md`.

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
