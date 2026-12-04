import { expect, test } from 'vitest';
import { darkGlow, paperInk, themes } from './themes';

test("both themes define 12 note colours and the spec'd core colours", () => {
  for (const th of [darkGlow, paperInk]) expect(th.noteColors).toHaveLength(12);
  expect(darkGlow).toMatchObject({
    paper: '#0f0f0f',
    ink: '#efece4',
    mute: '#7a7a7a',
    line: '#2a2a2a',
    accent: '#ff4a1c',
    glow: true,
  });
  expect(paperInk).toMatchObject({
    paper: '#f1ede4',
    ink: '#161616',
    mute: '#6b665c',
    line: '#c9c3b6',
    accent: '#ff4a1c',
    glow: false,
  });
  expect(themes[darkGlow.id]).toBe(darkGlow);
  expect(themes[paperInk.id]).toBe(paperInk);
});

test('質感配方：黑底有光暈沒紙紋，紙感有紙紋沒光暈，份量都在 0..1', () => {
  expect(darkGlow.finish.bloom).toBeGreaterThan(0);
  expect(darkGlow.finish.fiber).toBe(0);
  expect(paperInk.finish.bloom).toBe(0);
  expect(paperInk.finish.fiber).toBeGreaterThan(0);
  for (const th of [darkGlow, paperInk])
    for (const v of Object.values(th.finish)) expect(v >= 0 && v <= 1).toBe(true);
});
