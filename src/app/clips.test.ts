import { expect, test } from 'vitest';
import type { LayoutNode } from '../compose/types';
import { newVideoLayer } from '../compose/video';
import {
  type Clip,
  clipErrorText,
  imageFit,
  mediaKind,
  pickMedia,
  stillsOf,
  unusedStillIds,
  videoFiles,
  videoUrls,
} from './clips';

const f = (name: string, type = '') => ({ name, type });

test('mediaKind：影片、圖片、其他', () => {
  expect(mediaKind(f('a.mp4', 'video/mp4'))).toBe('video');
  expect(mediaKind(f('a.MOV'))).toBe('video');
  for (const n of ['a.jpg', 'a.jpeg', 'a.png', 'a.webp', 'a.avif', 'a.gif'])
    expect(mediaKind(f(n))).toBe('image');
  expect(mediaKind(f('IMG_0001.JPG'))).toBe('image');
  expect(mediaKind(f('noext', 'image/png'))).toBe('image');
  expect(mediaKind(f('song.mp3', 'audio/mpeg'))).toBeNull();
  expect(mediaKind(f('song.mid'))).toBeNull();
});

test('解不開的圖也算圖片：不能流到歌那邊', () => {
  expect(mediaKind(f('a.heic', 'image/heic'))).toBe('image');
  expect(mediaKind(f('a.HEIC'))).toBe('image');
  expect(mediaKind(f('logo.svg', 'image/svg+xml'))).toBe('image');
});

test('pickMedia：影片和圖片合起來只取第一個，其餘媒體丟掉，別的檔案留給歌', () => {
  const song = f('s.mp3', 'audio/mpeg');
  const mid = f('s.mid');
  const png = f('a.png', 'image/png');
  const mp4 = f('b.mp4', 'video/mp4');
  expect(pickMedia([song, png, mp4, mid])).toEqual({ media: png, rest: [song, mid] });
  expect(pickMedia([song])).toEqual({ media: null, rest: [song] });
  expect(pickMedia([])).toEqual({ media: null, rest: [] });
});

test('imageFit：長邊超過上限才等比縮，不放大', () => {
  expect(imageFit(4000, 3000)).toEqual({ w: 3840, h: 2880 });
  expect(imageFit(3000, 6000)).toEqual({ w: 1920, h: 3840 });
  expect(imageFit(800, 600)).toEqual({ w: 800, h: 600 });
  expect(imageFit(1, 9000)).toEqual({ w: 1, h: 3840 });
});

test('讀不了的訊息依種類', () => {
  expect(clipErrorText('a.mov', 'video')).toBe('讀不了 a.mov（Chrome 要能播才行）');
  expect(clipErrorText('a.heic', 'image')).toBe('讀不了 a.heic（Chrome 解不開這種圖）');
});

test('預覽與輸出的清單：影片給網址和檔案，圖片給解好的那張，互不混', () => {
  const file = {} as File;
  const still = {} as ImageBitmap;
  const base = { name: 'x', file, w: 400, h: 300 };
  const clips: Record<string, Clip> = {
    v1: { ...base, id: 'v1', kind: 'video', url: 'blob:v1', still: null, duration: 8 },
    i2: { ...base, id: 'i2', kind: 'image', url: '', still, duration: 0 },
  };
  expect(videoUrls(clips)).toEqual({ v1: 'blob:v1' });
  expect(videoFiles(clips)).toEqual({ v1: file });
  const stills = stillsOf(clips);
  expect(Object.keys(stills)).toEqual(['i2']);
  expect(stills.i2.image).toBe(still);
  expect([stills.i2.w, stills.i2.h]).toEqual([400, 300]);
});

test('unusedStillIds：沒有任何一種畫面的格子在用的圖片才算；影片不算', () => {
  const file = {} as File;
  const base = { name: 'x', file, w: 4, h: 3 };
  const img = (id: string): Clip => ({
    ...base,
    id,
    kind: 'image',
    url: '',
    still: {} as ImageBitmap,
    duration: 0,
  });
  const clips: Record<string, Clip> = {
    i1: img('i1'),
    i2: img('i2'),
    i3: img('i3'),
    v4: { ...base, id: 'v4', kind: 'video', url: 'blob:v4', still: null, duration: 8 },
  };
  const cell = (id: string, clipId?: string): LayoutNode => ({
    kind: 'cell',
    id,
    lookId: 'rings',
    params: {},
    ...(clipId ? { video: newVideoLayer(clipId) } : {}),
  });
  const reel: LayoutNode = {
    kind: 'split',
    id: 's1',
    direction: 'column',
    ratio: 0.5,
    a: cell('c1', 'i1'),
    b: cell('c2'),
  };
  const wall = cell('c1', 'i2');
  expect(unusedStillIds(clips, [reel, wall])).toEqual(['i3']);
  expect(unusedStillIds(clips, [cell('c1'), cell('c1')])).toEqual(['i1', 'i2', 'i3']);
  expect(unusedStillIds({}, [reel])).toEqual([]);
});
