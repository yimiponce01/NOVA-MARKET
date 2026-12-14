import { ReportStrategy } from './report-strategy.contract.js';
import { businessDateSql, pushBusinessRange } from '../../utils/business-time.js';

export class SalesReportStrategy extends ReportStrategy {
  constructor() { super('ventas'); }

  async generate(filters, queryExecutor) {
    const params = [];
    // Todas las ventas pagadas registradas, sin distinguir su procedencia.
    const salesWhere = [`v.estado='PAGADA'`];
    // from/to son días comerciales de Lima; v.fecha_hora guarda hora UTC.
    pushBusinessRange(salesWhere, params, 'v.fecha_hora', filters);
    const saleDay = businessDateSql('v.fecha_hora');
    const result = await queryExecutor(`WITH ventas_dia AS (
        SELECT ${saleDay} AS date,COUNT(*)::int AS transactions,SUM(v.total) AS total
        FROM venta v WHERE ${salesWhere.join(' AND ')}
        GROUP BY ${saleDay}
      ), unidades_dia AS (
        SELECT ${saleDay} AS date,SUM(d.cantidad)::int AS units
        FROM venta v JOIN detalle_venta d ON d.id_venta=v.id_venta
        WHERE ${salesWhere.join(' AND ')}
        GROUP BY ${saleDay}
      )
      SELECT vd.date,vd.transactions,COALESCE(ud.units,0) AS units,vd.total
      FROM ventas_dia vd LEFT JOIN unidades_dia ud ON ud.date=vd.date ORDER BY vd.date`,
    params);
    return result.rows;
  }
}
