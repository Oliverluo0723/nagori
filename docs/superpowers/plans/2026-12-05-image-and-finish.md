# 格子放圖片 ＋ 質感層 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 格子除了 look 和 mp4 還能放圖片（行為跟影片一樣）；每一幀畫完後在整張畫布蓋一道質感（光暈溢出、顆粒、暗角、紙紋），一條滑桿控制強度。

**Architecture:** 圖片在載入時解成一張 `ImageBitmap`，之後預覽和輸出都拿同一張，走格子現有的影片層（`Cell.video` 不改形狀），兩個 `VideoProvider` 對圖片格直接回那張圖。質感層分兩半：純計算（配方 × 強度、第 t 秒用哪張顆粒）在 `finish.ts`，碰畫布的在 `finish-canvas.ts`；`renderFrame` 畫完底欄後呼叫一次，預覽和輸出各持有一個 `Finisher`。

**Tech Stack:** TypeScript、React 19、Canvas 2D（`createImageBitmap`、`ctx.filter`、`globalCompositeOperation`）、p5（既有）、mediabunny（既有輸出）、vitest（node 環境）、biome。

**Spec:** `docs/superpowers/specs/2026-12-05-image-and-finish-design.md`

## Global Constraints

- **不 commit。** 使用者說 commit 才 commit；每個 task 結束只跑檢查
- 每個 task 結束 `pnpm test`、`pnpm typecheck`、`pnpm lint` 全綠
- 既有測試的期望值一個都不改；影片格的行為與輸出跟改動前一樣
- 質感強度 0（或 `Composition.finish` 沒給）：不呼叫質感層、不建立任何暫存畫布，畫面與輸出跟改動前逐像素相同
- 同樣的輸入畫出同樣的幀：紋理一律用 `mulberry32`（`src/looks/prng.ts`）固定種子，不用 `Math.random`、不讀 `Date`；顆粒只由 t 決定
- 質感層的所有尺寸以輸出短邊 1080 為準，預覽等比縮（`scale = min(w, h) / 1080`）
- 預覽與輸出走同一段程式，不做「預覽便宜版、輸出好版」；不降 `MAX_CANVAS_LONG`
- 圖片只有填滿整格（cover）一種放法；不做 contain、不支援 SVG、GIF 只取第一格
- 不加新套件；不用 WebGL
- `src/looks/`、`Painter`、`src/analysis/`、`src/live/` 都不動
- vitest 是 node 環境，沒有 DOM：要測的邏輯寫成純函式，不放在 `App.tsx` 裡
- 註解與介面文字用繁體中文，沿用現有檔案的寫法
- 只支援 Chrome

## Review Focus

1. 一次拖進一首歌和一張圖：圖進格子、歌照常分析，兩邊都不掉（Task 1 `pickMedia` 的測試）
2. 解不開的圖（HEIC、SVG、副檔名是 .jpg 的壞檔）：顯示讀不了、格子不變、**已載入的歌不被換掉**（Task 1 `mediaKind` 的測試保證它們不會流到歌那邊；Task 3 實機確認）
3. 副檔名大寫、MIME 是空字串的檔案（`IMG_0001.JPG`、type `''`）：仍然認得出是圖片（Task 1 的測試）
4. 同一格從影片換成圖片、再換回影片：不會留著舊的 `<video>` 繼續播，也不會畫到上一個素材（Task 2 `PreviewVideos` 的測試）
5. t 小於 0、t 是 NaN、畫布縮到 1×1（拖視窗時會發生）：質感層不算出 NaN、不丟例外（Task 4 `grainFrame`、`finishPlan` 的測試）

---

## 檔案分工

| 檔案 | 責任 |
|---|---|
| `src/compose/video.ts`（改） | 多 `ClipKind`、`Stills`、`stillFrames` |
| `src/app/clips.ts`（改） | 檔案分類、讀圖片成 `Clip` |
| `src/render/videoPreview.ts`、`src/render/videoExport.ts`（改） | 圖片格回傳靜態的一張 |
| `src/render/preview.ts`、`src/render/exportVideo.ts`（改） | 把圖片傳下去；各持有一個 `Finisher` |
| `src/compose/types.ts`、`src/compose/themes.ts`（改） | `Finish` 配方、`Composition.finish` |
| `src/compose/finish.ts`（新） | 質感層的純計算與 `Finisher` 介面 |
| `src/compose/finish-canvas.ts`（新） | 在 2D canvas 上蓋質感 |
| `src/compose/render.ts`（改） | 最後呼叫質感層 |
| `src/render/frameGaps.ts`（新） | 幀間隔的統計（量掉幀用） |
| `src/app/App.tsx`、`src/app/App.css`（改） | 拖放、按鈕、圖片格的控制項、質感滑桿 |

---

### Task 1: 檔案分類與讀圖片

**Files:**
- Modify: `src/compose/video.ts`、`src/app/clips.ts`
- Test: `src/app/clips.test.ts`（新）

**Interfaces:**
- Produces（`src/compose/video.ts`）：`export type ClipKind = 'video' | 'image'`
- Produces（`src/app/clips.ts`）：
  - `Clip` 多兩欄：`kind: ClipKind`、`still: ImageBitmap | null`（影片是 null）。圖片的 `url` 是空字串、`duration` 是 0
  - `export const MAX_IMAGE_LONG = 3840`
  - `export function mediaKind(file: { name: string; type: string }): ClipKind | null`
  - `export function pickMedia<T extends { name: string; type: string }>(files: T[]): { media: T | null; rest: T[] }`
  - `export function imageFit(w: number, h: number, maxLong?: number): { w: number; h: number }`
  - `export function clipErrorText(name: string, kind: ClipKind): string`
  - `export function loadClip(file: File): Promise<Clip>`（簽名不變，依 `mediaKind` 分流）

- [ ] **Step 1: 寫失敗的測試** `src/app/clips.test.ts`

```ts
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
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm vitest run src/app/clips.test.ts` — Expected: FAIL（`mediaKind` 等未定義）

- [ ] **Step 3: 實作**

- `mediaKind`：`type` 以 `video/` 開頭或副檔名在現有 `VIDEO_EXT` → `'video'`；`type` 以 `image/` 開頭或副檔名在 `['jpg','jpeg','png','webp','avif','gif','heic','heif','svg']` → `'image'`；其餘 null。副檔名一律轉小寫
- `imageFit`：每邊至少 1，四捨五入
- `loadClip` 的圖片分支：副檔名是 svg 或 `type` 含 `svg` 直接 reject；否則 `createImageBitmap(file)`（預設就會依 EXIF 轉正），長邊超過 `MAX_IMAGE_LONG` 時再 `createImageBitmap(full, { resizeWidth, resizeHeight, resizeQuality: 'high' })` 並 `full.close()`。id 沿用同一個 `seq`，前綴改 `i`（`i3`）。`w`、`h` 是最後那張 bitmap 的尺寸
- 影片分支照舊，補上 `kind: 'video'`、`still: null`
- `isVideoFile` 留著（Task 3 之後沒人用就刪）

- [ ] **Step 4: 檢查** — `pnpm test && pnpm typecheck && pnpm lint` 全綠

---

### Task 2: 圖片格走進預覽與輸出

**Files:**
- Modify: `src/compose/video.ts`、`src/render/videoPreview.ts`、`src/render/videoExport.ts`、`src/render/preview.ts`、`src/render/exportVideo.ts`
- Test: `src/compose/video.test.ts`、`src/render/videoPreview.test.ts`（新）

**Interfaces:**
- Consumes: Task 1 的 `ClipKind`
- Produces（`src/compose/video.ts`）：
  - `export type Stills = Record<string, VideoFrame>`（clipId → 圖）
  - `export function stillFrames(root: LayoutNode, stills: Stills): Map<string, VideoFrame>`（cellId → 圖；只含圖片格）
- Produces：
  - `PreviewVideos.setClips(urls: ClipUrls, stills?: Stills): void`
  - `Preview.setClips(urls: ClipUrls, stills?: Stills): void`
  - `ExportVideos.open(root, files, times, stills?: Stills)`
  - `ExportOptions.stills?: Stills`

- [ ] **Step 1: 寫失敗的測試**

`src/compose/video.test.ts` 加：

```ts
const img = { image: {} as CanvasImageSource, w: 400, h: 300 };
const layer = (clipId: string) => ({ ...newVideoLayer(clipId) });
const two: LayoutNode = {
  kind: 'split', id: 's', direction: 'column', ratio: 0.5,
  a: { kind: 'cell', id: 'a', lookId: 'rings', params: {}, video: layer('i1') },
  b: { kind: 'cell', id: 'b', lookId: 'rings', params: {}, video: layer('v1') },
};

test('stillFrames：只有 clip 是圖片的格子', () => {
  const m = stillFrames(two, { i1: img });
  expect([...m.keys()]).toEqual(['a']);
  expect(m.get('a')).toBe(img);
  expect(stillFrames(two, {}).size).toBe(0);
});
```

`src/render/videoPreview.test.ts`（圖片格不會建 `<video>`，所以 node 裡跑得動）：

```ts
const img = { image: {} as CanvasImageSource, w: 400, h: 300 };
const cell = (clipId: string): LayoutNode => ({
  kind: 'cell', id: 'c1', lookId: 'rings', params: {}, video: newVideoLayer(clipId),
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
```

- [ ] **Step 2: 跑測試確認失敗** — `pnpm vitest run src/compose/video.test.ts src/render/videoPreview.test.ts`

- [ ] **Step 3: 實作**

- `PreviewVideos`：`sync` 一開始用 `stillFrames(root, this.stills)` 重算圖片格；圖片格不進 `live`、不建 `<video>`，所以同一格原本的 `<video>` 會被現有的收尾迴圈 `drop` 掉（這就是 Review Focus 4）。`frame()` 先查圖片格
- `ExportVideos.open`：圖片格記進一個 cellId → `VideoFrame` 的表，不開解碼器；`frame()` 先查它
- `preview.ts`、`exportVideo.ts` 只是把 `stills` 原樣傳下去

- [ ] **Step 4: 檢查** — `pnpm test && pnpm typecheck && pnpm lint` 全綠

---

### Task 3: App 接上圖片

**Files:**
- Modify: `src/app/App.tsx`（`putVideo`、`onDrop`、拼版區的 `video-box` 與 `video-opts`、`setClips` 的 effect、`runExport`）

**Interfaces:**
- Consumes: Task 1 的 `mediaKind`、`pickMedia`、`clipErrorText`、`Clip.kind`、`Clip.still`；Task 2 的 `Preview.setClips(urls, stills)`、`ExportOptions.stills`

- [ ] **Step 1: 改 `App.tsx`**

- `putVideo` 改名 `putMedia`；失敗訊息用 `clipErrorText(file.name, mediaKind(file) ?? 'video')`
- `onDrop`：`const { media, rest } = pickMedia(files)`；`media` 放進游標下那格；`rest` 非空才 `setMode('import')` 加 `drop(rest)`
- 交給預覽與輸出的兩份清單：`urls`／`clips`（檔案）只放 `kind === 'video'` 的；`stills` 放 `kind === 'image'` 的，值是 `{ image: c.still, w: c.w, h: c.h }`
- 檔案按鈕：文案 `＋ 放影片或圖片`／`換一個`，拿掉的按鈕 `拿掉`；`accept` 加上 `image/jpeg,image/png,image/webp,image/avif,image/gif,.jpg,.jpeg,.png,.webp,.avif,.gif`
- 「選中」那一行：圖片格顯示 `圖片`、`圖片＋NN 名稱`（影片格照舊）
- 圖片格的 `video-opts`：說明行是 `檔名・拖畫面調位置`（不顯示長度）；不顯示「歌的第幾秒開始播」欄位和「從播放線開始」按鈕；「置中」、「上面疊 look（去背）」、「鏡像」照舊。clip 找不到時的字 `影片遺失` 改 `素材遺失`

- [ ] **Step 2: 檢查** — `pnpm test && pnpm typecheck && pnpm lint` 全綠

- [ ] **Step 3: 在 Chrome 實際看**（`pnpm dev`；結果留到 Task 7 一起寫進驗收紀錄）

- 直拍的手機 JPG 拖到一格：方向正確、填滿、可拖動對齊、鏡像、疊 look
- 透明 PNG：透明處是主題的紙色
- 已經載入一首歌時拖一張圖進來：留在原模式，歌沒有被換掉
- 拖一個 `.heic` 或 `.svg`：顯示「讀不了…（Chrome 解不開這種圖）」，格子不變，歌還在
- 同一格 影片 → 圖片 → 影片：每次都畫對的素材
- 影片格：起點、從播放線開始、播放／暫停／拖時間軸，行為跟以前一樣
- 換主題、直式／滿版互切、切到彈奏模式：圖片還在

---

### Task 4: 質感的配方與純計算

**Files:**
- Modify: `src/compose/types.ts`、`src/compose/themes.ts`
- Create: `src/compose/finish.ts`
- Test: `src/compose/finish.test.ts`（新）、`src/compose/themes.test.ts`

**Interfaces:**
- Produces（`src/compose/types.ts`）：
  - `export interface Finish { bloom: number; grain: number; vignette: number; fiber: number }`（每項 0..1）
  - `Theme.finish: Finish`
  - `Composition.finish?: number`（0..1；沒給當 0）
- Produces（`src/compose/themes.ts`，起始值，Task 7 用眼睛調）：
  - `darkGlow.finish = { bloom: 0.6, grain: 0.5, vignette: 0.5, fiber: 0 }`
  - `paperInk.finish = { bloom: 0, grain: 0.3, vignette: 0.2, fiber: 0.6 }`
- Produces（`src/compose/finish.ts`）：

```ts
export const GRAIN_FPS = 12;
export const GRAIN_TILES = 8;
/** 一張雜訊圖的邊長（格數）；每格在 1080 短邊的輸出上是 GRAIN_CELL px。 */
export const GRAIN_TILE_SIZE = 128;
export const GRAIN_CELL = 2;

export interface FinishPlan {
  bloom: number; grain: number; vignette: number; fiber: number; // 份量 × 強度
  scale: number;                 // min(w, h) / 1080
  tile: number;                  // 0..GRAIN_TILES-1
  grainX: number; grainY: number; // 0..1，雜訊圖的偏移
}
export function grainFrame(t: number): { tile: number; x: number; y: number };
/** 強度 ≤ 0、不是數字，或四項都是 0 → null（不蓋）。強度大於 1 當 1。 */
export function finishPlan(recipe: Finish, amount: number, t: number, w: number, h: number): FinishPlan | null;
/** 第 index 張雜訊圖的 RGBA：每格不是純白就是純黑，alpha 是深淺。 */
export function noiseTile(index: number, size?: number): Uint8ClampedArray;
export interface Finisher {
  apply(ctx: CanvasRenderingContext2D, w: number, h: number, plan: FinishPlan): void;
  destroy(): void;
}
```

- [ ] **Step 1: 寫失敗的測試**

`src/compose/finish.test.ts`：

```ts
const dark = { bloom: 0.6, grain: 0.5, vignette: 0.5, fiber: 0 };

test('強度 0、負數、NaN、配方全 0：不蓋', () => {
  expect(finishPlan(dark, 0, 1, 1080, 1920)).toBeNull();
  expect(finishPlan(dark, -1, 1, 1080, 1920)).toBeNull();
  expect(finishPlan(dark, Number.NaN, 1, 1080, 1920)).toBeNull();
  expect(finishPlan({ bloom: 0, grain: 0, vignette: 0, fiber: 0 }, 1, 1, 1080, 1920)).toBeNull();
});

test('各效果 = 份量 × 強度；強度超過 1 當 1', () => {
  expect(finishPlan(dark, 0.5, 0, 1080, 1920)).toMatchObject({
    bloom: 0.3, grain: 0.25, vignette: 0.25, fiber: 0, scale: 1,
  });
  expect(finishPlan(dark, 2, 0, 1080, 1920)).toMatchObject({ bloom: 0.6, grain: 0.5 });
});

test('尺寸的基準是輸出的短邊 1080', () => {
  expect(finishPlan(dark, 1, 0, 540, 960)?.scale).toBe(0.5);
  expect(finishPlan(dark, 1, 0, 1920, 1080)?.scale).toBe(1);
  const tiny = finishPlan(dark, 1, 0, 1, 1);
  expect(tiny && Number.isFinite(tiny.scale) && tiny.scale > 0).toBe(true);
});

test('顆粒只由 t 決定，每秒換 12 次', () => {
  expect(grainFrame(1.0)).toEqual(grainFrame(1.05));
  expect(grainFrame(1.0)).not.toEqual(grainFrame(1.1));
  // 30 fps 輸出的第 5 幀正好落在第 2 張的開頭：浮點誤差不能讓它掉回上一張
  expect(grainFrame(5 / 30)).toEqual(grainFrame(2 / 12 + 0.01));
});

test('t 小於 0 或不是數字：當成 0', () => {
  expect(grainFrame(-3)).toEqual(grainFrame(0));
  expect(grainFrame(Number.NaN)).toEqual(grainFrame(0));
});

test('連續 10 秒：值都在範圍內，相鄰兩張不一樣', () => {
  let prev = grainFrame(0);
  for (let n = 1; n < 120; n++) {
    const g = grainFrame((n + 0.5) / GRAIN_FPS);
    expect(Number.isInteger(g.tile) && g.tile >= 0 && g.tile < GRAIN_TILES).toBe(true);
    expect(g.x >= 0 && g.x < 1 && g.y >= 0 && g.y < 1).toBe(true);
    expect(g).not.toEqual(prev);
    prev = g;
  }
});

test('plan 帶著那一刻的顆粒', () => {
  const g = grainFrame(3.2);
  expect(finishPlan(dark, 1, 3.2, 1080, 1920)).toMatchObject({ tile: g.tile, grainX: g.x, grainY: g.y });
});

test('雜訊圖：固定、每張不同、只有黑白', () => {
  const a = noiseTile(0);
  expect(a).toHaveLength(GRAIN_TILE_SIZE * GRAIN_TILE_SIZE * 4);
  expect(noiseTile(0)).toEqual(a);
  expect(noiseTile(1)).not.toEqual(a);
  for (let i = 0; i < a.length; i += 4) {
    expect(a[i] === 0 || a[i] === 255).toBe(true);
    expect(a[i + 1] === a[i] && a[i + 2] === a[i]).toBe(true);
  }
});
```

`src/compose/themes.test.ts` 加：

```ts
test('質感配方：黑底有光暈沒紙紋，紙感有紙紋沒光暈，份量都在 0..1', () => {
  expect(darkGlow.finish.bloom).toBeGreaterThan(0);
  expect(darkGlow.finish.fiber).toBe(0);
  expect(paperInk.finish.bloom).toBe(0);
  expect(paperInk.finish.fiber).toBeGreaterThan(0);
  for (const th of [darkGlow, paperInk])
    for (const v of Object.values(th.finish)) expect(v >= 0 && v <= 1).toBe(true);
});
```

- [ ] **Step 2: 跑測試確認失敗** — `pnpm vitest run src/compose/finish.test.ts src/compose/themes.test.ts`

- [ ] **Step 3: 實作**

- `grainFrame`：`n = Math.floor(Math.max(0, t) * GRAIN_FPS + 1e-6)`（t 不是有限數字當 0）；`tile = n % GRAIN_TILES`；`x`、`y` 取自以 n 打散後當種子的 `mulberry32`
- `noiseTile`：種子由 index 決定；每格取一個亂數 r，`r < 0.5` 黑、否則白，alpha = `|r − 0.5| × 2 × 255`

- [ ] **Step 4: 檢查** — `pnpm test && pnpm typecheck && pnpm lint` 全綠

---

### Task 5: 把質感蓋上去

**Files:**
- Create: `src/compose/finish-canvas.ts`
- Modify: `src/compose/render.ts`、`src/render/preview.ts`、`src/render/exportVideo.ts`
- Test: `src/compose/render.test.ts`

**Interfaces:**
- Consumes: Task 4 的 `finishPlan`、`noiseTile`、`Finisher`、`FinishPlan`、常數
- Produces:
  - `RenderFrameOptions.finisher?: Finisher`
  - `export function createFinisher(): Finisher`（`src/compose/finish-canvas.ts`）

- [ ] **Step 1: 寫失敗的測試** `src/compose/render.test.ts` 加：

```ts
function spyFinisher() {
  const calls: FinishPlan[] = [];
  return { calls, apply: (_c: unknown, _w: number, _h: number, plan: FinishPlan) => void calls.push(plan), destroy() {} };
}
// 這些測試的格子沒有真的圖，renderFrame 不會真的往 ctx 畫東西
const fakeCtx = new Proxy({}, { get: () => () => {} }) as unknown as CanvasRenderingContext2D;

test('沒給強度或強度 0：不呼叫質感層', () => {
  for (const c of [single, { ...single, finish: 0 }]) {
    const finisher = spyFinisher();
    renderFrame({ composition: c, t: 1, readings, surfaces: new RecordingSurfaceProvider(), target: { w: 540, h: 960, ctx: fakeCtx }, finisher });
    expect(finisher.calls).toHaveLength(0);
  }
});

test('有強度：每幀蓋一次，用主題的配方', () => {
  const finisher = spyFinisher();
  renderFrame({ composition: { ...single, finish: 0.5 }, t: 1, readings, surfaces: new RecordingSurfaceProvider(), target: { w: 540, h: 960, ctx: fakeCtx }, finisher });
  expect(finisher.calls).toHaveLength(1);
  expect(finisher.calls[0]).toMatchObject({ bloom: 0.3, grain: 0.25, vignette: 0.25, fiber: 0, scale: 0.5 });
});

test('沒有 ctx（只記錄不畫）：不呼叫質感層', () => {
  const finisher = spyFinisher();
  renderFrame({ composition: { ...single, finish: 1 }, t: 1, readings, surfaces: new RecordingSurfaceProvider(), target: { w: 540, h: 960 }, finisher });
  expect(finisher.calls).toHaveLength(0);
});
```

- [ ] **Step 2: 跑測試確認失敗** — `pnpm vitest run src/compose/render.test.ts`

- [ ] **Step 3: `renderFrame` 最後（底欄之後）呼叫質感層**；`preview.ts` 建一個 `createFinisher()`、每幀傳進去、`destroy()` 時釋放；`exportVideo.ts` 同樣建一個，在 `finally` 釋放

- [ ] **Step 4: 實作 `createFinisher()`**

所有暫存畫布第一次用到才建，依 `w×h` 存著，尺寸變了才重算。`apply` 的順序與做法（常數是起始值，Task 7 調）：

1. **光暈溢出**（`plan.bloom > 0`）：把主畫布縮到 1/4 畫進暫存畫布 → 暫存畫布用 `multiply` 把自己再畫一次（暗的更暗，等於只留亮處）→ 另一張暫存畫布用 `ctx.filter = blur(${24 × scale / 4}px)` 畫它 → 用 `screen`、`globalAlpha = plan.bloom × 0.7` 放大畫回主畫布
2. **暗角**（`plan.vignette > 0`）：一張算好的放射漸層（中心透明，到角落是黑），`globalAlpha = plan.vignette × 0.6`
3. **紙紋**（`plan.fiber > 0`）：一張算好的灰階紋理（固定種子：幾層大小不同的淡斑 + 稀疏的短纖維線，線長與粗細乘 `scale`），用 `multiply`、`globalAlpha = plan.fiber × 0.5`
4. **顆粒**（`plan.grain > 0`）：`GRAIN_TILES` 張 `noiseTile` 各做成一張小畫布（第一次用到才做）；取 `plan.tile` 那張做成 pattern，`setTransform` 放大 `GRAIN_CELL × scale` 倍並依 `grainX`、`grainY` 平移，關掉 `imageSmoothingEnabled`，一般疊色、`globalAlpha = plan.grain × 0.16` 鋪滿

每一步前後 `save()`／`restore()`，結束時 `filter`、`globalAlpha`、`globalCompositeOperation` 都回到預設。`w` 或 `h` 小於 8 時直接不蓋（縮到極小的畫布不值得算，也避免 0 px 的暫存畫布）。

- [ ] **Step 5: 檢查** — `pnpm test && pnpm typecheck && pnpm lint` 全綠

---

### Task 6: 質感滑桿與幀間隔紀錄

**Files:**
- Create: `src/render/frameGaps.ts`
- Modify: `src/render/preview.ts`、`src/app/App.tsx`、`src/app/App.css`
- Test: `src/render/frameGaps.test.ts`（新）

**Interfaces:**
- Consumes: Task 4 的 `Composition.finish`
- Produces: `export function gapStats(gaps: number[]): { count: number; median: number; p95: number; max: number; dropped: number }`（`dropped` = 大於 1.5 倍中位數的間隔數）

- [ ] **Step 1: 寫失敗的測試** `src/render/frameGaps.test.ts`

```ts
test('穩定的 60 Hz 裡掉一幀', () => {
  const s = gapStats([...Array(99).fill(16.7), 33.4]);
  expect(s).toMatchObject({ count: 100, median: 16.7, max: 33.4, dropped: 1 });
});

test('120 Hz 的螢幕用自己的中位數當標準', () => {
  expect(gapStats(Array(50).fill(8.3)).dropped).toBe(0);
  expect(gapStats([...Array(50).fill(8.3), 16.6]).dropped).toBe(1);
});

test('沒有資料', () => {
  expect(gapStats([])).toEqual({ count: 0, median: 0, p95: 0, max: 0, dropped: 0 });
});
```

- [ ] **Step 2: 跑測試確認失敗** — `pnpm vitest run src/render/frameGaps.test.ts`

- [ ] **Step 3: 實作**

- `gapStats`
- `preview.ts`：開發模式（`import.meta.env.DEV`）下，`loop` 每次把跟上一次的 `performance.now()` 差記進 `window.__otoFrameGaps`（最多留 600 筆）；迴圈停下再開時第一筆不記。同時掛上 `window.__otoGapStats = () => gapStats(...)`，驗收時在 console 直接叫
- `App.tsx`：`const [finish, setFinish] = useState(0.5)`，放進 `composition`（記得加進 `useMemo` 的依賴）。右欄主題按鈕下面一條 `<input type="range" min={0} max={100} step={1}>`，標「質感」，旁邊顯示目前的數字 0–100
- `App.css`：滑桿沿用右欄現有的字級與顏色

- [ ] **Step 4: 檢查** — `pnpm test && pnpm typecheck && pnpm lint` 全綠

---

### Task 7: 調數字、驗收

**Files:**
- Modify（只調常數）：`src/compose/themes.ts`、`src/compose/finish.ts`、`src/compose/finish-canvas.ts`
- Create: `docs/superpowers/notes/2026-12-05-image-and-finish-check.md`（附截圖，放同一個資料夾）

- [ ] **Step 1: 在真的畫面上調**（`pnpm dev`，Chrome）

對著幾個差異大的 look（點狀的 Kaleido、線狀的 Glide、塊面的鼓格、鋼琴捲）和一格影片、一格圖片，調兩套主題的份量與 Task 5 的常數，直到強度 50 時：

- 黑底不再是一片死平，發光的線和點有厚度；暗處沒有整片變灰
- 底欄、讀數列、格子小標的小字讀得清楚
- 顆粒看得出是顆粒但不閃、不搶拍子
- 一張全白的圖片格旁邊的 look 和小字仍然讀得清楚
- 強度 100 仍然能看，不是壞掉的樣子

`darkGlow.finish` 的份量改了的話，Task 5 `render.test.ts` 裡寫死的期望（`bloom: 0.3` 那一行）改成從 `darkGlow.finish` 乘 0.5 算出來，不要寫死新數字。

- [ ] **Step 2: 量掉幀**

滿版、彈奏模式、六格牆、開著自動節奏、進全螢幕（畫布長邊 1920）。強度 0 跑 10 秒後在 console 叫 `__otoGapStats()`，強度 50 再做一次。過關：強度 50 的 `median` 跟強度 0 一樣，`dropped` 沒有明顯變多。寫下螢幕的更新率。

沒過就依序退：光暈改成縮到 1/8 再模糊（預覽和輸出一起）→ 調低或關掉 `darkGlow.finish.bloom`。不降 `MAX_CANVAS_LONG`。

- [ ] **Step 3: 驗輸出**

- 直式，一格圖片一格 look，強度 50，輸出 15 秒：跟預覽停在同一秒的畫面並排比，顆粒位置、光暈、暗角一致
- 同樣設定再輸出一次：兩支影片取同一幀比（兩個 `<video>` 各畫到 canvas、比像素），相同
- 強度 0 輸出一支：畫面沒有任何質感（「不呼叫質感層」已由 Task 5 的測試釘住，這裡只是用眼睛確認滑桿拉到 0 真的傳到輸出）

- [ ] **Step 4: 寫驗收紀錄**

照 `docs/superpowers/notes/2026-11-29-wall-format-check.md` 的格式：有看到的（Task 3 Step 3 的每一項、兩套主題在強度 0／50／100 的截圖、Step 2 的數字、Step 3 的結果）、沒看到的、調過的常數（從什麼改成什麼）。

- [ ] **Step 5: 請使用者看**

把強度 50 的兩套主題截圖給使用者看，確認質感是他要的樣子；他說要改就回 Step 1。規格寫明這些數字「調完請使用者看過再定」。

- [ ] **Step 6: 最後檢查** — `pnpm test && pnpm typecheck && pnpm lint` 全綠
