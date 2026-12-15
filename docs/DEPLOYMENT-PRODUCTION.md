# Despliegue de NOVA MARKET

Este documento explica cómo se publica NOVA MARKET. Estado al 14 de diciembre de 2026.

| Parte | Plataforma | Estado |
|---|---|---|
| Frontend (React + Vite) | Vercel, proyecto `nova-market` del equipo `nova-market5` (plan Hobby, gratuito) | **Publicado** en https://nova-market-sigma.vercel.app |
| Backend (Node + Express) | Render, servicio `nova-market-api` (plan Free) | **Publicado** en https://nova-market-api-dnb9.onrender.com |
| Base de datos y autenticación | Supabase remoto | **Migrada**: 001–016 registradas con su hash |

El frontend llama al backend de Render, que usa la base y la autenticación de Supabase.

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
| `VITE_API_URL` | Sí (Production y Preview) | `https://nova-market-api-dnb9.onrender.com/api` |
| `VITE_FEATURE_REPORT_EXPORT` | No (opcional) | `true` para mostrar la exportación de reportes |

Sin `VITE_API_URL`, el código usa `http://localhost:4000/api`, que no funciona desde Internet. **Las variables `VITE_*` se fijan al compilar:** después de cambiar una hay que volver a desplegar (Deployments → Redeploy).

### Comprobación rápida
```powershell
curl.exe -s -o NUL -w "%{http_code}\n" https://nova-market-sigma.vercel.app/pos   # 200: la ruta SPA funciona
```

## 2. Backend en Render

| Ajuste | Valor |
|---|---|
| Tipo | Web Service, plan Free, rama `main` con despliegue automático |
| Root Directory | `backend` |
| Node | 24 |
| Build | `npx --yes pnpm@10.34.3 install --frozen-lockfile` |
| Start | `node src/server.js` |
| Health check | `/api/health` (200 con `database: connected`; `commit` indica la versión desplegada) |

Variables privadas, con los nombres de `backend/.env.supabase.example`:
- `NODE_ENV=production`;
- `DB_TARGET=supabase`;
- `DATABASE_URL`: el session pooler, puerto 5432;
- `DATABASE_SSL`, `DATABASE_SSL_CA_PATH` y `DB_POOL_MAX`;
- `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY`;
- `CORS_ORIGINS`: debe incluir `https://nova-market-sigma.vercel.app`; si no, el navegador recibe «Origen no permitido por CORS»;
- `PAYMENT_DRIVER=local-cash`;
- `SCRALL_API_KEY`: opcional; sin ella, la consulta a RENIEC queda desactivada;
- `FEATURE_REPORT_EXPORT`: opcional, `true` para permitir la exportación CSV (junto con `VITE_FEATURE_REPORT_EXPORT` en Vercel).

**El certificado de Supabase (`backend/certs/`) no está en Git.** En Render es un archivo secreto (`/etc/secrets/supabase-ca.crt`), indicado en `DATABASE_SSL_CA_PATH`.

## 3. Supabase remoto

Las migraciones 001–016 están aplicadas y registradas con su hash en `schema_migration`. Las nuevas se aplican con el runner oficial (`pnpm migrate`, con `DB_TARGET=supabase` y el pooler 5432), siempre después de un respaldo verificado de `public` y `auth`.

| Migración | Efecto |
|---|---|
| 014 | Solo ADMINISTRADOR y CAJERO; toda cuenta nueva es CAJERO y un correo con perfil no puede apropiarse de él |
| 015 | Un turno abierto por caja y otro por cajero; alta de CAJA-02 para trabajar con dos cajas a la vez |
| 016 | Tabla `ajuste_compras_demo`: cantidades ficticias que suman al contador anual del cliente y a sus hitos de fidelidad, nunca a ventas ni reportes. Se registran con `scripts/demo-purchase-adjustment.js`; se revierte con `database/rollback/016_demo_purchase_adjustments.sql` |

**Usuario `demo_cajero`:** con `NODE_ENV=production` el inicio de sesión pasa por Supabase Auth. Su contraseña se configura en la identidad de Supabase Auth, no en una variable del backend; `DEMO_USER_PASSWORD` solo la usan los seeds locales. La contraseña nunca va en archivos versionados ni en variables `VITE_*`.

## 4. API de reportes paginados

`GET /api/reportes/{ventas|productos|inventario|caja}?page=1&pageSize=5` (solo ADMINISTRADOR) devuelve la página pedida con `pagination` (`page`, `pageSize`, `total`, `totalPages`, `from`, `to`) y `totals` del conjunto filtrado completo. `pageSize` admite solo 5, 10 o 30. `from` y `to` (días de Lima) filtran ventas y caja. `historial=false` evita registrar en el historial los cambios de página. Sin `page` ni `pageSize` la respuesta es la completa, como antes.

## 5. Costes
Todo usa planes gratuitos: Vercel Hobby, Render Free y el plan gratuito de Supabase. No hay dominio propio. **El backend en Render Free se suspende tras un rato sin uso**, así que la primera petición después de una pausa tarda unos segundos.
