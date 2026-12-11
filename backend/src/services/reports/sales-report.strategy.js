import { ReportStrategy } from './report-strategy.contract.js';

export class SalesReportStrategy extends ReportStrategy {
  constructor() { super('ventas'); }

  async generate(filters, queryExecutor) {
    const params = [];
    const salesWhere = [`v.estado='PAGADA'`];
    if (filters.from) {
      params.push(filters.from);
      salesWhere.push(`v.fecha_hora >= $${params.length}::date`);
    }
    if (filters.to) {
      params.push(filters.to);
      salesWhere.push(`v.fecha_hora < ($${params.length}::date + INTERVAL '1 day')`);
    }
    const result = await queryExecutor(`WITH ventas_dia AS (
        SELECT v.fecha_hora::date AS date,COUNT(*)::int AS transactions,SUM(v.total) AS total
        FROM venta v WHERE ${salesWhere.join(' AND ')}
        GROUP BY v.fecha_hora::date
      ), unidades_dia AS (
        SELECT v.fecha_hora::date AS date,SUM(d.cantidad)::int AS units
        FROM venta v JOIN detalle_venta d ON d.id_venta=v.id_venta
        WHERE ${salesWhere.join(' AND ')}
        GROUP BY v.fecha_hora::date
      )
      SELECT vd.date,vd.transactions,COALESCE(ud.units,0) AS units,vd.total
      FROM ventas_dia vd LEFT JOIN unidades_dia ud ON ud.date=vd.date ORDER BY vd.date`,
    params);
    return result.rows;
  }
}
