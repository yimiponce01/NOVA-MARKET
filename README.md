# NOVA MARKET

Sistema local para la gestión de minimarket con frontend React/Vite, API Express y PostgreSQL. Conserva la arquitectura y las relaciones descritas en `docs/ARQUITECTURA.md` y `docs/MODELO-Y-DECISIONES.md`.

## Acceso a la demostración – NOVA MARKET

Se invita al ingeniero a ingresar a la versión desplegada de **NOVA MARKET** para explorar y evaluar las funcionalidades del sistema.

**Aplicación web:** https://nova-market-sigma.vercel.app

### Credenciales de demostración

| Tipo de acceso | Correo electrónico | Contraseña | Rol |
|:---|:---|:---|:---|
| Administrador | `yanac.admin@nova.test` | `yanac1234567` | ADMINISTRADOR |
| Cajero | `yanac.cajero@nova.test` | `yanac1234567` | CAJERO |


**Proyecto:** NOVA MARKET  
**Entorno:** Producción – Vercel / Render / Supabase

## Arquitectura de doble servicio

NOVA MARKET usa dos servicios a la vez; ninguno sustituye al otro:

- **Supabase Auth** autentica a administradores y cajeros, valida credenciales y emite los tokens. El frontend inicia sesión con `VITE_SUPABASE_URL` y el backend valida cada token llamando a `${SUPABASE_URL}/auth/v1/user`.
- **PostgreSQL** (la base indicada por `DATABASE_URL` o `DB_*`) guarda los perfiles de `public.usuario`, su vínculo `auth_user_id` con la identidad de Supabase Auth, los roles y todos los datos comerciales. El rol de cada petición se obtiene siempre de PostgreSQL, nunca del token.

La base PostgreSQL puede ser de dos tipos, y las migraciones no se comportan igual en ambos:

| Entorno | Esquema `auth` / `auth.users` | Migraciones que aplica `pnpm migrate` | Vínculo de perfiles con Supabase Auth |
|---|---|---|---|
| Postgres de Supabase (local con Supabase CLI, o alojado) | Sí | 001–013 en orden | Triggers de la 003 sobre `auth.users` |
| PostgreSQL estándar (Compose raíz, contenedor `nova-market-postgres`) | No | 001, 002 y 004–013; la 003 se omite | `backend/scripts/link-auth-profiles.js` |

## Requisitos

- Windows 10/11 con Docker Desktop iniciado y acceso al engine.
- Node.js 20 o superior y Corepack (incluido con Node). La versión integrada se validó con Node.js 24.19.0.
- pnpm 10.34.3, fijado en los `package.json`; se puede invocar con `corepack.cmd pnpm`.
- Docker Desktop con soporte para Compose. Para desarrollo completo, Supabase CLI ejecuta PostgreSQL y Supabase Auth localmente.
- Para usar respaldos desde la API, instala herramientas cliente PostgreSQL (`pg_dump`, `pg_restore`) y agrégalas a `PATH`.

## Clonar la version que se validara

En PowerShell, clona la rama publicada. Registra el hash para que la validacion pueda repetirse:

```powershell
Set-Location D:\
git clone --branch main --single-branch https://github.com/yimiponce01/NOVA-MARKET.git
Set-Location D:\NOVA-MARKET
git rev-parse HEAD
```

Para validar una version fija, usa el hash publicado que el equipo haya aprobado:

```powershell
$commitValidado = Read-Host "Hash del commit publicado aprobado"
git switch --detach $commitValidado
git rev-parse HEAD
```

No valides un clon de `main` si el cambio esperado aun no se publico. Las migraciones 004 y 005 deben estar incluidas en ese commit.

## Preparacion inicial

Abre PowerShell en la raiz clonada `D:\NOVA-MARKET`. Instala cada paquete desde su lockfile y copia sus ejemplos de entorno:

```powershell
Set-Location D:\NOVA-MARKET\backend
corepack.cmd pnpm install --frozen-lockfile
Copy-Item .env.example .env
# Según DB_TARGET: docker -> .env.local ; supabase -> .env.supabase
Copy-Item .env.local.example .env.local
Copy-Item .env.supabase.example .env.supabase
Set-Location D:\NOVA-MARKET\frontend
corepack.cmd pnpm install --frozen-lockfile
Copy-Item .env.example .env
Set-Location D:\NOVA-MARKET
Copy-Item .env.example .env
notepad backend\.env
notepad frontend\.env
notepad .env
```

En `backend/.env`, configura `SUPABASE_URL` y `SUPABASE_ANON_KEY` (o `SUPABASE_PUBLISHABLE_KEY`) de la instancia Supabase; la conexión PostgreSQL va en `backend/.env.local` (`DB_*`, con `DB_TARGET=docker`) o en `backend/.env.supabase` (`DATABASE_URL`, con `DB_TARGET=supabase`). Las plantillas `*.example` están versionadas y contienen solo marcadores; los `.env` reales están ignorados por Git. En `frontend/.env`, configura `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` para esa instancia. La `SUPABASE_SERVICE_ROLE_KEY` solo se requiere para administrar cuentas desde el backend; nunca uses una clave secreta en `VITE_*`. No compartas ni versiones `.env`.

### Selección de base de datos (`DB_TARGET`)

El backend no deduce la base por la presencia de variables: el destino se elige explícitamente con `DB_TARGET`.

| Destino | Variables de conexión | Archivo que se aplica encima de `backend/.env` | SSL |
|---|---|---|---|
| `docker` | `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` (obligatorias). `DATABASE_URL` se rechaza. | `backend/.env.local` | desactivado por defecto |
| `supabase` | `DATABASE_URL` (obligatoria, sin `?sslmode=…`). Las `DB_*` se ignoran. | `backend/.env.supabase` | obligatorio con verificación del certificado (`rejectUnauthorized: true`); solo un host loopback (Supabase CLI) admite `DATABASE_SSL=false` |

- Orden de carga: `backend/.env` (valores comunes, incluido Supabase Auth) → archivo del destino → variables ya presentes en el proceso, que siempre ganan.
- El destino sale de `--db-target=…`, luego de `DB_TARGET` del proceso y por último de `DB_TARGET` en `backend/.env`. Sin destino, el arranque falla con un mensaje explícito.
- Scripts desde `backend`: `pnpm dev:docker`, `pnpm start:docker`, `pnpm migrate:docker`, `pnpm dev:supabase`, `pnpm start:supabase`, `pnpm migrate:supabase`. `pnpm dev`, `start` y `migrate` usan el `DB_TARGET` de `backend/.env`.
- Si el servidor Supabase presenta un certificado de una CA propia (caso del pooler de Supabase), descarga su certificado CA desde el panel del proyecto (Database Settings → SSL Configuration) y apunta `DATABASE_SSL_CA_PATH` a ese archivo PEM. No se admite desactivar la verificación.
- El resumen que imprime el servidor al arrancar muestra `dbTarget`, host, puerto, base y SSL, nunca usuario ni contraseña.

Para Supabase local, la URL de base de datos se obtiene de `supabase status` y se usa con `DB_TARGET=supabase`. Con el PostgreSQL del Compose raiz se usa `DB_TARGET=docker`; en ese modo, `DB_PORT` y `DB_PASSWORD` de `.env` y `backend/.env` deben coincidir.

### Fechas y zona horaria

Las columnas `TIMESTAMP` históricas guardan la hora UTC (se llenan con `NOW()` y el pool fija `SET TIME ZONE 'UTC'` en cada sesión). El backend las lee como UTC y las API devuelven instantes ISO con zona; las columnas `DATE` se devuelven como `AAAA-MM-DD`. Los filtros `from`/`to` de reportes, auditoría, cierres y movimientos son días comerciales de Lima (`America/Lima`, UTC-5), con el día final incluido; el panel y los lotes por vencer usan el día de Lima. El frontend muestra las horas en `America/Lima`. Con el pooler de Supabase en modo transacción (puerto 6543) la zona de sesión no se conserva entre transacciones: usa el modo sesión (5432).

## Entorno local completo con Supabase Auth

El Compose raiz solo ejecuta PostgreSQL estandar: no crea `auth.users` ni el servicio Auth. Para un entorno donde Auth y la base estén en la misma instancia local, y donde se aplique también la 003, se necesita Supabase CLI y Docker Desktop. En Windows, instala la CLI por Scoop si aun no esta instalada:

```powershell
scoop bucket add supabase https://github.com/supabase/scoop-bucket.git
scoop install supabase
```

La [guia oficial](https://supabase.com/docs/guides/local-development/cli/getting-started) describe otras instalaciones.

El repositorio incluye `supabase/config.jsonc` (aportado por `origin/main`): `project_id` `NOVA-MARKET`, puertos predeterminados 54321–54329 y `site_url` `http://localhost:5173`. No ejecutes `supabase init` (ya existe la configuración). Si en tu equipo hay otro stack de Supabase usando esos puertos, `supabase start` fallará: detén ese stack o cambia los puertos en una decisión de configuración separada. En la recuperación de diciembre de 2026 este archivo se revisó (sin secretos) pero no se arrancó un stack con él: el E2E se ejecutó con un proyecto aislado propio en otros puertos.

```powershell
Set-Location D:\NOVA-MARKET
supabase start
supabase status
```

Usa la URL API, la clave publicable, la URL PostgreSQL y puertos que reporte esa instancia. La configuracion generada permite que `supabase start` use sus servicios locales; el esquema de negocio se aplica con el ejecutor del backend, no con `supabase db push`.

En `backend/.env`, establece `SUPABASE_URL` y `DATABASE_URL` con los valores de `supabase status`; en `frontend/.env`, establece `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` de la misma instancia. Luego aplica las migraciones unicamente a la base local nueva y aislada:

```powershell
Set-Location D:\NOVA-MARKET\backend
corepack.cmd pnpm migrate
```

El ejecutor oficial recorre todos los SQL pendientes en orden lexicografico y cada migracion se aplica junto con su registro en una transaccion. El orden es `001_initial_schema.sql`, `002_support_functions.sql`, `003_supabase_auth.sql`, `004_sales_payment_idempotency.sql`, `005_sale_creation_idempotency.sql`, `006_customer_birthdays.sql`, `007_local_auth_profile_link.sql`, `008_api_privileges_hardening.sql`, `009_performance_indexes.sql`, `010_demo_data_batches.sql`, `011_customer_loyalty_index.sql`, `012_customer_loyalty_milestones.sql` y `013_traceability_refunds_sku.sql`. La 003 necesita `auth.users`: agrega `usuario.auth_user_id`, su FK hacia `auth.users`, el indice unico `uq_usuario_auth_user_id` y los triggers de vinculacion. La 004 agrega la clave UUID de idempotencia de pagos, la 005 la de creacion de ventas y la 006 los datos de cumpleaños de `cliente` y la tabla `felicitacion_cumpleanos` con su restricción única. La 007 contiene solo la parte de la 003 que no depende de `auth.users` (columna `auth_user_id UUID` e índice único parcial); usa `ADD COLUMN IF NOT EXISTS` y crea el índice solo si no existe uno equivalente, por lo que en una base donde la 003 ya se aplicó no agrega objetos. La 008 deja las tablas de negocio fuera de la Data API de Supabase: revoca todos los privilegios de `PUBLIC` y, si existen, de `anon`, `authenticated` y `service_role` sobre tablas, secuencias y la función del trigger de inventario; activa RLS sin políticas (sin `FORCE`) como segunda barrera; retira las concesiones automáticas de objetos futuros; y fija `search_path = pg_catalog, public, pg_temp` en `nova_actualizar_alerta_stock`. Antes de cambiar nada aborta si el rol que migra no es dueño de las tablas ni tiene `BYPASSRLS`, porque el backend debe conectarse con ese mismo rol. La 009 crea `idx_pago_venta`, `idx_comprobante_venta`, `idx_venta_estado_fecha` e `idx_mov_fecha`, salvo que ya exista un índice equivalente. La 010 crea `lote_datos_demo` y agrega la columna opcional `id_lote_demo` (FK `ON DELETE RESTRICT` e índice parcial) a `usuario`, `cliente`, `categoria`, `producto`, `proveedor`, `orden_compra`, `lote`, `caja`, `cierre_caja`, `venta` y `movimiento_inventario`; las filas existentes quedan con `NULL` (reales) y la tabla nueva recibe el mismo endurecimiento que la 008. La 011 crea `idx_venta_cliente_pagada` para el contador anual de fidelización. La 012 crea `reconocimiento_fidelidad` (UNIQUE cliente/hito, hitos múltiplos de 500). La 013 añade `direccion` (ENTRADA/SALIDA) y `stock_resultante` a `movimiento_inventario` (rellena solo INGRESO y SALIDA_VENTA; los AJUSTE antiguos quedan sin dirección), crea `devolucion_pago` (RLS, sin privilegios para la Data API), la secuencia `producto_sku_seq` del SKU automático y el índice `idx_reporte_fecha`. **El backend actual necesita todas las migraciones hasta la 013**: sin ella fallan las altas de productos, los movimientos de inventario, el resumen y cierre de caja y la devolución (`column "direccion" ... does not exist`). Aplica las migraciones, con respaldo previo, antes de desplegar el código. El comando no selecciona una migracion individual. No lo uses en bases compartidas sin conciliar antes su esquema e historial.

**Integridad y concurrencia del migrador.** `pnpm migrate` toma un `pg_advisory_lock` en su sesión: una segunda ejecución espera (`MIGRATION_LOCK_TIMEOUT_MS`, 60 s por defecto) y luego falla sin aplicar nada. El bloqueo se libera también ante errores. Cada archivo se compara con `backend/database/migrations/checksums.json` y, una vez aplicado, con el SHA-256 guardado en `schema_migration.checksum` (los finales de línea CRLF/LF no cuentan como cambio). Si una migración ya publicada se modifica, el migrador se detiene antes de aplicar nada: los cambios van en una migración nueva, nunca editando una existente. Al añadir una migración nueva, agrega su hash al manifiesto. Las bases migradas antes de este control reciben el hash de referencia en la siguiente ejecución. Una migración puede declarar objetos obligatorios con `-- nova:requires esquema.tabla`; si faltan, se detiene sin registrarla. `pnpm migrate:check` (admite `--db-target=…`) informa pendientes, omitidas y registros sin hash en una transacción de solo lectura. Con el pooler de Supabase usa el modo sesión (puerto 5432): en modo transacción (6543) el migrador se niega a ejecutar.

Para preparar datos ficticios y acceder al POS desde una base de demostracion nueva, define contrasenas locales propias y temporales en `backend/.env` (`SEED_ADMIN_PASSWORD` y `DEMO_USER_PASSWORD`) y ejecuta los seeds solo contra esta base aislada:

```powershell
Set-Location D:\NOVA-MARKET\backend
corepack.cmd pnpm seed
corepack.cmd pnpm seed:demo
```

Estos comandos escriben perfiles y fixtures de demostracion. No los ejecutes contra produccion ni una base compartida. `seed:demo` prepara el perfil `demo.cajero@nova.test` con rol CAJERO. Registra en la aplicacion usando ese correo y una contrasena local propia; si Supabase pide confirmacion, confirma el mensaje en el servicio de correo local mostrado por `supabase status`. En este entorno, el trigger de la 003 vincula la identidad Auth confirmada al perfil coincidente y conserva su rol CAJERO. No uses las contrasenas bcrypt antiguas como credenciales Auth.

Inicia backend y frontend en terminales PowerShell separadas:

```powershell
Set-Location D:\NOVA-MARKET\backend
corepack.cmd pnpm dev
```

```powershell
Set-Location D:\NOVA-MARKET\frontend
corepack.cmd pnpm dev
```

Comprueba `http://localhost:4000/api/health`, abre `http://localhost:5173`, inicia sesion con la cuenta Auth confirmada y entra a POS. Si se cambiaron puertos, ajusta `VITE_API_URL` y `CORS_ORIGINS` en los `.env`.

## Supabase alojado

Configura `DATABASE_URL` en `backend/.env.supabase` (usada con `DB_TARGET=supabase`) con la conexión PostgreSQL del mismo proyecto alojado cuya API URL y clave Auth estén en las variables `SUPABASE_*` y `VITE_SUPABASE_*`. Después de verificar la base y el historial de `public.schema_migration`, ejecuta `corepack.cmd pnpm migrate:supabase` desde `backend` únicamente si corresponde aplicar esas migraciones allí. El ejecutor procesa todas las SQL pendientes, no acepta seleccionar una migración individual. No ejecutes el comando contra una base existente cuyo esquema/historial no hayas conciliado: un historial vacío no demuestra que las migraciones anteriores falten.

En Supabase alojado, configura URL permitidas, confirmación de correo y SMTP según [la guía de Auth](docs/supabase-auth.md). La clave de servicio nunca se usa en el frontend.

## PostgreSQL Compose y puertos

El servicio Compose usa PostgreSQL en el puerto interno `5432`. La expresion `${DB_PORT:-5432}:5432` publica ese puerto en el host; el valor predeterminado del host tambien es `5432`. Como el backend se ejecuta en Windows y no dentro de Compose, conecta a `DB_HOST=localhost` y al puerto publicado.

Los ejemplos raiz y backend usan `DB_PORT=5432` y el mismo valor ficticio de `DB_PASSWORD`. Sustituye ese valor por una contrasena local propia y conserva exactamente el mismo valor en ambos archivos. Para publicar otro puerto de host, por ejemplo `5433:5432`, configura `DB_PORT=5433` en la raiz y `DB_PORT=5433` en `backend/.env`; el puerto interno permanece en 5432.

```powershell
Set-Location D:\NOVA-MARKET
docker compose up -d
docker compose ps
```

Este PostgreSQL generico no incluye el esquema `auth` ni `auth.users`, y el Compose no levanta el servicio Auth. Al ejecutar `corepack.cmd pnpm migrate` contra esta base, `backend/scripts/migrate.js` detecta que falta `auth.users`, muestra `Omitida: 003_supabase_auth.sql (...)` y continúa con las demás. La 003 no se registra en `public.schema_migration`, así que se vuelve a evaluar (y a omitir) en cada ejecución. La 007 agrega la columna `usuario.auth_user_id` y su índice único, que el middleware necesita para encontrar el perfil; sin ella el login responde `PROFILE_SCHEMA_ERROR`. En este entorno no existen la FK hacia `auth.users` ni los triggers de la 003.

Para iniciar sesión con esta base, el backend y el frontend deben apuntar a un proyecto Supabase (local o alojado) mediante `SUPABASE_URL`/`SUPABASE_ANON_KEY` y `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`; Supabase Auth valida la identidad y PostgreSQL aporta el perfil y el rol. Como no hay triggers, los perfiles existentes se vinculan con el script del backend, que lee las cuentas mediante la Admin API (requiere `SUPABASE_SERVICE_ROLE_KEY`) y solo escribe `auth_user_id` cuando está vacío:

```powershell
Set-Location D:\NOVA-MARKET\backend
node scripts/link-auth-profiles.js            # simulación: muestra qué vincularía
node scripts/link-auth-profiles.js --apply    # vincula por correo confirmado y único
node scripts/link-auth-profiles.js --link usuario=correo@dominio --apply   # perfil sin correo coincidente
```

El vínculo automático exige un correo confirmado, único en Supabase Auth y único en `public.usuario`; no cambia roles, estados ni contraseñas. Las altas hechas desde la administración del sistema crean la cuenta en Supabase Auth y, al no haber trigger, el backend crea el perfil local vinculado.

El entorno `backend/tests/postgres` es PostgreSQL estandar aislado y ejecuta solo el conjunto compatible que documenta su README.

## Seeds y datos de demostracion

Las migraciones crean estructura, no usuarios ni catalogo de demostracion. En un Supabase local nuevo, `pnpm seed` crea roles, caja y catalogo iniciales; `pnpm seed:demo` agrega datos ficticios y un perfil CAJERO. Ambos escriben en PostgreSQL y se reservan para una base local aislada. Las contrasenas de seed son valores locales temporales, no cuentas Supabase Auth.

Para el POS, la cuenta de Supabase Auth debe usar el correo del perfil CAJERO y tener el correo confirmado. Con Postgres de Supabase el trigger de la 003 vincula ambas identidades; con PostgreSQL estándar se vinculan con `node scripts/link-auth-profiles.js --apply`. No uses el login historico con bcrypt. Los datos demo llevan identificadores `DEMO` y no se aceptan en SUNAT.

## Frontend

En otra terminal:

```powershell
cd frontend
corepack.cmd pnpm dev
```

Abre <http://localhost:5173>. `frontend/.env` usa `VITE_API_URL=http://localhost:4000/api`; actualízala si cambias el puerto del backend. También configura el URL y la clave publicable de Supabase. El backend permite ese origen mediante `CORS_ORIGINS`.

## Pruebas y build

La identificación por DNI y la celebración de cumpleaños del POS, incluida su configuración Scrall y la migración incremental 006, están documentadas en [docs/cumpleanos-cliente.md](docs/cumpleanos-cliente.md). Para habilitar consultas configura `SCRALL_API_KEY` solo en el entorno privado de `backend`; sin ella la venta continúa normalmente.

```powershell
cd backend
corepack.cmd pnpm test
cd ..\frontend
corepack.cmd pnpm test
corepack.cmd pnpm build
```

Las pruebas backend usan `pg-mem`; no sustituyen la validación contra un PostgreSQL real. El health check del API valida la conexión activa.

Validadores contra PostgreSQL 16 real, **solo** en la base aislada `127.0.0.1:55432/nova_market_test` (ver `backend/tests/postgres/README.md`): `backend/tests/postgres/test.ps1` no carga ningún `.env` y aborta si la comprobación previa no confirma ese destino; `-Only <validador.mjs>` ejecuta uno. Los validadores que usan directamente `nova_market_test` necesitan que esa base tenga aplicadas todas las migraciones del repositorio.

En Windows, ejecuta las pruebas del frontend desde una ruta con la letra de unidad en mayúscula (`Set-Location D:\NOVA-MARKET\frontend`). Si el directorio actual es `d:\...`, Node puede cargar dos copias de React y casi todas las pruebas fallan con `Cannot read properties of null (reading 'useState')`.

Con PostgreSQL y backend iniciados, comprueba la conexión real API → PostgreSQL con:

```powershell
cd backend
corepack.cmd pnpm test:smoke
```

## Respaldos

Define `BACKUP_DIR` en `backend/.env` (por defecto `./backups`, ignorado por Git) e instala `pg_dump` y `pg_restore`. El respaldo se solicita desde la API autenticada de administración; las herramientas reciben la contraseña mediante `PGPASSWORD`, sin imprimirla. La restauración ejecuta `pg_restore --clean --if-exists`, por lo que reemplaza los objetos incluidos en el respaldo. Solo restaures intencionalmente sobre una base cuyo contenido quieras reemplazar. Conserva también una copia externa del archivo `.dump`.

## Problemas habituales

- **Docker engine no disponible:** inicia Docker Desktop y espera que indique que está ejecutándose; `docker info` debe mostrar versión del servidor.
- **Puerto local de Supabase ocupado:** revisa los puertos asignados con `supabase status` y configura la URL de backend/frontend con los valores activos.
- **Error de autenticación PostgreSQL:** compara `DATABASE_URL` con las credenciales de la instancia seleccionada. No borres volúmenes para resolver credenciales desalineadas.
- **Error de conexión del backend:** confirma que PostgreSQL esté disponible en la URL elegida y que las migraciones correspondientes ya estén aplicadas.
- **`pnpm migrate` muestra `Omitida: 003_supabase_auth.sql`:** la conexión apunta a una base sin `auth.users`. Es lo esperado con el PostgreSQL estándar del Compose. Si querías usar el Postgres de un proyecto Supabase, detén el proceso y corrige `DATABASE_URL` antes de continuar.
- **El login responde `PROFILE_SCHEMA_ERROR`:** a `public.usuario` le falta `auth_user_id`. En PostgreSQL estándar, aplica las migraciones pendientes (incluida la 007) con `corepack.cmd pnpm migrate`.
- **El login responde `PROFILE_NOT_LINKED`:** el token es válido, pero ningún perfil tiene ese `auth_user_id`. En PostgreSQL estándar, vincúlalo con `node scripts/link-auth-profiles.js`.
- **pnpm no está en PATH:** usa `corepack.cmd pnpm` desde la carpeta del paquete, con Corepack instalado junto a Node.js.
- **CORS:** confirma que `CORS_ORIGINS` incluya el origen real del frontend.
- **`column "direccion" of relation "movimiento_inventario" does not exist`** o **`relation "devolucion_pago" does not exist`:** falta la migración 013 en la base conectada. Comprueba con `corepack.cmd pnpm migrate:check` y aplícala con respaldo previo.
- **Cierre de caja rechazado con `PAID_SALES_PENDING`:** hay una venta cobrada sin confirmar en el turno. Confírmala en el POS o usa *Anular con devolución* indicando el motivo.
- **Pruebas del frontend con `Cannot read properties of null (reading 'useState')`:** el directorio actual usa la letra de unidad en minúscula; ver *Pruebas y build*.

## Datos DEMO para análisis comercial

`backend/scripts/demo-data.js` genera un lote DEMO determinista e independiente de Supabase Auth: 50 clientes ficticios con compras en 2025 y en 2026 (Christian Dominguez Alvarado, DNI 79898999, con 137 compras en 2025 y exactamente 499 en 2026), ventas anónimas irregulares en 2025, productos `DEMO-AN-*` inactivos, una caja `DEMO-AN` inactiva, comprobantes de serie `DEMO` y un usuario `demo_analitica` inactivo y sin acceso. Cada fila raíz lleva `id_lote_demo`; las filas hijas se identifican por su padre. No toca ventas, caja ni inventario reales.

```powershell
cd backend
node scripts/demo-data.js plan --db-target=docker        # solo calcula el plan
node scripts/demo-data.js status --db-target=docker      # solo lectura
node scripts/demo-data.js apply --db-target=docker --confirm=nova_market
node scripts/demo-data.js verify --db-target=docker
node scripts/demo-data.js revert --db-target=docker --confirm=nova_market
node scripts/demo-data.js classify-legacy --db-target=docker --confirm=nova_market   # marca el seed DEMO antiguo sin cambiar su contenido
```

Las escrituras usan una transacción con bloqueo propio y exigen `--confirm` con el nombre de la base conectada; `apply` es idempotente y `revert` se niega si algún registro real depende del lote (por ejemplo, una venta real de un cliente DEMO). `--until` debe ser anterior a hoy. Antes de `apply` en una base con datos que conservar, genera un respaldo.

En **Administración → Reportes**, el panel *Inteligencia comercial* ofrece cinco análisis (resumen y proyecciones, temporal por día/semana/mes/año, categorías, productos y demanda e inventario) desde el 01/01/2025, por fecha comercial de Lima. Todos los registros de la base forman un único conjunto: los reportes no filtran ni separan por procedencia (`id_lote_demo`). Las proyecciones son estimaciones estadísticas con intervalo del 80 % y requieren al menos 28 días de historial. Estas consultas no se guardan en la tabla `reporte`; solo la descarga CSV queda registrada. Los cuatro reportes originales y el panel principal también consideran todos los registros. Encima de los cinco análisis, la sección *Comparación interanual de ventas* (`GET /api/reportes/interanual?date=AAAA-MM-DD`, por defecto hoy) compara las ventas pagadas del día con el mismo día del año anterior: diferencia en soles, variación con dos decimales (sin porcentaje si el año anterior es S/ 0.00), aviso de comparación parcial si el día está en curso y distinción entre «sin ventas» y «anterior al historial».

## Clientes e historial de ventas

**Caja → Clientes** (cajeros y administradores) lista los clientes con compras totales, importe acumulado, última compra y contador del año en curso (meta 500). La ficha muestra las compras por año comercial de Lima y el historial paginado; el contador empieza en 0 cada 1 de enero sin borrar los años anteriores. El alta manual exige el consentimiento del cliente; los clientes DEMO son de solo lectura. **Caja → Historial de ventas** lista las ventas con detalle, pagos y comprobante (el administrador ve todas; el cajero, las suyas) y, por defecto, solo ventas reales. API: `GET/POST /api/clientes`, `GET/PUT /api/clientes/:id`, `GET /api/clientes/:id/compras`, `GET /api/ventas/historial` y `GET /api/ventas/historial/:id`. La exportación CSV de reportes requiere `FEATURE_REPORT_EXPORT=true` (backend) y `VITE_FEATURE_REPORT_EXPORT=true` (frontend).

## Trazabilidad financiera, inventario y SKU

- **Venta cobrada que no puede confirmarse** (por ejemplo, otro cajero vendió las últimas unidades): el pago aprobado se conserva y el POS ofrece *Anular con devolución*. `POST /api/ventas/:id/devolucion` (`{ reason }`, 3–150 caracteres) la registra el cajero dueño de la venta con su turno abierto, o un ADMINISTRADOR; deja la venta ANULADA, crea una fila en `devolucion_pago` y audita `VENTA_ANULADA_CON_DEVOLUCION`. Solo EFECTIVO: no hay proveedor de pagos con reembolso. El cierre de caja responde 409 `PAID_SALES_PENDING` mientras quede una venta cobrada sin confirmar, y un pago exige turno abierto (`CASH_NOT_OPEN`). El resumen y el reporte de caja muestran las devoluciones.
- **Kárdex:** cada movimiento guarda dirección y saldo resultante; el alta con stock inicial genera el movimiento `APERTURA-<id>`; `GET /api/inventario/movimientos` devuelve `direction`, `signedQuantity` y `resultingStock`.
- **SKU automático:** si el código llega vacío, se genera `NM-000001`, `NM-000002`… (secuencia `producto_sku_seq`, saltando códigos ya usados). Los códigos escritos a mano y los existentes no cambian; la unicidad la garantiza la restricción UNIQUE.
- **Auditoría** de alta y edición de categorías (`CATEGORIA_CREADA`, `CATEGORIA_ACTUALIZADA`).
- **Historial de reportes:** `GET /api/reportes/historial` (solo ADMINISTRADOR) con `type`, `userId`, `from`, `to`, `page`, `pageSize` (máx. 100) y `order`.
- **Autenticación:** un token inválido, alterado, caducado o de una sesión revocada responde 401 `INVALID_TOKEN` (el frontend cierra la sesión); 403 queda para usuarios autenticados sin permiso.
- **Identificadores:** los BIGINT se devuelven como número en toda la API (error explícito si superan `Number.MAX_SAFE_INTEGER`).

## Experiencia en el POS: tema, celebraciones y música

- **Tema claro/oscuro** desde la barra lateral (persistido en `localStorage` `nova-market-theme`, sin parpadeo al cargar).
- **Al cobrar** se muestra la celebración *¡Venta completada con éxito!* y, al cerrarla, la animación de impresión del comprobante. Solo con el comprobante que devolvió la API y una vez por comprobante (no se repite al recuperar la venta). Orden sin solapamientos: cumpleaños > venta completada > hito de fidelidad > tarjeta del comprobante.
- **Música ambiental** opcional en la barra superior ([docs](docs/musica-ambiental.md)); se pausa durante las celebraciones y se reanuda al terminar si estaba sonando.
- Con `prefers-reduced-motion` las animaciones se reducen y no se reproducen los sonidos del comprobante ni de la venta.

## Funcionalidades e integraciones

El estado por funcionalidad sigue el Excel `docs/NOVA_MARKET_Inventario_y_Plan_Actualizacion.xlsx`. SUNAT, RENIEC y pasarelas financieras permanecen deshabilitadas si no hay proveedor y credenciales configurados; no se declara aceptación externa real. Las decisiones de negocio pendientes están en `docs/PENDIENTES.md`.

## Documentación

- [Configuración de Supabase Auth y migración 29](docs/supabase-auth.md)

- [Arquitectura](docs/ARQUITECTURA.md)
- [API y roles](docs/API.md)
- [Modelo y decisiones](docs/MODELO-Y-DECISIONES.md)
- [Pruebas](docs/PRUEBAS.md)
- [Auditoría funcional F01–F37](docs/AUDITORIA-FUNCIONAL.md)
- [Pendientes y progreso](docs/PENDIENTES.md)
- [Sesión 29 - registrar producto](docs/s29/README.md)
- [Sesión 30 — entregables E01–E06 y limitaciones](docs/s30/README.md)
- [Sesión 30 — instalación reproducible E04](docs/s30/E04-INSTALACION.md)
- [Evidencias E2E de Sesión 30](docs/s30/evidence/README.md)
- [Informe de clon limpio E04](docs/s30/evidence/E04-validacion-clon-limpio.md)

E04 fue validado desde un clon independiente en el commit base `6c4f04666467a88cdc7f7be5757d263758c49c31`: en esa validacion se ejecutaron las migraciones 001-004, Auth local, el flujo del POS con persistencia PostgreSQL, suites, smoke test y build. El informe enlazado distingue pruebas automatizadas de recorrido funcional e incluye las limitaciones observadas. La validación no corresponde a producción ni a Supabase alojado.
