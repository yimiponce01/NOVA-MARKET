import { ReportStrategy } from './report-strategy.contract.js';

export class ProductsReportStrategy extends ReportStrategy {
  constructor() { super('productos'); }

  async generate(_filters, queryExecutor) {
    const result = await queryExecutor(`SELECT p.id_producto AS id,p.nombre AS product,
      COALESCE(SUM(CASE WHEN v.estado='PAGADA' THEN d.cantidad ELSE 0 END),0)::int AS units,
      COALESCE(SUM(CASE WHEN v.estado='PAGADA' THEN d.subtotal ELSE 0 END),0) AS total
      FROM producto p LEFT JOIN detalle_venta d ON d.id_producto=p.id_producto
      LEFT JOIN venta v ON v.id_venta=d.id_venta AND v.estado='PAGADA'
      GROUP BY p.id_producto ORDER BY units DESC,p.id_producto`);
    return result.rows;
  }
}
