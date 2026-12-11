# Índice de evidencias — Sesión 28

Las capturas indicadas son pendientes de toma manual. No se incluyen imágenes ilustrativas ni se afirma que se hayan capturado.

| N.º | Evidencia y estado | Captura: qué mostrar | Archivo/herramienta | Parte visible | Pie sugerido |
|---|---|---|---|---|---|
| 1 | Diagnóstico del código inicial — pendiente | Método `report` histórico con ramas y SQL | Terminal, `git show 1417ade:backend/src/services/admin.service.js` | Firma, condicionales y manejo desconocido/historial | “Generación de reportes en la línea base anterior a Strategy (`1417ade`).” |
| 2 | Diagrama UML — pendiente | Diagrama Mermaid renderizado | Editor o visor Mermaid con `diagrama_strategy_nova_market.mmd` | Servicio, contrato y cuatro clases concretas | “Diagrama de clases del diseño Strategy de reportes.” |
| 3 | Comparación/decisión — pendiente | Tabla de alternativas y decisión ADR | Editor Markdown | Alternativas, ventajas y motivo de selección | “Alternativas consideradas y decisión documentada en ADR-028.” |
| 4 | Cuatro estrategias — pendiente | Clases y `generate` de cada reporte | Editor de código | Cuatro archivos bajo `backend/src/services/reports/` | “Estrategias concretas que encapsulan las consultas de reporte.” |
| 5 | Integración del servicio — pendiente | `Map`, método `report` e INSERT de historial | Editor de código | Registro, firma, guardado y respuesta | “Despacho por Map e historial común en el servicio administrativo.” |
| 6 | Tests unitarios e integración — pendiente | Salida de ejecución reciente | Terminal, `node --test tests/reports.test.js` y `npm test` desde backend | Comando, resumen final y exit code | “Ejecución local de tests; indicar fecha y conteo tal como aparezca.” |
| 7 | PostgreSQL real — pendiente | Salida real de `./test.ps1` | Terminal PowerShell desde `backend/tests/postgres` | Identidad de base aislada, PASS y rollback check | “Validación contra PostgreSQL 16 aislado con fixtures revertidos.” |
| 8 | Resultados/build — pendiente | Salida real de pruebas frontend y build | Terminal en frontend | Comandos, resumen y exit code | “Resultados de frontend/build obtenidos en la fecha de ejecución.” |
| 9 | Revisión por pares — no realizada/documentada | Ficha completada y observaciones/respuestas | `revision_por_pares.md` | Nombre, fecha, hallazgos y estado | “Revisión por pares registrada por el revisor indicado.” Solo usar tras realizarla. |

Las evidencias 6–8 deben mostrar salidas generadas realmente. No reutilizar capturas antiguas sin indicar su fecha y versión. La evidencia 9 permanece pendiente mientras no exista una revisión real.
