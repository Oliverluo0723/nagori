import { expect, test } from 'vitest';
import { cellsOf, findCell, setCellLook, setCellVideo } from '../compose/layout';
import type { LayoutNode } from '../compose/types';
import { isLiveLook } from '../live/looks';
import { canvasAspect, initialRoots, liveRoots, withRoot } from './formatState';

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
