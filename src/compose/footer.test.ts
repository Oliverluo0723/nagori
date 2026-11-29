import { expect, test } from 'vitest';
import { RecordingPainter } from '../looks/painter/recording';
import { drawFooter, type FooterContent } from './footer';
import { darkGlow } from './themes';

const base = { theme: darkGlow, t: 75, duration: 60, signature: '@me' };
const draw = (c: Omit<FooterContent, keyof typeof base>) => {
  const p = new RecordingPainter();
  drawFooter(p, { ...base, ...c });
  const of = (op: string) => p.ops.filter((o) => o.op === op).map((o) => o.args);
  return { lines: of('line'), strokes: of('stroke'), texts: of('text') };
};
const size = (args: unknown[]) => (args[3] as { size: number }).size;

test('直式 1080×1920：位置和大小跟改動前一樣', () => {
  const f = draw({ w: 1080, h: 326, canvasW: 1080, canvasH: 1920, padX: 54 });
  const y = 0.046 * 1080;
  expect(f.lines[0]).toEqual([54, y, 0.41 * 1080, y]);
  expect(f.strokes[0][1]).toBeCloseTo(0.002 * 1080);
  expect(f.strokes[1][1]).toBeCloseTo(0.004 * 1080);
  expect(f.texts.map((t) => t[0])).toEqual(['1:15 / 1:00', '@me']);
  expect(f.texts[0][1]).toBeCloseTo(0.43 * 1080);
  expect(size(f.texts[0])).toBeCloseTo(0.021 * 1080);
  expect(size(f.texts[1])).toBeCloseTo(0.034 * 1080);
});

test('滿版 1920×1080：字和線跟直式一樣大，左右位置照寬', () => {
  const f = draw({ w: 1920, h: 81, canvasW: 1920, canvasH: 1080, padX: 24 });
  const y = 0.046 * 1080;
  expect(f.lines[0]).toEqual([24, y, 0.41 * 1920, y]);
  expect(f.strokes[0][1]).toBeCloseTo(0.002 * 1080);
  expect(f.texts[0][1]).toBeCloseTo(0.43 * 1920);
  expect(size(f.texts[0])).toBeCloseTo(0.021 * 1080);
  expect(size(f.texts[1])).toBeCloseTo(0.034 * 1080);
  // 簽名的字（頂端在 y − 0.6 × 字級）要放得進 81 px 高的帶子
  expect(y + 0.4 * size(f.texts[1])).toBeLessThanOrEqual(81);
});
