import { cellsOf } from '../compose/layout';
import type { LayoutNode } from '../compose/types';
import type { ClipKind, Stills } from '../compose/video';

/** 使用者丟進來的影片或圖片。檔案留在記憶體，版型只記 clipId。 */
export interface Clip {
  id: string;
  name: string;
  kind: ClipKind;
  file: File;
  /** 影片的 blob URL；圖片是空字串 */
  url: string;
  /** 圖片解好的那一張（預覽和輸出都用它）；影片是 null */
  still: ImageBitmap | null;
  /** 顯示尺寸（已套用旋轉） */
  w: number;
  h: number;
  /** 秒；圖片是 0 */
  duration: number;
}

const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm'];
// heic、heif、svg 解不開，但仍然算圖片：要顯示「讀不了」，不能被當成歌拿去分析
const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'heic', 'heif', 'svg'];

/** 圖片長邊最多留這麼多像素；輸出最大 1920，留兩倍給裁切與對齊。 */
export const MAX_IMAGE_LONG = 3840;

function extOf(name: string): string {
  return name.slice(name.lastIndexOf('.') + 1).toLowerCase();
}

/** 這個檔案是影片、圖片，還是別的（歌、MIDI…）。 */
export function mediaKind(file: { name: string; type: string }): ClipKind | null {
  const ext = extOf(file.name);
  if (file.type.startsWith('video/') || VIDEO_EXT.includes(ext)) return 'video';
  if (file.type.startsWith('image/') || IMAGE_EXT.includes(ext)) return 'image';
  return null;
}

/**
 * 一次拖進來的檔案：影片和圖片合起來只取第一個放進格子，其餘的影片和圖片丟掉；
 * 不是影片也不是圖片的留給歌那邊。
 */
export function pickMedia<T extends { name: string; type: string }>(
  files: T[],
): { media: T | null; rest: T[] } {
  return {
    media: files.find((f) => mediaKind(f) !== null) ?? null,
    rest: files.filter((f) => mediaKind(f) === null),
  };
}

/** 長邊超過上限才等比縮，不放大；每邊至少 1。 */
export function imageFit(w: number, h: number, maxLong = MAX_IMAGE_LONG): { w: number; h: number } {
  const k = Math.min(1, maxLong / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

export function clipErrorText(name: string, kind: ClipKind): string {
  return kind === 'image'
    ? `讀不了 ${name}（Chrome 解不開這種圖）`
    : `讀不了 ${name}（Chrome 要能播才行）`;
}

let seq = 0;

/** 讀影片的尺寸與長度；Chrome 播不了就 reject。 */
function loadVideo(file: File): Promise<Clip> {
  const url = URL.createObjectURL(file);
  const el = document.createElement('video');
  el.muted = true;
  el.preload = 'metadata';
  return new Promise<Clip>((resolve, reject) => {
    el.onloadedmetadata = () => {
      if (!el.videoWidth || !el.videoHeight) {
        reject(new Error('no video track'));
        return;
      }
      seq += 1;
      resolve({
        id: `v${seq}`,
        name: file.name,
        kind: 'video',
        file,
        url,
        still: null,
        w: el.videoWidth,
        h: el.videoHeight,
        duration: el.duration,
      });
    };
    el.onerror = () => reject(new Error('cannot decode'));
    el.src = url;
  }).catch((err) => {
    URL.revokeObjectURL(url);
    throw err;
  });
}

/**
 * 把圖片解成一張 ImageBitmap（依 EXIF 轉正；GIF 只有第一格）；太大的先縮一份。
 * Chrome 解不開（HEIC、壞檔）就 reject。SVG 不支援，直接 reject。
 */
async function loadImage(file: File): Promise<Clip> {
  if (extOf(file.name) === 'svg' || file.type.includes('svg')) throw new Error('svg unsupported');
  let still = await createImageBitmap(file);
  const fit = imageFit(still.width, still.height);
  if (fit.w !== still.width || fit.h !== still.height) {
    const full = still;
    try {
      still = await createImageBitmap(full, {
        resizeWidth: fit.w,
        resizeHeight: fit.h,
        resizeQuality: 'high',
      });
    } finally {
      full.close();
    }
  }
  seq += 1;
  return {
    id: `i${seq}`,
    name: file.name,
    kind: 'image',
    file,
    url: '',
    still,
    w: still.width,
    h: still.height,
    duration: 0,
  };
}

/** 讀影片或圖片；讀不了就 reject。 */
export function loadClip(file: File): Promise<Clip> {
  return mediaKind(file) === 'image' ? loadImage(file) : loadVideo(file);
}

/** 交給預覽的影片網址（clipId → blob URL）；圖片不在裡面。 */
export function videoUrls(clips: Record<string, Clip>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of Object.values(clips)) if (c.kind === 'video') out[c.id] = c.url;
  return out;
}

/** 交給輸出的影片檔（clipId → 檔案）；圖片不在裡面。 */
export function videoFiles(clips: Record<string, Clip>): Record<string, File> {
  const out: Record<string, File> = {};
  for (const c of Object.values(clips)) if (c.kind === 'video') out[c.id] = c.file;
  return out;
}

/** 圖片格要畫的圖（clipId → 解好的那一張）；預覽和輸出拿同一份。 */
export function stillsOf(clips: Record<string, Clip>): Stills {
  const out: Stills = {};
  for (const c of Object.values(clips)) {
    if (c.still) out[c.id] = { image: c.still, w: c.w, h: c.h };
  }
  return out;
}

/**
 * 已經沒有任何一格在用的圖片 clip（roots 給每種畫面的拼版）。它們解好的圖很佔記憶體
 * （一張 3840×2880 約 44 MB），換掉或拿掉之後要放掉。影片不算：它只留著檔案和網址。
 */
export function unusedStillIds(clips: Record<string, Clip>, roots: LayoutNode[]): string[] {
  const used = new Set<string>();
  for (const root of roots) {
    for (const cell of cellsOf(root)) if (cell.video) used.add(cell.video.clipId);
  }
  return Object.values(clips)
    .filter((c) => c.kind === 'image' && !used.has(c.id))
    .map((c) => c.id);
}
