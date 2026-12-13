# E04 — Instalación y reproducibilidad

**Estado: COMPLETADO**, con la instalación limpia y el flujo funcional comprobados en el clon y commit indicados en [el informe de evidencia](evidence/E04-validacion-clon-limpio.md). La validación fue local; no demuestra despliegue en producción ni en Supabase alojado.

## Requisitos y versiones

La guía y los comandos corresponden a Windows PowerShell. Se verificaron Node.js `v24.19.0`, npm `11.17.0`, Corepack `0.35.0`, pnpm `10.34.3` (fijado por `backend/package.json` y `frontend/package.json`), y Supabase CLI `3.6.0`. El backend requiere Node.js 20 o superior. Docker Desktop y Docker Engine estuvieron disponibles; no se registró su versión exacta.

Se validó el commit base `6c4f04666467a88cdc7f7be5757d263758c49c31` de `main`, clonado desde GitHub en `D:\VALIDACION-NOVA-MARKET`. Las dependencias quedaron instaladas desde los lockfiles con modo frozen.

## Instalación desde un clon limpio

Desde PowerShell:

```powershell
Set-Location D:\
git clone --branch main --single-branch https://github.com/yimiponce01/NOVA-MARKET.git VALIDACION-NOVA-MARKET
Set-Location D:\VALIDACION-NOVA-MARKET
git rev-parse HEAD

Set-Location .\backend
corepack.cmd pnpm install --frozen-lockfile
Copy-Item .env.example .env

Set-Location ..\frontend
corepack.cmd pnpm install --frozen-lockfile
Copy-Item .env.example .env
```

Para repetir una versión fija, cambia al hash aprobado con `git switch --detach <hash>` y comprueba `git rev-parse HEAD`. Los `package.json` fijan pnpm `10.34.3`; Corepack debe invocarse desde `backend` o `frontend` para respetar ese pin.

## Variables locales y Supabase

Edita `backend/.env` y `frontend/.env`; no copies valores del clon de validación ni versiones los `.env`:

- En backend, configura `SUPABASE_URL`, `SUPABASE_ANON_KEY` o `SUPABASE_PUBLISHABLE_KEY`, y `DATABASE_URL` con la misma instancia local. Ajusta `CORS_ORIGINS` si cambias el origen del frontend.
- En frontend, configura `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` y `VITE_API_URL` para esa instancia/backend. No pongas una clave secreta en una variable `VITE_*`.
- Para los seeds locales, sustituye `SEED_ADMIN_PASSWORD` y `DEMO_USER_PASSWORD` por valores temporales propios. No son credenciales de producción ni sustituyen las cuentas de Supabase Auth.
- `DATABASE_URL` es la conexión que debe apuntar al PostgreSQL local de Supabase. `DB_*` se reserva principalmente al PostgreSQL genérico de Docker Compose.

El repositorio no mantiene configuración Supabase. Instala la CLI por Scoop si hace falta y genera la configuración completa en la copia de trabajo:

```powershell
scoop bucket add supabase https://github.com/supabase/scoop-bucket.git
scoop install supabase
Set-Location D:\VALIDACION-NOVA-MARKET
supabase init
```

No crees `config.jsonc` manualmente. Comprueba disponibilidad de puertos y revisa la configuración generada antes de iniciar servicios. En la validación, los puertos predeterminados estaban ocupados por otra instancia local; se dio a la instancia aislada un `project_id` propio y puertos libres: shadow DB `16320`, API `16321`, PostgreSQL `16322`, Studio `16323`, Mailpit UI `16324`, SMTP `16325`, POP3 `16326`, Analytics `16327`, Vector `16328`, pooler `16329` y Edge Inspector `16330`. Si están libres, puedes conservar los puertos predeterminados que genera la CLI; si no, cambia únicamente los puertos de esta configuración local. No detengas otras instancias para liberar puertos.

Después, desde la raíz del clon:

```powershell
supabase start
supabase status
```

Usa los valores que reporte esa misma instancia para completar los `.env`. La URL API y PostgreSQL deben corresponder al mismo `project_id`. La configuración de Auth local validada permitió registrar el correo ficticio `demo.cajero@nova.test` y recibió una sesión sin intervención de correo.

## Migraciones y datos de demostración

Solo en una base local nueva y aislada, desde `backend`:

```powershell
corepack.cmd pnpm migrate
corepack.cmd pnpm seed
corepack.cmd pnpm seed:demo
```

El migrador oficial aplica los SQL pendientes en orden lexicográfico, dentro de transacciones, y registra cada migración en `public.schema_migration`. En esta versión el orden fue 001 → 002 → 003 → 004. La migración 003 necesita `auth.users`; la 004 añade la clave UUID de idempotencia del pago. Los seeds modifican datos: no los ejecutes en producción ni en una base compartida. `seed:demo` crea datos ficticios y un perfil CAJERO; el registro Auth con su correo vincula la identidad al perfil y conserva el rol obtenido desde PostgreSQL.
La migración 005 (`005_sale_creation_idempotency.sql`) se incorporó después de la validación histórica E04 como parte de S26. En una instalación limpia actual, el migrador aplica 001 → 002 → 003 → 004 → 005. La evidencia histórica enlazada conserva el alcance y resultados de su commit original.

La validación confirmó 22 tablas, 25 claves foráneas, el vínculo Auth/perfil y los objetos de idempotencia. No se cambió el esquema ni se alteraron roles durante el recorrido.

## Iniciar, comprobar y usar

Abre terminales PowerShell separadas:

```powershell
Set-Location D:\VALIDACION-NOVA-MARKET\backend
corepack.cmd pnpm dev
```

```powershell
Set-Location D:\VALIDACION-NOVA-MARKET\frontend
corepack.cmd pnpm dev
```

Abre la URL que indique Vite. En la validación, el puerto `5173` ya estaba ocupado por el Vite del repositorio original, por lo que el clon quedó en `http://localhost:5174`; el backend del clon se configuró en `http://localhost:4100` para no interferir con un proceso existente en `4000`. La API debe permitir el origen elegido mediante `CORS_ORIGINS` y `VITE_API_URL` debe apuntar a `http://localhost:4100/api` (ajusta ambos si Vite selecciona otros puertos).

Verifica `http://localhost:4100/api/health` y `http://127.0.0.1:16321/auth/v1/health`. Registra desde la pantalla el usuario ficticio CAJERO creado por los seeds e inicia sesión. En POS busca un artículo de demostración con stock, agrégalo, paga en efectivo y confirma la emisión de boleta. No se conecta una pasarela financiera ni SUNAT.

## Pruebas y build

Ejecuta los scripts existentes:

```powershell
Set-Location D:\VALIDACION-NOVA-MARKET\backend
corepack.cmd pnpm test
$env:API_URL = 'http://localhost:4100/api'
corepack.cmd pnpm test:smoke
Remove-Item Env:API_URL

Set-Location ..\frontend
corepack.cmd pnpm test
corepack.cmd pnpm build
```

En la instalación limpia se registraron 43 pruebas backend y 9 frontend aprobadas, smoke test aprobado y build de producción completado. La suite backend usa `pg-mem`/Supertest; el smoke test comprueba API→PostgreSQL real, mientras el recorrido manual de interfaz y la consulta directa a PostgreSQL verificaron Auth y persistencia de la venta. El build avisó que el chunk principal supera 500 kB, sin fallar.

## Detener los servicios

- Detén solo los procesos de desarrollo iniciados para el clon con `Ctrl+C` en sus terminales de backend y frontend.
- Desde la carpeta del clon, ejecuta `supabase stop` para detener la instancia Supabase asociada a esa configuración. No uses `supabase stop --all`, `docker compose down`, ni elimines contenedores o volúmenes: así se evita intervenir en otras instancias.

## Resultado y límites

El informe con commit, instalación, salud, migraciones, flujo desde UI, filas persistidas, pruebas, build, incidencias y estado Git está en [E04-validacion-clon-limpio.md](evidence/E04-validacion-clon-limpio.md). La configuración Supabase y los `.env` usados eran locales al clon y no se incorporan al repositorio. Vector reinició durante la validación, pero Auth, PostgreSQL, API y el flujo funcional estuvieron disponibles. La validación fue sobre el commit base indicado; el cierre documental posterior no cambia código funcional y no se volvió a clonar este commit de documentación.
