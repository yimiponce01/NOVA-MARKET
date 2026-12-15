import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * Registra un ajuste DEMO (ficticio) del contador anual de compras de un cliente.
 * No crea ventas. Simula salvo con --apply y exige que el ID y el DNI coincidan.
 *
 *   node scripts/demo-purchase-adjustment.js --db-target=supabase --customer=ID --dni=DNI \
 *     --year=AAAA --quantity=N --date=AAAA-MM-DD --reason="DEMO/FICTICIO: ..." [--apply]
 */
export async function registerDemoAdjustment(db, { customerId, dni, year, quantity, date, reason }) {
  if (![customerId, year, quantity].every((value) => Number.isInteger(value) && value > 0)) throw new Error('--customer, --year y --quantity deben ser enteros positivos.');
  if (!/^\d{8}$/.test(dni || '')) throw new Error('--dni debe tener 8 dígitos.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('--date debe tener formato AAAA-MM-DD.');
  if (!reason?.trim()) throw new Error('--reason es obligatorio.');
  const customer = await db.query('SELECT id_cliente FROM cliente WHERE id_cliente = $1 AND dni = $2', [customerId, dni]);
  if (customer.rows.length !== 1) throw new Error('El ID y el DNI no corresponden al mismo cliente; no se registró nada.');

  const find = async () => (await db.query('SELECT * FROM ajuste_compras_demo WHERE id_cliente = $1 AND anio = $2', [customerId, year])).rows[0];
  const existing = await find();
  // UNIQUE + ON CONFLICT cubren además dos ejecuciones simultáneas.
  if (!existing) await db.query(`INSERT INTO ajuste_compras_demo(id_cliente, anio, cantidad, motivo, fecha_referencia)
    VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id_cliente, anio) DO NOTHING`, [customerId, year, quantity, reason.trim(), date]);
  const row = existing || await find();
  if (Number(row.cantidad) !== quantity) throw new Error(`Ya existe un ajuste de ${row.cantidad} para ese cliente y año; no se modificó.`);
  return { created: !existing, adjustment: row };
}

async function main() {
  const options = Object.fromEntries(process.argv.slice(2).filter((arg) => arg.startsWith('--')).map((arg) => {
    const [key, ...value] = arg.slice(2).split('=');
    return [key, value.length ? value.join('=') : true];
  }));
  const { assertRuntimeEnv } = await import('../src/config/env.js');
  const { closePool, getPool } = await import('../src/config/database.js');
  const config = assertRuntimeEnv();
  try {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const result = await registerDemoAdjustment(client, {
        customerId: Number(options.customer), dni: options.dni, year: Number(options.year),
        quantity: Number(options.quantity), date: options.date, reason: options.reason,
      });
      await client.query(options.apply ? 'COMMIT' : 'ROLLBACK');
      console.log(JSON.stringify({ destino: config.dbTarget, modo: options.apply ? 'aplicado' : 'simulación (sin cambios)', ...result }, null, 2));
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  } finally { await closePool(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
