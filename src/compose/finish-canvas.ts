import { mulberry32 } from '../looks/prng';
import {
  type Finisher,
  type FinishPlan,
  GRAIN_CELL,
  GRAIN_TILE_SIZE,
  GRAIN_TILES,
  noiseTile,
} from './finish';

/**
 * 質感層碰畫布的那一半：每一幀畫完後，在整張 2D canvas 上依序蓋光暈溢出、暗角、紙紋、顆粒。
 * 預覽和輸出用同一段程式，尺寸都乘 plan.scale（以輸出短邊 1080 為準），所以看起來一樣。
 * 暫存畫布第一次用到才建；不隨時間變的（暗角、紙紋）依畫布尺寸存著，尺寸變了才重算。
 */

/** 光暈先縮到幾分之一再模糊：便宜，而且本來就要糊。 */
const BLOOM_DOWN = 4;
/** 光暈的模糊半徑（1080 短邊的輸出上的 px）。 */
const BLOOM_RADIUS = 24;
/** 各效果在強度 1、份量 1 時的不透明度。 */
const BLOOM_ALPHA = 0.7;
const VIGNETTE_ALPHA = 0.6;
const FIBER_ALPHA = 0.5;
const GRAIN_ALPHA = 0.16;
/** 畫布任一邊小於這個就不蓋：拖視窗時會短暫縮到極小，不值得算。 */
const MIN_SIDE = 8;

type Ctx = CanvasRenderingContext2D;

function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: Ctx } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  return { canvas, ctx };
}

/** 紙紋：白底（相乘時不變）上幾層淡斑和稀疏的短纖維。位置用 0..1 的比例，大小張都長一樣。 */
function drawFiber(ctx: Ctx, w: number, h: number, scale: number): void {
  const rng = mulberry32(0x70a9e7);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  const short = Math.min(w, h);
  for (let i = 0; i < 46; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = (0.08 + rng() * 0.3) * short;
    const a = 0.03 + rng() * 0.06;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(70, 58, 40, ${a})`);
    g.addColorStop(1, 'rgba(70, 58, 40, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  // 纖維的數量照 1080×1920 的面積算，預覽縮小時密度看起來一樣
  const count = Math.round((1600 * (w / scale) * (h / scale)) / (1080 * 1920));
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const len = (6 + rng() * 20) * scale;
    const ang = rng() * Math.PI;
    const bend = (rng() - 0.5) * len * 0.5;
    const dx = Math.cos(ang) * len;
    const dy = Math.sin(ang) * len;
    ctx.strokeStyle = `rgba(60, 48, 34, ${0.05 + rng() * 0.11})`;
    ctx.lineWidth = (0.6 + rng() * 0.8) * scale;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      x + dx / 2 - (dy / len) * bend,
      y + dy / 2 + (dx / len) * bend,
      x + dx,
      y + dy,
    );
    ctx.stroke();
  }
}

export function createFinisher(): Finisher {
  let small: { canvas: HTMLCanvasElement; ctx: Ctx } | null = null;
  let blurred: { canvas: HTMLCanvasElement; ctx: Ctx } | null = null;
  let vignette: { w: number; h: number; fill: CanvasGradient } | null = null;
  let fiber: { w: number; h: number; canvas: HTMLCanvasElement } | null = null;
  const tiles: (CanvasPattern | null)[] = Array.from({ length: GRAIN_TILES }, () => null);
  const tileCanvases: HTMLCanvasElement[] = [];

  function bloom(ctx: Ctx, w: number, h: number, plan: FinishPlan): void {
    const bw = Math.max(1, Math.round(w / BLOOM_DOWN));
    const bh = Math.max(1, Math.round(h / BLOOM_DOWN));
    if (!small || small.canvas.width !== bw || small.canvas.height !== bh) {
      small = makeCanvas(bw, bh);
      blurred = makeCanvas(bw, bh);
    }
    if (!blurred) return;
    // 縮小 → 自己乘自己一次（暗的更暗，只留亮處，黑底不會整片被抬亮）
    const s = small.ctx;
    s.globalCompositeOperation = 'copy';
    s.drawImage(ctx.canvas, 0, 0, bw, bh);
    s.globalCompositeOperation = 'multiply';
    s.drawImage(small.canvas, 0, 0);
    const b = blurred.ctx;
    b.globalCompositeOperation = 'copy';
    b.filter = `blur(${((BLOOM_RADIUS * plan.scale) / BLOOM_DOWN).toFixed(2)}px)`;
    b.drawImage(small.canvas, 0, 0);
    b.filter = 'none';
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = Math.min(1, plan.bloom * BLOOM_ALPHA);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(blurred.canvas, 0, 0, w, h);
    ctx.restore();
  }

  function darkenCorners(ctx: Ctx, w: number, h: number, plan: FinishPlan): void {
    if (!vignette || vignette.w !== w || vignette.h !== h) {
      const r = Math.hypot(w, h) / 2;
      const fill = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, r);
      fill.addColorStop(0, 'rgba(0, 0, 0, 0)');
      fill.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
      fill.addColorStop(0.8, 'rgba(0, 0, 0, 0.35)');
      fill.addColorStop(1, 'rgba(0, 0, 0, 1)');
      vignette = { w, h, fill };
    }
    ctx.save();
    ctx.globalAlpha = Math.min(1, plan.vignette * VIGNETTE_ALPHA);
    ctx.fillStyle = vignette.fill;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  function paper(ctx: Ctx, w: number, h: number, plan: FinishPlan): void {
    if (!fiber || fiber.w !== w || fiber.h !== h) {
      const made = makeCanvas(w, h);
      drawFiber(made.ctx, w, h, plan.scale);
      fiber = { w, h, canvas: made.canvas };
    }
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = Math.min(1, plan.fiber * FIBER_ALPHA);
    ctx.drawImage(fiber.canvas, 0, 0, w, h);
    ctx.restore();
  }

  function grain(ctx: Ctx, w: number, h: number, plan: FinishPlan): void {
    let pattern = tiles[plan.tile];
    if (!pattern) {
      const made = makeCanvas(GRAIN_TILE_SIZE, GRAIN_TILE_SIZE);
      const img = made.ctx.createImageData(GRAIN_TILE_SIZE, GRAIN_TILE_SIZE);
      img.data.set(noiseTile(plan.tile));
      made.ctx.putImageData(img, 0, 0);
      tileCanvases.push(made.canvas);
      pattern = ctx.createPattern(made.canvas, 'repeat');
      tiles[plan.tile] = pattern;
    }
    if (!pattern) return;
    const cell = GRAIN_CELL * plan.scale;
    const span = GRAIN_TILE_SIZE * cell;
    pattern.setTransform(
      new DOMMatrix().translate(-plan.grainX * span, -plan.grainY * span).scale(cell),
    );
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = Math.min(1, plan.grain * GRAIN_ALPHA);
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  return {
    apply(ctx, w, h, plan) {
      if (w < MIN_SIDE || h < MIN_SIDE) return;
      if (plan.bloom > 0) bloom(ctx, w, h, plan);
      if (plan.vignette > 0) darkenCorners(ctx, w, h, plan);
      if (plan.fiber > 0) paper(ctx, w, h, plan);
      if (plan.grain > 0) grain(ctx, w, h, plan);
    },
    destroy() {
      // 把畫布縮成 0 讓瀏覽器馬上放掉記憶體
      for (const c of [small?.canvas, blurred?.canvas, fiber?.canvas, ...tileCanvases]) {
        if (c) c.width = c.height = 0;
      }
      small = blurred = null;
      vignette = null;
      fiber = null;
      tiles.fill(null);
      tileCanvases.length = 0;
    },
  };
}
