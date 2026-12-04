import type { Look } from './types';

/** 依樂器分組。頻譜不是單一樂器，是整首混音的頻率能量；綜合是同時聽多種樂器。 */
export type LookGroupId = 'drums' | 'bass' | 'chords' | 'notes' | 'spectrum' | 'mix';

/** 主要驅動來源：listens 裡第一個不是 tempo/key 的；聽 4 種以上算綜合。 */
export function lookGroup(lk: Look): LookGroupId {
  const kinds = lk.listens.filter((k) => k !== 'tempo' && k !== 'key');
  if (kinds.length >= 4) return 'mix';
  return (kinds[0] ?? 'chords') as LookGroupId;
}
