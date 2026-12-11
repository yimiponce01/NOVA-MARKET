# Verificación independiente S29 - Registrar producto

**Fecha de revisión:** 2026-12-11 00:39:28 -05:00  
**HEAD observado:** `52327dc` (`casi terminado sesion 29`)  
**Estado del árbol al inicio:** limpio. No se modificó código, pruebas, configuración ni archivos `.env`; las mutaciones se ejecutaron en copias temporales fuera del repositorio y se eliminaron.

## 1. Resumen ejecutivo

- **Modelo documentado:** existen árbol/diagramas, contratos, matriz, ADR, README y ficha; Actividades A/B se identifican como corte histórico (`ACTIVIDAD-A-DIAGNOSTICO.md:3`; `ACTIVIDAD-B-PAQUETES.md:3`).
- **Código ejecutado:** la suite backend actual pasó **23/23**; el archivo S29 aislado pasó **11/11**, ambos con Node v22.24.0.
- **Prueba superada:** los resultados coinciden con `evidencia/05-suite-head-actual.txt:156-164`; el backend no cambió desde el commit de esa evidencia `114df80`.
- **Flujo simulado:** las pruebas del alta usan `pg-mem` (`backend/tests/producto.s29.test.js:5,21`); TC-06 usa un fake (`backend/tests/producto.s29.test.js:132-170`).
- **No verificado:** no se probó PostgreSQL real, GUI/E2E ni smoke. El daemon Docker no está activo y la API no escucha en el puerto 4000.
- Hallazgos principales: el DIP del servicio es parcial (`backend/src/services/catalog.service.js:4,40-53`), límites inválidos lanzan durante la importación antes de la validación explícita de arranque (`backend/src/validators/product.validator.js:4`; `backend/src/server.js:1-4`), y TC-02 no envía `name: null` (`backend/tests/producto.s29.test.js:86-98`).
- **Puntaje independiente actual: 13/20** (4/7, 4/6, 3/4, 2/3); revisión externa pendiente.

## 2. Reproducción de la ejecución

Las ejecuciones se hicieron desde `backend/`, aislando la carga de configuración local mediante `DOTENV_CONFIG_PATH` a una ruta inexistente. No se usaron ni imprimieron credenciales reales.

| Comando / comprobación | Resultado observado | ¿Coincide con evidencia 05? |
|---|---|---|
| `git status --short` | Sin salida: árbol limpio al comenzar la revisión. | No aplica. `05` registra correctamente que su árbol estaba no limpio en la fecha de aquella ejecución (`evidencia/05-suite-head-actual.txt:5-13`). |
| `git rev-parse --short HEAD`; `git log --oneline -10` | HEAD `52327dc`; el historial incluye `114df80` inmediatamente anterior. | El hash no coincide con `05`, que probó `114df80` (`evidencia/05-suite-head-actual.txt:4`). |
| `git diff --stat b4880dd HEAD -- backend` | 11 archivos backend; 396 inserciones y 32 eliminaciones. El refactor sí cambió backend desde el corte `b4880dd`. | No es una comparación con la ejecución final. |
| `git diff --stat 114df80 HEAD -- backend` | Sin cambios backend. El diff completo desde `114df80` contiene README raíz y documentos S29 solamente. | **Sí en cuanto al código:** la evidencia 05 sigue aplicando al backend actual; **no** en cuanto al hash que algunos documentos llaman “HEAD”. |
| `node --test --test-concurrency=1` | **23 pruebas, 23 aprobadas, 0 fallidas**; Node `v22.24.0`. | **Sí:** 23/23 en `evidencia/05-suite-head-actual.txt:156-164`; misma versión en `evidencia/05-suite-head-actual.txt:3`. |
| `node --test --test-concurrency=1 tests/producto.s29.test.js` | **11 pruebas, 11 aprobadas, 0 fallidas**. | **Sí:** los 11 casos corresponden a `ok 13`–`ok 23` en `evidencia/05-suite-head-actual.txt:90-151`. |
| Suite en copia limpia, sin `node_modules` | Falló inicialmente con `ERR_MODULE_NOT_FOUND` para `pg-mem`. Después, `corepack pnpm install --store-dir <almacén-temporal>` en la copia terminó con pnpm 10.34.3; entonces la suite completa pasó 23/23 y la S29 11/11. La copia se eliminó. | La ejecución sin dependencias no forma parte de 05. Confirma que hace falta instalar antes de ejecutar. |
| Disponibilidad para `test:smoke` | No ejecutado: `localhost:4000` no aceptó conexiones y el cliente Docker indicó que el daemon no estaba disponible. `localhost:5432` aceptó TCP, pero eso no demuestra que PostgreSQL estuviera disponible ni conectado a la API. | **Sí respecto al límite documentado:** el smoke también figura como no ejecutado en `evidencia/07-cambios-actualizados.md:81-85`. |

El backend de `52327dc` es idéntico al de `114df80` según el diff; el hash obsoleto no invalida el resultado 23/23, pero sí debe actualizarse donde se presenta como commit actual.

## 3. Resultado de las mutaciones

Las tres mutaciones se aplicaron solo a copias temporales de `backend/`, excluyendo `.env*` y usando las dependencias instaladas del repositorio. Cada ejecución aislada de `producto.s29.test.js` terminó con 10 aprobadas, 1 fallida y código de salida 1. Se eliminó la carpeta temporal al terminar.

| Mutación temporal | ¿Detectada y por qué prueba? | Conclusión |
|---|---|---|
| Cambiar el default `PRODUCT_NAME_MAX` de 100 a 200. | Sí: **TC-03** falló porque el nombre de 101 caracteres dejó de recibir 422 (`backend/tests/producto.s29.test.js:100-108`). | TC-03 detecta el cambio del límite por defecto. |
| Desactivar la comprobación de existencia de categoría del repositorio. | Sí: **TC-05** falló; el error de FK de `pg-mem` no produjo el 422 con campo esperado (`backend/tests/producto.s29.test.js:120-130`). | TC-05 detecta que la verificación previa de categoría es necesaria para el comportamiento probado en memoria. |
| Aceptar `active:false` en el esquema de POST y usarlo al asignar estado. | Sí: **Extra C** falló al recibir un alta inactiva (`backend/tests/producto.s29.test.js:207-214`). | Extra C protege la regla de alta ACTIVO. |

## 4. Hallazgos técnicos

### Alta

1. **DIP parcial y contrato dependiente de la fila PostgreSQL.** `catalog.service.js` importa tanto `ProductRepository` como funciones de base de datos (`backend/src/services/catalog.service.js:1-4`), y su factory instancia el repositorio concreto por defecto (`backend/src/services/catalog.service.js:40-53`). Además, `mapProduct` lee nombres de columnas como `id_producto`, `codigo_barra` y `stock_actual` (`backend/src/services/catalog.service.js:7-21`). El puerto solo declara `createProduct()` sin describir argumentos ni resultado (`backend/src/interfaces/IProductRepository.js:1-3`), y el adaptador devuelve `created.rows[0]` (`backend/src/repositories/product.repository.js:48-52`). Un segundo adaptador tendría que imitar la forma de fila PostgreSQL para funcionar sin cambios en el servicio: la sustitución por fake de TC-06 no demuestra intercambiabilidad de adaptadores productivos (`backend/tests/producto.s29.test.js:132-170`).  
   **Impacto:** RNF-02 se satisface parcialmente, no plenamente.  
   **Corrección sugerida:** componer el adaptador fuera del servicio y definir un resultado del puerto independiente de nombres de columnas; mover el mapeo PostgreSQL al límite del adaptador.

2. **Límites inválidos fallan al importar, antes de `assertRuntimeEnv()`.** El validador evalúa `getProductLimits()` en tiempo de importación (`backend/src/validators/product.validator.js:3-5`); la ruta importa ese validador (`backend/src/routes/catalog.routes.js:7`), `app.js` importa la ruta (`backend/src/app.js:9`) y `server.js` importa primero `app` y llama después a `assertRuntimeEnv()` (`backend/src/server.js:1-4`). En una ejecución nueva de `node src/server.js` con `PRODUCT_NAME_MAX` no entero, el proceso terminó con código 1 y lanzó `PRODUCT_NAME_MAX debe ser un entero positivo.` desde `backend/src/config/product-limits.js:16`; no llegó a `assertRuntimeEnv()`. TC-07 solo invoca la función de validación dentro de un proceso ya iniciado (`backend/tests/producto.s29.test.js:172-190`).  
   **Impacto:** se rechaza el arranque, pero no por el punto de validación documentado; además, el error de importación produce salida de excepción/stack en stderr. No es una filtración de la respuesta HTTP 500.  
   **Corrección sugerida:** evitar evaluar configuración al importar el esquema o validar límites antes de construir/importar la aplicación; añadir una prueba de proceso de arranque con entorno inválido.

### Media

3. **Dependencia en dirección infraestructura → servicios.** El adaptador de persistencia importa `audit` desde `services/audit.service.js` (`backend/src/repositories/product.repository.js:4`). La lógica de infraestructura queda acoplada a un paquete llamado `services`; la propuesta de Actividad B sitúa auditoría/SQL en infraestructura (`ACTIVIDAD-B-PAQUETES.md:138-146`).  
   **Impacto:** debilita la dirección de dependencias de la separación por capas.  
   **Corrección sugerida:** mover la escritura de auditoría a un puerto/adaptador apropiado o a infraestructura compartida, sin hacer que el repositorio dependa del paquete de servicios.

4. **Categoría inexistente en actualización no tiene traducción de 422.** El PUT valida que `categoryId` sea positivo (`backend/src/routes/catalog.routes.js:18`), y `updateProduct` lo envía a `UPDATE producto` (`backend/src/services/catalog.service.js:59-74`). La traducción de FK `23503` a 422 está dentro del método de creación del repositorio (`backend/src/repositories/product.repository.js:55-68`), no en el camino de actualización. Por lectura estática, una categoría positiva inexistente que active la FK en PUT acabaría en el error genérico 500; **no se ejecutó esa petición**.  
   **Impacto:** comportamiento no uniforme entre POST y PUT, fuera del alcance refactorizado pero relevante al usar el catálogo.  
   **Corrección sugerida:** definir y probar explícitamente el contrato de actualización para referencias inexistentes.

5. **TC-02 no prueba el valor nulo solicitado.** La iteración real cubre nombre ausente, vacío y espacios, pero no `null` (`backend/tests/producto.s29.test.js:86-98`). La tabla de casos refleja esos valores (`MATRIZ-TRAZABILIDAD.md:37`; `ACTIVIDAD-C-CONTRATOS.md:185`).  
   **Impacto:** el requisito del taller “nombre nulo o en blanco” queda parcialmente probado, aunque el esquema Zod declara `name` como string (`backend/src/validators/product.validator.js:6-10`).  
   **Corrección sugerida:** agregar el caso `name: null` y comprobar 422 con `fieldErrors.name` y ausencia de persistencia.

6. **Cobertura parcial de atributos de F15/F17/F28.** TC-01 comprueba estado, código, stock, `active` y auditoría, pero no afirma por separado name, description, price, mínimo/máximo, ubicación ni todos los metadatos de auditoría (`backend/tests/producto.s29.test.js:67-83`). La matriz lo reconoce como parcial (`MATRIZ-TRAZABILIDAD.md:18-20`).  
   **Impacto:** se prueba el alta funcional básica, no cada requisito/campo.  
   **Corrección sugerida:** completar aserciones de entrada/salida/persistencia y actor/auditoría, manteniendo explícito que la persistencia actual de la prueba es `pg-mem`.

### Baja

7. **El repositorio acoplado a clase concreta afecta la facilidad de prueba, pero las mutaciones sí son detectadas.** Las tres mutaciones anteriores hicieron fallar su prueba específica: TC-03 (`backend/tests/producto.s29.test.js:100-108`), TC-05 (`backend/tests/producto.s29.test.js:120-130`) y Extra C (`backend/tests/producto.s29.test.js:207-214`). No encontré una mutación no detectada en las tres reglas solicitadas. Mantener estos casos es una fortaleza verificable, no evidencia de cobertura PostgreSQL real.

## 5. Hallazgos documentales

1. **Hash vigente desactualizado en documentos de cierre (Media).** El HEAD actual es `52327dc`; `114df80` es el commit anterior. Sin embargo, Actividad C aún dice “HEAD `114df80`” (`ACTIVIDAD-C-CONTRATOS.md:5`), ADR lo llama “HEAD” y “Commit actual” (`ADR-029.md:53,62`), Matriz y Autoevaluación repiten ese rótulo (`MATRIZ-TRAZABILIDAD.md:14`; `AUTOEVALUACION-RUBRICA.md:3`), y README/Ficha lo usan como HEAD/versión actual (`README.md:40,87`; `FICHA-REVISION-PARES.md:10-11`). La evidencia 05 sí se ejecutó en `114df80` (`evidencia/05-suite-head-actual.txt:4`), y `git diff 114df80 HEAD -- backend` está vacío: es un metadato stale, no una regresión ni evidencia de que el test 23/23 sea falso.  
   **Corrección sugerida:** distinguir “commit del código probado: `114df80`” de “HEAD actual: `52327dc`”, y actualizar la ficha antes de entregarla.

2. **README omite el paso de instalación y contiene una ruta de Node específica del equipo (Media).** La sección de ejecución documenta el comando, pero no `corepack pnpm install` antes de él (`README.md:22-42`); además, fija una ruta absoluta temporal de Windows (`README.md:34`). En una copia sin dependencias, el comando falló al resolver `pg-mem`; al instalar en la copia con pnpm 10.34.3, las dos suites pasaron. La Ficha sí incluye la instalación como paso de preparación (`FICHA-REVISION-PARES.md:24-25`).  
   **Corrección sugerida:** documentar instalación reproducible antes de los tests y sustituir la ruta personal/temporal por una instrucción portable que use Node 20+ disponible.

3. **TC-02 está nombrado de forma coherente entre documentos, pero no alcanza el requisito de nulo (Media).** README, Matriz y Actividad C usan “ausente, vacío o en blanco” y la prueba coincide (`README.md:92`; `MATRIZ-TRAZABILIDAD.md:37`; `ACTIVIDAD-C-CONTRATOS.md:185`; `backend/tests/producto.s29.test.js:86-98`). Ninguno de esos textos afirma haber probado `null`, pero el caso obligatorio original sí lo incluye.

### Cruce de coherencia documental

| Comprobación | Resultado independiente |
|---|---|
| Nombres de archivos del refactor | Coherentes para los archivos implementados; Actividad B marca explícitamente como propuesta el controller y los paquetes lógicos que no existen (`README.md:61-73`; `ACTIVIDAD-B-PAQUETES.md:70-82,132-139`). Actividad A también marca su corte histórico (`ACTIVIDAD-A-DIAGNOSTICO.md:3`). |
| Límites de código, nombre, descripción, precio, stock y ubicación | Concuerdan entre configuración y validador: code 1–20, name 2–100, description 255, price > 0, stock inicial/mínimo no negativos, stock máximo positivo opcional y location 50 (`backend/src/config/product-limits.js:1-31`; `backend/src/validators/product.validator.js:6-20`). TC-03 usa 101 y TC-04 256 (`backend/tests/producto.s29.test.js:100-118`). El límite de código no tiene un TC específico. |
| Nombres de TC y conteos | TC-01–TC-07, Extras A–C y regla de dominio conservan títulos y significado entre test, README, Matriz y evidencia (`backend/tests/producto.s29.test.js:67-221`; `README.md:90-97`; `evidencia/07-cambios-actualizados.md:65-79`). Conteos: 12 originales + 11 S29 = 23; mi ejecución confirma 23/23. La brecha de TC-02 es `null`. |
| Limitaciones | README, ADR, Matriz y Autoevaluación distinguen `pg-mem`, no PostgreSQL real, smoke no ejecutado, sin E2E de navegador y revisión externa pendiente (`README.md:97`; `ADR-029.md:54-55`; `MATRIZ-TRAZABILIDAD.md:25-28,50-55`; `AUTOEVALUACION-RUBRICA.md:3,14`). |
| D03 / F04 | D03 sigue pendiente (`docs/PENDIENTES.md:46`); los documentos no afirman que F04 esté resuelto ni que haya cambiado la lista actual de roles (`backend/src/routes/catalog.routes.js:11,16-17`). |
| Actividades A/B y Actividad C | A/B identifican el código previo como histórico (`ACTIVIDAD-A-DIAGNOSTICO.md:3`; `ACTIVIDAD-B-PAQUETES.md:3`). C refleja los campos, límites, 422/409/500, categoría inexistente y `active` ignorado (`ACTIVIDAD-C-CONTRATOS.md:9-20,128-152,200-205`); su explicación del arranque no advierte el fallo por importación descrito en el hallazgo técnico 2. |

## 6. Resultado de la muestra de referencias

Abrí las fuentes citadas ahora. Las citas de Actividades A/B se comprobaron contra el snapshot histórico `b4880dd`; las demás, contra el código actual o la evidencia indicada. **Resultado: 40/40 referencias correctas en la muestra**; ninguna está fuera de rango ni apunta a una afirmación distinta. No reaudité independientemente todas las referencias de los documentos; el alcance de esta revisión es la muestra pedida. El conteo global de 412 apariciones/365 referencias únicas es un resultado previo registrado en `evidencia/06-auditoria-referencias.md:9-12`, no una segunda auditoría completa realizada aquí.

| Documento muestreado | Cinco referencias abiertas y cotejadas | Resultado |
|---|---|---:|
| `ACTIVIDAD-A-DIAGNOSTICO.md` | `backend/src/routes/catalog.routes.js:10-15`; `backend/src/routes/catalog.routes.js:28-29`; `backend/src/services/catalog.service.js:1,38-47`; `backend/src/services/catalog.service.js:13-18`; `backend/tests/integration.test.js:116-148` (snapshot `b4880dd`). | 5/5 |
| `ACTIVIDAD-B-PAQUETES.md` | `backend/src/routes/catalog.routes.js:10-22`; `backend/src/services/catalog.service.js:38-50`; `backend/src/config/database.js:27-45`; `backend/src/routes/auth.routes.js:8-11`; `backend/src/validators/validate.js:1-10` (snapshot `b4880dd`). | 5/5 |
| `ACTIVIDAD-C-CONTRATOS.md` | `backend/src/validators/product.validator.js:6-16`; `backend/src/services/catalog.service.js:7-21`; `backend/src/repositories/product.repository.js:8-20`; `backend/src/repositories/product.repository.js:46-52`; `backend/tests/producto.s29.test.js:120-130`. | 5/5 |
| `MATRIZ-TRAZABILIDAD.md` | `docs/AUDITORIA-FUNCIONAL.md:36`; `backend/database/migrations/001_initial_schema.sql:53-59`; `backend/tests/producto.s29.test.js:120-130`; `docs/PENDIENTES.md:46`; `evidencia/05-suite-head-actual.txt:156-164`. | 5/5 |
| `ADR-029.md` | `backend/src/domain/product.js:1-12`; `backend/src/interfaces/IProductRepository.js:1-3`; `backend/src/services/catalog.service.js:40-56`; `backend/src/repositories/product.repository.js:55-68`; `backend/tests/producto.s29.test.js:132-170`. | 5/5 |
| `README.md` (S29) | `backend/package.json:5`; `backend/src/config/product-limits.js:1-25`; `backend/src/routes/catalog.routes.js:16-17`; `backend/tests/producto.s29.test.js:216-221`; `evidencia/05-suite-head-actual.txt:156-164`. | 5/5 |
| `AUTOEVALUACION-RUBRICA.md` | `backend/src/domain/product.js:1-12`; `backend/src/validators/validate.js:3-9`; `backend/src/middlewares/errorHandler.js:2-9`; `backend/tests/producto.s29.test.js:172-190`; `backend/.env.example:16-21`. | 5/5 |
| `FICHA-REVISION-PARES.md` | `backend/src/interfaces/IProductRepository.js:1-3`; `backend/src/services/catalog.service.js:4,40-53`; `backend/src/repositories/product.repository.js:8-20`; `backend/src/middlewares/errorHandler.js:2-9`; `backend/tests/producto.s29.test.js:132-170`. | 5/5 |

## 7. Lista de cotejo final de la guía

| Criterio | Estado | Evidencia y juicio |
|---|---|---|
| Dominio sin dependencias de presentación ni infraestructura | **Cumple** | `backend/src/domain/product.js:1-12` contiene funciones puras y no importa Express, `pg`, rutas, servicios ni repositorios. |
| Entrada y salida usan DTO con mapeo explícito | **Parcial** | El esquema Zod y `mapProduct` son explícitos (`backend/src/validators/product.validator.js:6-20`; `backend/src/services/catalog.service.js:7-21`), pero el servicio conoce las columnas PostgreSQL de la fila y el puerto devuelve esa forma (`backend/src/interfaces/IProductRepository.js:1-3`; `backend/src/repositories/product.repository.js:48-52`). |
| Validación distingue errores previsibles de fallos internos | **Parcial** | POST mapea validación/categoría a 422 y duplicado a 409 (`backend/src/repositories/product.repository.js:14-20,55-68`); 500 es genérico y TC-06 comprueba ausencia de detalles en el JSON (`backend/src/middlewares/errorHandler.js:2-9`; `backend/tests/producto.s29.test.js:132-170`). TC-07 no prueba arranque, y categoría inexistente en PUT no tiene traducción local. |
| Configuración externa validada y ejemplo sin credenciales | **Parcial** | Límites y defaults están externalizados (`backend/src/config/product-limits.js:1-31`; `backend/.env.example:16-21`), pero una configuración inválida falla al importar el validador antes de `assertRuntimeEnv()` (`backend/src/validators/product.validator.js:4`; `backend/src/server.js:1-4`). No se encontró archivo `.env` real; `.gitignore` excluye `.env` y `.env.*` y permite `.env.example` (`.gitignore:3,10-11`). Las coincidencias de credenciales detectadas en pruebas son valores de fixture, su contenido se mantuvo suprimido. |
| Matriz enlaza requisitos, contratos, pruebas y evidencia; pruebas reproducibles | **Parcial** | La matriz enlaza F15/F16/F17/F28/F04-F33/F37 y RNF-01/02/03 (`MATRIZ-TRAZABILIDAD.md:16-28`); los comandos pasaron tras instalar dependencias. TC-02 no cubre `null`; las pruebas de API usan `pg-mem`, no PostgreSQL real (`backend/tests/producto.s29.test.js:5,21,86-98`). |
| README ofrece comandos probados y declara límites | **Parcial** | Los comandos pasan con dependencias instaladas y los límites están declarados (`README.md:22-42,90-100`). Falta indicar el paso de instalación y la ruta de Node documentada es local al equipo (`README.md:34`). |

## 8. Calificación detallada

| Dimensión | Ahora | Tras corregir hallazgos de mayor gravedad | Máximo tras correcciones y revisión externa favorable |
|---|---:|---:|---:|
| Pertinencia técnica (7) | **4/7** | **6/7** | **7/7** |
| Completitud y coherencia (6) | **4/6** | **5/6** | **6/6** |
| Trazabilidad y evidencia (4) | **3/4** | **3/4** | **3/4** |
| Reproducibilidad y revisión (3) | **2/3** | **2/3** | **3/3** |
| **Total** | **13/20** | **16/20** | **19/20** |

- **Ahora, 13/20:** hay separación útil y pruebas que detectan las tres mutaciones, pero el servicio conoce el adaptador/las columnas, el inicio con límites inválidos no sigue el punto de validación descrito y TC-02 omite `null`. Documentos completos, aunque el hash actual está desactualizado y el README no instala dependencias.
- **Tras corregir los hallazgos mayores, 16/20:** se asume corrección del límite de composición/contrato del puerto, validación de configuración en arranque, TC-02 con `null`, respuesta de PUT para categoría inexistente, metadatos documentales y comando de instalación. Se mantiene la ficha externa pendiente, por lo que la dimensión de revisión queda en un máximo de 2/3.
- **Máximo tras correcciones y revisión externa favorable, 19/20:** depende de que otro equipo complete y firme la ficha y que se atiendan las observaciones. La trazabilidad permanece en un máximo de 3/4 hasta aportar evidencia S29 contra PostgreSQL real, según el estándar solicitado; la suite actual y `pg-mem` no bastan para 4/4. Si únicamente se completa la ficha sin corregir los hallazgos, el aumento posible es de 1 punto (14/20).

La estimación es independiente, no una repetición de la autoevaluación de 15/20 (`AUTOEVALUACION-RUBRICA.md:20-24`). La ficha sigue vacía en campos del equipo revisor, observaciones y veredicto (`FICHA-REVISION-PARES.md:7-18,32-46`).

## 9. Lo que NO se pudo verificar

- **PostgreSQL real / SQLSTATE real en el alta:** la suite usa `pg-mem` (`backend/tests/producto.s29.test.js:5,21`). No se ejecutó el alta contra un servidor PostgreSQL real.
- **Smoke:** **NO VERIFICADO**. La API no estaba activa en el puerto 4000; Docker Client estaba disponible pero su daemon no. El TCP abierto en 5432 no acredita un servidor PostgreSQL listo ni una API configurada; por eso no se ejecutó `test:smoke` (`backend/scripts/smoke.js:3-9`).
- **GUI → API → persistencia, E2E de navegador y despliegue:** no ejecutados en esta revisión; la S29 usa Supertest/`pg-mem` (`backend/tests/producto.s29.test.js:4-5,20-21`).
- **PUT con categoría inexistente:** inferencia de lectura estática (`backend/src/routes/catalog.routes.js:18`; `backend/src/services/catalog.service.js:59-74`); no se envió esa petición.
- **Equivalencia final de roles / F04:** decisión D03 permanece pendiente (`docs/PENDIENTES.md:46`); no se resuelve en este trabajo.
- **Revisión externa:** no realizada; la ficha permanece en blanco (`FICHA-REVISION-PARES.md:7-18,32-46`).
- **Auditoría total de referencias:** verifiqué de forma independiente la muestra declarada de 40/40, no cada una de las 365 referencias únicas del conteo previo (`evidencia/06-auditoria-referencias.md:9-12`).
- **Secretos:** no se encontraron archivos llamados `.env` en el árbol inspeccionado y no se imprimieron valores de credenciales. `.gitignore` excluye `.env`/`.env.*` excepto el archivo de ejemplo (`.gitignore:3,10-11`).

## 10. Acciones priorizadas para subir el puntaje

| Prioridad | Acción sugerida | Esfuerzo estimado |
|---|---|---|
| P0 | Desacoplar el caso de uso del constructor concreto y de la forma de fila PostgreSQL; clarificar contrato de retorno del puerto. | Medio |
| P0 | Evitar el `getProductLimits()` al importar el esquema y probar un proceso real de arranque con límite inválido, sin depender de un stack de importación. | Medio |
| P1 | Agregar `name: null` a TC-02 y aserciones explícitas para los campos F15/F17/F28 que hoy quedan parciales. | Bajo |
| P1 | Definir resultado esperado para categoría inexistente en PUT y agregar prueba de ese camino. | Bajo–medio |
| P1 | Actualizar referencias a “HEAD actual” a `52327dc` o distinguirlo del commit de código probado `114df80`; indicar `corepack pnpm install` y eliminar la ruta local temporal del README. | Bajo |
| P2 | Ejecutar smoke y el flujo de alta con PostgreSQL real disponible; conservar logs seguros y no mezclarlo con evidencia `pg-mem`. | Medio |
| P2 | Completar la ficha mediante revisión real de otro equipo, sin rellenarla en nombre del autor/revisor. | Revisión externa |
