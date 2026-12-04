import { expect, test } from 'vitest';
import { cellsOf, findCell, setCellLook, setCellVideo } from '../compose/layout';
import type { LayoutNode } from '../compose/types';
import { isLiveLook } from '../live/looks';
import {
  canvasAspect,
  emptyHistory,
  HISTORY_LIMIT,
  initialRoots,
  liveRoots,
  popHistory,
  pushHistory,
  rootsInUse,
  undoRoot,
  withRoot,
} from './formatState';

const looksOf = (root: LayoutNode) => cellsOf(root).map((c) => c.lookId);

test('打開時：直式上下兩格（鋼琴捲、鼓格），滿版六格牆', () => {
  const r = initialRoots();
  expect(looksOf(r.reel)).toEqual(['roll', 'grid']);
  expect(cellsOf(r.wall)).toHaveLength(6);
});

test('withRoot 只動指定的那種畫面', () => {
  const r = initialRoots();
  const next = withRoot(r, 'wall', (root) => setCellLook(root, 'c1', 'rings'));
  expect(looksOf(next.wall)[0]).toBe('rings');
  expect(next.reel).toBe(r.reel);
  expect(r.wall).not.toBe(next.wall);
});

test('withRoot 也可以直接給新的拼版', () => {
  const r = initialRoots();
  const one: LayoutNode = { kind: 'cell', id: 'c1', lookId: 'rings', params: {} };
  expect(withRoot(r, 'reel', one).reel).toBe(one);
});

test('直式放了影片，改滿版的拼版，影片還在', () => {
  const video = {
    clipId: 'v1',
    start: 0,
    alignX: 0.5,
    alignY: 0.5,
    mirror: false,
    lookOnTop: false,
  };
  const r = withRoot(initialRoots(), 'reel', (root) => setCellVideo(root, 'c1', video));
  const next = withRoot(r, 'wall', (root) => setCellLook(root, 'c2', 'rings'));
  expect(findCell(next.reel, 'c1')?.video).toEqual(video);
});

test('進彈奏模式：兩種畫面的每一格都是彈奏 look', () => {
  const r = withRoot(initialRoots(), 'reel', (root) => setCellLook(root, 'c1', 'strata'));
  const live = liveRoots(r);
  for (const root of [live.reel, live.wall]) {
    expect(cellsOf(root).every((c) => isLiveLook(c.lookId))).toBe(true);
  }
});

test('畫布的比例：只有滿版的全螢幕不管比例', () => {
  expect(canvasAspect('reel', false)).toEqual({ w: 9, h: 16 });
  expect(canvasAspect('reel', true)).toEqual({ w: 9, h: 16 });
  expect(canvasAspect('wall', false)).toEqual({ w: 16, h: 9 });
  expect(canvasAspect('wall', true)).toBeNull();
});

const cellWith = (lookId: string): LayoutNode => ({ kind: 'cell', id: 'c1', lookId, params: {} });

test('上一組：後進先出', () => {
  let h = emptyHistory();
  for (const id of ['rings', 'flow', 'wheel']) h = pushHistory(h, 'reel', cellWith(id));
  const got: string[] = [];
  for (let i = 0; i < 3; i++) {
    const r = popHistory(h, 'reel');
    h = r.history;
    got.push(r.root ? looksOf(r.root)[0] : 'none');
  }
  expect(got).toEqual(['wheel', 'flow', 'rings']);
  expect(h.reel).toHaveLength(0);
});

test('上一組：每種畫面各記各的', () => {
  const h = pushHistory(emptyHistory(), 'wall', cellWith('rings'));
  expect(h.reel).toHaveLength(0);
  expect(h.wall).toHaveLength(1);
  expect(popHistory(h, 'reel').root).toBeUndefined();
  expect(popHistory(h, 'wall').history.reel).toBe(h.reel);
});

test('上一組：只留最後 20 步', () => {
  let h = emptyHistory();
  for (let i = 0; i < 25; i++) h = pushHistory(h, 'reel', cellWith(`look${i}`));
  expect(HISTORY_LIMIT).toBe(20);
  expect(h.reel).toHaveLength(20);
  expect(looksOf(h.reel[0])[0]).toBe('look5');
  expect(looksOf(popHistory(h, 'reel').root as LayoutNode)[0]).toBe('look24');
});

test('上一組：沒有可以回的，什麼都不變', () => {
  const h = emptyHistory();
  const r = popHistory(h, 'reel');
  expect(r.root).toBeUndefined();
  expect(r.history).toBe(h);
});

test('上一組：不改到原本的堆疊', () => {
  const h = emptyHistory();
  const next = pushHistory(h, 'reel', cellWith('rings'));
  expect(h.reel).toHaveLength(0);
  popHistory(next, 'reel');
  expect(next.reel).toHaveLength(1);
});

test('上一組：彈奏模式拿回來的拼版，每一格都是彈奏 look', () => {
  const h = pushHistory(emptyHistory(), 'reel', cellWith('strata'));
  const live = undoRoot(h, 'reel', true);
  expect(live.root && cellsOf(live.root).every((c) => isLiveLook(c.lookId))).toBe(true);
  expect(live.history.reel).toHaveLength(0);
  // 匯入模式原樣拿回來
  expect(undoRoot(h, 'reel', false).root).toBe(h.reel[0]);
  expect(undoRoot(emptyHistory(), 'reel', true).root).toBeUndefined();
});

test('還在用的拼版：畫面上的兩份，加上「上一組」記著的', () => {
  const roots = initialRoots();
  const old = setCellVideo(cellWith('rings'), 'c1', {
    clipId: 'i9',
    start: 0,
    alignX: 0.5,
    alignY: 0.5,
    mirror: false,
    lookOnTop: false,
  });
  const h = pushHistory(pushHistory(emptyHistory(), 'reel', old), 'wall', cellWith('flow'));
  const used = rootsInUse(roots, h);
  expect(used).toHaveLength(4);
  expect(used).toContain(roots.reel);
  expect(used).toContain(roots.wall);
  // 只有「上一組」還記著的圖，不能被當成沒人用
  expect(used.some((r) => findCell(r, 'c1')?.video?.clipId === 'i9')).toBe(true);
});
