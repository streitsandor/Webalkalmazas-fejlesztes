const { test } = require('node:test');
const assert = require('node:assert/strict');
const { aggregate, normalizeStatus } = require('../js/statistics.js');

const meeting = (day, hour, status) => ({
  createdAtUtc: new Date(2026, 10, day, hour).toISOString(),
  status
});

const records = [
  meeting(20, 8, 'completed'),
  meeting(20, 10, 'done'),
  meeting(21, 8, 'completed'),
  meeting(21, 10, 'running'),
  meeting(21, 11, 'queued'),
  meeting(21, 12, 'failed'),
  meeting(21, 13, 'completed_with_errors'),
  meeting(22, 8, 'cancelled'),
  meeting(22, 10, 'unknown'),
  meeting(22, 11, 'running')
];

// Ismert 10 rekord összesítését ellenőrzi
test('10 megbeszélésből helyes számlálók készülnek', () => {
  const result = aggregate(records, '2026-11-20', '2026-11-22');
  assert.equal(result.total, 10);
  assert.equal(result.counts.completed, 3);
  assert.equal(result.counts.failed, 2);
  assert.equal(result.inProgress, 3);
  assert.equal(result.completedRatio, 30);
  assert.deepEqual(result.buckets.map(bucket => bucket.count), [2, 5, 3]);
});

// A dátumszűrő módosításával az oszlopdiagram adatai is változnak
test('a dátumszűrés az idősoros diagram adatait frissíti', () => {
  const full = aggregate(records, '2026-11-20', '2026-11-22');
  const filtered = aggregate(records, '2026-11-22', '2026-11-22');
  assert.equal(full.total, 10);
  assert.equal(filtered.total, 3);
  assert.deepEqual(filtered.buckets.map(bucket => bucket.count), [3]);
  assert.throws(() => aggregate(records, '2026-11-23', '2026-11-22'), /záródátum/);
});

// A részben hibásan befejezett feldolgozás nem számít teljesen sikeresnek
test('a completed_with_errors státusz a hibás kategóriába kerül', () => {
  assert.equal(normalizeStatus('completed_with_errors'), 'failed');
  assert.equal(normalizeStatus('completed'), 'completed');
});
