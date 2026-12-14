import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, BUSINESS_UTC_OFFSET_MINUTES, businessDate, businessDateSql, businessDayStartUtc, businessHourSql,
  businessMonthRange, businessRangeUtc, businessWeekStart, isBusinessDate, pushBusinessRange,
} from '../src/utils/business-time.js';

test('Lima es UTC-5 fijo', () => {
  assert.equal(BUSINESS_UTC_OFFSET_MINUTES, -300);
});

test('día comercial antes y después de la medianoche de Lima', () => {
  // 23:59 del 13/12 en Lima = 04:59 UTC del 14/12.
  assert.equal(businessDate(new Date('2026-12-14T04:59:59Z')), '2026-12-13');
  // 00:00 del 14/12 en Lima = 05:00 UTC.
  assert.equal(businessDate(new Date('2026-12-14T05:00:00Z')), '2026-12-14');
  // 19:28 del 13/12 en Lima (00:28 UTC del 14/12) sigue siendo el 13.
  assert.equal(businessDate(new Date('2026-12-14T00:28:47Z')), '2026-12-13');
  assert.equal(businessDate(new Date('2027-01-01T04:00:00Z')), '2026-12-31');
});

test('rangos UTC sin zona con el día final inclusivo', () => {
  assert.equal(businessDayStartUtc('2026-12-13'), '2026-12-13 05:00:00');
  assert.deepEqual(businessRangeUtc({ from: '2026-12-13', to: '2026-12-13' }), { start: '2026-12-13 05:00:00', end: '2026-12-14 05:00:00' });
  assert.deepEqual(businessRangeUtc({ to: '2026-12-31' }), { start: null, end: '2027-01-01 05:00:00' });
  assert.deepEqual(businessRangeUtc({}), { start: null, end: null });
  assert.deepEqual(businessRangeUtc({ from: '', to: undefined }), { start: null, end: null });
});

test('filtros de fecha inválidos responden 422', () => {
  for (const filters of [{ from: '2026-13-01' }, { to: '2026-02-29' }, { from: '13/12/2026' }, { from: ['2026-01-01'] }, { from: '2026-12-14', to: '2026-12-13' }]) {
    assert.throws(() => businessRangeUtc(filters), (error) => error.status === 422 && error.code === 'INVALID_DATE_FILTER');
  }
  assert.equal(isBusinessDate('2028-02-29'), true);
});

test('pushBusinessRange añade condiciones sargables sobre la columna', () => {
  const where = ['1=1'];
  const params = ['x'];
  pushBusinessRange(where, params, 'v.fecha_hora', { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(where, ['1=1', 'v.fecha_hora >= $2::timestamp', 'v.fecha_hora < $3::timestamp']);
  assert.deepEqual(params, ['x', '2026-12-01 05:00:00', '2027-01-01 05:00:00']);
});

test('expresiones SQL de agrupación por día y hora de Lima', () => {
  assert.equal(businessDateSql('v.fecha_hora'), "(v.fecha_hora - INTERVAL '300 minutes')::date");
  assert.equal(businessHourSql('fecha_hora'), "EXTRACT(HOUR FROM fecha_hora - INTERVAL '300 minutes')");
});

test('semanas y meses comerciales', () => {
  assert.equal(businessWeekStart('2026-12-13'), '2026-12-07'); // domingo -> lunes anterior
  assert.equal(businessWeekStart('2026-12-14'), '2026-12-14'); // lunes
  assert.deepEqual(businessMonthRange('2026-12-13'), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(businessMonthRange('2028-02-10'), { from: '2028-02-01', to: '2028-02-29' });
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  const month = businessMonthRange('2026-11-15');
  assert.deepEqual(businessRangeUtc(month), { start: '2026-11-01 05:00:00', end: '2026-12-01 05:00:00' });
});
