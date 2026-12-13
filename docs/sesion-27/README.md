# Sesión 27 — Mantenibilidad en ventas e inventario

## Objetivo y adaptación

Esta entrega aplica cohesión y separación de reglas al código real de NOVA MARKET. La rama `origin/sesion-27` aportó reglas puras de precios e inventario y pequeñas extracciones de responsabilidades; esos cambios se adaptaron a `main` después de S25, S26, S29 y S30.

El RF-PRIO-01 de la guía describe un clasificador didáctico de incidencias. NOVA MARKET no gestiona incidencias ni tiene una regla real equivalente. Por ello, no se añadió ese clasificador al dominio de ventas/inventario ni se afirma cumplimiento literal. La matriz registra esta limitación y deja pendiente confirmar con el docente si exige entregar el ejercicio didáctico aislado como artefacto académico.

## Alcance implementado

- `backend/src/domain/sale-pricing.js`: desglose de IGV, sumatoria de pagos en céntimos, validación de pago como resultado, vuelto y formato de correlativo. No importa `AppError`; el servicio traduce la incidencia conservando HTTP 422, código y mensaje.
- `backend/src/domain/inventory-movement.js`: clasificación de dirección/tipo de movimiento, cálculo de stock y tipo de alerta. No contiene SQL ni conoce PostgreSQL. El servicio traduce la regla de stock insuficiente al `AppError` existente.
- `sales.service.js`: delega cálculos y extrae la deducción de inventario y la reserva de correlativo sin mover transacciones ni bloqueos.
- `inventory.service.js` y `stock-alert.service.js`: utilizan las reglas de dominio dentro del flujo existente.
- Pruebas unitarias de paridad, límites, errores, delegación observable y sustitución del puerto real `SaleRepository` con un fake.
- Prueba aislada PostgreSQL real de movimiento, alerta, auditoría y rollback.

No se modificaron contratos HTTP, autenticación, procesador de pagos, idempotencia, inventario de base de datos ni migraciones 001–005.

## Arquitectura

Ver [diagrama de componentes](diagrama_componentes.mmd). Los helpers de dominio dependen solo de datos y reglas; los servicios coordinan transacciones y traducen errores; las rutas siguen validando la entrada con Zod. El inventario continúa usando SQL desde su servicio, por lo que el diagrama no inventa un repositorio de inventario.

## Diseño y trazabilidad

- [Diagnóstico](DIAGNOSTICO.md)
- [Matriz antes/después](MATRIZ-ANTES-DESPUES.md)
- [ADR-027](ADR-027.md)
- [Matriz de trazabilidad](MATRIZ-TRAZABILIDAD.md)

## Pruebas y comandos

Ejecuta cada bloque desde la raíz del repositorio en PowerShell:

```powershell
$repoRoot = git rev-parse --show-toplevel
Set-Location (Join-Path $repoRoot 'backend')
corepack pnpm test
node --test tests/maintainability.s27.test.js
node --check src/domain/sale-pricing.js
node --check src/domain/inventory-movement.js
node --check src/services/sales.service.js
node --check src/services/inventory.service.js
node --check src/services/stock-alert.service.js
Set-Location (Join-Path $repoRoot 'frontend')
corepack pnpm test
corepack pnpm build
```

Para PostgreSQL real aislado, primero debe estar activo el servicio de pruebas descrito en [backend/tests/postgres/README.md](../../backend/tests/postgres/README.md). En un PowerShell desde la raíz, ejecuta el bloque independiente siguiente; no inicia ni detiene contenedores:

```powershell
$repoRoot = git rev-parse --show-toplevel
Set-Location (Join-Path $repoRoot 'backend')
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tests\postgres\test-s27.ps1
```

El harness comprueba explícitamente loopback `127.0.0.1`, puerto `55432`, base `nova_market_test` y usuario de pruebas. Sus fixtures S27 se eliminan al terminar. No ejecuta migraciones.

## Resultados

El [índice de evidencias](evidencias/INDICE.md) mapea cada evidencia solicitada. Los resultados reales, fecha, comandos, alcance y limitaciones están en [evidencia de validación](evidencias/RESULTADOS-VALIDACION.md). Las pruebas de navegador manual y la revisión por pares no se declaran completadas. La revisión humana continúa pendiente.

## Limitaciones

- RF-PRIO-01 no es una regla de producción de NOVA MARKET; el cumplimiento literal depende de la decisión del docente sobre un ejercicio separado.
- No se añadieron métricas numéricas de complejidad: el repositorio no tiene una herramienta configurada para medirlas y no se calcularon manualmente.
- La prueba PostgreSQL real cubre el movimiento de inventario y rollback; no es una prueba de carga/concurrencia de inventario.
- La interfaz POS no se sometió a un nuevo E2E de navegador para esta refactorización.
- No se registró una revisión por pares real.

## Revisión por pares

Pendiente. Un compañero debe registrar nombre, fecha, commit revisado, observaciones/evidencias, decisión y veredicto en el documento de revisión que corresponda. No hay aprobación humana simulada en esta entrega.
