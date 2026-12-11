import { env } from './config/env.js';
import { ProductRepository } from './repositories/product.repository.js';
import { createCatalogService } from './services/catalog.service.js';
import { createPaymentProcessor } from './services/payments/payment-processor.factory.js';

export const catalogService = createCatalogService({
  productRepository: new ProductRepository(),
});

export const paymentProcessor = createPaymentProcessor(env.paymentDriver, {
  gatewayUrl: env.paymentGatewayUrl,
  hasToken: Boolean(env.paymentGatewayToken),
});
