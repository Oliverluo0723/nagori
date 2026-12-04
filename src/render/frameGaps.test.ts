import { expect, test } from 'vitest';
import { gapStats } from './frameGaps';

test('穩定的 60 Hz 裡掉一幀', () => {
  const s = gapStats([...Array(99).fill(16.7), 33.4]);
  expect(s).toMatchObject({ count: 100, median: 16.7, max: 33.4, dropped: 1 });
});

test('120 Hz 的螢幕用自己的中位數當標準', () => {
  expect(gapStats(Array(50).fill(8.3)).dropped).toBe(0);
  expect(gapStats([...Array(50).fill(8.3), 16.6]).dropped).toBe(1);
});

test('沒有資料', () => {
  expect(gapStats([])).toEqual({ count: 0, median: 0, p95: 0, max: 0, dropped: 0 });
});
