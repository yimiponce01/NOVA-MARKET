# Despliegue de NOVA MARKET

Este documento explica cómo se publica NOVA MARKET y qué falta para que funcione completo desde Internet. Estado al 14 de diciembre de 2026.

| Parte | Plataforma | Estado |
|---|---|---|
| Frontend (React + Vite) | Vercel, proyecto `nova-market` del equipo `nova-market5` (plan Hobby, gratuito) | **Publicado** en https://nova-market-sigma.vercel.app |
| Backend (Node + Express) | Render (previsto) | **Sin desplegar** |
| Base de datos y autenticación | Supabase remoto | **Incompleta**: faltan las migraciones 005–013 (ver más abajo) |

Hoy solo carga la pantalla de acceso. Iniciar sesión y usar el sistema necesita el backend desplegado y Supabase remoto migrado.

## 1. Frontend en Vercel

### Configuración del proyecto
| Ajuste | Valor |
|---|---|
| Repositorio | `yimiponce01/NOVA-MARKET` (GitHub) |
| Rama de producción | `main`. Cada push a `main` publica una versión nueva; las demás ramas generan vistas previas |
| Root Directory | `frontend` |
| Framework | Vite |
| Node | 24.x |
| Gestor de paquetes | pnpm 10, detectado por `packageManager` y `pnpm-lock.yaml` |
| Install Command | `pnpm install --frozen-lockfile` |
| Build Command | `pnpm build` |
| Output Directory | `dist` |
| Rutas | `frontend/vercel.json` envía cualquier ruta a `index.html`, porque la app usa `BrowserRouter`. Los archivos estáticos (`/assets`, `/audio`) se sirven antes que esa reescritura |

### Variables de entorno
Se configuran en Vercel → Project → Settings → Environment Variables. Al ser `VITE_*`, **quedan dentro del JavaScript público**: nunca pongas ahí secretos.

| Variable | Configurada | Valor esperado |
|---|---|---|
| `VITE_SUPABASE_URL` | Sí (Production y Preview) | URL `https://<ref>.supabase.co` del proyecto Supabase |
| `VITE_SUPABASE_ANON_KEY` | Sí (Production y Preview) | Clave **publicable** (`sb_publishable_…`). Nunca `sb_secret_…` ni la service role |
| `VITE_API_URL` | **No** | URL pública del backend terminada en `/api`, por ejemplo `https://<servicio>.onrender.com/api` |
| `VITE_FEATURE_REPORT_EXPORT` | No (opcional) | `true` para mostrar la exportación de reportes |

Sin `VITE_API_URL`, el código usa `http://localhost:4000/api`, que no funciona desde Internet. **Las variables `VITE_*` se fijan al compilar:** después de cambiar una hay que volver a desplegar (Deployments → Redeploy).

### Comprobación rápida
```powershell
curl.exe -s -o NUL -w "%{http_code}\n" https://nova-market-sigma.vercel.app/pos   # 200: la ruta SPA funciona
```

## 2. Backend en Render (pendiente)

**Requisito previo:** Supabase remoto migrado (sección 3). El backend actual necesita la migración 013 y falla sin ella.

| Ajuste | Valor |
|---|---|
| Tipo | Web Service, plan Free |
| Root Directory | `backend` |
| Build | `corepack enable && pnpm install --frozen-lockfile` |
| Start | `pnpm start` |
| Health check | `/api/health` |

Variables privadas, con los nombres de `backend/.env.supabase.example`:
- `NODE_ENV=production`;
- `DB_TARGET=supabase`;
- `DATABASE_URL`: el session pooler, puerto 5432;
- `DATABASE_SSL`, `DATABASE_SSL_CA_PATH` y `DB_POOL_MAX`;
- `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY`;
- `CORS_ORIGINS`: debe incluir `https://nova-market-sigma.vercel.app`; si no, el navegador recibe «Origen no permitido por CORS»;
- `PAYMENT_DRIVER=local-cash`;
- `SCRALL_API_KEY`: opcional; sin ella, la consulta a RENIEC queda desactivada.

**El certificado de Supabase (`backend/certs/`) no está en Git.** Hay que hacerlo llegar a Render como archivo secreto (Secret File), indicando su ruta en `DATABASE_SSL_CA_PATH`.

Después del despliegue:
1. Poner en Vercel `VITE_API_URL=https://<servicio>.onrender.com/api` y volver a desplegar el frontend.
2. Comprobar que `GET /api/health` devuelve 200 con `database: connected`.

## 3. Supabase remoto (pendiente)

Estado verificado en solo lectura:
- tiene registradas las migraciones 001–004;
- los objetos de la 005, 006 y 007 existen, pero **no están registrados**;
- **faltan 008–013**.

`pnpm migrate` fallaría en la 005, sin aplicar cambios. Antes hay que conciliar ese registro. El plan, con respaldo previo y validaciones, está fuera del repositorio, en `D:\NOVA-MARKET-respaldos\2026-12-14-planes\PLAN-SUPABASE-REMOTO-005-013.md`. Requiere autorización expresa.

**Usuario `demo_cajero`:** con `NODE_ENV=production` el inicio de sesión pasa por Supabase Auth. Su contraseña se configura en la identidad de Supabase Auth, no en una variable del backend; `DEMO_USER_PASSWORD` solo la usan los seeds locales. La contraseña nunca va en archivos versionados ni en variables `VITE_*`.

## 4. Costes
Todo usa planes gratuitos: Vercel Hobby, Render Free y el plan gratuito de Supabase. No hay dominio propio. **El backend en Render Free se suspende tras un rato sin uso**, así que la primera petición después de una pausa tarda unos segundos.
