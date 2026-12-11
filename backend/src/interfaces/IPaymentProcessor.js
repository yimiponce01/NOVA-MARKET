/**
 * Contrato de variabilidad para procesadores de pago (Sesión 25).
 * Permite intercambiar implementación (disabled, mock, gateway) sin modificar sales.service.js.
 */
export class IPaymentProcessor {
  constructor(driver) {
    this.driver = driver;
  }

  async process(_request) {
    throw new Error(`process() debe implementarse para el driver ${this.driver}.`);
  }
}
