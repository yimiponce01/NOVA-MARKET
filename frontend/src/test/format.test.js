import { describe, expect, it } from 'vitest';
import { dateOnly, dateTime } from '../utils/format.js';

describe('formato de fechas en hora de Lima', () => {
  it('muestra un instante UTC en la hora de Lima, aunque cruce la medianoche UTC', () => {
    // 14/12 00:28 UTC = 13/12 19:28 en Lima.
    const text = dateTime('2026-12-14T00:28:47.000Z');
    expect(text).toMatch(/13\/12\/26/);
    expect(text).toMatch(/7:28/);
    expect(dateTime(null)).toBe('—');
    expect(dateTime('no-es-fecha')).toBe('—');
  });

  it('muestra fechas de calendario (DATE) sin desplazarlas un día', () => {
    expect(dateOnly('2027-01-12')).toMatch(/12\/01\/(20)?27/);
    expect(dateOnly('2026-12-01')).toMatch(/^0?1\/12\/(20)?26$/);
    expect(dateOnly(undefined)).toBe('—');
    expect(dateOnly('12/01/2027')).toBe('—');
  });
});
