import p5 from 'p5';
import type { Readings } from '../analysis/types';
import { createFinisher } from '../compose/finish-canvas';
import { renderFrame } from '../compose/render';
import { P5SurfaceProvider } from '../compose/surface-p5';
import { themes } from '../compose/themes';
import type { Composition } from '../compose/types';
import type { Stills } from '../compose/video';
import { gapStats } from './frameGaps';
import { type ClipUrls, PreviewVideos } from './videoPreview';

/** 即時彈奏：時間與讀數由它給，不讀音檔。 */
export interface LiveSource {
  /** 現在的時間（秒） */
  now(): number;
  readings(now: number): Readings;
}

export interface Preview {
  setComposition(c: Composition): void;
  setReadings(r: Readings): void;
  /** 影片清單（clipId → blob URL）與圖片清單（clipId → 解好的圖） */
  setClips(urls: ClipUrls, stills?: Stills): void;
  play(): Promise<void>;
  pause(): void;
  seek(t: number): void;
  /**
   * 有來源：暫停音檔，畫面迴圈一直跑，時間和讀數都向來源要。
   * null：停迴圈，回到讀 audio 和 setReadings 給的讀數。
   */
  setLive(source: LiveSource | null): void;
  /** 改畫布的像素數（顯示大小由外框的 CSS 決定）。一樣大就什麼都不做。 */
  resize(width: number, height: number): void;
  destroy(): void;
}

export interface PreviewOptions {
  host: HTMLElement;
  audio: HTMLAudioElement;
  /** 一開始的像素數；之後用 resize 改 */
  width: number;
  height: number;
  /** 音檔播到底時呼叫；迴圈已經停了。 */
  onEnded?: () => void;
}

/** 開發模式：最近 60 幀的畫圖毫秒數放在 window.__otoFrameMs，量絲滑度用。 */
function recordFrameMs(ms: number): void {
  const w = window as unknown as { __otoFrameMs?: number[] };
  if (!w.__otoFrameMs) w.__otoFrameMs = [];
  const list = w.__otoFrameMs;
  list.push(ms);
  if (list.length > 60) list.shift();
}

/** 最多留幾筆幀間隔（120 Hz 的螢幕也留得住 10 秒）。 */
const MAX_GAPS = 1200;

/**
 * 開發模式：畫面迴圈每兩幀實際隔多久放在 window.__otoFrameGaps，
 * 在 console 叫 __otoGapStats() 看統計、__otoGapReset() 清掉重量。量掉幀看這個，不看 __otoFrameMs（它只量得到 JS）。
 * 比兩種設定時比 median：dropped 是跟這一輪自己的中位數比，整輪一起變慢它看不出來。
 */
function recordFrameGap(ms: number): void {
  const w = window as unknown as {
    __otoFrameGaps?: number[];
    __otoGapStats?: () => unknown;
    __otoGapReset?: () => void;
  };
  if (!w.__otoFrameGaps) w.__otoFrameGaps = [];
  const list = w.__otoFrameGaps;
  list.push(ms);
  if (list.length > MAX_GAPS) list.shift();
  if (!w.__otoGapStats) w.__otoGapStats = () => gapStats(w.__otoFrameGaps ?? []);
  if (!w.__otoGapReset) {
    w.__otoGapReset = () => {
      w.__otoFrameGaps = [];
    };
  }
}

/**
 * 預覽：播放器報告時間，畫面查 Readings 畫對應那一幀。
 * 跟輸出走同一個 renderFrame，只是尺寸跟著畫面上顯示的大小。
 */
export function createPreview(opts: PreviewOptions): Preview {
  const { host, audio, onEnded } = opts;
  let width = Math.max(1, Math.round(opts.width));
  let height = Math.max(1, Math.round(opts.height));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  // 顯示大小跟著外框；像素數由 resize 決定
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');

  let composition: Composition | null = null;
  let readings: Readings | null = null;
  let live: LiveSource | null = null;
  let raf = 0;
  let surfaces: P5SurfaceProvider | null = null;
  const finisher = createFinisher();
  // 暫停中影片 seek 完要補畫一次；播放中迴圈自己會畫
  const videos = new PreviewVideos(() => {
    if (!raf) drawFrame();
  });

  // instance mode 的 p5 只拿來 createGraphics，自己不畫。
  const sketch = new p5((p: p5) => {
    p.setup = () => {
      p.noCanvas();
      p.noLoop();
      // 固定 1 倍：glow 的 shadowBlur 不受 transform 影響，跟著 DPR 走會讓發光量隨螢幕改變
      p.pixelDensity(1);
      surfaces = new P5SurfaceProvider(p, () =>
        composition ? (themes[composition.themeId]?.glow ?? false) : false,
      );
    };
  });

  const drawFrame = () => {
    const t = live ? live.now() : audio.currentTime;
    const r = live ? live.readings(t) : readings;
    // 沒有讀數（彈奏切回匯入、還沒有歌）：清掉，不留彈奏的最後一格
    if (!r) ctx.clearRect(0, 0, width, height);
    if (!composition || !r || !surfaces) return;
    const t0 = performance.now();
    videos.sync(composition.root, t, raf !== 0 && !live && !audio.paused);
    renderFrame({
      composition,
      t,
      readings: r,
      surfaces,
      target: { w: width, h: height, ctx },
      videos,
      finisher,
    });
    if (import.meta.env.DEV) recordFrameMs(performance.now() - t0);
  };

  /** 上一幀的時間；迴圈停下再開時歸零，第一筆間隔不記 */
  let lastFrameAt = 0;

  const loop = () => {
    if (import.meta.env.DEV) {
      const at = performance.now();
      if (lastFrameAt) recordFrameGap(at - lastFrameAt);
      lastFrameAt = at;
    }
    drawFrame();
    raf = requestAnimationFrame(loop);
  };

  const stopLoop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    lastFrameAt = 0;
  };

  const handleEnded = () => {
    stopLoop();
    videos.pauseAll();
    drawFrame();
    onEnded?.();
  };
  audio.addEventListener('ended', handleEnded);

  return {
    setComposition(c) {
      // 主題換了，glow 設定跟著變：重建 surfaces 最單純。
      const themeChanged = composition?.themeId !== c.themeId;
      composition = c;
      if (themeChanged && surfaces) {
        surfaces.destroy();
        surfaces = null;
        const p = sketch as unknown as p5;
        surfaces = new P5SurfaceProvider(p, () => themes[c.themeId]?.glow ?? false);
      }
      drawFrame();
    },
    setReadings(r) {
      readings = r;
      drawFrame();
    },
    setClips(urls, stills) {
      videos.setClips(urls, stills);
      drawFrame();
    },
    async play() {
      if (live) return;
      await audio.play();
      stopLoop();
      loop();
    },
    pause() {
      audio.pause();
      if (!live) stopLoop();
      videos.pauseAll();
      drawFrame();
    },
    seek(t) {
      audio.currentTime = t;
      drawFrame();
    },
    setLive(source) {
      live = source;
      audio.pause();
      videos.pauseAll();
      stopLoop();
      if (live) loop();
      else drawFrame();
    },
    resize(w, h) {
      const nw = Math.max(1, Math.round(w));
      const nh = Math.max(1, Math.round(h));
      if (nw === width && nh === height) return;
      width = nw;
      height = nh;
      // 設 canvas 尺寸會清空畫面：馬上補畫一幀。各格的 p5.Graphics 由 surfaces 看到尺寸變了自己重建
      canvas.width = nw;
      canvas.height = nh;
      drawFrame();
    },
    destroy() {
      stopLoop();
      audio.removeEventListener('ended', handleEnded);
      surfaces?.destroy();
      finisher.destroy();
      videos.destroy();
      sketch.remove();
      canvas.remove();
    },
  };
}
