import { ProductRepository } from './repositories/product.repository.js';
import { createCatalogService } from './services/catalog.service.js';

export const catalogService = createCatalogService({
  productRepository: new ProductRepository(),
});
