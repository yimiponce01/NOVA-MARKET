import { query, transaction } from '../config/database.js';
import { AppError } from '../utils/AppError.js';
import { audit } from './audit.service.js';
import { Boleta, Factura } from '../models/Comprobante.js';
import { syncStockAlert } from './stock-alert.service.js';
import {
  calculateCashChange,
  calculatePaidAndPending,
  calculateTaxBreakdown,
  formatReceiptCorrelative,
  getCashPaymentValidationError,
} from '../domain/sale-pricing.js';
import { calculateNextStock, InventoryRuleError } from '../domain/inventory-movement.js';

async function deductStockForSale(db, saleId, details, actor) {
  for (const detail of details) {
    let resultingStock;
    try {
      resultingStock = calculateNextStock({
        currentStock: detail.stock_actual,
        type: 'SALIDA_VENTA',
        quantity: detail.cantidad,
      });
    } catch (error) {
      if (error instanceof InventoryRuleError) {
        throw new AppError(`Stock insuficiente para ${detail.nombre}.`, 409, error.code);
      }
      throw error;
    }
    await db.query('UPDATE inventario SET stock_actual=$2::int WHERE id_producto=$1', [detail.id_producto, resultingStock]);
    await syncStockAlert(db, detail.id_producto);
    await db.query(`INSERT INTO movimiento_inventario(id_producto,id_usuario,tipo_movimiento,cantidad,motivo,referencia,direccion,stock_resultante)
      VALUES ($1,$2,'SALIDA_VENTA',$3,'Venta confirmada',$4,'SALIDA',$5)`, [detail.id_producto, actor.userId, detail.cantidad, `VENTA-${saleId}`, resultingStock]);
  }
}

async function allocateReceiptSeriesAndNumber(db, type) {
  const configKey = type === 'FACTURA' ? 'FACTURA' : 'BOLETA';
  const settings = await db.query(`SELECT clave,valor FROM configuracion
    WHERE clave IN ($1,$2) FOR UPDATE`, [`SERIE_${configKey}`, `CORRELATIVO_${configKey}`]);
  const values = Object.fromEntries(settings.rows.map((row) => [row.clave, row.valor]));
  const next = Number(values[`CORRELATIVO_${configKey}`] || 0) + 1;
  return { configKey, next, number: formatReceiptCorrelative(next), series: values[`SERIE_${configKey}`] };
}

async function assertOwnedDraft(db, saleId, userId, lock = false) {
  const result = await db.query(`SELECT * FROM venta WHERE id_venta=$1 AND id_usuario=$2 ${lock ? 'FOR UPDATE' : ''}`, [saleId, userId]);
  if (!result.rowCount) throw new AppError('Venta no encontrada.', 404, 'SALE_NOT_FOUND');
  if (result.rows[0].estado !== 'EN_PROCESO') throw new AppError('La venta ya no puede modificarse.', 409, 'SALE_NOT_EDITABLE');
  return result.rows[0];
}

async function calculateSale(db, saleId) {
  const total = await db.query('SELECT COALESCE(SUM(subtotal),0) AS total FROM detalle_venta WHERE id_venta=$1', [saleId]);
  await db.query('UPDATE venta SET total=$2 WHERE id_venta=$1', [saleId, total.rows[0].total]);
  return Number(total.rows[0].total);
}

async function assertNoApprovedPayments(db, saleId) {
  const payments = await db.query("SELECT 1 FROM pago WHERE id_venta=$1 AND estado='APROBADO' LIMIT 1", [saleId]);
  if (payments.rowCount) {
    throw new AppError('No se pueden modificar los articulos de una venta con pagos aprobados.', 409, 'SALE_HAS_PAYMENT');
  }
}

export async function getSale(id, userId, db = { query }) {
  const sale = await db.query(`SELECT v.*,c.codigo AS caja,CONCAT(u.nombre,' ',u.apellido) AS cajero
    FROM venta v JOIN caja c ON c.id_caja=v.id_caja JOIN usuario u ON u.id_usuario=v.id_usuario
    WHERE v.id_venta=$1 AND ($2::int IS NULL OR v.id_usuario=$2)`, [id, userId || null]);
  if (!sale.rowCount) throw new AppError('Venta no encontrada.', 404, 'SALE_NOT_FOUND');
  const details = await db.query(`SELECT d.id_detalle AS id,d.id_producto AS "productId",p.codigo_barra AS code,p.nombre,
    d.cantidad AS quantity,d.precio_unitario AS price,d.subtotal
    FROM detalle_venta d JOIN producto p ON p.id_producto=d.id_producto WHERE d.id_venta=$1 ORDER BY d.id_detalle`, [id]);
  const payments = await db.query(`SELECT id_pago AS id,metodo_pago AS method,monto,monto_recibido AS "receivedAmount",
    estado AS status,referencia AS reference FROM pago WHERE id_venta=$1 ORDER BY id_pago`, [id]);
  const receipts = await db.query(`SELECT id_comprobante AS id,tipo AS type,serie,numero,fecha_emision AS "issuedAt",estado AS status
    FROM comprobante WHERE id_venta=$1 ORDER BY id_comprobante LIMIT 1`, [id]);
  const { total, taxable, tax } = calculateTaxBreakdown(sale.rows[0].total);
  const { paid, pending } = calculatePaidAndPending(payments.rows, total);
  return {
    id: sale.rows[0].id_venta, status: sale.rows[0].estado, date: sale.rows[0].fecha_hora,
    cashRegisterId: sale.rows[0].id_caja, cashRegister: sale.rows[0].caja, cashier: sale.rows[0].cajero,
    customerId: sale.rows[0].id_cliente ?? null,
    total, taxable, tax, paid, pending, items: details.rows, payments: payments.rows,
    receipt: receipts.rows[0] || null,
  };
}

export async function setSaleItem(saleId, input, actor) {
  return transaction(async (db) => {
    await assertOwnedDraft(db, saleId, actor.userId, true);
    await assertNoApprovedPayments(db, saleId);
    const product = await db.query(`SELECT p.id_producto,p.precio_venta,p.estado,i.stock_actual
      FROM producto p JOIN inventario i ON i.id_producto=p.id_producto WHERE p.id_producto=$1 FOR UPDATE`, [input.productId]);
    if (!product.rowCount || product.rows[0].estado !== 'ACTIVO') throw new AppError('Producto no disponible.', 404, 'PRODUCT_NOT_AVAILABLE');
    if (Number(product.rows[0].stock_actual) < input.quantity) throw new AppError('Stock insuficiente para la cantidad solicitada.', 409, 'INSUFFICIENT_STOCK');
    const subtotal = Number(product.rows[0].precio_venta) * input.quantity;
    await db.query(`INSERT INTO detalle_venta(id_venta,id_producto,cantidad,precio_unitario,subtotal)
      VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT(id_venta,id_producto) DO UPDATE SET cantidad=EXCLUDED.cantidad,
      precio_unitario=EXCLUDED.precio_unitario,subtotal=EXCLUDED.subtotal`,
    [saleId, input.productId, input.quantity, product.rows[0].precio_venta, subtotal]);
    await calculateSale(db, saleId);
    return getSale(saleId, actor.userId, db);
  });
}

export async function removeSaleItem(saleId, detailId, actor) {
  return transaction(async (db) => {
    await assertOwnedDraft(db, saleId, actor.userId, true);
    await assertNoApprovedPayments(db, saleId);
    const result = await db.query('DELETE FROM detalle_venta WHERE id_detalle=$1 AND id_venta=$2', [detailId, saleId]);
    if (!result.rowCount) throw new AppError('Detalle no encontrado.', 404, 'SALE_ITEM_NOT_FOUND');
    await calculateSale(db, saleId);
    return getSale(saleId, actor.userId, db);
  });
}

export async function addPayment(saleId, input, actor, { paymentProcessor } = {}) {
  const key = input.idempotencyKey;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(key || ''))) {
    throw new AppError('Se requiere una clave UUID valida para registrar el pago.', 400, 'IDEMPOTENCY_KEY_REQUIRED');
  }
  if (!paymentProcessor || typeof paymentProcessor.process !== 'function') {
    throw new AppError('El procesador de pagos no está configurado.', 503, 'PAYMENT_PROCESSOR_NOT_CONFIGURED');
  }

  const existingPayment = (row) => ({
    id: row.id,
    method: row.method,
    monto: row.amount,
    receivedAmount: row.receivedAmount,
    status: row.status,
    reference: row.reference,
    change: row.method === 'EFECTIVO'
      ? calculateCashChange(row.method, row.receivedAmount, row.amount)
      : 0,
  });
  const resolveExisting = (row) => {
    const sameRequest = Number(row.sale_id) === Number(saleId)
      && row.method === input.method
      && Number(row.amount) === Number(input.amount)
      && (row.receivedAmount == null ? input.receivedAmount == null : Number(row.receivedAmount) === Number(input.receivedAmount))
      && (row.reference || null) === (input.reference || null);
    if (!sameRequest) throw new AppError('La clave de idempotencia ya fue usada para otra solicitud.', 409, 'IDEMPOTENCY_KEY_REUSED');
    return existingPayment(row);
  };
  const findByKey = (db) => db.query(`SELECT id_pago AS id,id_venta AS sale_id,metodo_pago AS method,monto AS amount,
    monto_recibido AS "receivedAmount",estado AS status,referencia AS reference
    FROM pago WHERE idempotency_key=$1`, [key]);

  try {
    return await transaction(async (db) => {
      const locked = await db.query('SELECT * FROM venta WHERE id_venta=$1 AND id_usuario=$2 FOR UPDATE', [saleId, actor.userId]);
      if (!locked.rowCount) throw new AppError('Venta no encontrada.', 404, 'SALE_NOT_FOUND');

      const prior = await findByKey(db);
      if (prior.rowCount) return resolveExisting(prior.rows[0]);
      if (locked.rows[0].estado !== 'EN_PROCESO') {
        throw new AppError('La venta ya no puede modificarse.', 409, 'SALE_NOT_EDITABLE');
      }
      // Sin turno abierto no se cobra: el pago quedaría fuera de todo cierre de caja.
      // Bloquear el turno serializa el cobro con el cierre (closeCash usa el mismo FOR UPDATE).
      const openShift = await db.query(`SELECT id_cierre FROM cierre_caja
        WHERE id_caja=$1 AND id_usuario=$2 AND estado='ABIERTA' FOR UPDATE`, [locked.rows[0].id_caja, actor.userId]);
      if (!openShift.rowCount) throw new AppError('Debes abrir la caja antes de registrar pagos.', 409, 'CASH_NOT_OPEN');
      const sale = await getSale(saleId, actor.userId, db);
      if (sale.total <= 0) throw new AppError('La venta no tiene productos.', 409, 'EMPTY_SALE');
      const validationError = getCashPaymentValidationError({
        method: input.method,
        amount: input.amount,
        pending: sale.pending,
        receivedAmount: input.receivedAmount,
      });
      if (validationError) throw new AppError(validationError.message, validationError.status, validationError.code);
      // The injected implementation is a local, side-effect-free policy. External
      // provider calls must not be added inside this transaction without a separate
      // distributed idempotency/settlement design.
      const processorResult = await paymentProcessor.process({ ...input, saleId, actor });
      if (processorResult?.approved !== true) {
        throw new AppError('El procesador no aprobó el pago.', 402, 'PAYMENT_DECLINED');
      }
      const result = await db.query(`INSERT INTO pago(id_venta,monto,monto_recibido,metodo_pago,estado,referencia,idempotency_key)
        VALUES ($1,$2,$3,$4,'APROBADO',$5,$6)
        RETURNING id_pago AS id,id_venta AS sale_id,metodo_pago AS method,monto AS amount,
          monto_recibido AS "receivedAmount",estado AS status,referencia AS reference`,
      [saleId, input.amount, input.receivedAmount || null, input.method, processorResult.reference || input.reference || null, key]);
      return existingPayment(result.rows[0]);
    });
  } catch (error) {
    // Resolve the unlikely race where the same key is submitted concurrently for different sales.
    if (error?.code === '23505') {
      const prior = await findByKey({ query });
      if (prior.rowCount) return resolveExisting(prior.rows[0]);
    }
    throw error;
  }
}

/**
 * Cliente identificado en el POS que se asocia a la venta al confirmarla.
 * Solo un cliente ACTIVO existente; si no existe, la venta continúa sin
 * cliente (nunca se bloquea por la identificación). No reemplaza un cliente
 * ya asociado.
 */
async function resolveIdentifiedCustomer(db, customerId) {
  if (!customerId) return null;
  const customer = await db.query(`SELECT id_cliente FROM cliente WHERE id_cliente=$1 AND estado='ACTIVO'`, [customerId]);
  return customer.rowCount ? customer.rows[0].id_cliente : null;
}

export async function confirmSale(saleId, actor, { customerId = null } = {}) {
  return transaction(async (db) => {
    const locked = await db.query('SELECT estado FROM venta WHERE id_venta=$1 AND id_usuario=$2 FOR UPDATE', [saleId, actor.userId]);
    if (!locked.rowCount) throw new AppError('Venta no encontrada.', 404, 'SALE_NOT_FOUND');
    if (locked.rows[0].estado === 'PAGADA') return getSale(saleId, actor.userId, db);
    if (locked.rows[0].estado !== 'EN_PROCESO') throw new AppError('La venta ya no puede confirmarse.', 409, 'SALE_NOT_EDITABLE');
    const details = await db.query(`SELECT d.*,p.nombre,i.stock_actual FROM detalle_venta d
      JOIN producto p ON p.id_producto=d.id_producto JOIN inventario i ON i.id_producto=d.id_producto
      WHERE d.id_venta=$1 ORDER BY d.id_producto FOR UPDATE`, [saleId]);
    if (!details.rowCount) throw new AppError('La venta no tiene productos.', 409, 'EMPTY_SALE');
    const sale = await getSale(saleId, actor.userId, db);
    if (Math.abs(sale.paid - sale.total) > 0.001) throw new AppError('El pago debe cubrir exactamente el total.', 409, 'PAYMENT_INCOMPLETE');
    const identifiedCustomer = await resolveIdentifiedCustomer(db, customerId);
    await deductStockForSale(db, saleId, details.rows, actor);
    await db.query(`UPDATE venta SET estado='PAGADA',id_cliente=COALESCE(id_cliente,$2) WHERE id_venta=$1`, [saleId, identifiedCustomer]);
    await audit(db, { ...actor, action: 'VENTA_CONFIRMADA', description: `Venta ${saleId} confirmada por S/ ${sale.total.toFixed(2)}` });
    return getSale(saleId, actor.userId, db);
  });
}

export async function cancelSale(saleId, actor) {
  return transaction(async (db) => {
    await assertOwnedDraft(db, saleId, actor.userId, true);
    const approvedPayment = await db.query("SELECT 1 FROM pago WHERE id_venta=$1 AND estado='APROBADO' LIMIT 1", [saleId]);
    if (approvedPayment.rowCount) {
      throw new AppError('No se puede anular una venta con pagos aprobados: usa «Anular con devolución».', 409, 'SALE_HAS_PAYMENT');
    }
    await db.query(`UPDATE venta SET estado='ANULADA' WHERE id_venta=$1`, [saleId]);
    await audit(db, { ...actor, action: 'VENTA_ANULADA', description: `Venta ${saleId} anulada antes de confirmar` });
    return { id: saleId, status: 'ANULADA' };
  });
}

async function resolveClient(db, type, client) {
  if (!client) return null;
  const Document = type === 'FACTURA' ? Factura : Boleta;
  new Document({ type, client }).validate();
  const field = type === 'FACTURA' ? 'ruc' : 'dni';
  const document = client[field];
  if (!document) return null;
  const existing = await db.query(`SELECT id_cliente FROM cliente WHERE ${field}=$1`, [document]);
  if (existing.rowCount) return existing.rows[0].id_cliente;
  if (client.consent !== true) return null;
  const result = await db.query(`INSERT INTO cliente(nombre,apellido,dni,ruc,direccion,correo,tipo_cliente,consentimiento_datos_en)
    VALUES ($1,$2,$3,$4,$5,$6,$7,now()) RETURNING id_cliente`,
  [client.name, client.surname || null, client.dni || null, client.ruc || null, client.address || null, client.email || null, type === 'FACTURA' ? 'JURIDICO' : 'NATURAL']);
  return result.rows[0].id_cliente;
}

export async function issueReceipt(input, actor) {
  return transaction(async (db) => {
    // Limit the lookup to the authenticated profile. Returning the same 404 for
    // an unknown sale and another cashier's sale avoids disclosing its existence.
    const sale = await db.query(
      'SELECT * FROM venta WHERE id_venta=$1 AND id_usuario=$2 FOR UPDATE',
      [input.saleId, actor.userId],
    );
    if (!sale.rowCount) throw new AppError('Venta no encontrada.', 404, 'SALE_NOT_FOUND');
    if (sale.rows[0].estado !== 'PAGADA') {
      throw new AppError('Solo una venta pagada puede emitir comprobante.', 409, 'SALE_NOT_PAID');
    }
    const existingReceipt = await db.query('SELECT * FROM comprobante WHERE id_venta=$1 ORDER BY id_comprobante LIMIT 1', [input.saleId]);
    if (existingReceipt.rowCount) {
      if (existingReceipt.rows[0].tipo !== input.type) {
        throw new AppError('La venta ya tiene un comprobante emitido.', 409, 'RECEIPT_ALREADY_ISSUED');
      }
      return { ...existingReceipt.rows[0], externalStatus: 'INTEGRACION_NO_CONFIGURADA' };
    }
    const document = input.type === 'FACTURA' ? new Factura(input) : new Boleta(input);
    document.validate();
    const clientId = await resolveClient(db, input.type, input.client);
    const { configKey, next, number, series } = await allocateReceiptSeriesAndNumber(db, input.type);
    const receipt = await db.query(`INSERT INTO comprobante(id_venta,tipo,serie,numero,monto_total,estado)
      VALUES ($1,$2,$3,$4,$5,'GENERADO') RETURNING *`,
    [input.saleId, input.type, series, number, sale.rows[0].total]);
    await db.query('UPDATE configuracion SET valor=$2 WHERE clave=$1', [`CORRELATIVO_${configKey}`, String(next)]);
    // Sin cliente en el comprobante se conserva el cliente asociado al confirmar en el POS.
    await db.query(`UPDATE venta SET id_cliente=COALESCE($2,id_cliente),tipo_comprobante=$3,serie=$4,numero=$5 WHERE id_venta=$1`,
    [input.saleId, clientId, input.type, series, number]);
    await audit(db, { ...actor, action: 'COMPROBANTE_GENERADO', description: `${input.type} ${series}-${number} generada; SUNAT no configurada` });
    return { ...receipt.rows[0], externalStatus: 'INTEGRACION_NO_CONFIGURADA' };
  });
}

export async function listReceipts(filters) {
  const params = [`%${filters.q || ''}%`];
  const where = [`(co.serie || '-' || co.numero ILIKE $1 OR COALESCE(cl.nombre,'') ILIKE $1)`];
  if (filters.type) { params.push(filters.type); where.push(`co.tipo=$${params.length}`); }
  if (filters.status) { params.push(filters.status); where.push(`co.estado=$${params.length}`); }
  const result = await query(`SELECT co.id_comprobante AS id,co.tipo AS type,co.serie AS series,co.numero AS number,
    co.fecha_emision AS "issuedAt",co.monto_total AS total,co.estado AS status,v.id_venta AS "saleId",
    COALESCE(cl.nombre,'Cliente general') AS client
    FROM comprobante co JOIN venta v ON v.id_venta=co.id_venta LEFT JOIN cliente cl ON cl.id_cliente=v.id_cliente
    WHERE ${where.join(' AND ')} ORDER BY co.fecha_emision DESC LIMIT 200`, params);
  return result.rows;
}

export async function getReceipt(id) {
  const result = await query(`SELECT co.*,v.fecha_hora,v.total,CONCAT(u.nombre,' ',u.apellido) AS cajero,
    c.codigo AS caja,cl.nombre AS cliente,cl.dni,cl.ruc
    FROM comprobante co JOIN venta v ON v.id_venta=co.id_venta JOIN usuario u ON u.id_usuario=v.id_usuario
    JOIN caja c ON c.id_caja=v.id_caja LEFT JOIN cliente cl ON cl.id_cliente=v.id_cliente
    WHERE co.id_comprobante=$1`, [id]);
  if (!result.rowCount) throw new AppError('Comprobante no encontrado.', 404, 'RECEIPT_NOT_FOUND');
  const items = await query(`SELECT p.nombre,d.cantidad AS quantity,d.precio_unitario AS price,d.subtotal
    FROM detalle_venta d JOIN producto p ON p.id_producto=d.id_producto WHERE d.id_venta=$1`, [result.rows[0].id_venta]);
  return { ...result.rows[0], items: items.rows, externalStatus: 'INTEGRACION_NO_CONFIGURADA' };
}
