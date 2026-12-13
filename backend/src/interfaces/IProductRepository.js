/**
 * @typedef {Object} ProductCreateCommand
 * @property {number} categoryId Existing public.categoria.id_categoria.
 * @property {string} code Barcode, unique in public.producto.
 * @property {string} name Product name.
 * @property {string|null|undefined} description Nullable product description.
 * @property {number} price Positive sale price.
 * @property {number} minimumStock Non-negative minimum stock.
 * @property {number|null|undefined} maximumStock Nullable inventory maximum.
 * @property {number} initialStock Non-negative initial quantity.
 * @property {string|null|undefined} location Nullable inventory location.
 * @property {'ACTIVO'} status Product status selected by the application service.
 */

/**
 * @typedef {Object} ProductActor
 * @property {number|string|null} userId Public profile ID (`usuario.id_usuario`), not the Supabase Auth UUID.
 * @property {string|null|undefined} ip Request IP address when available.
 */

/**
 * @typedef {Object} ProductRecord
 * @property {number} id Product ID.
 * @property {string} code Barcode.
 * @property {string} name Product name.
 * @property {string|null} description.
 * @property {number} categoryId.
 * @property {string} category.
 * @property {number} price.
 * @property {number} stock.
 * @property {number} minimumStock.
 * @property {number|null} maximumStock.
 * @property {string|null} location.
 * @property {boolean} active.
 */

/**
 * Runtime port for the product creation use case. The production adapter is
 * assembled in `composition.js`; tests can supply a structural fake.
 */
export class IProductRepository {
  /**
   * Persists a product, its initial inventory, and the creation audit record
   * in one transaction, then maps database columns to a neutral record.
   *
   * @param {ProductCreateCommand} command Validated create command with defaults applied.
   * @param {ProductActor} actor Authenticated database-profile identity and request context.
   * @returns {Promise<ProductRecord>}
   * @throws {Error} Application error 422 `VALIDATION_ERROR` if the category is absent.
   * @throws {Error} Application error 409 `DUPLICATE_CODE` if the barcode already exists.
   * @throws {Error} Unexpected persistence error; the transaction is rolled back.
   */
  async createProduct(_command, _actor) {
    throw new Error('Not implemented');
  }
}
