import type { Cell, FormatId, LayoutNode, Split } from './types';

/** 回傳 [0, 1) 的亂數；骰子一律用固定種子的（mulberry32），不用 Math.random。 */
export type Rand = () => number;

/** 骨架的一節：一格，或一條切線。ratios 是這條切線可以用的比例，抽的時候挑一個。 */
export type Bone = 'cell' | { direction: Split['direction']; ratios: number[]; a: Bone; b: Bone };

/** 骰子用的拼版骨架：只有切法，沒有 look。 */
export interface Skeleton {
  id: string;
  /** 屬於哪種畫面 */
  format: FormatId;
  bone: Bone;
}

/** 骨架剛建好時每格先放的 look；骰子會再換掉。 */
export const PLACEHOLDER_LOOK = 'rings';

const c: Bone = 'cell';
const row = (ratios: number[], a: Bone, b: Bone): Bone => ({ direction: 'row', ratios, a, b });
const col = (ratios: number[], a: Bone, b: Bone): Bone => ({ direction: 'column', ratios, a, b });
/** 左右對半的兩格、上下對半的兩格 */
const pair = () => row([0.5], c, c);
const stack = () => col([0.5], c, c);
/** 等寬的三欄 */
const trio = () => row([1 / 3], c, pair());

/**
 * 骨架庫：每種畫面 12 個，2 到 6 格（一格不骰，按「一格」就有）。
 * 抽到之後還會隨機左右／上下鏡像，所以「大的在上」和「大的在下」只要寫一個。
 * 每一格都要過品質下限（長邊 ≤ 短邊 × 3.2、面積 ≥ 格子區的 8%），skeletons.test.ts 守著。
 */
export const SKELETONS: Skeleton[] = [
  // 直式：格子區 972×1392，偏高。整條直的窄欄會太細，所以左右切只用對半附近
  { id: 'r-stack2', format: 'reel', bone: col([0.4, 0.5, 0.6], c, c) },
  { id: 'r-stack3', format: 'reel', bone: col([1 / 3, 0.45], c, stack()) },
  { id: 'r-top-pair', format: 'reel', bone: col([0.55, 0.62], c, pair()) },
  { id: 'r-top-trio', format: 'reel', bone: col([0.6, 0.66], c, trio()) },
  { id: 'r-grid4', format: 'reel', bone: col([0.5], pair(), pair()) },
  {
    id: 'r-stagger4',
    format: 'reel',
    bone: col([0.5], row([0.4, 0.6], c, c), row([0.4, 0.6], c, c)),
  },
  { id: 'r-side3', format: 'reel', bone: row([0.55, 0.6], c, col([1 / 3], c, stack())) },
  { id: 'r-side2', format: 'reel', bone: row([0.5], c, col([0.4, 0.5, 0.6], c, c)) },
  { id: 'r-banner-grid', format: 'reel', bone: col([0.3], c, col([0.5], pair(), pair())) },
  { id: 'r-banner-side', format: 'reel', bone: col([0.28, 0.34], c, row([0.4, 0.5], c, c)) },
  { id: 'r-nest4', format: 'reel', bone: row([0.5], c, col([0.5, 0.6], c, pair())) },
  { id: 'r-grid6', format: 'reel', bone: col([1 / 3], pair(), col([0.5], pair(), pair())) },

  // 滿版：格子區 1872×975，偏寬。整條橫的窄帶會太扁，所以上下切的大格至少佔六成多
  { id: 'w-halves', format: 'wall', bone: row([0.4, 0.5, 0.6], c, c) },
  { id: 'w-triptych', format: 'wall', bone: trio() },
  { id: 'w-center', format: 'wall', bone: row([0.25], c, row([2 / 3], c, c)) },
  { id: 'w-main-pair', format: 'wall', bone: row([0.6, 0.66], c, stack()) },
  { id: 'w-main-trio', format: 'wall', bone: row([0.62, 0.66], c, col([1 / 3], c, stack())) },
  { id: 'w-main-grid', format: 'wall', bone: row([0.5], c, col([0.5], pair(), pair())) },
  { id: 'w-grid4', format: 'wall', bone: col([0.5], pair(), pair()) },
  {
    id: 'w-stagger4',
    format: 'wall',
    bone: col([0.5], row([0.4, 0.6], c, c), row([0.4, 0.6], c, c)),
  },
  { id: 'w-columns4', format: 'wall', bone: row([0.5], pair(), pair()) },
  { id: 'w-wall6', format: 'wall', bone: col([0.5], trio(), trio()) },
  { id: 'w-top-trio', format: 'wall', bone: col([0.64, 0.68], c, trio()) },
  { id: 'w-flank5', format: 'wall', bone: row([0.25], stack(), row([2 / 3], c, stack())) },
];

/** 這種畫面的骨架。 */
export function skeletonsFor(format: FormatId): Skeleton[] {
  return SKELETONS.filter((s) => s.format === format);
}

/** 這副骨架有幾格。 */
export function boneCells(bone: Bone): number {
  return bone === 'cell' ? 1 : boneCells(bone.a) + boneCells(bone.b);
}

/**
 * 把骨架變成切格樹：隨機左右鏡像、隨機上下鏡像，每條切線從候選比例挑一個。
 * 取亂數的順序固定（左右、上下，再照骨架的前序一條切線一次），同樣的亂數得到同樣的樹。
 * 格子照鏡像後的前序編號 c1、c2…，切線 s1、s2…；look 先放 PLACEHOLDER_LOOK。
 */
export function buildSkeleton(sk: Skeleton, rand: Rand): LayoutNode {
  const mirrorX = rand() < 0.5;
  const mirrorY = rand() < 0.5;
  let cells = 0;
  let splits = 0;

  type Shape = 'cell' | { direction: Split['direction']; ratio: number; a: Shape; b: Shape };
  const shape = (bone: Bone): Shape => {
    if (bone === 'cell') return 'cell';
    const picked =
      bone.ratios[Math.min(bone.ratios.length - 1, Math.floor(rand() * bone.ratios.length))];
    const a = shape(bone.a);
    const b = shape(bone.b);
    const mirrored = bone.direction === 'row' ? mirrorX : mirrorY;
    return mirrored
      ? { direction: bone.direction, ratio: 1 - picked, a: b, b: a }
      : { direction: bone.direction, ratio: picked, a, b };
  };
  const number = (s: Shape): LayoutNode => {
    if (s === 'cell') {
      cells += 1;
      const cell: Cell = { kind: 'cell', id: `c${cells}`, lookId: PLACEHOLDER_LOOK, params: {} };
      return cell;
    }
    splits += 1;
    const id = `s${splits}`;
    const a = number(s.a);
    const b = number(s.b);
    return { kind: 'split', id, direction: s.direction, ratio: s.ratio, a, b };
  };
  return number(shape(sk.bone));
}
