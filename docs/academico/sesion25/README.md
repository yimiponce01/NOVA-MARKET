# Sesión 25 — Configuración y puntos de variación

Esta entrega adapta los objetivos académicos de la Sesión 25 a NOVA MARKET (Node.js, Express, PostgreSQL y Supabase Auth). Describe el estado del código de `main` después de integrar S25; no implica un proveedor financiero externo.

## Implementado

- `backend/src/config/app-config.js` valida el ambiente (`development`, `test`, `production`), puertos y límites, valores booleanos, URL de PostgreSQL, URL/clave publicable de Supabase y orígenes CORS. Producción exige HTTPS para Supabase. El arranque valida estrictamente antes de abrir el servidor y registra un resumen que no contiene URL ni credenciales.
- `backend/src/config/env.js` adapta variables de entorno y conserva la interfaz de configuración utilizada por módulos existentes. `server.js` invoca `assertRuntimeEnv()`.
- Los límites de productos siguen centralizados en `backend/src/config/product-limits.js`.
- `FEATURE_REPORT_EXPORT` deshabilita por defecto la exportación CSV del backend; la ruta requiere `ADMINISTRADOR`. La opción UI tiene el flag público separado `VITE_FEATURE_REPORT_EXPORT`.
- CSV escapa comillas y separadores y neutraliza fórmulas precedidas por caracteres de control/espacio en la copia exportada. La operación reutiliza una sola generación de reporte y una sola inserción de historial.
- `IPaymentProcessor` es un puerto inyectado desde `composition.js`. El driver local-cash procesa únicamente efectivo; el driver disabled rechaza toda operación. Otros métodos se rechazan controladamente: no existe gateway externo ni aprobación simulada.
- La idempotencia continúa usando `Idempotency-Key` y la persistencia existente de `pago.idempotency_key`.

## Fuera de alcance

No se agregó JWT propio, `JWT_SECRET`, procesador mock/gateway, pasarela externa, ni integración SUNAT. `PAYMENT_DRIVER` admite `local-cash` y `disabled`; este último rechaza toda operación. El efectivo continúa siendo el medio local existente; no representa un cobro remoto. No se modificaron migraciones.

## Variables

Consulte `backend/.env.example` para el backend y `frontend/.env.example` para Vite. No copie secretos reales a Git. El flag CSV de backend debe habilitarse únicamente en instalaciones donde la función sea autorizada; el flag frontend solo controla visibilidad y no sustituye la autorización del backend.

## Pruebas reproducibles

Desde PowerShell, con dependencias instaladas:

```powershell
Set-Location backend
node --test tests/app-config.s25.test.js tests/payment-processor.s25.test.js tests/reports.test.js
node --test tests/integration.test.js
Set-Location ..\frontend
pnpm test -- src/test/reportExport.test.jsx
```

Los resultados de esta revisión deben registrarse en `evidencia_pruebas.csv` después de ejecutar los comandos. Las pruebas de integración del backend usan `pg-mem`; no son una prueba de integración contra PostgreSQL externo.

La integración PostgreSQL aislada del proyecto se ejecuta desde PowerShell con:

```powershell
Set-Location backend/tests/postgres
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\test.ps1
```

El harness verifica identidad de la base dedicada `nova_market_test` en `127.0.0.1:55432`, reportes e historial persistidos y catálogo. Sus fixtures se revierten o limpian de forma controlada. No prueba autenticación Supabase ni el endpoint HTTP de exportación CSV; este último se cubre con integración HTTP en `pg-mem`.

## Artefactos

- `ADR-025.md`: decisión y alternativas.
- `inventario_configuracion.csv`: variables realmente leídas por el código.
- `matriz_ambientes.csv`: diferencias verificables entre ambientes.
- `matriz_trazabilidad.csv`: requisito, implementación y prueba.
- `evidencia_pruebas.csv`: comandos y estados que se completan con resultados ejecutados.
- `diagrama.mmd`: composición actual.
