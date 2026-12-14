import { transaction } from '../config/database.js';
import { IProductRepository } from '../interfaces/IProductRepository.js';
import { AppError } from '../utils/AppError.js';
import { insertAuditRecord } from './audit.repository.js';
import { formatSku, SKU_MAX_ATTEMPTS } from '../domain/product.js';

export class ProductRepository extends IProductRepository {
  async createProduct(command, actor) {
    try {
      return await transaction(async (db) => {
        const category = await db.query(
          'SELECT id_categoria FROM categoria WHERE id_categoria=$1',
          [command.categoryId],
        );
        if (!category.rowCount) {
          throw new AppError(
            'La categoría seleccionada no existe.',
            422,
            'VALIDATION_ERROR',
            { fieldErrors: { categoryId: ['La categoría seleccionada no existe.'] } },
          );
        }

        const values = (code) => [
          command.categoryId,
          code,
          command.name,
          command.description || null,
          command.price,
          command.minimumStock,
          command.status,
        ];
        let product;
        let code = command.code;
        if (code) {
          product = await db.query(`INSERT INTO producto
            (id_categoria,codigo_barra,nombre,descripcion,precio_venta,stock_minimo,estado)
            VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id_producto`, values(code));
        } else {
          // SKU automático: la secuencia nunca repite valores entre transacciones concurrentes;
          // ON CONFLICT salta los códigos ya escritos a mano. UNIQUE(codigo_barra) sigue vigente.
          for (let attempt = 0; attempt < SKU_MAX_ATTEMPTS && !product?.rowCount; attempt += 1) {
            const next = await db.query(`SELECT nextval('public.producto_sku_seq') AS value`);
            code = formatSku(next.rows[0].value);
            // Salta los códigos ya escritos a mano; ON CONFLICT cubre la carrera con un alta manual concurrente.
            if ((await db.query('SELECT 1 FROM producto WHERE codigo_barra=$1', [code])).rowCount) continue;
            product = await db.query(`INSERT INTO producto
              (id_categoria,codigo_barra,nombre,descripcion,precio_venta,stock_minimo,estado)
              VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (codigo_barra) DO NOTHING RETURNING id_producto`, values(code));
          }
          if (!product?.rowCount) throw new AppError('No se pudo generar un SKU libre.', 409, 'SKU_GENERATION_FAILED');
        }
        const productId = product.rows[0].id_producto;
        await db.query(`INSERT INTO inventario
          (id_producto,stock_actual,stock_minimo,stock_maximo,ubicacion)
          VALUES ($1,$2,$3,$4,$5)`,
        [
          productId,
          command.initialStock,
          command.minimumStock,
          command.maximumStock ?? null,
          command.location || null,
        ]);
        if (command.initialStock > 0) {
          // Saldo de apertura: el stock del producto se puede reconstruir sumando sus movimientos.
          await db.query(`INSERT INTO movimiento_inventario
            (id_producto,id_usuario,tipo_movimiento,cantidad,motivo,referencia,direccion,stock_resultante)
            VALUES ($1,$2,'INGRESO',$3,'Stock inicial (apertura)',$4,'ENTRADA',$3)`,
          [productId, actor.userId, command.initialStock, `APERTURA-${productId}`]);
        }
        await insertAuditRecord(db, { ...actor, action: 'PRODUCTO_CREADO',
          description: `Producto ${code} creado${command.code ? '' : ' (SKU automático)'}` });

        const created = await db.query(`SELECT p.*,c.nombre AS categoria,i.stock_actual,
          i.stock_minimo AS stock_minimo_inventario,i.stock_maximo,i.ubicacion
          FROM producto p JOIN categoria c ON c.id_categoria=p.id_categoria
          LEFT JOIN inventario i ON i.id_producto=p.id_producto WHERE p.id_producto=$1`, [productId]);
        const row = created.rows[0];
        return {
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
          active: row.estado === 'ACTIVO',
        };
      });
    } catch (error) {
      if (error.code === '23505') {
        throw new AppError('El código de barras ya está registrado.', 409, 'DUPLICATE_CODE');
      }
      if (error.code === '23503') {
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
}
