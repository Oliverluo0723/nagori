import { expect, test } from 'vitest';
import {
  finishPlan,
  GRAIN_FPS,
  GRAIN_TILE_SIZE,
  GRAIN_TILES,
  grainFrame,
  noiseTile,
} from './finish';

const dark = { bloom: 0.6, grain: 0.5, vignette: 0.5, fiber: 0 };

test('強度 0、負數、NaN、配方全 0：不蓋', () => {
  expect(finishPlan(dark, 0, 1, 1080, 1920)).toBeNull();
  expect(finishPlan(dark, -1, 1, 1080, 1920)).toBeNull();
  expect(finishPlan(dark, Number.NaN, 1, 1080, 1920)).toBeNull();
  expect(finishPlan({ bloom: 0, grain: 0, vignette: 0, fiber: 0 }, 1, 1, 1080, 1920)).toBeNull();
});

test('各效果 = 份量 × 強度；強度超過 1 當 1', () => {
  expect(finishPlan(dark, 0.5, 0, 1080, 1920)).toMatchObject({
    bloom: 0.3,
    grain: 0.25,
    vignette: 0.25,
    fiber: 0,
    scale: 1,
  });
  expect(finishPlan(dark, 2, 0, 1080, 1920)).toMatchObject({ bloom: 0.6, grain: 0.5 });
});

test('尺寸的基準是輸出的短邊 1080', () => {
  expect(finishPlan(dark, 1, 0, 540, 960)?.scale).toBe(0.5);
  expect(finishPlan(dark, 1, 0, 1920, 1080)?.scale).toBe(1);
  const tiny = finishPlan(dark, 1, 0, 1, 1);
  expect(tiny && Number.isFinite(tiny.scale) && tiny.scale > 0).toBe(true);
});

test('顆粒只由 t 決定，每秒換 12 次', () => {
  expect(grainFrame(1.0)).toEqual(grainFrame(1.05));
  expect(grainFrame(1.0)).not.toEqual(grainFrame(1.1));
  // 30 fps 輸出的第 5 幀正好落在第 2 張的開頭：浮點誤差不能讓它掉回上一張
  expect(grainFrame(5 / 30)).toEqual(grainFrame(2 / 12 + 0.01));
});

test('t 小於 0 或不是數字：當成 0', () => {
  expect(grainFrame(-3)).toEqual(grainFrame(0));
  expect(grainFrame(Number.NaN)).toEqual(grainFrame(0));
});

test('連續 10 秒：值都在範圍內，相鄰兩張不一樣', () => {
  let prev = grainFrame(0);
  for (let n = 1; n < 120; n++) {
    const g = grainFrame((n + 0.5) / GRAIN_FPS);
    expect(Number.isInteger(g.tile) && g.tile >= 0 && g.tile < GRAIN_TILES).toBe(true);
    expect(g.x >= 0 && g.x < 1 && g.y >= 0 && g.y < 1).toBe(true);
    expect(g).not.toEqual(prev);
    prev = g;
  }
});

test('plan 帶著那一刻的顆粒', () => {
  const g = grainFrame(3.2);
  expect(finishPlan(dark, 1, 3.2, 1080, 1920)).toMatchObject({
    tile: g.tile,
    grainX: g.x,
    grainY: g.y,
  });
});

test('雜訊圖：固定、每張不同、只有黑白', () => {
  const a = noiseTile(0);
  expect(a).toHaveLength(GRAIN_TILE_SIZE * GRAIN_TILE_SIZE * 4);
  expect(noiseTile(0)).toEqual(a);
  expect(noiseTile(1)).not.toEqual(a);
  let mixed = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (!(a[i] === 0 || a[i] === 255) || a[i + 1] !== a[i] || a[i + 2] !== a[i]) mixed++;
  }
  expect(mixed).toBe(0);
});
