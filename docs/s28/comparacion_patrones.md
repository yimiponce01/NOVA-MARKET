# Comparación de alternativas

| Alternativa | Problema que resuelve / posible uso | Ventajas | Costos y límites | Decisión |
|---|---|---|---|---|
| Funciones y condicionales | Resolver selección de consulta según `type`, como en el código inicial. | Directa, pocos archivos, fácil de entender con muy pocos casos. | El servicio acumula ramas y algoritmos; cada caso nuevo modifica la función central. | Válida para el baseline; reemplazada al crecer a cuatro consultas diferentes. |
| Strategy | Encapsular algoritmos intercambiables bajo `generate(filters, queryExecutor)`. En NOVA MARKET, una estrategia por tipo de reporte. | Separa SQL y reglas por reporte; despacho por `Map`; pruebas aisladas con ejecutor falso; nuevas estrategias no requieren reescribir la cadena. | Más clases/archivos y una capa de indirección; el contrato es JavaScript convencional, no una interfaz estática; alta de un tipo requiere registrar el objeto. | Seleccionada y ya implementada para ventas, productos, inventario y caja. |
| Adapter | Traducir una interfaz a otra, por ejemplo integrar un proveedor externo de exportación cuyo API no coincida con un puerto interno. | Aísla incompatibilidades y facilita sustituir proveedores externos. | No hay incompatibilidad de proveedor en la generación actual: `queryExecutor` ya es una función compatible con `query`. Añadir un adaptador ahora sería artificial. | No necesario para este alcance; no implementado. |
| Factory Method | Delegar la creación de objetos a una operación/fábrica especializada, útil si construir estrategias requiere configuración, selección dinámica o dependencias complejas. | Desacopla creación cuando existen variaciones reales de construcción. | Las estrategias actuales no tienen dependencias de construcción; instancias simples se registran directamente en un `Map`. Una fábrica sumaría una abstracción sin resolver un problema presente. | No necesario; no implementado. |

## Strategy frente a funciones sencillas

Un `Map` de funciones (`type -> async (filters, executor) => rows`) habría sido una alternativa más compacta y probablemente suficiente para cuatro operaciones. Strategy se ajusta porque cada informe ya representa un algoritmo con responsabilidad propia, hay contrato común documentado y clases concretas que se prueban directamente. El costo es mayor número de archivos y ceremonia de clases. La elección da una estructura uniforme para estrategias futuras; no demuestra por sí misma mejor rendimiento ni es obligatoria para un catálogo pequeño. No se presenta como la única solución correcta.

## Adecuación

Las cuatro variantes generan filas diferentes, con filtros y SQL particulares, pero comparten la operación de generación. El servicio mantiene las tareas comunes: seleccionar estrategia, rechazar tipos desconocidos, registrar generación y formar respuesta. Esta división coincide con el problema que Strategy resuelve sin forzar Adapter ni Factory Method.
