/**
 * Structural contract shared by report strategies.
 * Concrete strategies expose a `type` and implement
 * `generate(filters, queryExecutor)` returning report rows.
 */
export class ReportStrategy {
  constructor(type) {
    this.type = type;
  }

  async generate(_filters, _queryExecutor) {
    throw new Error(`generate() must be implemented by the ${this.type} report strategy.`);
  }
}
