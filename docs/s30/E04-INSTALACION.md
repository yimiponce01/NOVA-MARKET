# E04 — Instalacion reproducible

**Estado:** DOCUMENTACION ACTUALIZADA; instalacion desde clon limpio PENDIENTE DE VALIDACION. No declarar E04 aprobado hasta completar la ejecucion descrita.

## Version que se debe validar

Seguir [Clonar la version que se validara](../../README.md#clonar-la-version-que-se-validara) desde PowerShell. Registrar `git rev-parse HEAD`. El commit elegido debe incluir el archivo `backend/database/migrations/004_sales_payment_idempotency.sql`; en el estado de trabajo auditado ese archivo existe pero aun esta sin rastrear, asi que un clon del ultimo commit no lo tendra.

## Procedimiento documentado

1. Instalar dependencias en `backend` y `frontend` con `corepack pnpm install --frozen-lockfile`.
2. Copiar `.env.example` raiz y los ejemplos de ambos paquetes a `.env`, y configurar URL/clave Auth del mismo Supabase local. No se versionan valores reales.
3. Instalar Docker Desktop, Supabase CLI y ejecutar `supabase init` una vez en esa copia, porque el repositorio no incluye `supabase/config.toml`. La CLI genera su configuracion completa predeterminada; no se crea un TOML manual o incompleto.
4. Ejecutar `supabase start` y `supabase status`; tomar de esa instancia URL de API, clave publicable, URL PostgreSQL y URL del correo local.
5. En una base Supabase local nueva y aislada, ejecutar `corepack pnpm migrate` desde `backend`. El ejecutor aplica en orden 001, 002, 003 y 004, mas cualquier otro SQL pendiente. No admite seleccionar un archivo.
6. Para datos de demostracion del POS, configurar contrasenas temporales propias en `backend/.env` y ejecutar `corepack pnpm seed` y `corepack pnpm seed:demo`, exclusivamente contra esa base aislada. Registrar la cuenta Auth con el correo del perfil CAJERO y confirmar el correo local para que el trigger la vincule.
7. Iniciar `corepack pnpm dev` en `backend` y `frontend`, en terminales separadas. Verificar `/api/health`, abrir `http://localhost:5173`, iniciar sesion y completar el POS.
8. Ejecutar `corepack pnpm test` en ambos paquetes y `corepack pnpm build` desde `frontend`.

Los comandos PowerShell completos, las variables y las limitaciones estan en el [README raiz](../../README.md). Los seeds escriben datos y no deben ejecutarse en bases compartidas ni de produccion.

## Puertos PostgreSQL

Compose publica `DB_PORT` del host hacia el puerto interno fijo `5432`. El backend corre en Windows y usa `DB_HOST=localhost` y el puerto publicado. Los ejemplos ahora muestran `5432` en la raiz y backend; si el host usa `5433`, ambos deben mostrar `5433`, aunque el puerto interno del contenedor sigue siendo `5432`. `DATABASE_URL` prevalece sobre `DB_*`; en Supabase local se usa la URL DB indicada por `supabase status`.

El valor de `DB_PASSWORD` en los ejemplos es ficticio y debe reemplazarse. Compose requiere un valor no vacio; para usar PostgreSQL Compose, el valor debe coincidir entre `.env` raiz y `backend/.env`.

## Estado de reproducibilidad y limitaciones

La evidencia E2E anterior se obtuvo desde el proyecto original con Supabase local, no desde un clon limpio. No existe registro de instalacion desde cero ni prueba de que el README por si solo haya bastado. Corepack tuvo problemas de permisos en la ejecucion anterior. `supabase/config.toml` no esta mantenido por el repositorio: cada clon genera la configuracion local predeterminada con `supabase init`; una personalizacion deberia revisarse y versionarse por separado.

La migracion 004 existe en la ruta correcta y el servicio/tests actuales consultan `pago.idempotency_key`; es necesaria para el flujo de reintentos. Debe incorporarse al commit que se clone. No se ejecuto ninguna migracion al preparar esta documentacion.
