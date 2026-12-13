# E04 — Registro de instalación limpia y flujo funcional

**Fecha de validación:** 2026-12-12

**Repositorio:** `https://github.com/yimiponce01/NOVA-MARKET.git`

**Clon independiente:** `D:\VALIDACION-NOVA-MARKET`

**Commit validado:** `6c4f04666467a88cdc7f7be5757d263758c49c31` (`main`)

Este informe consolida los resultados observados durante la validación de E04. No se repitieron pruebas al preparar el cierre documental. No se utilizó Supabase alojado ni la base principal; no se modificó el repositorio original.

## Entorno e instalación

Versiones observadas: Node.js `v24.19.0`, npm `11.17.0`, Corepack `0.35.0`, pnpm `10.34.3` (fijado por `backend/package.json` y `frontend/package.json`), y Supabase CLI `3.6.0`. El backend requiere Node.js 20 o superior. Docker Desktop/Engine estuvo disponible; no se registró su versión exacta.

El clon se obtuvo en la rama `main` y su `HEAD` coincidió con el commit indicado. Se instalaron las dependencias de backend y frontend con `corepack.cmd pnpm install --frozen-lockfile`, usando los lockfiles de cada paquete. No se usaron dependencias del repositorio original.

Los `.env` de backend y frontend se prepararon localmente a partir de sus `.env.example`. Los valores de Supabase apuntaron a la instancia local del clon; las claves y contraseñas fueron locales/ficticias y no se incluyen aquí. Git ignoró ambos `.env`.

La CLI generó la configuración local mediante `supabase init`. Como los puertos predeterminados estaban ocupados por otra instancia que se dejó intacta, se usó un identificador local propio y puertos alternativos: shadow DB `16320`, API `16321`, PostgreSQL `16322`, Studio `16323`, Mailpit UI `16324`, SMTP `16325`, POP3 `16326`, Analytics `16327`, Vector `16328`, pooler `16329` y Edge Inspector `16330`. `supabase status` identificó los servicios del proyecto aislado.

## Migraciones y salud

Se comprobó que la conexión de migración apuntaba a `localhost:16322` y que `auth.users` estaba disponible antes de la migración 003. El migrador oficial ejecutó 001, 002, 003 y 004 en ese orden. Se verificaron cuatro registros de migración, 22 tablas, 25 claves foráneas, el vínculo de `usuario.auth_user_id` con `auth.users`, y las estructuras de idempotencia de pagos.

PostgreSQL y Auth local estuvieron saludables; `/auth/v1/health` respondió HTTP 200. La API backend respondió `/api/health` con HTTP 200 e indicó disponibilidad de la base de datos. Studio respondió en el puerto `16323`.

Vector figuró en estado `Restarting (0)`. No se reinició ni reparó: no impidió la disponibilidad de Auth, PostgreSQL, API o Studio, ni el flujo validado. No se detuvieron contenedores de otras instancias.

## Flujo desde la interfaz y persistencia

Backend y frontend se iniciaron con `corepack.cmd pnpm dev` desde sus respectivos paquetes. El backend del clon usó el puerto `4100`; Vite detectó ocupado `5173` y sirvió el frontend en `5174`. Así no se interrumpieron procesos del proyecto original.

Desde la interfaz local se registró y autenticó el perfil ficticio de CAJERO. `GET /api/auth/me` respondió HTTP 200 y devolvió rol `CAJERO`, estado `ACTIVO` y el vínculo a la identidad Auth verificada. Se cerró sesión y se comprobó también el login desde la pantalla.

En POS se consultó el catálogo, se añadió `DEMO-AGUA-01`, se cobró S/ 2.50 en efectivo y se emitió la boleta local `B001-00000001`. La lectura directa de PostgreSQL confirmó:

- Venta `2`, estado `PAGADA`, total S/ 2.50.
- Un detalle de venta y un pago aprobado por S/ 2.50.
- Un comprobante tipo `BOLETA`, número `B001-00000001`.
- Inventario restante de 14 unidades.
- El perfil asociado conservó el rol CAJERO y el UUID correspondió a la identidad de `auth.users`.

La UI confirmó la emisión. El pago no pasó por proveedor financiero y el comprobante no se envió a SUNAT.

## Pruebas y build

| Verificación | Comando/acción | Resultado observado |
|---|---|---|
| Suite backend | `corepack.cmd pnpm test` en `backend` | 43 aprobadas, 0 fallidas, 0 omitidas |
| Smoke API/PostgreSQL | En PowerShell: `$env:API_URL = 'http://localhost:4100/api'`; `corepack.cmd pnpm test:smoke` en `backend` | Aprobado; API y PostgreSQL disponibles |
| Suite frontend | `corepack.cmd pnpm test` en `frontend` | 9 aprobadas en 2 archivos |
| Build frontend | `corepack.cmd pnpm build` en `frontend` | Completado; 1657 módulos transformados |
| Flujo POS/Auth | Recorrido desde interfaz local | Registro, login, consulta, venta, pago y comprobante completados |
| Persistencia | Consulta de solo lectura a PostgreSQL local | Venta, pago, comprobante, perfil y stock verificados |

Las suites unitarias/integración automatizadas no son el recorrido E2E: backend usa `pg-mem`/Supertest y frontend Vitest/JSDOM. El smoke test verificó la conexión real API→PostgreSQL; la venta se verificó por separado desde la UI y mediante lectura directa de PostgreSQL.

El build mostró una advertencia porque el chunk principal supera 500 kB minificado; el comando terminó correctamente. Las primeras ejecuciones de Vitest y build no pudieron crear temporales de Vite (`EPERM`); tras permitir escritura temporal limitada al clon, ambos comandos pasaron. No se cambió código ni configuración funcional para resolverlo.

## Estado Git y alcance

Al terminar la validación, `HEAD` seguía en el commit base indicado y no había modificaciones rastreadas. Solo aparecían sin rastrear `supabase/.gitignore`, `supabase/README.md` y `supabase/config.jsonc`, generados localmente por `supabase init`; los `.env` estaban ignorados. Esos archivos no se copiaron aquí: el identificador y los puertos eran propios de la instancia aislada, y la CLI genera la configuración completa necesaria en un clon nuevo.

La evidencia verifica E04 para el commit base. El commit posterior que contiene únicamente el cierre documental no se volvió a clonar; no hubo cambios funcionales ni migraciones en el repositorio original al preparar este informe. Las instrucciones para reproducir la instalación están en [E04-INSTALACION.md](../E04-INSTALACION.md) y [README](../../../README.md).
