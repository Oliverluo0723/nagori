import { mulberry32 } from '../looks/prng';
import type { Finish } from './types';

/**
 * 質感層的純計算：這一幀要蓋多少、顆粒用哪一張。不碰畫布（那一半在 finish-canvas.ts）。
 * 同樣的輸入永遠得到同樣的結果：不讀 Date、不用 Math.random。
 */

/** 顆粒每秒換幾次。每幀都換會像電視雪花，壓縮後也會糊成一團。 */
export const GRAIN_FPS = 12;
/** 預先產生幾張雜訊圖輪流用。 */
export const GRAIN_TILES = 8;
/** 一張雜訊圖的邊長（格數）；每格在 1080 短邊的輸出上是 GRAIN_CELL px。 */
export const GRAIN_TILE_SIZE = 128;
export const GRAIN_CELL = 2;

/** 這一幀要蓋的質感。四種效果的值 = 主題配方的份量 × 畫面的質感強度。 */
export interface FinishPlan {
  bloom: number;
  grain: number;
  vignette: number;
  fiber: number;
  /** min(w, h) / 1080：所有尺寸以輸出短邊 1080 為準，預覽等比縮 */
  scale: number;
  /** 用第幾張雜訊圖，0..GRAIN_TILES-1 */
  tile: number;
  /** 雜訊圖的偏移，0..1（以一張圖的邊長為 1） */
  grainX: number;
  grainY: number;
}

/** 在 2D canvas 上蓋質感的東西；預覽和輸出各持有一個。 */
export interface Finisher {
  apply(ctx: CanvasRenderingContext2D, w: number, h: number, plan: FinishPlan): void;
  destroy(): void;
}

/** 第 t 秒的顆粒：第幾張圖、偏移多少。只由 t 決定；t 小於 0 或不是數字當成 0。 */
export function grainFrame(t: number): { tile: number; x: number; y: number } {
  const sec = Number.isFinite(t) ? Math.max(0, t) : 0;
  // 加一點點：30 fps 的幀時間乘 12 可能是 1.9999999，不能掉回上一張
  const n = Math.floor(sec * GRAIN_FPS + 1e-6);
  const rng = mulberry32(Math.imul(n + 1, 0x9e3779b1));
  return { tile: n % GRAIN_TILES, x: rng(), y: rng() };
}

/** 強度 ≤ 0、不是數字，或四項都是 0 → null（不蓋）。強度大於 1 當 1。 */
export function finishPlan(
  recipe: Finish,
  amount: number,
  t: number,
  w: number,
  h: number,
): FinishPlan | null {
  if (!(amount > 0)) return null;
  const a = Math.min(1, amount);
  const bloom = recipe.bloom * a;
  const grain = recipe.grain * a;
  const vignette = recipe.vignette * a;
  const fiber = recipe.fiber * a;
  if (!(bloom > 0 || grain > 0 || vignette > 0 || fiber > 0)) return null;
  const g = grainFrame(t);
  return {
    bloom,
    grain,
    vignette,
    fiber,
    scale: Math.max(1, Math.min(w, h)) / 1080,
    tile: g.tile,
    grainX: g.x,
    grainY: g.y,
  };
}

/** 第 index 張雜訊圖的 RGBA：每格不是純白就是純黑，alpha 是深淺。 */
export function noiseTile(index: number, size = GRAIN_TILE_SIZE): Uint8ClampedArray {
  const rng = mulberry32(Math.imul(index + 1, 0x85ebca6b));
  const out = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < out.length; i += 4) {
    const r = rng();
    const v = r < 0.5 ? 0 : 255;
    out[i] = v;
    out[i + 1] = v;
    out[i + 2] = v;
    out[i + 3] = Math.round(Math.abs(r - 0.5) * 2 * 255);
  }
  return out;
}
