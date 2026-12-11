# Ficha de revisión por pares - Sesión 29

## Datos de revisión

| Dato | Completar por los equipos |
|---|---|
| Equipo autor | [pendiente completar] |
| Equipo revisor (otro grupo) | [pendiente completar] |
| Fecha de revisión | [pendiente completar] |
| Versión revisada | `114df80` (`git rev-parse --short HEAD`, commit consultado al preparar esta ficha) |
| Referencia de las evidencias S29 | Línea base y ejecución roja: árbol previo `b4880dd` (`evidencia/01-baseline-antes.txt:4`; `evidencia/02-pruebas-nuevas-fallan.txt:4`). Suite actual: HEAD `114df80`, 23/23, árbol no limpio por documentos (`evidencia/05-suite-head-actual.txt:4-14`) |

No completar esta ficha en nombre del equipo revisor. El veredicto, las observaciones, la fecha de revisión y las firmas quedan vacíos hasta la revisión real.

## Decisiones que requieren revisión

1. **Puerto e inyección del repositorio.** Confirmar si `IProductRepository.createProduct` es el contrato suficiente y si es aceptable que `catalog.service.js` importe y cree `ProductRepository` por defecto, aunque la fábrica también permite inyectar un fake (`backend/src/interfaces/IProductRepository.js:1-3`; `backend/src/services/catalog.service.js:4,40-53`).
2. **Existencia de categoría.** Revisar la consulta previa dentro de la transacción y su traducción a `422 categoryId`, junto con la captura de SQLSTATE `23503`; pg-mem no asignó `23503` a su error FK y no hubo validación S29 con PostgreSQL real (`backend/src/repositories/product.repository.js:8-20,58-68`; `evidencia/02-pruebas-nuevas-fallan.txt:32-65`).
3. **Estado inicial y campo `active`.** Confirmar que POST omite `active` y siempre crea ACTIVO, mientras PUT conserva el campo para actualización (`backend/src/validators/product.validator.js:6-20`; `backend/src/domain/product.js:1-2`; `backend/tests/producto.s29.test.js:207-214`).

## Pasos de verificación para el equipo revisor

1. Clonar el repositorio en una copia de revisión, registrar el commit real revisado y mantener cualquier `.env` local fuera de Git.
2. Comprobar Node.js 20+ y pnpm 10.34.3 vía Corepack (`backend/package.json:5`). Instalar las dependencias desde `backend` con `corepack pnpm install`; este paso no se ejecutó en la validación S29. No crear ni copiar un `.env` real.
3. Ejecutar la suite desde `backend` con el comando probado en [README S29](README.md#ejecutar-las-pruebas); la salida actual está en `evidencia/05-suite-head-actual.txt:156-164`. `corepack pnpm test` es una alternativa de `docs/PRUEBAS.md:7-10`, pero no se ejecutó en esta validación.
4. Ejecutar solo `tests/producto.s29.test.js` desde `backend` y confirmar los 11 casos, incluyendo TC-01–TC-07, Extras A–C y la regla de dominio. La suite S29 usa pg-mem, no PostgreSQL real (`backend/tests/producto.s29.test.js:4,20`; [evidencia actual](evidencia/05-suite-head-actual.txt)).
5. Abrir ambos diagramas Mermaid de paquetes en [Actividad B](ACTIVIDAD-B-PAQUETES.md): estado actual y propuesta.
6. Leer `backend/src/domain/product.js` y comprobar que contiene solo constantes/funciones puras, sin imports de rutas, Express, `pg` o base de datos (`backend/src/domain/product.js:1-12`).
7. Seguir el mapeo de fila a DTO en `mapProduct` y verificar que la ruta responde ese DTO, no la fila cruda del repositorio (`backend/src/repositories/product.repository.js:50-52`; `backend/src/services/catalog.service.js:7-21,48`; `backend/src/routes/catalog.routes.js:16-17`).
8. Revisar TC-06 y comprobar que un 500 no incluye SQL, SQLSTATE, nombres de tabla/columna, stack ni `details` (`backend/src/middlewares/errorHandler.js:2-9`; `backend/tests/producto.s29.test.js:132-170`).
9. Distinguir resultados pg-mem de PostgreSQL real. No se verificó PostgreSQL real, no se ejecutó smoke ni E2E; ver [evidencia/07-cambios-actualizados.md](evidencia/07-cambios-actualizados.md).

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
