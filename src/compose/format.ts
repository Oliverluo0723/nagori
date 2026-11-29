import { DEFAULT_CANVAS, WALL_CANVAS } from './render';
import type { CanvasStyle, FormatId } from './types';

/** 一種畫面：比例、留白、檔名裡的標籤。輸出尺寸由比例算（outputSize）。 */
export interface Format {
  id: FormatId;
  /** 切換鈕上的字 */
  name: string;
  aspect: { w: number; h: number };
  canvas: CanvasStyle;
  /** 多格輸出時檔名裡的那個字 */
  fileTag: string;
}

export const FORMATS: Record<FormatId, Format> = {
  reel: {
    id: 'reel',
    name: '直式 9:16',
    aspect: { w: 9, h: 16 },
    canvas: DEFAULT_CANVAS,
    fileTag: 'reel',
  },
  wall: {
    id: 'wall',
    name: '滿版 16:9',
    aspect: { w: 16, h: 9 },
    canvas: WALL_CANVAS,
    fileTag: 'wall',
  },
};

const SHORT_SIDE = 1080;
const even = (x: number) => 2 * Math.round(x / 2);

/** 輸出像素：短邊 1080，寬高都取最近的偶數（H.264 要求）。 */
export function outputSize(aspect: { w: number; h: number }): { w: number; h: number } {
  return aspect.w <= aspect.h
    ? { w: SHORT_SIDE, h: even((SHORT_SIDE * aspect.h) / aspect.w) }
    : { w: even((SHORT_SIDE * aspect.w) / aspect.h), h: SHORT_SIDE };
}
