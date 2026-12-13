# Sesión 26 — Contratos, errores e idempotencia de ventas

## Adaptación académica

El caso docente de una mesa de incidencias se adapta al dominio autorizado de NOVA MARKET: el registro de una venta. No se implementa ni se afirma que exista un módulo de incidencias. Las ideas evaluadas son contratos explícitos, idempotencia persistente, puertos/adaptadores, errores seguros y configuración validada.

## Alcance implementado

- `POST /api/ventas` inicia o recupera el borrador activo del cajero y caja autenticados.
- `Idempotency-Key` es obligatorio y debe ser un UUID.
- La clave se vincula a `usuario.id_usuario`, a una huella SHA-256 del contenido normalizado (`cashRegisterId`) y a la venta resultante.
- La primera solicitud devuelve HTTP 201; el replay idéntico devuelve HTTP 200 y el mismo DTO; reutilizar clave con otro contenido devuelve HTTP 409 `IDEMPOTENCY_KEY_REUSED`.
- La transacción bloquea el turno abierto antes de crear/reutilizar un borrador. Esto serializa la operación con el cierre de caja.
- La migración 005 respalda la garantía mediante clave primaria compuesta, claves foráneas e índice. La tabla tiene RLS habilitado y no otorga acceso a roles de la API Supabase; el backend debe conectarse con el rol propietario de la tabla.
- La creación pendiente se conserva en `localStorage` bajo una clave específica del `id_usuario` autenticado hasta recibir una respuesta definitiva. Después de recargar, el POS repite el mismo cuerpo y clave; otra cuenta del mismo navegador no retoma esa solicitud. Las claves de creación y de pago son independientes.
- El DTO de `GET /api/ventas/:id` conserva pagos y comprobante para recuperar el POS.

## Arquitectura actual

La ruta Express autentica con Supabase Auth y autoriza CAJERO. `composition.js` crea `SaleRepository` e inyecta el puerto en `sale-creation.service.js`. El servicio calcula huella y valida la clave; el adaptador PostgreSQL opera la transacción y audita la venta nueva. El DTO final se obtiene mediante `sales.service.getSale`, evitando duplicar la construcción de la respuesta.

Los detalles de persistencia y contratos están en [CONTRATO-VENTA.md](CONTRATO-VENTA.md). Las decisiones están en [ADR-026-VENTA-IDEMPOTENCIA.md](ADR-026-VENTA-IDEMPOTENCIA.md). Las responsabilidades y diagramas separados están explicados en [DIAGRAMAS.md](DIAGRAMAS.md), [componentes_s26.mmd](componentes_s26.mmd) y [secuencias_s26.mmd](secuencias_s26.mmd). La relación requisito-código-prueba-evidencia está en [TRAZABILIDAD.md](TRAZABILIDAD.md).

## Migraciones e instalación

En un Supabase local nuevo, el migrador oficial aplica en orden lexicográfico `001_initial_schema.sql`, `002_support_functions.sql`, `003_supabase_auth.sql`, `004_sales_payment_idempotency.sql` y `005_sale_creation_idempotency.sql`. La migración 003 requiere Supabase Auth (`auth.users`). No renumere migraciones ni ejecute el migrador contra una base compartida cuyo esquema e historial no hayan sido conciliados.

Desde PowerShell:

```powershell
Set-Location .\backend
corepack.cmd pnpm migrate
corepack.cmd pnpm test
Set-Location .\tests\postgres
.\start.ps1
.\check.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\test.ps1
```

`pnpm migrate` aplica todos los SQL pendientes; no permite seleccionar solo 005. La validación PostgreSQL utiliza una base separada y no ejecuta 003 porque el PostgreSQL de pruebas no contiene `auth.users`. Los scripts PostgreSQL verifican host `127.0.0.1`, puerto 55432, base `nova_market_test` y usuario de pruebas antes de conectar.

Para frontend, desde `frontend`, ejecute `corepack.cmd pnpm test` y `corepack.cmd pnpm build`. Para la ejecución funcional con autenticación, prepare Supabase local siguiendo [la guía raíz](../../README.md) y configure backend/frontend a esa misma instancia.

## Evidencia y límites

Los resultados de esta integración se registran en [evidencias/RESULTADOS-VALIDACION.md](evidencias/RESULTADOS-VALIDACION.md). Las pruebas automatizadas PostgreSQL, las pruebas frontend de recuperación y la suite backend no equivalen a una nueva prueba E2E con navegador real. El test de concurrencia controla el bloqueo de fila en PostgreSQL; no afirma una medición de carga.

## Autoevaluación preliminar

| Criterio | Puntaje | Sustento y límite |
|---|---:|---|
| Pertinencia técnica | 7/7 | Contratos, persistencia, concurrencia y errores se aplican a ventas según la adaptación autorizada. |
| Completitud y coherencia | 5/6 | Flujo API/DB y recuperación POS implementados; la recarga se simuló con remount en jsdom, no en navegador E2E real. |
| Trazabilidad y evidencia | 3/4 | Matriz y salidas reales de pruebas enlazadas; no se fabricaron capturas de ejecución. |
| Reproducibilidad y revisión | 2/3 | Suites y harness aislado ejecutables; revisión humana por pares pendiente. |
| **Total preliminar** | **17/20** | No es calificación del profesor ni aprobación de revisión humana. |

La revisión por pares sigue pendiente de un compañero real. No hay aprobación humana registrada en esta documentación.
