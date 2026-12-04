import type { Readings } from '../analysis/types';
import { FORMATS } from '../compose/format';
import { cellsOf, layoutTree, setCellLook } from '../compose/layout';
import { boneCells, buildSkeleton, type Rand, skeletonsFor } from '../compose/skeletons';
import type { Cell, FormatId, LayoutNode } from '../compose/types';
import { LIVE_LOOK_IDS } from '../live/looks';
import { type LookGroupId, lookGroup } from '../looks/groups';
import { mulberry32 } from '../looks/prng';
import { looks } from '../looks/registry';

/**
 * 骰子：隨機換拼版與 look。全部是純函式，亂數只從種子來（mulberry32），
 * 同一個種子骰出同一組；種子由按鈕那邊在按下去的時候取。
 */

/** 抽過某一組之後，同組其他 look 的權重乘這個數：盡量每格聽不同的東西，但不硬性規定。 */
const SAME_GROUP_WEIGHT = 0.25;
/** 骰出來的切法跟現在一樣就重抽，最多這麼多次。 */
const RESHAPE_TRIES = 8;

const ALL_LOOK_IDS = Object.values(looks)
  .sort((a, b) => a.number - b.number)
  .map((lk) => lk.id);

/** 這首歌有哪幾組的資料。綜合組同時聽很多種，少一兩種也畫得出東西，一律算有。 */
function groupsWithData(r: Readings): Set<LookGroupId> {
  const has = new Set<LookGroupId>(['mix']);
  if (r.drums.length > 0) has.add('drums');
  if ((r.bass?.length ?? 0) > 0) has.add('bass');
  if ((r.chords?.length ?? 0) > 0) has.add('chords');
  if ((r.notes?.length ?? 0) > 0) has.add('notes');
  if (r.spectrum) has.add('spectrum');
  return has;
}

/**
 * 可以抽的 look：骰出來的格子不能是空的。
 * 彈奏模式只有彈奏用的那幾個；載入歌之後，主要資料這首歌沒有的不抽
 * （沒轉出音符就不抽鋼琴捲）；還沒載入歌就全部。
 */
export function eligibleLooks(opts: { live: boolean; readings?: Readings }): string[] {
  if (opts.live) return [...LIVE_LOOK_IDS];
  if (!opts.readings) return ALL_LOOK_IDS;
  const has = groupsWithData(opts.readings);
  // 什麼都沒分析到（只剩一律算有的綜合組）：與其每格都是同一個 look，不如全部開放
  if (has.size <= 1) return ALL_LOOK_IDS;
  return ALL_LOOK_IDS.filter((id) => has.has(lookGroup(looks[id])));
}

/**
 * 從 pool 抽 count 個 look：不重複（全部用過一輪才重複），同組的降權。
 * taken 是畫面上已經有的 look：不會被抽到，也算進同組降權。
 */
export function pickLooks(
  count: number,
  pool: string[],
  rand: Rand,
  taken: string[] = [],
): string[] {
  if (pool.length === 0) return [];
  const used = new Set(taken);
  const groupUses = new Map<LookGroupId, number>();
  const note = (id: string) => {
    const lk = looks[id];
    if (!lk) return;
    const g = lookGroup(lk);
    groupUses.set(g, (groupUses.get(g) ?? 0) + 1);
  };
  for (const id of taken) note(id);

  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    let candidates = pool.filter((id) => !used.has(id));
    if (candidates.length === 0) {
      used.clear();
      candidates = pool;
    }
    const weights = candidates.map((id) => {
      const lk = looks[id];
      return lk ? SAME_GROUP_WEIGHT ** (groupUses.get(lookGroup(lk)) ?? 0) : 1;
    });
    let at = rand() * weights.reduce((a, b) => a + b, 0);
    let k = 0;
    while (k < candidates.length - 1 && at >= weights[k]) {
      at -= weights[k];
      k += 1;
    }
    const picked = candidates[k];
    out.push(picked);
    used.add(picked);
    note(picked);
  }
  return out;
}

/**
 * 切法的指紋：畫面上每一格的位置與大小（不含 look、素材、id）。用來判斷骰出來的是不是
 * 跟現在一樣。看的是格子不是樹：等寬三欄和它的鏡像樹長得不一樣，畫出來卻是同一張。
 */
export function shapeKey(root: LayoutNode): string {
  return layoutTree(root, { x: 0, y: 0, w: 1, h: 1 })
    .cells.map((c) => [c.x, c.y, c.w, c.h].map((v) => v.toFixed(3)).join(','))
    .sort()
    .join(' ');
}

export interface DiceInput {
  /** 現在的拼版 */
  root: LayoutNode;
  format: FormatId;
  /** 可以抽的 look（eligibleLooks） */
  pool: string[];
  seed: number;
}

/** 只換 look：切法、比例、素材都不動，每格換一個 look（參數回預設）。 */
export function rollLooks(input: DiceInput): LayoutNode {
  return relook(input.root, input.pool, mulberry32(input.seed));
}

function relook(root: LayoutNode, pool: string[], rand: Rand): LayoutNode {
  const cells = cellsOf(root);
  const picked = pickLooks(cells.length, pool, rand);
  if (picked.length < cells.length) return root;
  const now = cells.map((c) => c.lookId);
  // 抽到跟原本一樣的格子：先跟別格對調（兩邊都不能換回自己原本的），沒得調就另外抽一個
  for (let i = 0; i < picked.length; i++) {
    if (picked[i] !== now[i]) continue;
    const j = picked.findIndex((id, k) => k !== i && id !== now[i] && picked[i] !== now[k]);
    if (j >= 0) {
      [picked[i], picked[j]] = [picked[j], picked[i]];
      continue;
    }
    const others = pool.filter((id) => id !== now[i]);
    const fresh = others.filter((id) => !picked.includes(id));
    const from = fresh.length > 0 ? fresh : others;
    if (from.length > 0)
      picked[i] = from[Math.min(from.length - 1, Math.floor(rand() * from.length))];
  }
  let next = root;
  cells.forEach((cell, i) => {
    // 什麼都沒變的格子不碰：整張都沒變就回傳原本那棵樹
    if (picked[i] === cell.lookId && Object.keys(cell.params).length === 0) return;
    next = setCellLook(next, cell.id, picked[i]);
  });
  return next;
}

/**
 * 抽一副新骨架。格數不能少於有素材的格數（不然素材沒地方放）；沒有這樣的骨架就回 null。
 * 切法跟現在一樣就重抽。
 */
function reshape(input: DiceInput, rand: Rand): LayoutNode | null {
  const mediaCount = cellsOf(input.root).filter((c) => c.video).length;
  const candidates = skeletonsFor(input.format).filter((s) => boneCells(s.bone) >= mediaCount);
  if (candidates.length === 0) return null;
  const now = shapeKey(input.root);
  let built: LayoutNode | null = null;
  for (let i = 0; i < RESHAPE_TRIES; i++) {
    const sk = candidates[Math.min(candidates.length - 1, Math.floor(rand() * candidates.length))];
    built = buildSkeleton(sk, rand);
    if (shapeKey(built) !== now) break;
  }
  return built;
}

/** 新拼版的格子 id，面積大的在前；一樣大的照編號。 */
function largestFirst(root: LayoutNode, format: FormatId): string[] {
  const { w, h } = FORMATS[format].aspect;
  return layoutTree(root, { x: 0, y: 0, w, h })
    .cells.map((c, i) => ({ id: c.id, area: Math.round(c.w * c.h * 1e6), i }))
    .sort((a, b) => b.area - a.area || a.i - b.i)
    .map((c) => c.id);
}

type Content = Pick<Cell, 'lookId' | 'params' | 'video'>;

/** 把內容填進新拼版的格子（每一格都要有）。 */
function fill(root: LayoutNode, content: Map<string, Content>): LayoutNode {
  if (root.kind === 'split') return { ...root, a: fill(root.a, content), b: fill(root.b, content) };
  const c = content.get(root.id);
  if (!c) return root;
  const cell: Cell = { kind: 'cell', id: root.id, lookId: c.lookId, params: c.params };
  return c.video ? { ...cell, video: c.video } : cell;
}

/**
 * 舊格子搬進新拼版：有素材的照原順序放進最大的幾格，其餘照原順序填進剩下的格子（照編號）。
 * 回傳每個新格子拿到哪個舊格子；沒拿到的不在裡面。
 */
function carry(old: Cell[], built: LayoutNode, format: FormatId, mediaOnly: boolean) {
  const placed = new Map<string, Cell>();
  const bySize = largestFirst(built, format);
  const media = old.filter((c) => c.video);
  media.forEach((c, i) => {
    placed.set(bySize[i], c);
  });
  if (!mediaOnly) {
    const free = cellsOf(built)
      .map((c) => c.id)
      .filter((id) => !placed.has(id));
    old
      .filter((c) => !c.video)
      .slice(0, free.length)
      .forEach((c, i) => {
        placed.set(free[i], c);
      });
  }
  return placed;
}

/** 全部重骰：換骨架，每一格換 look（參數回預設）。素材留著，搬到最大的幾格。 */
export function rollAll(input: DiceInput): LayoutNode {
  const rand = mulberry32(input.seed);
  const built = reshape(input, rand);
  if (!built) return relook(input.root, input.pool, rand);
  const old = cellsOf(input.root);
  const cells = cellsOf(built);
  const placed = carry(old, built, input.format, true);
  const picked = pickLooks(cells.length, input.pool, rand);
  const content = new Map<string, Content>();
  cells.forEach((cell, i) => {
    content.set(cell.id, {
      // pool 是空的（不該發生）就沿用舊的 look
      lookId: picked[i] ?? old[i % old.length].lookId,
      params: {},
      video: placed.get(cell.id)?.video,
    });
  });
  return fill(built, content);
}

/**
 * 只換拼版：換骨架，原本的 look（連參數、素材）搬進新格子。
 * 新格子比較多就補抽沒出現過的，比較少就丟掉排在後面的。
 */
export function rollLayout(input: DiceInput): LayoutNode {
  const rand = mulberry32(input.seed);
  const built = reshape(input, rand);
  if (!built) return input.root;
  const old = cellsOf(input.root);
  const cells = cellsOf(built);
  const placed = carry(old, built, input.format, false);
  const empty = cells.filter((c) => !placed.has(c.id));
  const kept = [...placed.values()].map((c) => c.lookId);
  const picked = pickLooks(empty.length, input.pool, rand, kept);
  const content = new Map<string, Content>();
  for (const [id, c] of placed) content.set(id, c);
  empty.forEach((cell, i) => {
    content.set(cell.id, { lookId: picked[i] ?? old[i % old.length].lookId, params: {} });
  });
  return fill(built, content);
}
