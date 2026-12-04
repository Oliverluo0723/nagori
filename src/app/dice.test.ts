import { describe, expect, test } from 'vitest';
import { flatSpectrum } from '../../test/fixtures/looks';
import { tempoMapFromBpm } from '../analysis/tempo';
import type { Readings } from '../analysis/types';
import { FORMATS } from '../compose/format';
import { cellsOf, layoutTree, setCellLook, setCellVideo, splitCell } from '../compose/layout';
import type { Cell, FormatId, LayoutNode, VideoLayer } from '../compose/types';
import { newVideoLayer } from '../compose/video';
import { LIVE_LOOK_IDS } from '../live/looks';
import { lookGroup } from '../looks/groups';
import { mulberry32 } from '../looks/prng';
import { looks } from '../looks/registry';
import { eligibleLooks, pickLooks, rollAll, rollLayout, rollLooks, shapeKey } from './dice';

const ALL = eligibleLooks({ live: false });
const FORMAT_IDS: FormatId[] = ['reel', 'wall'];

const song = (extra: Partial<Readings>): Readings => ({
  duration: 60,
  tempo: tempoMapFromBpm(120),
  drums: [],
  roles: [],
  ...extra,
});
const kick = { time: 1, kind: 'kick' as const, velocity: 1 };

/** n 格的樹：一直切最後一格，look 照給的順序放。 */
function tree(lookIds: string[]): LayoutNode {
  let root: LayoutNode = { kind: 'cell', id: 'c1', lookId: lookIds[0], params: {} };
  for (let i = 1; i < lookIds.length; i++) {
    const r = splitCell(root, `c${i}`, i % 2 ? 'column' : 'row');
    root = setCellLook(r.root, r.newCellId, lookIds[i]);
  }
  return root;
}

const withParams = (root: LayoutNode, id: string, params: Cell['params']): LayoutNode => {
  const walk = (n: LayoutNode): LayoutNode =>
    n.kind === 'cell' ? (n.id === id ? { ...n, params } : n) : { ...n, a: walk(n.a), b: walk(n.b) };
  return walk(root);
};

const looksOf = (root: LayoutNode) => cellsOf(root).map((c) => c.lookId);
const videosOf = (root: LayoutNode) =>
  cellsOf(root)
    .map((c) => c.video)
    .filter((v): v is VideoLayer => v !== undefined);

/** 每格的面積（照這種畫面的比例，不含留白）。 */
function areas(root: LayoutNode, format: FormatId): Map<string, number> {
  const { w, h } = FORMATS[format].aspect;
  return new Map(layoutTree(root, { x: 0, y: 0, w, h }).cells.map((c) => [c.id, c.w * c.h]));
}

describe('eligibleLooks', () => {
  test('彈奏模式：正好彈奏用的那 6 個', () => {
    expect(eligibleLooks({ live: true })).toEqual([...LIVE_LOOK_IDS]);
    // 彈奏時就算有歌的讀數也一樣
    expect(eligibleLooks({ live: true, readings: song({}) })).toEqual([...LIVE_LOOK_IDS]);
  });

  test('還沒載入歌：38 個都可以，照編號排', () => {
    expect(ALL).toHaveLength(Object.keys(looks).length);
    const numbers = ALL.map((id) => looks[id].number);
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
  });

  test('有鼓和頻譜、沒有音符：不抽鋼琴捲、街機', () => {
    const pool = eligibleLooks({
      live: false,
      readings: song({ drums: [kick], spectrum: flatSpectrum(1, 0.5), notes: [] }),
    });
    expect(pool).not.toContain('roll');
    expect(pool).not.toContain('arcade');
    expect(pool).toContain('rings');
    expect(pool).toContain('flow');
    expect(pool).toContain('polygraph');
    // 沒有 bass、和弦：那兩組也不抽
    expect(pool).not.toContain('glide');
    expect(pool).not.toContain('wheel');
  });

  test('沒有鼓點：不抽鼓那一組', () => {
    const pool = eligibleLooks({ live: false, readings: song({ spectrum: flatSpectrum(1, 0.5) }) });
    expect(pool).not.toContain('rings');
    expect(pool).toContain('flow');
  });

  test('每一組都有資料：全部可抽', () => {
    const pool = eligibleLooks({
      live: false,
      readings: song({
        drums: [kick],
        spectrum: flatSpectrum(1, 0.5),
        notes: [{ time: 0, duration: 1, midi: 60, velocity: 1 }],
        bass: [{ time: 0, duration: 1, midi: 40, bends: [] }],
        chords: [{ time: 0, duration: 1, root: 0, name: 'C', notes: [0, 4, 7] }],
      }),
    });
    expect(pool).toEqual(ALL);
  });
});

describe('pickLooks', () => {
  test('不重複', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const picked = pickLooks(6, ALL, mulberry32(seed));
      expect(picked).toHaveLength(6);
      expect(new Set(picked).size).toBe(6);
      for (const id of picked) expect(ALL).toContain(id);
    }
  });

  test('格數比可抽的多：先全部用過一輪才重複', () => {
    const live = [...LIVE_LOOK_IDS];
    const picked = pickLooks(8, live, mulberry32(3));
    expect(picked).toHaveLength(8);
    expect(new Set(picked.slice(0, 6)).size).toBe(6);
    for (const id of picked) expect(live).toContain(id);
  });

  test('盡量每格不同組', () => {
    let distinct = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const groups = new Set(pickLooks(4, ALL, mulberry32(seed)).map((id) => lookGroup(looks[id])));
      expect(groups.size, `seed ${seed} 四格同一組`).toBeGreaterThan(1);
      distinct += groups.size;
    }
    // 不降權、照 look 數量平均抽的話大約 2.3
    expect(distinct / 200).toBeGreaterThanOrEqual(2.8);
  });

  test('taken 裡的不會被抽到', () => {
    const taken = ALL.slice(0, 30);
    for (let seed = 1; seed <= 30; seed++) {
      for (const id of pickLooks(5, ALL, mulberry32(seed), taken)) expect(taken).not.toContain(id);
    }
  });

  test('pool 是空的不丟例外', () => {
    expect(pickLooks(3, [], mulberry32(1))).toEqual([]);
  });
});

describe('rollLooks', () => {
  test('切法不動，每格換成 pool 裡的 look，參數清空，素材原封不動', () => {
    const video = { ...newVideoLayer('v1'), mirror: true, alignX: 0.2 };
    let root = tree(['rings', 'flow', 'wheel']);
    root = withParams(root, 'c2', { speed: 3 });
    root = setCellVideo(root, 'c3', video);
    const pool = ['dew', 'mesh', 'lidar', 'ridge'];
    const out = rollLooks({ root, format: 'reel', pool, seed: 5 });
    expect(shapeKey(out)).toBe(shapeKey(root));
    expect(cellsOf(out).map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
    for (const c of cellsOf(out)) {
      expect(pool).toContain(c.lookId);
      expect(c.params).toEqual({});
    }
    expect(new Set(looksOf(out)).size).toBe(3);
    expect(cellsOf(out)[2].video).toEqual(video);
  });
});

describe('rollAll', () => {
  test.each(FORMAT_IDS)('%s：2 到 6 格、切法換了、look 不重複', (format) => {
    let root = tree(['rings', 'flow']);
    for (let seed = 1; seed <= 100; seed++) {
      const out = rollAll({ root, format, pool: ALL, seed });
      const cells = cellsOf(out);
      expect(cells.length).toBeGreaterThanOrEqual(2);
      expect(cells.length).toBeLessThanOrEqual(6);
      expect(shapeKey(out), `seed ${seed}`).not.toBe(shapeKey(root));
      expect(new Set(looksOf(out)).size).toBe(cells.length);
      for (const c of cells) {
        expect(ALL).toContain(c.lookId);
        expect(c.params).toEqual({});
      }
      // 連續骰：下一次從這一次的結果出發
      root = out;
    }
  });

  test('100 次裡每個骨架的格數都出現過（不是老抽同一個）', () => {
    const counts = new Set<number>();
    for (let seed = 1; seed <= 100; seed++)
      counts.add(
        cellsOf(rollAll({ root: tree(['rings']), format: 'reel', pool: ALL, seed })).length,
      );
    expect([...counts].sort()).toEqual([2, 3, 4, 5, 6]);
  });

  test.each(FORMAT_IDS)('%s：素材留著，放在最大的格子', (format) => {
    const v1 = { ...newVideoLayer('v1'), mirror: true, alignX: 0.2, start: 4 };
    const i2 = { ...newVideoLayer('i2'), lookOnTop: true };
    let root = tree(['rings', 'flow', 'wheel', 'glide']);
    root = setCellVideo(root, 'c2', v1);
    root = setCellVideo(root, 'c4', i2);
    for (let seed = 1; seed <= 60; seed++) {
      const out = rollAll({ root, format, pool: ALL, seed });
      expect(videosOf(out)).toHaveLength(2);
      expect(videosOf(out)).toEqual(expect.arrayContaining([v1, i2]));
      const area = areas(out, format);
      const cells = cellsOf(out);
      const smallestMedia = Math.min(
        ...cells.filter((c) => c.video).map((c) => area.get(c.id) ?? 0),
      );
      for (const c of cells.filter((x) => !x.video))
        expect(area.get(c.id) ?? 0, `seed ${seed}`).toBeLessThanOrEqual(smallestMedia + 1e-9);
    }
  });
});

describe('rollLayout', () => {
  test('look 照順序搬進新格子；多的補抽、少的丟掉後面的', () => {
    const old = ['rings', 'flow', 'wheel', 'glide'];
    const root = withParams(tree(old), 'c2', { speed: 3 });
    const sizes = new Set<number>();
    for (let seed = 1; seed <= 80; seed++) {
      const out = rollLayout({ root, format: 'reel', pool: ALL, seed });
      const got = looksOf(out);
      const kept = Math.min(got.length, old.length);
      sizes.add(got.length);
      expect(shapeKey(out)).not.toBe(shapeKey(root));
      expect(got.slice(0, kept)).toEqual(old.slice(0, kept));
      expect(new Set(got).size).toBe(got.length);
      for (const id of got.slice(kept)) expect(ALL).toContain(id);
      // 參數跟著 look 走；補抽的格子是預設
      expect(cellsOf(out)[1].params).toEqual({ speed: 3 });
      for (const c of cellsOf(out).slice(kept)) expect(c.params).toEqual({});
    }
    // 兩種情況都要測到：變少、變多
    expect(Math.min(...sizes)).toBeLessThan(4);
    expect(Math.max(...sizes)).toBeGreaterThan(4);
  });

  test('素材連 look、參數一起搬到最大的格子，其餘照順序', () => {
    const v1 = { ...newVideoLayer('v1'), lookOnTop: true, alignY: 0.8 };
    let root = tree(['rings', 'flow', 'wheel']);
    root = withParams(root, 'c3', { k: 2 });
    root = setCellVideo(root, 'c3', v1);
    for (let seed = 1; seed <= 60; seed++) {
      const out = rollLayout({ root, format: 'wall', pool: ALL, seed });
      const cells = cellsOf(out);
      const media = cells.filter((c) => c.video);
      expect(media).toHaveLength(1);
      expect(media[0]).toMatchObject({ lookId: 'wheel', params: { k: 2 }, video: v1 });
      const area = areas(out, 'wall');
      expect(area.get(media[0].id)).toBeCloseTo(Math.max(...area.values()));
      const rest = cells.filter((c) => !c.video).map((c) => c.lookId);
      expect(rest.slice(0, 2)).toEqual(['rings', 'flow'].slice(0, rest.length));
      expect(new Set(looksOf(out)).size).toBe(cells.length);
    }
  });
});

describe('邊界', () => {
  test('素材格數比任何骨架都多：不換骨架、素材都在', () => {
    let root = tree(['rings', 'flow', 'wheel', 'glide', 'dew', 'mesh', 'lidar']);
    for (let i = 1; i <= 7; i++) root = setCellVideo(root, `c${i}`, newVideoLayer(`i${i}`));
    for (const roll of [rollAll, rollLayout]) {
      const out = roll({ root, format: 'reel', pool: ALL, seed: 9 });
      expect(shapeKey(out)).toBe(shapeKey(root));
      expect(videosOf(out).map((v) => v.clipId)).toEqual(videosOf(root).map((v) => v.clipId));
    }
  });

  test('什麼都沒分析到的歌：照樣骰得出東西', () => {
    const pool = eligibleLooks({ live: false, readings: song({}) });
    expect(pool).toEqual(ALL);
    const out = rollAll({ root: tree(['rings']), format: 'wall', pool, seed: 2 });
    expect(cellsOf(out).length).toBeGreaterThanOrEqual(2);
  });

  test('pool 是空的：look 不動、不丟例外', () => {
    const root = tree(['rings', 'flow']);
    expect(looksOf(rollLooks({ root, format: 'reel', pool: [], seed: 1 }))).toEqual([
      'rings',
      'flow',
    ]);
    expect(() => rollAll({ root, format: 'reel', pool: [], seed: 1 })).not.toThrow();
  });

  test('彈奏模式六格：每格都是彈奏用的 look，剛好各一個', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const out = rollAll({ root: tree(['roll']), format: 'wall', pool: [...LIVE_LOOK_IDS], seed });
      const got = looksOf(out);
      for (const id of got) expect(LIVE_LOOK_IDS).toContain(id);
      expect(new Set(got).size).toBe(got.length);
    }
  });

  test('同一個種子骰出同一組', () => {
    const root = tree(['rings', 'flow', 'wheel']);
    for (const roll of [rollAll, rollLayout, rollLooks]) {
      const input = { root, format: 'reel' as const, pool: ALL, seed: 1234 };
      expect(roll(input)).toEqual(roll(input));
    }
    expect(rollAll({ root, format: 'reel', pool: ALL, seed: 1 })).not.toEqual(
      rollAll({ root, format: 'reel', pool: ALL, seed: 2 }),
    );
  });
});
