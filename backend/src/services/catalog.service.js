import { query, transaction } from '../config/database.js';
import { AppError } from '../utils/AppError.js';
import { audit } from './audit.service.js';
import { INITIAL_PRODUCT_STATUS, getStockStatus, getInitialStock } from '../domain/product.js';

const mapProduct = (row) => ({
  id: row.id_producto,
  code: row.codigo_barra,
  name: row.nombre,
  description: row.descripcion,
  categoryId: row.id_categoria,
  category: row.categoria,
  price: Number(row.precio_venta),
  stock: Number(row.stock_actual ?? 0),
  minimumStock: Number(row.stock_minimo_inventario ?? row.stock_minimo ?? 0),
  maximumStock: row.stock_maximo == null ? null : Number(row.stock_maximo),
  location: row.ubicacion,
  status: getStockStatus(Number(row.stock_actual), Number(row.stock_minimo_inventario)),
  active: row.estado === 'ACTIVO',
});

export async function listProducts({ q = '', category, stockStatus }) {
  const params = [`%${q}%`];
  const filters = [`(p.nombre ILIKE $1 OR p.codigo_barra ILIKE $1)`];
  if (category) {
    params.push(category);
    filters.push(`c.id_categoria = $${params.length}`);
  }
  if (stockStatus === 'AGOTADO') filters.push('i.stock_actual = 0');
  if (stockStatus === 'STOCK_BAJO') filters.push('i.stock_actual > 0 AND i.stock_actual <= i.stock_minimo');
  if (stockStatus === 'DISPONIBLE') filters.push('i.stock_actual > i.stock_minimo');
  const result = await query(`SELECT p.*,c.nombre AS categoria,i.stock_actual,i.stock_minimo AS stock_minimo_inventario,i.stock_maximo,i.ubicacion
    FROM producto p JOIN categoria c ON c.id_categoria=p.id_categoria
    LEFT JOIN inventario i ON i.id_producto=p.id_producto
    WHERE ${filters.join(' AND ')} ORDER BY p.nombre`, params);
  return result.rows.map(mapProduct);
}

export function createCatalogService({ productRepository }) {
  return {
    async createProduct(input, actor) {
      const command = {
        ...input,
        initialStock: getInitialStock(input.initialStock),
        status: INITIAL_PRODUCT_STATUS,
      };
      const product = await productRepository.createProduct(command, actor);
      return {
        id: product.id,
        code: product.code,
        name: product.name,
        description: product.description,
        categoryId: product.categoryId,
        category: product.category,
        price: Number(product.price),
        stock: Number(product.stock ?? 0),
        minimumStock: Number(product.minimumStock ?? 0),
        maximumStock: product.maximumStock == null ? null : Number(product.maximumStock),
        location: product.location,
        status: getStockStatus(Number(product.stock), Number(product.minimumStock)),
        active: product.active,
      };
    },
  };
}

export async function updateProduct(id, input, actor) {
  try {
    return await transaction(async (db) => {
      const existing = await db.query('SELECT id_producto FROM producto WHERE id_producto=$1', [id]);
      if (!existing.rowCount) throw new AppError('Producto no encontrado.', 404, 'PRODUCT_NOT_FOUND');

      if (Object.hasOwn(input, 'categoryId')) {
        const category = await db.query('SELECT id_categoria FROM categoria WHERE id_categoria=$1', [input.categoryId]);
        if (!category.rowCount) {
          throw new AppError(
            'La categoría seleccionada no existe.',
            422,
            'VALIDATION_ERROR',
            { fieldErrors: { categoryId: ['La categoría seleccionada no existe.'] } },
          );
        }
      }

      const productFields = [];
      const productValues = [id];
      const setProductField = (column, value) => {
        productValues.push(value);
        productFields.push(`${column}=$${productValues.length}`);
      };

      if (Object.hasOwn(input, 'categoryId')) setProductField('id_categoria', input.categoryId);
      if (Object.hasOwn(input, 'code')) setProductField('codigo_barra', input.code);
      if (Object.hasOwn(input, 'name')) setProductField('nombre', input.name);
      if (Object.hasOwn(input, 'description')) setProductField('descripcion', input.description);
      if (Object.hasOwn(input, 'price')) setProductField('precio_venta', input.price);
      if (Object.hasOwn(input, 'minimumStock')) setProductField('stock_minimo', input.minimumStock);
      if (Object.hasOwn(input, 'active')) setProductField('estado', input.active ? 'ACTIVO' : 'INACTIVO');

      if (productFields.length) {
        await db.query(`UPDATE producto SET ${productFields.join(', ')} WHERE id_producto=$1`, productValues);
      }

      const inventoryFields = [];
      const inventoryValues = [id];
      const setInventoryField = (column, value) => {
        inventoryValues.push(value);
        inventoryFields.push(`${column}=$${inventoryValues.length}`);
      };

      if (Object.hasOwn(input, 'minimumStock')) setInventoryField('stock_minimo', input.minimumStock);
      if (Object.hasOwn(input, 'maximumStock')) setInventoryField('stock_maximo', input.maximumStock);
      if (Object.hasOwn(input, 'location')) setInventoryField('ubicacion', input.location);

      if (inventoryFields.length) {
        await db.query(`UPDATE inventario SET ${inventoryFields.join(', ')} WHERE id_producto=$1`, inventoryValues);
      }

      await audit(db, { ...actor, action: 'PRODUCTO_ACTUALIZADO', description: `Producto ${id} actualizado` });
      return listProductById(db, id);
    });
  } catch (error) {
    if (error.code === '23505') throw new AppError('El código de barras ya está registrado.', 409, 'DUPLICATE_CODE');
    if (error.code === '23503' && Object.hasOwn(input, 'categoryId')) {
      throw new AppError(
        'La categoría seleccionada no existe.',
        422,
        'VALIDATION_ERROR',
        { fieldErrors: { categoryId: ['La categoría seleccionada no existe.'] } },
      );
    }
    throw error;
  }
}

async function listProductById(db, id) {
  const result = await db.query(`SELECT p.*,c.nombre AS categoria,i.stock_actual,i.stock_minimo AS stock_minimo_inventario,i.stock_maximo,i.ubicacion
    FROM producto p JOIN categoria c ON c.id_categoria=p.id_categoria
    LEFT JOIN inventario i ON i.id_producto=p.id_producto WHERE p.id_producto=$1`, [id]);
  if (!result.rowCount) throw new AppError('Producto no encontrado.', 404, 'PRODUCT_NOT_FOUND');
  return mapProduct(result.rows[0]);
}

export async function listCategories() {
  const result = await query('SELECT id_categoria AS id,nombre AS name,descripcion AS description,estado AS status FROM categoria ORDER BY nombre');
  return result.rows;
}

export async function createCategory(input, actor) {
  try {
    return await transaction(async (db) => {
      const created = (await db.query(`INSERT INTO categoria(nombre,descripcion) VALUES ($1,$2)
        RETURNING id_categoria AS id,nombre AS name,descripcion AS description,estado AS status`, [input.name, input.description || null])).rows[0];
      await audit(db, { ...actor, action: 'CATEGORIA_CREADA', description: `Categoría ${created.id} "${created.name}" creada` });
      return created;
    });
  } catch (error) {
    if (error.code === '23505') throw new AppError('La categoría ya existe.', 409, 'DUPLICATE_CATEGORY');
    throw error;
  }
}

export async function updateCategory(id, input, actor) {
  try {
    return await transaction(async (db) => {
      const before = await db.query('SELECT nombre,descripcion,estado FROM categoria WHERE id_categoria=$1 FOR UPDATE', [id]);
      if (!before.rowCount) throw new AppError('Categoría no encontrada.', 404, 'CATEGORY_NOT_FOUND');
      const result = await db.query(`UPDATE categoria SET nombre=COALESCE($2,nombre),descripcion=COALESCE($3,descripcion),
        estado=COALESCE($4,estado) WHERE id_categoria=$1
        RETURNING id_categoria AS id,nombre AS name,descripcion AS description,estado AS status`,
      [id, input.name, input.description, input.active == null ? null : input.active ? 'ACTIVO' : 'INACTIVO']);
      const after = result.rows[0];
      const old = before.rows[0];
      const changes = [
        old.nombre !== after.name && `nombre "${old.nombre}" -> "${after.name}"`,
        (old.descripcion ?? null) !== (after.description ?? null) && 'descripción',
        old.estado !== after.status && `estado ${old.estado} -> ${after.status}`,
      ].filter(Boolean);
      await audit(db, { ...actor, action: 'CATEGORIA_ACTUALIZADA',
        description: `Categoría ${id} actualizada: ${changes.length ? changes.join(', ') : 'sin cambios'}` });
      return after;
    });
  } catch (error) {
    if (error.code === '23505') throw new AppError('La categoría ya existe.', 409, 'DUPLICATE_CATEGORY');
    throw error;
  }
}
