import { expect, test } from 'vitest';
import { fitCanvas } from './fit';

const reel = { w: 9, h: 16 };
const wall = { w: 16, h: 9 };

test('高度先頂到：直式放進寬的外框', () => {
  expect(fitCanvas({ w: 1000, h: 900 }, reel).css).toEqual({ w: 506, h: 900 });
});

test('橫式放進矮的外框', () => {
  expect(fitCanvas({ w: 1000, h: 400 }, wall).css).toEqual({ w: 711, h: 400 });
});

test('寬度先頂到', () => {
  expect(fitCanvas({ w: 800, h: 900 }, wall).css).toEqual({ w: 800, h: 450 });
});

test('沒有比例：整個填滿', () => {
  expect(fitCanvas({ w: 1512, h: 982 }, null)).toEqual({
    css: { w: 1512, h: 982 },
    pixels: { w: 1512, h: 982 },
  });
});

test('長邊最多 1920：顯示大小不變，像素數等比縮', () => {
  expect(fitCanvas({ w: 2560, h: 1440 }, null)).toEqual({
    css: { w: 2560, h: 1440 },
    pixels: { w: 1920, h: 1080 },
  });
  expect(fitCanvas({ w: 1200, h: 2400 }, reel)).toEqual({
    css: { w: 1200, h: 2133 },
    pixels: { w: 1080, h: 1920 },
  });
});

test('上限可以調', () => {
  expect(fitCanvas({ w: 1920, h: 1080 }, null, 1280).pixels).toEqual({ w: 1280, h: 720 });
});

test('外框還沒量到：不出 0 px 的畫布、不出 NaN', () => {
  expect(fitCanvas({ w: 0, h: 0 }, reel)).toEqual({ css: { w: 0, h: 0 }, pixels: { w: 1, h: 1 } });
  expect(fitCanvas({ w: 0, h: 0 }, null).pixels).toEqual({ w: 1, h: 1 });
});
