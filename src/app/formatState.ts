import { FORMATS } from '../compose/format';
import { PRESETS } from '../compose/layout';
import type { FormatId, LayoutNode } from '../compose/types';
import { liveLayout } from '../live/looks';
import type { Size } from './fit';

/** 每種畫面各記一份拼版：切過去再切回來，原本排好的還在。 */
export type Roots = Record<FormatId, LayoutNode>;

function preset(id: string): LayoutNode {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`unknown preset: ${id}`);
  return p.build();
}

/** 打開時的拼版。直式：上下兩格換成彈奏用的 look（鋼琴捲、鼓格）；滿版：六格牆。 */
export function initialRoots(): Roots {
  return { reel: liveLayout(preset('stack')), wall: preset('wall-six') };
}

/** 只換掉一種畫面的拼版，另一種原封不動（同一個物件）。 */
export function withRoot(
  roots: Roots,
  format: FormatId,
  update: LayoutNode | ((root: LayoutNode) => LayoutNode),
): Roots {
  const next = typeof update === 'function' ? update(roots[format]) : update;
  return next === roots[format] ? roots : { ...roots, [format]: next };
}

/** 進彈奏模式：兩種畫面的拼版都過一次 liveLayout，免得有格子不跟著鍵盤動。 */
export function liveRoots(roots: Roots): Roots {
  return { reel: liveLayout(roots.reel), wall: liveLayout(roots.wall) };
}

/** 畫布要守的比例。滿版進全螢幕時是 null：照螢幕自己的形狀鋪滿。 */
export function canvasAspect(format: FormatId, presenting: boolean): Size | null {
  return presenting && format === 'wall' ? null : FORMATS[format].aspect;
}
