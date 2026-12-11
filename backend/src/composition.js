import { ProductRepository } from './repositories/product.repository.js';
import { SaleRepository } from './repositories/sale.repository.js';
import { createCatalogService } from './services/catalog.service.js';
import { createSaleCreationService } from './services/sale-creation.service.js';

export const catalogService = createCatalogService({
  productRepository: new ProductRepository(),
});

export const saleCreationService = createSaleCreationService({
  saleRepository: new SaleRepository(),
});
