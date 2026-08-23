import assert from "node:assert/strict";
import test from "node:test";
import { getTrendAxisTicks, getTrendBarHeight } from "./trendChart.js";
import { formatCompactMoney } from "./format.js";

test("trend axis ticks include the maximum and zero with even spacing", () => {
  assert.deepEqual(getTrendAxisTicks(100, 5), [100, 80, 60, 40, 20, 0]);
});

test("trend axis and bars stay stable for empty or invalid values", () => {
  assert.deepEqual(getTrendAxisTicks(0, 5), [1, 0.8, 0.6, 0.4, 0.2, 0]);
  assert.equal(getTrendBarHeight(null, 100), 0);
  assert.equal(getTrendBarHeight(50, 0), 0);
  assert.equal(getTrendBarHeight(150, 100), 100);
});

test("trend bar heights preserve linear proportions", () => {
  assert.equal(getTrendBarHeight(25, 100), 25);
  assert.equal(getTrendBarHeight(-10, 100), 0);
});

test("compact money uses yuan, ten-thousand, and hundred-million units", () => {
  assert.equal(formatCompactMoney(1200), "¥1,200.00");
  assert.equal(formatCompactMoney(12_000), "¥1.2万");
  assert.equal(formatCompactMoney(120_000_000), "¥1.2亿");
});
