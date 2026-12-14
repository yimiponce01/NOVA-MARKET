import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { parseInt8, PG_TYPE_INT8 } from '../src/config/database.js';

test('H8 los BIGINT de PostgreSQL se entregan como número JavaScript', () => {
  assert.equal(pg.types.getTypeParser(PG_TYPE_INT8), parseInt8);
  assert.equal(parseInt8('12'), 12);
  assert.equal(parseInt8('0'), 0);
  assert.equal(parseInt8('9007199254740991'), Number.MAX_SAFE_INTEGER);
  assert.equal(parseInt8(null), null);
});

test('H8 un BIGINT fuera del rango seguro falla explícitamente en vez de perder precisión', () => {
  assert.throws(() => parseInt8('9007199254740993'), RangeError);
  assert.throws(() => parseInt8('-9007199254740993'), RangeError);
});
