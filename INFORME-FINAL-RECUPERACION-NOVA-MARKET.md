# Informe final de recuperación e integración — NOVA MARKET

Fecha: 14 de diciembre de 2026 · Rama de trabajo: `integracion/main-estable` (`fae4a2b`, más el commit de este informe) · Base: `0ec23e1`

**Estado general: integrado y verificado en local, todavía no listo para declarar `main` estable.** El código integra todas las funcionalidades y sus pruebas pasan, salvo los 4 tests de Scrall, que fallan a propósito hasta tener evidencia del contrato real.

**Actualización (tarde del 14/12):**
- La 013 está aplicada en la base de pruebas (55432), con un respaldo verificado previo.
- Los 6 validadores pendientes pasan: **11 de 11 validadores PostgreSQL en PASS**.
- La 013 se **ensayó sobre una copia restaurada** de la base principal (sección 10).
- Supabase remoto se **verificó en solo lectura** (sección 11).

**Actualización (noche del 14/12, preparación de lanzamiento):** la 013 ya está aplicada en la base principal (5433), con un respaldo verificado y restaurado antes. Se corrigió la fidelización del POS y el color de las estadísticas, la plantilla del backend ya no lleva la contraseña del usuario demo y se añadió la configuración de Vercel. Detalle en la sección 18.

Para cerrar quedan estas tareas, todas con decisión o autorización pendiente:
1. Conciliar y migrar Supabase remoto (005–013).
2. Desplegar el backend (Render) y conectar el frontend a él.
3. Hacer una revisión visual en un navegador real.
4. Resolver Scrall.

Cada resultado indica si se ejecutó en esta sesión o si es histórico.

---

## 1. Estado inicial

| Elemento | Situación al empezar |
|---|---|
| Git | `main` en `0ec23e1`, 1 commit por delante y 2 por detrás de `origin/main` (`714b3ef` animación del comprobante, `7b776ad` merge). Base común `b6520b1`. |
| Árbol de trabajo | Unos 33 archivos modificados y 44 sin seguimiento. Parte del backend (reportes, clientes, fidelidad, historial, runner de migraciones) **solo existía en `stash@{0}`**. Además había archivos con codificación dañada, un archivo vacío y versiones antiguas. |
| Stashes | `stash@{0}` (reportes y fidelización) y `stash@{1}` (pre-integración del 11/12). |
| Pruebas (históricas) | Backend 155, frontend 69. |
| Ramas pendientes | `origin/main`, `origin/feat/tema-claro-oscuro`, `origin/feature/celebracion-venta`, `origin/feature/musica-ambiental`. |

Antes de las correcciones de esta fase: backend 160/164 (4 de Scrall), frontend 75/75, 10/10 validadores PostgreSQL con el esquema 001–012 y E2E D1 42 PASS / 5 FAIL, D2 46, D3 38, D4 31 y D5 55 con 6 hallazgos.

## 2. Hallazgos y correcciones

| # | Hallazgo | Causa comprobada | Corrección | Evidencia |
|---|---|---|---|---|
| H1 | Una venta cobrada que pierde la carrera por el stock queda EN_PROCESO con su pago aprobado. Caja y reporte discrepan y no hay devolución. | La confirmación descuenta el stock al final. Si falla, el pago ya está aprobado y no había camino de salida. `cancelSale` rechaza ventas con pago. | `POST /api/ventas/:id/devolucion`: la registra el cajero dueño con su turno abierto o un ADMINISTRADOR, con motivo obligatorio (3–150 caracteres). Conserva el pago APROBADO, crea una fila en `devolucion_pago` (UNIQUE `id_pago`), deja la venta ANULADA y audita `VENTA_ANULADA_CON_DEVOLUCION`. El cierre de caja devuelve 409 `PAID_SALES_PENDING` mientras quede una venta cobrada sin confirmar. Un pago exige turno abierto (`CASH_NOT_OPEN`). El resumen y el reporte de caja muestran las devoluciones. En el POS: botón «Anular con devolución». **Solo efectivo**: no hay proveedor de pagos con reembolso. | Pruebas H1 en `integration.test.js`. E2E D5 con dos cajeros reales: cierre bloqueado; dos devoluciones simultáneas dan una 200 y otra 409 `SALE_ALREADY_REFUNDED`; pago conservado; cierre con diferencia 0; reporte con efectivo 0 y devolución 214,40. |
| H2 | Los AJUSTE no indican si suman o restan. | `movimiento_inventario.cantidad` siempre es positiva y no tiene columna de signo. | Migración 013: columnas `direccion` (ENTRADA/SALIDA) y `stock_resultante`. Todas las escrituras las rellenan. La API expone `direction`, `signedQuantity` y `resultingStock`. Las filas antiguas se rellenan para INGRESO y SALIDA_VENTA; los AJUSTE antiguos quedan sin dirección (la base principal no tiene ninguno). | E2E D5: ENTRADA 2→17, SALIDA 4→13, SALIDA 13→10; el saldo se reconstruye con Σ `signedQuantity`. |
| H3 | El stock inicial no generaba movimiento. | El alta escribía `inventario` sin kárdex. | Movimiento INGRESO/ENTRADA `APERTURA-<id>` al crear un producto con stock mayor que 0. | Pruebas H2/H3. E2E D5: «INGRESO ENTRADA 10 → saldo 10, ref APERTURA-18». |
| H4 | Las categorías no se auditaban. | `catalog.service` no escribía en `auditoria`. | `CATEGORIA_CREADA` y `CATEGORIA_ACTUALIZADA` (con los cambios), en transacción y con el usuario y la IP. | Prueba H4. E2E D5 (alta y edición). |
| H5 | No había endpoint del historial de reportes. | Solo se escribía en la tabla `reporte`. | `GET /api/reportes/historial` (solo ADMINISTRADOR): filtros `type`, `userId`, `from`, `to`, paginación (`pageSize` ≤ 100), orden y validación estricta (422). Índice `idx_reporte_fecha`. | Prueba H5. E2E D5: total, orden, filtros y páginas iguales a SQL; 403 para los 4 roles sin permiso; 401 sin token. |
| H6 | No había SKU automático. | El código lo escribía siempre el usuario. | Si el código llega vacío, se genera `NM-000001`… con la secuencia `producto_sku_seq`, saltando los códigos ya usados. Los códigos manuales y existentes se conservan y la unicidad la garantiza UNIQUE. | Prueba H6. E2E D5: 7 SKU distintos, 5 de ellos en altas simultáneas; un SKU repetido a mano da 409. |
| H7 | Un JWT inválido o revocado recibía 403 en lugar de 401. | GoTrue responde 403 con `error_code` `bad_jwt` o `session_not_found`, y el middleware solo trataba el 401. | Esos códigos se convierten en 401 `INVALID_TOKEN`; el resto de 403 sigue siendo `AUTH_IDENTITY_REJECTED`. | E2E D1 con GoTrue real: 47/0, incluida la sesión revocada. |
| H8 | Los BIGINT llegaban como texto en unos endpoints y como número en otros. | node-pg devuelve `int8` como texto. | Parser global de `int8` a número, con `RangeError` si supera `Number.MAX_SAFE_INTEGER`. | `bigint-ids.test.js`. E2E D5: alta, detalle e historial devuelven `number`. |
| H9 | Contrato de Scrall (`POST /v1/reniec/basico`) | Sin evidencia de una respuesta real. | **No se modificó.** Los 4 tests siguen fallando a propósito. Hay preparado un script de diagnóstico que captura solo nombres y tipos de las claves, pero no se ha ejecutado. | Pendiente. |

## 3. Archivos modificados

Desde `0ec23e1` hasta `fae4a2b`: **107 archivos (59 nuevos y 48 modificados), con 10.534 líneas añadidas y 248 eliminadas.** La lista exacta se obtiene con `git diff --name-status 0ec23e1 HEAD`.

- **Backend:** configuración (`env-loader`, `env`, `app-config`, `database`), runner y migraciones 008–013, reportes y analítica, clientes, cumpleaños, fidelidad, historial y eliminación de ventas, `sale-refund.service.js`, caja, inventario, productos (SKU), catálogo (auditoría), autenticación y pruebas.
- **Frontend:** POS (comprobante, devolución, celebraciones, pausa de la música), inventario (SKU), historial, tema oscuro, `SaleSuccessCelebration`, música ambiental y pruebas.
- **Documentación y configuración:** `README.md`, `.gitignore`, `backend/.env.local.example`, `backend/.env.supabase.example`, `docs/musica-ambiental.md`, `CHANGELOG.md` y `supabase/`.

Correcciones hechas en las pruebas, que no son cambios del producto:
- Script E2E D1: el token «con la firma alterada» a veces no cambiaba ningún bit, porque solo tocaba los bits de relleno del último carácter base64url. Ocurría en el 25 % de los casos. Ahora invierte un byte real de la firma.
- `validate-sale-deletion.mjs`: su pool no tenía manejador de errores y el desmontaje fallaba de forma intermitente. Usa ahora `attachPoolHandlers`, igual que producción.
- `validate-migrations.mjs` y `validate-loyalty-milestones.mjs`: se actualizaron porque daban por hecho que la última migración era la 012.

## 4. Migraciones nuevas

| Migración | Propósito |
|---|---|
| 008–012 | Recuperadas de `stash@{0}`: privilegios de la API e RLS, índices, lotes DEMO, índice e hitos de fidelidad. |
| **013 `traceability_refunds_sku`** (nueva) | Columnas `direccion` y `stock_resultante` con sus CHECK y su relleno; tabla `devolucion_pago` (RLS, sin privilegios para anon, authenticated ni service_role); secuencia `producto_sku_seq`; índice `idx_reporte_fecha`. Es **aditiva**: no borra ni reescribe datos de negocio, salvo el relleno de la dirección. |

Todas tienen su checksum en `checksums.json`. La 013 está validada en PostgreSQL 17 (E2E) y en PostgreSQL 16 (`validate-migrations` y la instalación limpia).

## 5. Resultados de las pruebas (ejecutadas en esta sesión)

| Conjunto | Resultado | Notas |
|---|---|---|
| Backend `node --test` (pg-mem) | **168 PASS / 4 FAIL / 172** | Los 4 FAIL son los de Scrall (H9). Mismo resultado en la instalación limpia. |
| Frontend Vitest | **113 PASS / 0 FAIL** (16 archivos) | Antes eran 75. Se añaden la cobertura del tema, la celebración, la música, la pausa de la música y la integración con el POS. Mismo resultado en la instalación limpia. |
| Build de producción | **OK** | Aviso de bundle mayor de 500 kB (no es un error). `vite preview` sirve HTML, JS, CSS y MP3 con 200. |
| E2E D1 Autenticación | **47 PASS / 0 FAIL** | Supabase Auth real (GoTrue v2.199) en local. |
| E2E D2 POS y ventas | **46 / 0** | |
| E2E D3 Historial y anulación | **38 / 0** | Con una espera real de 5 minutos. |
| E2E D4 Fidelidad y cumpleaños | **31 / 0** | |
| E2E D5 Reportes e inventario | **69 / 0 / 0 hallazgos** | Incluye H1–H6 y H8. |
| `validate-migrations` (PG 16) | **PASS** | Bases desechables. |
| `validate-analytics-migrations` | **PASS** | |
| `validate-loyalty-milestones` | **PASS** | |
| `validate-sale-deletion` | **PASS** (3 de 3 tras la corrección) | Antes, 1 fallo intermitente del desmontaje. |
| `validate-demo-analytics` | **PASS** | |
| `validate-reports`, `validate-sale-idempotency`, `validate-birthday-concurrency`, `validate-business-time` y `validate-inventory-movement.s27` | **PASS** (14/12, tarde) | Contra `nova_market_test` con la 013, después de la comprobación previa del destino. |
| `validate-products` | **PASS** en el 2.º intento | 1.ª ejecución: pasaron todas las comprobaciones funcionales, pero falló la limpieza (23503). La limpieza era anterior a H3 y no borraba el movimiento de apertura. Se corrigió la prueba (commit `af91220`) y se añadió una comprobación del movimiento de apertura. Los restos de esa ejecución (fixture `S29IT-5f45e27d4b`) se identificaron y se borraron, y la base volvió a su estado de referencia. |
| Instalación limpia | **OK** | Ver la sección 11. |
| Revisión visual en un navegador real | **PENDIENTE** | No hay navegador disponible en esta sesión y Playwright no está en el proyecto. |

Las fases D1–D5 se ejecutaron después de las correcciones del backend y antes de fusionar las ramas de frontend. Esas fusiones no tocan el backend.

## 6. Comparación antes y después

| | Antes | Después |
|---|---|---|
| Backend | 160/164 | 168/172 (+8 pruebas de los hallazgos; siguen los 4 de Scrall) |
| Frontend | 75/75 | 113/113 |
| E2E | D1 42/5, D5 55 + 6 hallazgos | D1 47/0, D5 69/0/0 |
| Hallazgos abiertos | 9 | 1 (Scrall) |
| Ramas integradas | 0 de 4 | 4 de 4 |

## 7. Integración de `origin/main`

Commit `4ce1092`. Hubo conflictos en `PosPage.jsx` y `posRecovery.test.jsx`, resueltos con la versión local, que ya incluía `ReceiptPrintAnimation`, sus mecanismos y las 6 pruebas del remoto (verificado una a una). `global.css` y el componente coinciden con el remoto. Se añadió `supabase/`, que no contiene secretos.

## 8. Integración de las tres ramas

| Rama | Commit | Resolución |
|---|---|---|
| `feat/tema-claro-oscuro` | `e53f2fd` | Se unieron `AppShell` (iconos del historial y del tema) y `global.css`. `supabase/config.jsonc` usa `site_url` en el puerto 5173 (el de Vite). Se añadieron variantes oscuras para 20 selectores locales con colores fijos, que habrían quedado ilegibles, y la prueba `themeCoverage.test.js`. |
| `feature/celebracion-venta` | `e6e5322` | Un único punto de disparo (el comprobante devuelto por la API, una vez por comprobante). Una sola capa a pantalla completa, con prioridad cumpleaños > venta completada > fidelidad, y después la tarjeta del comprobante. El sonido de impresión suena al aparecer la tarjeta. Con movimiento reducido no hay audio. Se adaptaron 8 pruebas y ninguna perdió comprobaciones. |
| `feature/musica-ambiental` | `d1dd72f` | `AppShell` con el tema y el proveedor de música. Nuevo `useAmbientMusicHold`: la música se pausa durante las celebraciones sin cambiar la preferencia y se reanuda solo si sonaba. Hay 5 pruebas nuevas, y una mutación confirmó que la de integración detecta el fallo. |

## 9. Funcionalidades visuales verificadas

Verificadas con pruebas de interfaz en jsdom, no en un navegador real:
- tema claro y oscuro (interruptor, persistencia y cobertura de estilos);
- animación del comprobante (al emitir, al recuperar y con la respuesta perdida; sin repetirse; con movimiento reducido; con fallo de audio);
- celebración de venta (contenido, Escape, «Continuar», que no aparezca si el pago falla y que no se repita);
- cumpleaños y fidelidad (orden y una sola capa);
- música (sin inicio automático, volumen, silencio, persistencia, bloqueo de autoplay, liberación al desmontar y pausa durante las celebraciones).

**Pendiente:** recorrido visual en un navegador real, que debe incluir contraste, aspecto en móvil y sonido audible.

## 10. Estado de cada base de datos (14/12, tarde)

| Entorno | Versión | Migraciones aplicadas | Pendientes | RLS | Checksums |
|---|---|---|---|---|---|
| A. Supabase E2E local (`nova-market-e2e-integracion`, 17321/17322) | PG 17.12 | 001–013 (incluida la 003) | Ninguna | 28/28 tablas | Columna presente |
| B. PostgreSQL principal (`nova-market-postgres`, 5433) | PG 16.16 | 001, 002, 004–**013** (la 003 se omite, como corresponde); la 013 se aplicó el 14/12 a las 16:26 (Lima) | Ninguna | **28/28** | 12 de 12 coinciden con el manifiesto |
| C. Pruebas (`nova_market_test`, 55432) | PG 16.16 | 001, 002, 004–**013** | Ninguna | **28/28** | Sin columna `checksum` (no se añadió, por decisión anterior; la 013 se registró sin hash) |
| D. Supabase remoto (`ekpq…bjo`), solo lectura | PG 17.12 | Registradas 001–004; **005–007 presentes pero sin registrar** | 008–013 y conciliar 005–007 | 25/25 | Sin columna `checksum` |

### C. Base de pruebas: 013 aplicada
- **Respaldo previo:** `D:\NOVA-MARKET-respaldos\2026-12-14-fase10-test\nova_market_test_pre013.dump` (SHA-256 `2b092d87…6404`). Se restauró en un PostgreSQL 16 desechable con salida 0; los conteos de las 27 tablas resultaron idénticos y también funciones, triggers y políticas.
- **Aplicación:** primero se comprobaron el hash de la 013 contra el manifiesto y sus requisitos. Después se aplicó con el mismo bloqueo de exclusión mutua que usa el runner, en una sola transacción (`ON_ERROR_STOP`), y se registró sin hash, para no añadir la columna `checksum` sin autorización.
- **Resultado:**
  - 12 migraciones registradas;
  - columnas y restricciones de dirección y saldo creadas;
  - `devolucion_pago` con 4 FK, RLS y 0 privilegios para la API;
  - secuencia y los 3 índices creados; 0 índices inválidos;
  - los datos no cambiaron, salvo la fila añadida en `schema_migration`.

### B. Base principal: evidencia para decidir (sin modificarla)
- **Respaldo:** `D:\NOVA-MARKET-respaldos\2026-12-14-fase10-principal\nova_market_pre013.dump` (588 KB, SHA-256 `a55d390e…90ba`), hecho con `pg_dump`, que solo lee.
- **Restauración verificada** en un contenedor desechable: datos de las 27 tablas idénticos (18.762 movimientos, 5.356 ventas, 5.355 pagos…); funciones 1, triggers 1, políticas 0, índices 70, restricciones 115, RLS 27/27 y hashes 11/11, todo igual al original.
- **Ensayo de la 013 sobre esa copia con el runner oficial:**
  - `migrate --check` solo indicó la 013 como pendiente;
  - la aplicación tardó 0,58 s, incluido el arranque;
  - 766 INGRESO pasaron a ENTRADA y 17.996 SALIDA_VENTA a SALIDA, **0 sin dirección**; `stock_resultante` queda en NULL en las filas históricas, como estaba previsto;
  - el resto de tablas, idéntico;
  - quedan 12 migraciones con hash, 28/28 tablas con RLS, 75 índices, 126 restricciones y 0 índices inválidos.
- **Situación actual:** no hay ventas cobradas sin confirmar, ni turnos abiertos, ni códigos `NM-`, ni sesiones activas.
- **Diferencia anterior a la 013:** en 8 productos el stock no coincide con la suma de sus movimientos (stock cargado sin movimiento por seeds y altas anteriores a H3). La 013 no la causa ni la corrige.
- **Restauración si hiciera falta:** detener el backend y luego `pg_restore --clean --if-exists -U nova_user -d nova_market` con ese volcado, o restaurarlo en una base nueva y cambiar a ella. El procedimiento está probado en la copia.
- **Sin la 013, el código actual falla** en las altas de productos, los movimientos de inventario, el resumen y cierre de caja y las devoluciones.

## 11. Supabase remoto (verificado en solo lectura)

**Cómo se verificó:**
- con la credencial de `backend/.env.supabase`, por autorización expresa y sin imprimirla;
- el script abortaba si el host no era el pooler de Supabase en el puerto 5432 de sesión, la base `postgres` y el proyecto de `SUPABASE_URL`;
- conexión con `default_transaction_read_only=on`, `BEGIN READ ONLY`, tiempo máximo por consulta y ROLLBACK;
- solo se leyó el catálogo y conteos agregados.

El resultado se comparó con el catálogo del stack E2E local, que tiene 001–013.

**Resultado:**
- **Registro:** `schema_migration` tiene 001–004. Los objetos de la **005, 006 y 007 existen** y coinciden en nombre y tipo con la referencia (`venta_idempotencia`, `felicitacion_cumpleanos`, `cliente.fecha_nacimiento`, `usuario.auth_user_id` y sus índices), pero **no están registrados**. La 005 usa `CREATE TABLE` sin `IF NOT EXISTS`, así que **`migrate` fallaría en la 005**. Fallaría sin efectos, con ROLLBACK, pero no avanzaría: antes hay que conciliar el registro.
- **Faltan:**
  - 008: los privilegios `REFERENCES`, `TRIGGER` y `TRUNCATE` siguen concedidos a `anon`, `authenticated` y `service_role` en 24 de las 25 tablas, incluida `schema_migration` (solo `venta_idempotencia`, de la 005, está restringida);
  - 009: 4 índices;
  - 010: `lote_datos_demo` y `id_lote_demo`;
  - 011: un índice;
  - 012: `reconocimiento_fidelidad`;
  - 013: completa.
- **RLS:** activo en 25/25 tablas, sin políticas, con el trigger de eventos `ensure_rls` de Supabase, ajeno a las migraciones y compatible.
- **Datos:** 1 INGRESO, 2 SALIDA_VENTA y 2 ventas (1 PAGADA y 1 EN_PROCESO sin pago aprobado); ningún turno abierto ni código `NM-`.
- **Archivos del diagnóstico:**
  - `C:\Users\ponce\AppData\Local\Temp\claude\s\285293463725\scratchpad\supabase-remote-readonly.mjs`
  - `C:\Users\ponce\AppData\Local\Temp\claude\s\285293463725\scratchpad\supabase-remote-catalog.json`
  - `C:\Users\ponce\AppData\Local\Temp\claude\s\285293463725\scratchpad\supabase-remote-diff.txt`

  Ninguno contiene secretos.

## 12. Instalación limpia (ejecutada en esta sesión)

Se hizo un clon nuevo de la rama en `D:\NOVA-MARKET-instalacion-limpia`, sin ningún `.env` personal:
1. `corepack.cmd pnpm install --frozen-lockfile` en el backend y el frontend: OK (pnpm 10.34.3, Node 24.19.0).
2. Copia de las plantillas: `.env.example`, `.env.local.example` y `.env.supabase.example`. Las dos últimas **no estaban en Git** por la regla `.env.*` y ahora están versionadas.
3. Pruebas: backend 168/172 (Scrall), frontend 113/113 y build OK.
4. PostgreSQL 16 desechable en `127.0.0.1:17400` (en memoria, eliminado al terminar):
   - `migrate:check` antes: 12 pendientes y la 003 omitida;
   - `migrate:docker`: las 12 aplicadas;
   - `migrate:check` después: ninguna pendiente y todos los hashes registrados;
   - `pnpm seed`: OK.
5. `pnpm start:docker`: `GET /api/health` responde 200 con `database: connected`; las rutas protegidas responden 401; el backend solo se conectó a `127.0.0.1:17400`.
6. Observación: **incluso `migrate` exige una clave de Supabase con formato válido** (`sb_publishable_…` o un JWT). Con el marcador de la plantilla falla con un mensaje claro. Está documentado.

## 13. Seguridad

- Búsqueda de secretos en todos los archivos versionados de `HEAD`: solo aparecen datos ficticios de pruebas. No hay `.env`, `.pem` ni `.key` versionados. Los `.env` reales y `backend/certs/` siguen ignorados.
- Autenticación y roles:
  - E2E D1 verifica la matriz de 126 permisos y el 401 para tokens ausentes, inválidos, alterados, firmados con otro secreto, sin firma o revocados;
  - un usuario inactivo recibe 403 `USER_INACTIVE`.
- RLS está activa en todas las tablas de los tres entornos verificados; `devolucion_pago` no tiene privilegios para la Data API.
- Trazabilidad financiera: devolución con usuario, turno, motivo y auditoría; el pago original se conserva.
- Riesgos de configuración que siguen sin corregir en el código:
  - el `backend/.env` personal apunta a la base principal y a Supabase remoto;
  - los seeds solo se protegen con `NODE_ENV`;
  - los validadores `.mjs` ejecutados directamente con `node` no pasan por la comprobación previa del destino.

## 14. Commits locales (no se ha hecho push)

```
(este informe actualizado) docs: resultados de la 013 en pruebas, ensayo en la principal y Supabase remoto
af91220 test(postgres): validate-products limpia el movimiento de apertura y lo verifica
ebb42d7 docs: informe final de recuperación e integración de NOVA MARKET
fae4a2b docs: instalación limpia, migraciones 012–013, nuevas funciones y plantillas de entorno
d1dd72f merge: integra origin/feature/musica-ambiental con pausa durante las celebraciones
e6e5322 merge: integra origin/feature/celebracion-venta sin solapar animaciones ni sonidos
e53f2fd merge: integra origin/feat/tema-claro-oscuro con modo oscuro para los componentes locales
4ce1092 merge: integra origin/main (animación del comprobante y plantilla Supabase)
10a0974 feat(pos): animación del comprobante, devolución y SKU automático en la UI
ba7c8af feat(frontend): historial de ventas y panel de analítica
edb1bff fix: devolución trazable, kárdex completo, auditoría de categorías, SKU y JWT
a2ca579 feat(ventas): historial de ventas y eliminación dentro de 5 minutos
d2acb16 feat(clientes): identificación por DNI, cumpleaños y fidelización por hitos
ed0a540 feat(reportes): estrategias de reportes, analítica y historial de reportes
4e09df1 feat(db): entorno aislado, conexión PostgreSQL y migraciones 008–012 con runner
```

Los commits 4e09df1 a edb1bff agrupan el trabajo por área. Algunos archivos mezclan lo recuperado del stash con las correcciones, y cada mensaje indica qué hallazgos incluye. Solo se validó el estado final, no cada commit intermedio.

## 15. Problemas pendientes

1. **Scrall (H9):** 4 tests en rojo. Hace falta una respuesta real de `POST /v1/reniec/basico` con los datos personales ocultos.
2. ~~Migración 013 en la base principal (5433)~~: **aplicada** (sección 18).
3. **Supabase remoto:**
   - conciliar el registro de 005–007, insertando en `schema_migration` las filas de objetos que ya existen, y después aplicar 008–013;
   - antes, hacer un respaldo verificable del proyecto;
   - todo requiere tu autorización. Sin este paso, el backend nuevo no funciona contra Supabase remoto.
4. **Revisión visual en un navegador real.**
5. **Push a GitHub:** pendiente de autorización (sección 18).
6. **8 productos de la base principal** tienen un stock que no cuadra con su kárdex (anterior a la 013). Corregirlo con movimientos de apertura históricos es una decisión de negocio.
7. Los scripts E2E D1–D5 están fuera del repositorio, en el directorio temporal de la sesión. Para que otros puedan repetirlos habría que incorporarlos a `backend/tests/e2e/`.
8. 3 archivos de respaldo sin seguimiento (`backend/sales.routes.stash-review.txt`, `backend/src/routes/sales.routes.before-history.js` y `ntent .srcconfigenv.js -Encoding utf8`): se conservan sin commitear.

## 16. Riesgos conocidos

- Desplegar el código sin aplicar la 013 rompe inventario, caja, productos y devoluciones. Esto afecta a la base principal y a Supabase remoto, que además no tiene 008–012.
- En Supabase remoto, `anon`, `authenticated` y `service_role` conservan `TRUNCATE`, `TRIGGER` y `REFERENCES` en 24 tablas hasta aplicar la 008. RLS sin políticas sigue bloqueando la lectura y escritura por la Data API.
- `test-s27.ps1` no tiene la comprobación previa de `test.ps1`. El validador s27 sí exige el destino `127.0.0.1:55432/nova_market_test` por sí mismo.
- El stack E2E local publica su PostgreSQL en `0.0.0.0:17322`, que es la configuración por defecto de Supabase CLI. Solo contiene datos ficticios.
- `supabase/config.jsonc` usa los puertos 54321–54329, que en este equipo ya ocupa el stack `nova-market-auth-validation-20261211`. Ese archivo no se ha probado con `supabase start`.
- La devolución solo admite EFECTIVO, porque no hay proveedor con reembolso.
- `stock_resultante` queda vacío en los movimientos anteriores a la 013, y los AJUSTE anteriores quedan sin dirección.
- Cambio de experiencia en el POS: la tarjeta del comprobante aparece después de cerrar la celebración.
- En Windows, ejecutar las pruebas del frontend desde `d:\` en minúscula carga dos copias de React y hace fallar casi todo (documentado).
- El bundle del frontend supera los 500 kB.

## 17. Instalación y ejecución

Las instrucciones completas están en el [README](README.md): «Preparacion inicial», «Selección de base de datos», migraciones y «Pruebas y build». Resumen:

```powershell
git clone <repositorio> D:\NOVA-MARKET
Set-Location D:\NOVA-MARKET\backend
corepack.cmd pnpm install --frozen-lockfile
Copy-Item .env.example .env; Copy-Item .env.local.example .env.local   # completar valores propios
corepack.cmd pnpm migrate:check; corepack.cmd pnpm migrate              # solo en una base propia, con respaldo
corepack.cmd pnpm dev
Set-Location D:\NOVA-MARKET\frontend
corepack.cmd pnpm install --frozen-lockfile
Copy-Item .env.example .env
corepack.cmd pnpm dev
```

Estado de los respaldos: `respaldo/main-0ec23e1`, `respaldo/stash0` (`c55c1c9`) y `respaldo/stash1` (`31ed9b9`) están intactos, igual que `stash@{0}` y `stash@{1}`. Las copias de archivos están en `D:\NOVA-MARKET-respaldos\2026-12-14-fase2\` y el volcado E2E previo a la 013 en `D:\NOVA-MARKET-respaldos\2026-12-14-fase6-e2e\`. Los volcados previos a la 013 están en:
- `D:\NOVA-MARKET-respaldos\2026-12-14-fase10-test\`: base de pruebas, con su `.sha256` y los conteos antes, después y tras la restauración;
- `D:\NOVA-MARKET-respaldos\2026-12-14-fase10-principal\`: base principal, con su `.sha256` y los conteos antes, tras la restauración y tras el ensayo.

## 18. Preparación de lanzamiento (14/12, noche)

### Migración 013 en la base principal
Se aplicó con el runner oficial, después de cumplir las 10 condiciones autorizadas:
- backend detenido y 0 sesiones abiertas;
- respaldo nuevo `D:\NOVA-MARKET-respaldos\2026-12-14-fase10-principal-aplicacion\nova_market_pre013_final.dump` (SHA-256 `1db1f4cd…03e5f7`), restaurado con éxito en un PostgreSQL 16 desechable;
- archivo 013 idéntico al que se probó.

**Resultado:**
- 766 movimientos ENTRADA y 17.996 SALIDA; ninguno sin dirección;
- las columnas originales de los 18.762 movimientos tienen la misma huella;
- el stock de los 33 productos y las otras 25 tablas son idénticos;
- RLS en 28/28 tablas y 0 índices inválidos.

### Correcciones posteriores
| Commit | Cambio | Pruebas |
|---|---|---|
| `88ee3ac` | POS: el hito de fidelidad se comprueba **antes** de recargar el catálogo, así que un fallo de esa recarga ya no impide la celebración. También se comprueba al recuperar una venta pagada cuya respuesta se perdió, sin repetir la comprobación en el mismo cobro. | 3 pruebas nuevas, que fallan con el código anterior. |
| `8267a30` | `.analytics-stat strong` usa el color fijo `#004834`, que es el `--green-900` del tema claro. La tarjeta es blanca en los dos temas, y el contraste en el tema oscuro pasa de 1,47:1 a 10,62:1. | Cobertura del tema. |
| `36267f0` | `backend/.env.example` pasa a `DEMO_USER_PASSWORD=CAMBIA_ESTA_CLAVE_DEMO_CAJERO`. El valor real queda solo en el `.env` local y, al desplegar, en una variable privada. **El valor anterior sigue en el historial de Git, que ya es público desde `b6520b1`.** | — |
| `99fef46` | `frontend/vercel.json`: framework Vite, `pnpm install --frozen-lockfile`, `pnpm build`, salida `dist` y reescritura de todas las rutas a `index.html` (la app usa `BrowserRouter`). | JSON válido; el lockfile está sincronizado. |

### Cambios de datos en la base principal (autorizados, para pruebas manuales)
- **Cliente 1:** se cambió dos veces el día de su fecha de nacimiento, conservando el año. Sus felicitaciones anteriores se conservan.
- **Cliente 2:** se eliminaron sus reconocimientos de fidelidad (ids 2 y 3) para repetir la prueba, y se corrigieron su nombre y apellidos. Sus 636 compras pagadas no cambiaron.
- **Sin rastro en la auditoría:** los cambios se hicieron por SQL, en transacciones con condiciones exactas, así que **no figuran en la tabla `auditoria`**. Las evidencias están en `D:\NOVA-MARKET-respaldos\2026-12-14-*`.

### Validación previa al lanzamiento (ejecutada)
| Conjunto | Resultado |
|---|---|
| Backend (con la base apuntando a un puerto inexistente) | **168 PASS / 4 FAIL / 172** (los 4 de Scrall) |
| Frontend | **116 PASS / 0 FAIL** (16 archivos) |
| Build | OK (aviso de bundle mayor de 500 kB) |
| Bundle | Solo contiene la clave pública `sb_publishable_`; ningún secreto |

### Despliegue: requisitos pendientes
- **Frontend (Vercel):**
  - no hay ningún proyecto vinculado ni el CLI tiene una sesión iniciada;
  - variables necesarias: `VITE_API_URL` (URL pública del backend), `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (la clave **publicable**) y, opcional, `VITE_FEATURE_REPORT_EXPORT`;
  - sin las dos variables de Supabase, la app no arranca;
  - ningún secreto debe ir en una variable `VITE_`.
- **Backend (Render):**
  - necesita Supabase remoto migrado (005–013) y sus variables privadas, según `backend/.env.supabase.example`;
  - CORS debe permitir el dominio de Vercel.
- **Usuario `demo_cajero`:**
  - `DEMO_USER_PASSWORD` solo la usan los seeds fuera de producción (`seed.js` la ignora con `NODE_ENV=production`);
  - en el despliegue, el inicio de sesión pasa por Supabase Auth, así que la contraseña hay que configurarla en la identidad de ese usuario en Supabase Auth;
  - definir la variable en Render no basta para activarla.
- **Datos de demostración:** los seeds y las pruebas contienen nombres y DNI de clientes de demostración que coinciden con los de la base principal. No se ha confirmado si son ficticios.
