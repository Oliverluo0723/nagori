import { expect, test } from 'vitest';
import type { LayoutNode } from '../compose/types';
import { newVideoLayer } from '../compose/video';
import { PreviewVideos } from './videoPreview';

const img = { image: {} as CanvasImageSource, w: 400, h: 300 };
const cell = (clipId: string): LayoutNode => ({
  kind: 'cell',
  id: 'c1',
  lookId: 'rings',
  params: {},
  video: newVideoLayer(clipId),
});

test('圖片格：直接回那張圖，播放中也一樣', () => {
  const pv = new PreviewVideos(() => {});
  pv.setClips({}, { i1: img });
  pv.sync(cell('i1'), 0, false);
  expect(pv.frame('c1')).toBe(img);
  pv.sync(cell('i1'), 12, true);
  expect(pv.frame('c1')).toBe(img);
});

test('格子的素材拿掉或換成不存在的 clip：不再回舊的圖', () => {
  const pv = new PreviewVideos(() => {});
  pv.setClips({}, { i1: img });
  pv.sync(cell('i1'), 0, false);
  pv.sync({ kind: 'cell', id: 'c1', lookId: 'rings', params: {} }, 0, false);
  expect(pv.frame('c1')).toBeNull();
  pv.sync(cell('gone'), 0, false);
  expect(pv.frame('c1')).toBeNull();
});
