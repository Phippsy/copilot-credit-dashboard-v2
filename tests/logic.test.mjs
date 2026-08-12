import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregate,
  budgetStatus,
  cumulativeSeries,
  forecastCrossingDay,
  forecastUsage,
  oldestSupportedMonthUtc,
  parseMonth,
  trailingAverage,
} from '../logic.mjs';

const NOW = new Date('2026-08-12T12:00:00Z');
const daily = Array.from({ length: 12 }, (_, i) => ({ day: i + 1, credits: 100 }));

test('parseMonth validates month format', () => {
  assert.deepEqual(parseMonth('2026-08'), { year: 2026, month: 8 });
  assert.throws(() => parseMonth('2026-13'));
});

test('oldest supported month covers a 24 month inclusive window', () => {
  assert.equal(oldestSupportedMonthUtc(NOW), '2024-09');
});

test('aggregate sums GitHub AI credit fields safely', () => {
  const result = aggregate([
    { grossQuantity: 100, grossAmount: 1, netQuantity: 80, netAmount: 0.8, discountQuantity: 20, discountAmount: 0.2 },
    { grossQuantity: 50, grossAmount: 0.5, netQuantity: 50, netAmount: 0.5 },
  ]);
  assert.equal(result.credits, 150);
  assert.equal(result.grossAmount, 1.5);
  assert.equal(result.netAmount, 1.3);
});

test('trailing average excludes the partial current day', () => {
  const withSpikeToday = daily.map((d) => d.day === 12 ? { ...d, credits: 1000 } : d);
  assert.equal(trailingAverage(withSpikeToday, 2026, 8, 7, NOW), 100);
});

test('forecast uses completed-day recent pace plus actual month-to-date total', () => {
  const forecast = forecastUsage(1200, daily, 2026, 8, NOW);
  assert.equal(forecast.base, 3100); // 1200 actual + 19 full days * 100
  assert.equal(forecast.low, 3100);
  assert.equal(forecast.high, 3100);
  assert.equal(forecast.confidence, 'High');
});

test('forecast range widens when recent pace changes materially', () => {
  const variable = Array.from({ length: 12 }, (_, i) => ({ day: i + 1, credits: i < 8 ? 50 : 200 }));
  const total = variable.reduce((s, d) => s + d.credits, 0);
  const forecast = forecastUsage(total, variable, 2026, 8, NOW);
  assert.ok(forecast.high > forecast.low);
  assert.notEqual(forecast.confidence, 'High');
});

test('budget status identifies likely overrun', () => {
  const forecast = forecastUsage(1200, daily, 2026, 8, NOW);
  const status = budgetStatus(1200, 2000, forecast, 2026, 8, NOW);
  assert.equal(status.key, 'bad');
  assert.equal(status.label, 'Likely over');
});

test('crossing day reports a projected in-month overrun', () => {
  const result = forecastCrossingDay(1200, daily, 2000, 2026, 8, NOW);
  assert.deepEqual(result, { day: 20, projected: true });
});

test('cumulative series fills missing days', () => {
  assert.deepEqual(cumulativeSeries([{ day: 1, credits: 10 }, { day: 3, credits: 5 }], 3), [
    { day: 1, credits: 10 },
    { day: 2, credits: 10 },
    { day: 3, credits: 15 },
  ]);
});
