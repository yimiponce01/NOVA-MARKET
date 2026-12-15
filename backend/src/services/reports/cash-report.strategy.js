import { ReportStrategy } from './report-strategy.contract.js';
import { pushBusinessRange } from '../../utils/business-time.js';

export class CashReportStrategy extends ReportStrategy {
  constructor() { super('caja'); }

  async generate(filters, queryExecutor) {
    const params = [];
    const where = ['TRUE'];
    // from/to son días comerciales de Lima; fecha_apertura guarda hora UTC.
    pushBusinessRange(where, params, 'cc.fecha_apertura', filters);
    const result = await queryExecutor(`SELECT cc.id_cierre AS id,c.codigo AS "cashRegister",u.usuario AS cashier,
      cc.fecha_apertura AS "openedAt",cc.fecha_cierre AS "closedAt",cc.monto_inicial AS "initialAmount",
      cc.monto_esperado AS "expectedAmount",cc.monto_final AS "countedAmount",cc.diferencia,
      COALESCE(pagos.efectivo,0) AS "cashPayments",COALESCE(pagos.tarjeta,0) AS "cardPayments",
      COALESCE(pagos.yape,0) AS "yapePayments",COALESCE(pagos.plin,0) AS "plinPayments",
      COALESCE(devoluciones.total,0) AS "refunds"
      FROM cierre_caja cc JOIN caja c ON c.id_caja=cc.id_caja JOIN usuario u ON u.id_usuario=cc.id_usuario
      -- Devoluciones de ventas cobradas que no se confirmaron (ya excluidas de los pagos: la venta está ANULADA).
      LEFT JOIN (
        SELECT id_cierre,SUM(monto) AS total FROM devolucion_pago GROUP BY id_cierre
      ) devoluciones ON devoluciones.id_cierre=cc.id_cierre
      LEFT JOIN (
        SELECT cc2.id_cierre,
          SUM(CASE WHEN p.metodo_pago='EFECTIVO' THEN p.monto ELSE 0 END) AS efectivo,
          SUM(CASE WHEN p.metodo_pago='TARJETA' THEN p.monto ELSE 0 END) AS tarjeta,
          SUM(CASE WHEN p.metodo_pago='YAPE' THEN p.monto ELSE 0 END) AS yape,
          SUM(CASE WHEN p.metodo_pago='PLIN' THEN p.monto ELSE 0 END) AS plin
        FROM cierre_caja cc2
        JOIN venta v ON v.id_caja=cc2.id_caja AND v.id_usuario=cc2.id_usuario
          AND v.fecha_hora >= cc2.fecha_apertura AND (cc2.fecha_cierre IS NULL OR v.fecha_hora <= cc2.fecha_cierre)
          AND v.estado='PAGADA'
        JOIN pago p ON p.id_venta=v.id_venta AND p.estado='APROBADO'
        GROUP BY cc2.id_cierre
      ) pagos ON pagos.id_cierre=cc.id_cierre
      WHERE ${where.join(' AND ')} ORDER BY cc.fecha_apertura DESC,cc.id_cierre DESC`, params);
    return result.rows;
  }
}
