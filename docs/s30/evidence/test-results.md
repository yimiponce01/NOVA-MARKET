# Resultados de pruebas automatizadas — registro previo

Estos son los resultados registrados en la validación anterior, no una ejecución nueva de este cierre documental.

| Paquete | Comando efectivo | Resultado registrado | Naturaleza |
|---|---|---|---|
| Backend | `node --test --test-concurrency=1` desde `backend` | 43 aprobadas, 0 fallidas | Supertest/`pg-mem`, reportes y producto; no PostgreSQL E2E |
| Frontend | `vitest run` desde `frontend` | 9 aprobadas, 0 fallidas | JSDOM/componentes; proveedor/API simulados según test |
| Build frontend | `vite build` desde `frontend` | Completado | Advertencia chunk mayor a 500 kB |

Scripts oficiales: `pnpm test` en ambos package.json y `pnpm build` frontend. Corepack falló por permisos de caché y luego acceso al registro; se ejecutaron binarios ya disponibles equivalentes a los scripts, sin instalar herramientas.

Los casos E2E reales están en `e2e-results.json`, `postgres-verification.json` y `08-negative-http-results.png`. Las pruebas simuladas no sustituyen esos artefactos ni al contrario. No se conserva aquí la salida completa individual de cada prueba; no se inventan nombres ni conteos desglosados.
