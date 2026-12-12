# Ficha de revisión por pares — Sesión 30

**Estado: PENDIENTE DE REVISIÓN HUMANA.** Esta ficha prepara una revisión real; no acredita que un compañero haya revisado o aprobado el proyecto.

## Datos de la revisión

| Campo | Completar durante la revisión real |
|---|---|
| Equipo autor | Pendiente de identificación por el equipo |
| Nombre real del revisor | Pendiente del compañero revisor |
| Equipo revisor | Pendiente de identificación por el compañero |
| Fecha real de revisión | Pendiente; registrar el día de la revisión |
| Commit efectivamente revisado | Versión disponible: `e339b830e4b31d0257ecefa49acb32e49e920624` (`main`). El revisor debe confirmar `git rev-parse HEAD` al iniciar y anotar el hash observado. |
| Resultado/veredicto | Pendiente del compañero revisor |

## Preparación y alcance

La revisión debe hacerse sobre una copia del repositorio y datos locales de prueba. No usar Supabase alojado ni la base principal. No incluir `.env`, contraseñas, tokens, claves ni datos personales en capturas o notas. Antes de ejecutar una acción que escriba datos, confirmar que la conexión apunte a una instancia aislada.

La guía oficial de la Sesión 30 no está incluida en el repositorio inspeccionado. Esta ficha usa los entregables y artefactos E01–E05 y los aspectos de E06 definidos para el proyecto; si el docente entregó una rúbrica aparte, el equipo revisor debe contrastarla e indicar el documento consultado.

## Lista concreta para el compañero

Marcar cada punto solo después de revisarlo. Adjuntar una referencia verificable (archivo, endpoint, captura o consulta) y registrar una observación únicamente si se comprobó.

| Área | Qué revisar | Referencias disponibles |
|---|---|---|
| Instalación y configuración | Seguir la guía E04 en una copia local; comprobar requisitos, `.env.example`, Supabase local, migraciones, comandos y procedimiento de detención. No copiar `.env` de otra máquina. | [E04](E04-INSTALACION.md), [informe del clon limpio](evidence/E04-validacion-clon-limpio.md), [README](../../README.md) |
| Interfaz POS | Comprobar acceso con perfil CAJERO, consulta/búsqueda de productos, detalle, cálculo mostrado, pago y confirmación de boleta en entorno aislado. | [E01](E01-APLICACION.md), capturas `evidence/01`–`06`, informe E04 |
| Frontend → backend → PostgreSQL | Contrastar solicitud/respuesta del navegador con ruta/controlador/servicio y confirmar que el resultado visible corresponde a datos persistidos. | [E02](E02-CONTRATO.md), `evidence/e2e-results.json`, `evidence/postgres-verification.*`, informe E04 |
| Contratos y errores | Revisar métodos, URL, cuerpos, respuestas/códigos; contrastar al menos un caso inválido y autorización/idempotencia con el contrato y evidencia. Ejecutar solo contra la instancia aislada. | [E02](E02-CONTRATO.md), `evidence/08-negative-http-results.png`, `evidence/negative-verification.html` |
| Persistencia | Verificar venta, detalle, pago, comprobante e inventario mediante consulta de solo lectura; separar la venta principal de fixtures y borradores previos descritos en las evidencias. | `evidence/postgres-verification.sql`, `evidence/postgres-verification.json`, informe E04 |
| Pruebas | Revisar alcance y resultados; distinguir suites automatizadas con `pg-mem`/JSDOM del smoke test y recorrido de interfaz contra servicios locales. No presentar una como otra. | [E03](E03-PRUEBAS.md), `evidence/test-results.md`, informe E04 |
| Documentación y arquitectura | Contrastar responsabilidades y nombres reales entre UI, contratos, servicios, persistencia, ADR-030 y matriz. Confirmar que las limitaciones de pago/SUNAT y E06 se expresen correctamente. | [E01](E01-APLICACION.md), [E02](E02-CONTRATO.md), [matriz](MATRIZ-TRAZABILIDAD.md), [ADR-030](ADR-030.md), [estado de sesión](README.md) |

## Registro de observaciones y decisiones

Una fila por hallazgo comprobado. Si no hay observación en un área, el revisor debe escribir “Sin observaciones” y citar qué revisó; no dejarlo implícito.

| # | Área | Hallazgo u observación comprobada | Evidencia exacta | Decisión del equipo | Corrección realizada o justificación si no corresponde | Commit/artefacto de corrección | Estado |
|---|---|---|---|---|---|---|---|
| 1 | Pendiente de completar por el revisor | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente |
| 2 | Pendiente de completar por el revisor | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente |
| 3 | Pendiente de completar por el revisor | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente |

## Veredicto del compañero revisor

- [ ] Favorable
- [ ] Favorable con observaciones
- [ ] Requiere cambios

**Resumen y condiciones del veredicto:** Pendiente del compañero revisor.

**Nombre y firma/identificación real del revisor:** Pendiente de la revisión real.

**Fecha del veredicto:** Pendiente de la revisión real.

**Resultado final:** Pendiente; no declarar E06 completado hasta resolver o justificar cada observación y registrar la decisión real del revisor.
