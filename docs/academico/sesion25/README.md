# Sesión 25 - Configuración, variabilidad y separación de ambientes (NOVA-MARKET)

Caso aplicado: **NOVA-MARKET** (sistema de gestión de minimarket). Se adapta la técnica de la sesión al proyecto real (Node.js/Express/PostgreSQL), manteniendo trazabilidad y evidencia verificable.

## Objetivo aplicado

Separar configuración, secretos, datos de negocio y puntos de variación; validar parámetros al inicio; definir perfiles DEV/TEST/PROD; y desacoplar el caso de uso de ventas del proveedor de pago mediante contrato + factory.

## Entregables

- `inventario_configuracion.csv`: clasificación de claves, tipos, rangos, fuente y riesgo.
- `matriz_ambientes.csv`: perfil DEV/TEST/PROD.
- `matriz_trazabilidad.csv`: relación requisito-decisión-artefacto-prueba.
- `evidencia_pruebas.csv`: pruebas ejecutadas/esperadas.
- `ADR-025.md`: decisión técnica.
- `diagrama.mmd`: flujo de configuración y variabilidad.

## Integración en código (repositorio)

- Contrato de configuración y validación: `backend/src/config/app-config.js`
- Carga de entorno y fail-fast: `backend/src/config/env.js`, `backend/src/server.js`
- Punto de variación de pagos (contrato): `backend/src/interfaces/IPaymentProcessor.js`
- Selector/factory: `backend/src/services/payments/payment-processor.factory.js`
- Composición/inyección: `backend/src/composition.js`
- Uso en caso de uso: `backend/src/services/sales.service.js` (`addPayment`)
- Variables documentadas: `backend/.env.example`, `.env.example`

## Cómo reproducir la evidencia

```powershell
cd backend
node --test tests/domain-maintainability.test.js
```

Resultado esperado/observado: pruebas de configuración S25 y dominio S27 en verde.

## Nota de seguridad

No se incluyen secretos reales, tokens, contraseñas ni datos personales. Los valores de prueba son ficticios. Los archivos `.env` locales no deben versionarse.
