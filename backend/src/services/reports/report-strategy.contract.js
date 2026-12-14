/**
 * Structural contract shared by report strategies.
 * Concrete strategies expose a `type` and implement
 * `generate(filters, queryExecutor, context)` returning either:
 *   - an array of report rows (the four original strategies), or
 *   - an object `{ rows, ...extra }` (analysis strategies), where `rows` is the
 *     flat table used by CSV export and `extra` carries summary, series,
 *     projections and comparisons for the UI.
 * `recordsHistory` decides whether an interactive (JSON) generation inserts a
 * row into `reporte`. Exports always record one row.
 */
export class ReportStrategy {
  constructor(type, { recordsHistory = true } = {}) {
    this.type = type;
    this.recordsHistory = recordsHistory;
  }

  async generate(_filters, _queryExecutor, _context) {
    throw new Error(`generate() must be implemented by the ${this.type} report strategy.`);
  }

  /** Normalizes both result shapes to `{ rows, ...extra }`. */
  static normalize(result) {
    if (Array.isArray(result)) return { rows: result };
    if (!result || !Array.isArray(result.rows)) throw new Error('Report strategies must return rows.');
    return result;
  }
}
