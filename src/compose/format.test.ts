import { expect, test } from 'vitest';
import { FORMATS, outputSize } from './format';
import { contentBox, DEFAULT_CANVAS, WALL_CANVAS } from './render';
import type { Composition, LayoutNode } from './types';

const cell: LayoutNode = { kind: 'cell', id: 'c1', lookId: 'rings', params: {} };

test('輸出尺寸：短邊 1080，跟著比例', () => {
  expect(outputSize({ w: 9, h: 16 })).toEqual({ w: 1080, h: 1920 });
  expect(outputSize({ w: 16, h: 9 })).toEqual({ w: 1920, h: 1080 });
});

test('輸出的寬高都是偶數', () => {
  for (const [w, h] of [
    [9, 16],
    [16, 9],
    [16, 10],
    [4, 3],
    [1, 1],
    [21, 9],
  ]) {
    const s = outputSize({ w, h });
    expect([s.w % 2, s.h % 2]).toEqual([0, 0]);
    expect(Math.min(s.w, s.h)).toBe(1080);
  }
});

test('兩種畫面各有自己的比例與留白', () => {
  expect(FORMATS.reel).toMatchObject({
    name: '直式 9:16',
    aspect: { w: 9, h: 16 },
    fileTag: 'reel',
  });
  expect(FORMATS.reel.canvas).toBe(DEFAULT_CANVAS);
  expect(FORMATS.wall).toMatchObject({
    name: '滿版 16:9',
    aspect: { w: 16, h: 9 },
    fileTag: 'wall',
  });
  expect(FORMATS.wall.canvas).toBe(WALL_CANVAS);
});

test('滿版留白：四周細邊、細縫、底下一條 81 px 的狀態列', () => {
  const c: Composition = {
    aspect: FORMATS.wall.aspect,
    canvas: WALL_CANVAS,
    root: cell,
    themeId: 'darkGlow',
  };
  expect(contentBox(c, 1920, 1080)).toEqual({ box: { x: 24, y: 24, w: 1872, h: 975 }, gap: 15 });
});

test('直式留白沒變', () => {
  const c: Composition = {
    aspect: FORMATS.reel.aspect,
    canvas: DEFAULT_CANVAS,
    root: cell,
    themeId: 'darkGlow',
  };
  expect(contentBox(c, 1080, 1920)).toEqual({ box: { x: 54, y: 202, w: 972, h: 1392 }, gap: 32 });
});
