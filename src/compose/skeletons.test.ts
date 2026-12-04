import { describe, expect, test } from 'vitest';
import { mulberry32 } from '../looks/prng';
import { FORMATS, outputSize } from './format';
import { cellsOf, layoutTree } from './layout';
import { contentBox } from './render';
import {
  type Bone,
  boneCells,
  buildSkeleton,
  PLACEHOLDER_LOOK,
  SKELETONS,
  type Skeleton,
  skeletonsFor,
} from './skeletons';
import type { FormatId, LayoutNode } from './types';

/** 照順序吐出排好的數字；用完就丟例外（骨架多取了亂數會被抓到）。 */
function scripted(values: number[]): () => number {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error('rand 取太多次');
    return values[i++];
  };
}

/** 每條切線有幾個候選比例（前序）。 */
function ratioCounts(bone: Bone, out: number[] = []): number[] {
  if (bone === 'cell') return out;
  out.push(bone.ratios.length);
  ratioCounts(bone.a, out);
  ratioCounts(bone.b, out);
  return out;
}

/** 這個骨架所有的樣子：兩個鏡像 × 每條切線的每個候選。 */
function allVariants(sk: Skeleton): LayoutNode[] {
  const counts = ratioCounts(sk.bone);
  const out: LayoutNode[] = [];
  const choose = (i: number, picked: number[]) => {
    if (i === counts.length) {
      for (const mx of [0.1, 0.9])
        for (const my of [0.1, 0.9]) out.push(buildSkeleton(sk, scripted([mx, my, ...picked])));
      return;
    }
    for (let k = 0; k < counts[i]; k++) choose(i + 1, [...picked, (k + 0.5) / counts[i]]);
  };
  choose(0, []);
  return out;
}

function idsOf(root: LayoutNode, prefix: string, out: string[] = []): string[] {
  if (root.id.startsWith(prefix)) out.push(root.id);
  if (root.kind === 'split') {
    idsOf(root.a, prefix, out);
    idsOf(root.b, prefix, out);
  }
  return out;
}

const byId = (id: string) => {
  const sk = SKELETONS.find((s) => s.id === id);
  if (!sk) throw new Error(id);
  return sk;
};

describe('骨架庫', () => {
  test.each(['reel', 'wall'] as FormatId[])('%s：12 個，2 到 6 格', (format) => {
    const list = skeletonsFor(format);
    expect(list).toHaveLength(12);
    for (const sk of list) {
      expect(sk.format).toBe(format);
      expect(boneCells(sk.bone)).toBeGreaterThanOrEqual(2);
      expect(boneCells(sk.bone)).toBeLessThanOrEqual(6);
    }
  });

  test('id 不重複', () => {
    expect(new Set(SKELETONS.map((s) => s.id)).size).toBe(SKELETONS.length);
  });

  test.each(SKELETONS.map((s) => [s.id, s] as const))(
    '%s：所有比例、所有鏡像都過品質下限',
    (_id, sk) => {
      const f = FORMATS[sk.format];
      const size = outputSize(f.aspect);
      for (const root of allVariants(sk)) {
        const { box, gap } = contentBox(
          { aspect: f.aspect, canvas: f.canvas, root, themeId: 'darkGlow' },
          size.w,
          size.h,
        );
        for (const c of layoutTree(root, box, gap).cells) {
          const long = Math.max(c.w, c.h);
          const short = Math.min(c.w, c.h);
          expect(long / short, `${sk.id} ${c.id} 太扁`).toBeLessThanOrEqual(3.2);
          expect(c.w * c.h, `${sk.id} ${c.id} 太小`).toBeGreaterThanOrEqual(0.08 * box.w * box.h);
        }
      }
    },
  );
});

describe('buildSkeleton', () => {
  test('編號照前序，從 c1、s1 起連號；look 是佔位的', () => {
    for (const sk of SKELETONS) {
      for (const root of allVariants(sk)) {
        const n = boneCells(sk.bone);
        expect(idsOf(root, 'c')).toEqual(Array.from({ length: n }, (_, i) => `c${i + 1}`));
        expect(idsOf(root, 's')).toEqual(Array.from({ length: n - 1 }, (_, i) => `s${i + 1}`));
        for (const c of cellsOf(root)) {
          expect(c.lookId).toBe(PLACEHOLDER_LOOK);
          expect(c.params).toEqual({});
        }
      }
    }
  });

  test('左右鏡像把 row 的兩邊對調、比例變 1 - ratio', () => {
    const sk = byId('r-side3');
    const plain = buildSkeleton(sk, scripted([0.9, 0.9, 0, 0, 0]));
    const mirrored = buildSkeleton(sk, scripted([0.1, 0.9, 0, 0, 0]));
    expect(plain).toMatchObject({ kind: 'split', direction: 'row', ratio: 0.55 });
    expect(plain.kind === 'split' && plain.a.kind).toBe('cell');
    expect(mirrored.kind === 'split' && mirrored.ratio).toBeCloseTo(0.45);
    expect(mirrored.kind === 'split' && mirrored.a.kind).toBe('split');
    expect(mirrored.kind === 'split' && mirrored.b.kind).toBe('cell');
  });

  test('上下鏡像只動 column 的切線', () => {
    const sk = byId('r-top-pair');
    const plain = buildSkeleton(sk, scripted([0.9, 0.9, 0, 0]));
    const flipped = buildSkeleton(sk, scripted([0.9, 0.1, 0, 0]));
    expect(plain).toMatchObject({ direction: 'column', ratio: 0.55 });
    expect(plain.kind === 'split' && plain.a.kind).toBe('cell');
    expect(flipped.kind === 'split' && flipped.ratio).toBeCloseTo(0.45);
    expect(flipped.kind === 'split' && flipped.a).toMatchObject({ direction: 'row', ratio: 0.5 });
  });

  test('同一個種子得到同一棵樹', () => {
    for (const sk of SKELETONS)
      expect(buildSkeleton(sk, mulberry32(7))).toEqual(buildSkeleton(sk, mulberry32(7)));
  });
});
