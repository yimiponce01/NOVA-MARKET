import { ReportStrategy } from './report-strategy.contract.js';

export class InventoryReportStrategy extends ReportStrategy {
  constructor() { super('inventario'); }

  async generate(_filters, queryExecutor) {
    const result = await queryExecutor(`SELECT p.nombre AS product,c.nombre AS category,i.stock_actual AS stock,
      i.stock_minimo AS "minimumStock",p.precio_venta AS price,(i.stock_actual*p.precio_venta) AS value
      FROM inventario i JOIN producto p ON p.id_producto=i.id_producto JOIN categoria c ON c.id_categoria=p.id_categoria
      ORDER BY p.nombre,p.id_producto`);
    return result.rows;
  }
}
