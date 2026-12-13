# Matriz de mantenibilidad antes/después S27

Comparación cualitativa por responsabilidades y pruebas. No se dispone de medición automatizada de complejidad o duplicación; no se atribuyen porcentajes ni mejoras numéricas.

| Aspecto | Antes (main base `3c14531`) | Después | Evidencia verificable |
|---|---|---|---|
| Cohesión | `getSale` calculaba desglose y saldo junto con las consultas; `createMovement` calculaba dirección y stock durante el bloque SQL. | `sale-pricing.js` contiene cálculos de precio/pago; `inventory-movement.js` contiene clasificación y reglas de stock. Los servicios retienen coordinación de persistencia. | `sales.service.js`, `inventory.service.js`, `stock-alert.service.js`; pruebas `maintainability.s27.test.js`. |
| Complejidad | Reglas aritméticas y de clasificación estaban inline en métodos de aplicación. | Reglas nombradas y probables de probar separadamente; `confirmSale` delega deducción y `issueReceipt` delega asignación de correlativo. No se midió complejidad ciclomática. | Diff desde el commit base; suite backend y prueba PostgreSQL focal. |
| Nombres | Expresiones dentro del flujo de métodos describían el cálculo mediante operaciones, no mediante una operación de dominio nombrada. | Nombres explícitos: `calculatePaidAndPending`, `getCashPaymentValidationError`, `classifyMovement`, `classifyStockAlert`. | Archivos de dominio y consumidores. |
| Acoplamiento | Cálculo de monto y reglas de inventario requerían recorrer servicios que además gestionan SQL. | Helpers no dependen de DB ni HTTP; servicio traduce `InventoryRuleError` a `AppError`. La sustitución de `SaleRepository` se comprueba mediante fake en el contrato real de creación S26. | Pruebas de helpers, prueba `getSale`, prueba de sustitución de `createSaleCreationService`. |

## Límites de la comparación

- El cálculo de IGV mantiene la fórmula y redondeo observable previos.
- Los importes pagados y vuelto se normalizan a céntimos para evitar deriva binaria; la base usa importes de dos decimales.
- El helper de inventario no sustituye Zod, `FOR UPDATE`, transacción, persistencia ni auditoría.
- No se comparan líneas como indicador de mantenibilidad y no se simula una cifra de cobertura.
