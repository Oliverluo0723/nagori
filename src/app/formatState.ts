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

/** 「上一組」：骰子每換一次，把換掉的那份拼版記下來。每種畫面各記各的，最舊的在前。 */
export type History = Record<FormatId, LayoutNode[]>;

/** 每種畫面最多記這麼多步 */
export const HISTORY_LIMIT = 20;

export function emptyHistory(): History {
  return { reel: [], wall: [] };
}

/** 記下一份（骰之前的樣子）；超過上限就丟最舊的。 */
export function pushHistory(h: History, format: FormatId, root: LayoutNode): History {
  return { ...h, [format]: [...h[format], root].slice(-HISTORY_LIMIT) };
}

/** 拿回最後記下的那一份；沒有就什麼都不變（history 是同一個物件、root 是 undefined）。 */
export function popHistory(
  h: History,
  format: FormatId,
): { history: History; root: LayoutNode | undefined } {
  const stack = h[format];
  if (stack.length === 0) return { history: h, root: undefined };
  return { history: { ...h, [format]: stack.slice(0, -1) }, root: stack[stack.length - 1] };
}

/**
 * 按「上一組」：拿回最後記下的那一份。彈奏模式下過一次 liveLayout：
 * 在匯入模式骰的拼版，到彈奏模式才拿回來，裡面不會動的 look 照樣換掉。
 */
export function undoRoot(
  h: History,
  format: FormatId,
  live: boolean,
): { history: History; root: LayoutNode | undefined } {
  const r = popHistory(h, format);
  return r.root && live ? { ...r, root: liveLayout(r.root) } : r;
}

/**
 * 還在用的拼版：畫面上的兩份，加上「上一組」記著的。
 * 判斷哪些圖沒人用時要拿這一份：只看畫面上的，按回上一組時圖已經被放掉了。
 */
export function rootsInUse(roots: Roots, h: History): LayoutNode[] {
  return [roots.reel, roots.wall, ...h.reel, ...h.wall];
}

/** 進彈奏模式：兩種畫面的拼版都過一次 liveLayout，免得有格子不跟著鍵盤動。 */
export function liveRoots(roots: Roots): Roots {
  return { reel: liveLayout(roots.reel), wall: liveLayout(roots.wall) };
}

/** 畫布要守的比例。滿版進全螢幕時是 null：照螢幕自己的形狀鋪滿。 */
export function canvasAspect(format: FormatId, presenting: boolean): Size | null {
  return presenting && format === 'wall' ? null : FORMATS[format].aspect;
}
