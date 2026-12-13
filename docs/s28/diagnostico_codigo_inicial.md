# Diagnóstico del código inicial

## Referencia histórica

La línea base se toma exclusivamente de `git show 1417ade:backend/src/services/admin.service.js`, antes del refactor Strategy. En ese snapshot, la firma era `report(type, filters, userId)` y la implementación tenía ramas `if (type === 'ventas')`, `else if` para `productos`, `inventario` y `caja`, y un `else` que lanzaba `AppError` con `REPORT_NOT_FOUND`.

## Responsabilidades concentradas

La misma función decidía el tipo, preparaba parámetros y predicados de filtros, ejecutaba cada SQL a través de `query`, guardaba filas y, al final, insertaba en `reporte` el historial. Luego devolvía `{ type, generatedAt, rows }`. Las consultas eran distintas en dominio y joins: ventas agregaba transacciones/unidades por día; productos totalizaba cantidades e importes por producto; inventario relacionaba stock, producto y categoría; caja relacionaba cierres, pagos y métodos de pago.

La consulta no tenía una abstracción propia ni un ejecutor inyectado en esa firma. El SQL residía en la función administrativa junto con el flujo de coordinación. La persistencia del historial era una responsabilidad transversal que sí convenía mantener fuera de cada consulta.

## Problemas identificados

- Añadir un reporte obligaba a editar una función central extensa y su cadena condicional.
- La selección, construcción SQL y coordinación del historial tenían motivos de cambio diferentes.
- Las consultas de tipos diferentes quedaban acopladas por ubicación, elevando el riesgo de cambios accidentales.
- La lógica de consulta era más difícil de probar de forma aislada sin sustituir la dependencia global.

## Cambio necesario y comportamiento a conservar

Se requería separar cada algoritmo de generación y ofrecer un despacho por tipo extensible. Se debía conservar el endpoint `GET /api/reportes/:tipo`, los nombres de tipos, los SQL y sus filtros, el error 404 `REPORT_NOT_FOUND`, el INSERT de historial solo después de generar filas correctamente y el contrato `{ type, generatedAt, rows }`. La implementación actual mantiene esos elementos y agrega `queryExecutor = query` como dependencia funcional opcional.
