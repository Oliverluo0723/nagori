/**
 * 兩幀之間實際隔了多久（ms）的統計。量掉幀用：畫布模糊這類成本在 GPU 上，
 * 量 JS 花的時間看不出來，要看畫面真的多久更新一次。
 */
export interface GapStats {
  count: number;
  median: number;
  p95: number;
  max: number;
  /** 大於 1.5 倍中位數的間隔數：螢幕是 60 Hz 就以 16.7 ms 為準，120 Hz 就以 8.3 ms 為準 */
  dropped: number;
}

export function gapStats(gaps: number[]): GapStats {
  if (gaps.length === 0) return { count: 0, median: 0, p95: 0, max: 0, dropped: 0 };
  const sorted = [...gaps].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const median = at(0.5);
  return {
    count: sorted.length,
    median,
    p95: at(0.95),
    max: sorted[sorted.length - 1],
    dropped: sorted.filter((g) => g > median * 1.5).length,
  };
}
