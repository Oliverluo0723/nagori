import { expect, test } from 'vitest';
import { lookGroup } from './groups';
import { looks } from './registry';

test('主要驅動來源決定分組', () => {
  expect(lookGroup(looks.rings)).toBe('drums');
  expect(lookGroup(looks.wheel)).toBe('chords');
  expect(lookGroup(looks.roll)).toBe('notes');
  expect(lookGroup(looks.glide)).toBe('bass');
  expect(lookGroup(looks.flow)).toBe('spectrum');
  expect(lookGroup(looks.polygraph)).toBe('mix');
});
