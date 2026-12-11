# Sesión 26 - contrato del registro de venta

Aplicación acotada de Sesión 26 al caso de uso existente `POST /api/ventas`. La implementación sigue siendo Node.js/Express y PostgreSQL; no declara integraciones externas de pago ni emisión fiscal.

## Requisitos

- Node.js 20 o superior y Corepack/pnpm 10.34.3, según el README raíz.
- Dependencias restauradas desde los lockfiles de `backend` y `frontend` con `corepack pnpm install --frozen-lockfile`.
- Variables locales configuradas en `backend/.env`; el servidor valida `DATABASE_URL` o `DB_PASSWORD`, `JWT_SECRET` y límites de producto antes de escuchar.
- PostgreSQL con las migraciones aplicadas. `003_sale_idempotency.sql` añade el almacenamiento de claves.
- La suite backend usa Node Test Runner, Supertest y pg-mem; no necesita una base PostgreSQL local.

## Comandos reproducibles

Desde PowerShell, en la raíz:

```powershell
Set-Location backend
corepack pnpm install --frozen-lockfile
corepack pnpm test
Set-Location ..\frontend
corepack pnpm install --frozen-lockfile
corepack pnpm test
corepack pnpm build
```

La suite PostgreSQL dedicada requiere Docker Desktop y utiliza únicamente su base de pruebas aislada. Incluye la prueba concurrente de ventas descrita abajo:

```powershell
Set-Location backend\tests\postgres
.\start.ps1
.\test.ps1
.\stop.ps1
```

## Evidencia PostgreSQL real

Verificada el 2026-12-11 con `.\test.ps1` contra PostgreSQL 16 en `nova_market_test`, usuario `nova_market_test_user`, host cliente `127.0.0.1`, puerto `55432`. La suite confirmó las migraciones 001, 002 y 003. Dos solicitudes concurrentes Express/Supertest, con el mismo usuario, `Idempotency-Key` y cuerpo, respondieron `201`, con el mismo ID de venta; las consultas a PostgreSQL encontraron una fila `venta` y una fila `venta_idempotencia`. La misma clave con otro `cashRegisterId` respondió `409 IDEMPOTENCY_KEY_REUSED` y los conteos persistieron en uno. El harness verificó que los fixtures únicos quedaron eliminados (cero roles, usuarios, cajas y claves de prueba).

Esta ejecución verifica concurrencia real en el adaptador PostgreSQL y el camino HTTP, no solo el contrato simulado de pg-mem. No equivale a carga o estrés concurrente, ni extiende la garantía a edición, pagos, confirmación o emisión de comprobantes. La suite pg-mem continúa cubriendo validación, autorización, reintento secuencial, conflicto y forma pública del error; pg-mem por sí solo no valida bloqueo/concurrencia de PostgreSQL.

## Contenido

- [Contrato HTTP](CONTRATO-VENTA.md): precondiciones, DTO, errores y garantías.
- [Diagramas](DIAGRAMAS.md): dependencias y secuencias normal y fallida.
- [ADR-026](ADR-026-VENTA-IDEMPOTENCIA.md): alternativas y consecuencias.
- [Matriz de trazabilidad](TRAZABILIDAD.md): requisito a componente y evidencia.

El middleware público conserva el formato existente `{ success, data, message, code, details? }`. Los detalles SQL y las excepciones internas solo se escriben en logs del servidor, que deben permanecer protegidos. La exclusión de secretos se mantiene en el `.gitignore` raíz (`.env`, `.env.*`, excepto `.env.example`); los ejemplos contienen solo valores vacíos o no sensibles.
