import { ProductRepository } from './repositories/product.repository.js';
import { createCatalogService } from './services/catalog.service.js';
import { env } from './config/env.js';
import { createPaymentProcessor } from './services/payments/payment-processor.factory.js';
import { SaleRepository } from './repositories/sale.repository.js';
import { createSaleCreationService } from './services/sale-creation.service.js';
import { getSale } from './services/sales.service.js';

export const catalogService = createCatalogService({
  productRepository: new ProductRepository(),
});

export const paymentProcessor = createPaymentProcessor(env.paymentDriver);

export const saleCreationService = createSaleCreationService({
  saleRepository: new SaleRepository(),
  getSale,
});
