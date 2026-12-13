# NOVA MARKET

Sistema local para la gestión de minimarket con frontend React/Vite, API Express y PostgreSQL. Conserva la arquitectura y las relaciones descritas en `docs/ARQUITECTURA.md` y `docs/MODELO-Y-DECISIONES.md`.

## Requisitos

- Windows 10/11 con Docker Desktop iniciado y acceso al engine.
- Node.js 20 o superior y Corepack (incluido con Node).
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
Set-Location D:\NOVA-MARKET\frontend
corepack.cmd pnpm install --frozen-lockfile
Copy-Item .env.example .env
Set-Location D:\NOVA-MARKET
Copy-Item .env.example .env
notepad backend\.env
notepad frontend\.env
notepad .env
```

En `backend/.env`, configura `SUPABASE_URL`, `SUPABASE_ANON_KEY` (o `SUPABASE_PUBLISHABLE_KEY`) y `DATABASE_URL` con los valores de la misma instancia Supabase local. En `frontend/.env`, configura `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` para esa instancia. La `SUPABASE_SERVICE_ROLE_KEY` solo se requiere para administrar cuentas desde el backend; nunca uses una clave secreta en `VITE_*`. No compartas ni versiones `.env`.

Para Supabase local, la URL de base de datos se obtiene de `supabase status`; `DATABASE_URL` tiene prioridad sobre `DB_*`. Las variables `DB_*` se usan para el PostgreSQL del Compose raiz. En ese modo, `DB_PORT` y `DB_PASSWORD` de `.env` y `backend/.env` deben coincidir.

## Entorno local completo con Supabase Auth

El Compose raiz solo ejecuta PostgreSQL estandar: no crea `auth.users` ni el servicio Auth. Para validar el login y aplicar las cinco migraciones se necesita Supabase CLI y Docker Desktop. En Windows, instala la CLI por Scoop si aun no esta instalada:

```powershell
scoop bucket add supabase https://github.com/supabase/scoop-bucket.git
scoop install supabase
```

La [guia oficial](https://supabase.com/docs/guides/local-development/cli/getting-started) describe otras instalaciones.

Este repositorio no mantiene `supabase/config.toml` ni `config.jsonc`, y no requiere una configuracion Supabase personalizada para este flujo. En cada clon nuevo, ejecuta `supabase init` una sola vez para generar la configuracion completa predeterminada de la CLI; no crees esos archivos a mano. Si se necesita personalizar puertos o servicios, conserva y revisa el archivo generado como parte de una decision de configuracion separada.

```powershell
Set-Location D:\NOVA-MARKET
supabase init
supabase start
supabase status
```

Usa la URL API, la clave publicable, la URL PostgreSQL y puertos que reporte esa instancia. La configuracion generada permite que `supabase start` use sus servicios locales; el esquema de negocio se aplica con el ejecutor del backend, no con `supabase db push`.

En `backend/.env`, establece `SUPABASE_URL` y `DATABASE_URL` con los valores de `supabase status`; en `frontend/.env`, establece `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` de la misma instancia. Luego aplica las migraciones unicamente a la base local nueva y aislada:

```powershell
Set-Location D:\NOVA-MARKET\backend
corepack.cmd pnpm migrate
```

El ejecutor oficial recorre todos los SQL pendientes en orden lexicografico y cada migracion se aplica junto con su registro en una transaccion. El orden requerido es `001_initial_schema.sql`, `002_support_functions.sql`, `003_supabase_auth.sql`, `004_sales_payment_idempotency.sql` y `005_sale_creation_idempotency.sql`. La 003 necesita `auth.users`; la 004 agrega la clave UUID de idempotencia de pagos y la 005 la de creacion de ventas. El comando no selecciona una migracion individual. No lo uses en bases compartidas sin conciliar antes su esquema e historial.

Para preparar datos ficticios y acceder al POS desde una base de demostracion nueva, define contrasenas locales propias y temporales en `backend/.env` (`SEED_ADMIN_PASSWORD` y `DEMO_USER_PASSWORD`) y ejecuta los seeds solo contra esta base aislada:

```powershell
Set-Location D:\NOVA-MARKET\backend
corepack.cmd pnpm seed
corepack.cmd pnpm seed:demo
```

Estos comandos escriben perfiles y fixtures de demostracion. No los ejecutes contra produccion ni una base compartida. `seed:demo` prepara el perfil `demo.cajero@nova.test` con rol CAJERO. Registra en la aplicacion usando ese correo y una contrasena local propia; si Supabase pide confirmacion, confirma el mensaje en el servicio de correo local mostrado por `supabase status`. La migracion vincula la identidad Auth confirmada al perfil coincidente y conserva su rol CAJERO. No uses las contrasenas bcrypt antiguas como credenciales Auth.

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

Configura `DATABASE_URL` con la conexión PostgreSQL del mismo proyecto alojado cuya API URL y clave Auth estén en las variables `SUPABASE_*` y `VITE_SUPABASE_*`. Después de verificar la base y el historial de `public.schema_migration`, ejecuta `corepack.cmd pnpm migrate` desde `backend` únicamente si corresponde aplicar esas migraciones allí. El ejecutor procesa todas las SQL pendientes, no acepta seleccionar una migración individual. No ejecutes el comando contra una base existente cuyo esquema/historial no hayas conciliado: un historial vacío no demuestra que las migraciones anteriores falten.

En Supabase alojado, configura URL permitidas, confirmación de correo y SMTP según [la guía de Auth](docs/supabase-auth.md). La clave de servicio nunca se usa en el frontend.

## PostgreSQL Compose y puertos

El servicio Compose usa PostgreSQL en el puerto interno `5432`. La expresion `${DB_PORT:-5432}:5432` publica ese puerto en el host; el valor predeterminado del host tambien es `5432`. Como el backend se ejecuta en Windows y no dentro de Compose, conecta a `DB_HOST=localhost` y al puerto publicado.

Los ejemplos raiz y backend usan `DB_PORT=5432` y el mismo valor ficticio de `DB_PASSWORD`. Sustituye ese valor por una contrasena local propia y conserva exactamente el mismo valor en ambos archivos. Para publicar otro puerto de host, por ejemplo `5433:5432`, configura `DB_PORT=5433` en la raiz y `DB_PORT=5433` en `backend/.env`; el puerto interno permanece en 5432.

```powershell
Set-Location D:\NOVA-MARKET
docker compose up -d
docker compose ps
```

Este PostgreSQL generico no incluye `auth.users`, por lo que no sirve para las cinco migraciones ni para probar Auth. Para el flujo completo usa Supabase local. El entorno `backend/tests/postgres` es PostgreSQL estandar aislado y ejecuta solo el conjunto compatible que documenta su README.

## Seeds y datos de demostracion

Las migraciones crean estructura, no usuarios ni catalogo de demostracion. En un Supabase local nuevo, `pnpm seed` crea roles, caja y catalogo iniciales; `pnpm seed:demo` agrega datos ficticios y un perfil CAJERO. Ambos escriben en PostgreSQL y se reservan para una base local aislada. Las contrasenas de seed son valores locales temporales, no cuentas Supabase Auth.

Para el POS, la cuenta de Supabase Auth debe usar el correo del perfil CAJERO y confirmar el correo para que el trigger de la migracion vincule ambas identidades. No uses el login historico con bcrypt. Los datos demo llevan identificadores `DEMO` y no se aceptan en SUNAT.

## Frontend

En otra terminal:

```powershell
cd frontend
corepack.cmd pnpm dev
```

Abre <http://localhost:5173>. `frontend/.env` usa `VITE_API_URL=http://localhost:4000/api`; actualízala si cambias el puerto del backend. También configura el URL y la clave publicable de Supabase. El backend permite ese origen mediante `CORS_ORIGINS`.

## Pruebas y build

```powershell
cd backend
corepack.cmd pnpm test
cd ..\frontend
corepack.cmd pnpm test
corepack.cmd pnpm build
```

Las pruebas backend usan `pg-mem`; no sustituyen la validación contra un PostgreSQL real. El health check del API valida la conexión activa.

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
- **`003_supabase_auth.sql` indica que no existe `auth.users`:** la conexión apunta a PostgreSQL estándar y no al Postgres del proyecto Supabase. Detén el ejecutor y corrige la URL antes de volver a intentarlo.
- **pnpm no está en PATH:** usa `corepack.cmd pnpm` desde la carpeta del paquete, con Corepack instalado junto a Node.js.
- **CORS:** confirma que `CORS_ORIGINS` incluya el origen real del frontend.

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
- [Sesión 26 - contrato e idempotencia del registro de venta](docs/sesion-26/README.md)
- [Sesión 29 - registrar producto](docs/s29/README.md)
- [Sesión 30 — entregables E01–E06 y limitaciones](docs/s30/README.md)
- [Sesión 30 — instalación reproducible E04](docs/s30/E04-INSTALACION.md)
- [Evidencias E2E de Sesión 30](docs/s30/evidence/README.md)
- [Informe de clon limpio E04](docs/s30/evidence/E04-validacion-clon-limpio.md)

E04 fue validado desde un clon independiente en el commit base `6c4f04666467a88cdc7f7be5757d263758c49c31`: en esa validacion se ejecutaron las migraciones 001-004, Auth local, el flujo del POS con persistencia PostgreSQL, suites, smoke test y build. El informe enlazado distingue pruebas automatizadas de recorrido funcional e incluye las limitaciones observadas. La validación no corresponde a producción ni a Supabase alojado.
