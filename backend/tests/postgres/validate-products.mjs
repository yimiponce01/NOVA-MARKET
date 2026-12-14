import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be supplied by tests/postgres/test.ps1.');

const connection = new URL(databaseUrl);
assert.equal(connection.protocol, 'postgresql:', 'Test connection must use PostgreSQL.');
assert.equal(connection.hostname, '127.0.0.1', 'Test connection must use loopback only.');
assert.equal(connection.port, '55432', 'Test connection must use the dedicated test port.');
assert.equal(connection.pathname, '/nova_market_test', 'Refusing to connect to a non-test database.');
assert.equal(decodeURIComponent(connection.username), 'nova_market_test_user', 'Refusing to use a non-test database user.');

const pool = new Pool({ connectionString: databaseUrl, max: 2 });
const fixtureTag = `S29IT-${randomUUID().replaceAll('-', '').slice(0, 10)}`;
const categoryName = `${fixtureTag}-CATEGORY`;
const productCodes = [`${fixtureTag}-A`, `${fixtureTag}-B`];
const auditDescriptions = [];
let categoryId;
const productIds = [];
let closePool;

async function expectValidationError(work) {
  await assert.rejects(work, (error) => {
    assert.equal(error.status, 422);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.details?.fieldErrors?.categoryId);
    return true;
  });
}

try {
  const database = await pool.query('SELECT current_database() AS name, current_user AS role');
  assert.equal(database.rows[0].name, 'nova_market_test');
  assert.equal(database.rows[0].role, 'nova_market_test_user');

  const migrationRows = await pool.query('SELECT nombre FROM public.schema_migration');
  const applied = new Set(migrationRows.rows.map((row) => row.nombre));
  for (const migration of ['001_initial_schema.sql', '002_support_functions.sql', '004_sales_payment_idempotency.sql']) {
    assert.ok(applied.has(migration), `Required isolated-test migration missing: ${migration}`);
  }

  const nullableColumns = await pool.query(`
    SELECT table_name,column_name,is_nullable
    FROM information_schema.columns
    WHERE table_schema='public' AND (
      (table_name='producto' AND column_name='descripcion') OR
      (table_name='inventario' AND column_name IN ('stock_maximo','ubicacion'))
    )
  `);
  const nullable = new Map(nullableColumns.rows.map((row) => [`${row.table_name}.${row.column_name}`, row.is_nullable]));
  for (const column of ['producto.descripcion', 'inventario.stock_maximo', 'inventario.ubicacion']) {
    assert.equal(nullable.get(column), 'YES', `${column} must be nullable in the real PostgreSQL schema.`);
  }
  console.log('PASS: isolated database identity, migrations, and PostgreSQL nullability verified.');

  const { setPool } = await import('../../src/config/database.js');
  setPool(pool);
  ({ closePool } = await import('../../src/config/database.js'));
  const { ProductRepository } = await import('../../src/repositories/product.repository.js');
  const { createCatalogService, updateProduct } = await import('../../src/services/catalog.service.js');
  const catalog = createCatalogService({ productRepository: new ProductRepository() });
  const actor = { userId: null, ip: '127.0.0.1' };

  categoryId = (await pool.query(
    'INSERT INTO public.categoria(nombre,descripcion) VALUES ($1,$2) RETURNING id_categoria',
    [categoryName, 'S29 isolated integration fixture'],
  )).rows[0].id_categoria;

  const createCommand = (code, overrides = {}) => ({
    categoryId,
    code,
    name: 'S29 PostgreSQL Integration Product',
    description: 'Initial description',
    price: 12.5,
    minimumStock: 2,
    maximumStock: 40,
    initialStock: 7,
    location: 'S29-A1',
    ...overrides,
  });

  const first = await catalog.createProduct(createCommand(productCodes[0]), actor);
  productIds.push(first.id);
  auditDescriptions.push(`Producto ${productCodes[0]} creado`, `Producto ${first.id} actualizado`);
  assert.equal(first.active, true);
  assert.equal(first.stock, 7);
  const firstRows = await pool.query(`
    SELECT p.codigo_barra,p.nombre,p.descripcion,p.precio_venta,p.estado,
           i.stock_actual,i.stock_minimo,i.stock_maximo,i.ubicacion
    FROM public.producto p JOIN public.inventario i USING (id_producto)
    WHERE p.id_producto=$1
  `, [first.id]);
  assert.equal(firstRows.rowCount, 1);
  assert.equal(firstRows.rows[0].codigo_barra, productCodes[0]);
  assert.equal(firstRows.rows[0].stock_actual, 7);
  assert.equal(firstRows.rows[0].estado, 'ACTIVO');
  assert.equal((await pool.query(
    "SELECT count(*)::int AS total FROM public.auditoria WHERE descripcion=$1",
    [`Producto ${productCodes[0]} creado`],
  )).rows[0].total, 1);
  // H3 (migración 013): el stock inicial queda registrado como movimiento de apertura.
  const opening = await pool.query(`
    SELECT tipo_movimiento,direccion,cantidad,stock_resultante,referencia
    FROM public.movimiento_inventario WHERE id_producto=$1
  `, [first.id]);
  assert.deepEqual(opening.rows, [{
    tipo_movimiento: 'INGRESO',
    direccion: 'ENTRADA',
    cantidad: 7,
    stock_resultante: 7,
    referencia: `APERTURA-${first.id}`,
  }]);
  console.log('PASS: product, initial inventory, opening movement, audit, and DTO persisted in PostgreSQL.');

  const missingCategoryCode = `${fixtureTag}-MISSING`;
  await expectValidationError(() => catalog.createProduct(createCommand(missingCategoryCode, { categoryId: 2147483647 }), actor));
  assert.equal((await pool.query('SELECT 1 FROM public.producto WHERE codigo_barra=$1', [missingCategoryCode])).rowCount, 0);
  assert.equal((await pool.query('SELECT 1 FROM public.inventario i JOIN public.producto p USING(id_producto) WHERE p.codigo_barra=$1', [missingCategoryCode])).rowCount, 0);
  console.log('PASS: creation with a nonexistent category returns 422 and persists nothing.');

  const beforeMissingCategoryUpdate = await pool.query(
    'SELECT id_categoria,nombre,descripcion,precio_venta FROM public.producto WHERE id_producto=$1',
    [first.id],
  );
  const updateAuditBefore = (await pool.query(
    "SELECT count(*)::int AS total FROM public.auditoria WHERE accion='PRODUCTO_ACTUALIZADO' AND descripcion=$1",
    [`Producto ${first.id} actualizado`],
  )).rows[0].total;
  await expectValidationError(() => updateProduct(first.id, { categoryId: 2147483647, name: 'Must not persist' }, actor));
  const afterMissingCategoryUpdate = await pool.query(
    'SELECT id_categoria,nombre,descripcion,precio_venta FROM public.producto WHERE id_producto=$1',
    [first.id],
  );
  assert.deepEqual(afterMissingCategoryUpdate.rows, beforeMissingCategoryUpdate.rows);
  assert.equal((await pool.query(
    "SELECT count(*)::int AS total FROM public.auditoria WHERE accion='PRODUCTO_ACTUALIZADO' AND descripcion=$1",
    [`Producto ${first.id} actualizado`],
  )).rows[0].total, updateAuditBefore);
  console.log('PASS: nonexistent category on update returns 422 without product or audit changes.');

  const updated = await updateProduct(first.id, {
    name: 'S29 PostgreSQL Updated Product',
    description: 'Updated description',
    price: 19.75,
    maximumStock: 30,
    location: 'S29-B2',
  }, actor);
  assert.equal(updated.name, 'S29 PostgreSQL Updated Product');
  assert.equal(updated.description, 'Updated description');
  assert.equal(updated.price, 19.75);
  assert.equal(updated.maximumStock, 30);
  assert.equal(updated.location, 'S29-B2');
  console.log('PASS: normal product and inventory update persisted.');

  const omitted = await updateProduct(first.id, { name: 'S29 PostgreSQL Omitted Fields' }, actor);
  assert.equal(omitted.description, 'Updated description');
  assert.equal(omitted.maximumStock, 30);
  assert.equal(omitted.location, 'S29-B2');
  console.log('PASS: omitted nullable fields retain their stored values.');

  const cleared = await updateProduct(first.id, { description: null, maximumStock: null, location: null }, actor);
  assert.equal(cleared.description, null);
  assert.equal(cleared.maximumStock, null);
  assert.equal(cleared.location, null);
  const persistedClear = await pool.query(`
    SELECT p.descripcion,i.stock_maximo,i.ubicacion
    FROM public.producto p JOIN public.inventario i USING (id_producto)
    WHERE p.id_producto=$1
  `, [first.id]);
  assert.deepEqual(persistedClear.rows[0], { descripcion: null, stock_maximo: null, ubicacion: null });
  console.log('PASS: explicit null clears only schema-nullable columns and persists as SQL NULL.');

  const second = await catalog.createProduct(createCommand(productCodes[1]), actor);
  productIds.push(second.id);
  auditDescriptions.push(`Producto ${productCodes[1]} creado`, `Producto ${second.id} actualizado`);
  const firstNameBeforeConflict = (await pool.query('SELECT nombre FROM public.producto WHERE id_producto=$1', [first.id])).rows[0].nombre;
  const conflictAuditBefore = (await pool.query(
    "SELECT count(*)::int AS total FROM public.auditoria WHERE accion='PRODUCTO_ACTUALIZADO' AND descripcion=$1",
    [`Producto ${first.id} actualizado`],
  )).rows[0].total;
  await assert.rejects(
    () => updateProduct(first.id, { name: 'Must roll back', code: productCodes[1] }, actor),
    (error) => error.status === 409 && error.code === 'DUPLICATE_CODE',
  );
  assert.equal((await pool.query('SELECT nombre FROM public.producto WHERE id_producto=$1', [first.id])).rows[0].nombre, firstNameBeforeConflict);
  assert.equal((await pool.query(
    "SELECT count(*)::int AS total FROM public.auditoria WHERE accion='PRODUCTO_ACTUALIZADO' AND descripcion=$1",
    [`Producto ${first.id} actualizado`],
  )).rows[0].total, conflictAuditBefore);
  console.log('PASS: duplicate-code failure rolls back product changes and audit.');
} catch (error) {
  console.error(`FAIL: product PostgreSQL integration (${error.code || error.name || 'ERROR'}).`);
  process.exitCode = 1;
} finally {
  try {
    await pool.query('BEGIN');
    if (productIds.length) {
      await pool.query('DELETE FROM public.movimiento_inventario WHERE id_producto=ANY($1::int[])', [productIds]);
      await pool.query('DELETE FROM public.inventario WHERE id_producto=ANY($1::int[])', [productIds]);
      await pool.query('DELETE FROM public.producto WHERE id_producto=ANY($1::int[])', [productIds]);
    }
    if (auditDescriptions.length) {
      await pool.query('DELETE FROM public.auditoria WHERE descripcion=ANY($1::text[])', [auditDescriptions]);
    }
    if (categoryId) await pool.query('DELETE FROM public.categoria WHERE id_categoria=$1', [categoryId]);
    const leftovers = await pool.query(`
      SELECT
        (SELECT count(*)::int FROM public.producto WHERE codigo_barra=ANY($1::text[])) AS products,
        (SELECT count(*)::int FROM public.inventario WHERE id_producto=ANY($2::int[])) AS inventory,
        (SELECT count(*)::int FROM public.movimiento_inventario WHERE id_producto=ANY($2::int[])) AS movements,
        (SELECT count(*)::int FROM public.auditoria WHERE descripcion=ANY($3::text[])) AS audit,
        (SELECT count(*)::int FROM public.categoria WHERE id_categoria=$4) AS categories
    `, [productCodes, productIds, auditDescriptions, categoryId ?? null]);
    assert.deepEqual(leftovers.rows[0], { products: 0, inventory: 0, movements: 0, audit: 0, categories: 0 });
    await pool.query('COMMIT');
  } catch (cleanupError) {
    await pool.query('ROLLBACK').catch(() => {});
    console.error(`FAIL: isolated fixture cleanup (${cleanupError.code || cleanupError.name || 'ERROR'}).`);
    process.exitCode = 1;
  }
  if (closePool) await closePool();
  else await pool.end();
}

if (!process.exitCode) console.log('PASS: product PostgreSQL integration completed; fixtures were removed.');
