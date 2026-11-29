# 滿版（螢幕牆）畫面 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nagori 多一種橫式「滿版」畫面：能進全螢幕鋪滿螢幕像監控室的螢幕牆，輸出跟著畫面走（直式 1080×1920、滿版 1920×1080）。

**Architecture:** 「畫面格式」（`reel`／`wall`）是一筆純資料：比例、留白、檔名標籤；輸出尺寸由比例算出來。`renderFrame` 本來就吃任意尺寸，只要把字級的基準從「寬」改成「短邊」。預覽畫布改成可以改尺寸，由 App 量外框、用一個純函式算出要畫多大。App 每種格式各存一份拼版，全螢幕只是把兩欄收起來、讓畫布照螢幕形狀鋪滿。

**Tech Stack:** TypeScript、React 19、p5（既有的 `createGraphics`）、mediabunny（既有輸出）、Fullscreen API、ResizeObserver、vitest（node 環境）、biome。

**Spec:** `docs/superpowers/specs/2026-11-29-wall-format-design.md`

## Global Constraints

- **不 commit。** 使用者說 commit 才 commit；每個 task 結束只跑檢查
- 每個 task 結束 `pnpm test`、`pnpm typecheck`、`pnpm lint` 全綠
- 直式的畫面與輸出結果跟改動前一模一樣：`DEFAULT_CANVAS` 的數字不動，既有測試的期望值一個都不改
- 輸出尺寸：直式 1080×1920，滿版 1920×1080；長度、吸附小節、H.264 + AAC、30 fps 不變
- 預覽一個 CSS px 畫一個畫布 px，長邊最多 1920；不做 Retina 加倍（`pixelDensity(1)` 不動）
- 預設六格牆、彈奏模式、全螢幕：`window.__otoFrameMs` 每幀 16 ms 以內。超過就調低長邊上限，不減格數
- 不加新套件
- vitest 是 node 環境，沒有 DOM：要測的邏輯寫成純函式放在 `App.tsx` 外面
- look 不讀 `Date`、不用 `Math.random`（這次不該碰任何 `src/looks/`）
- 註解與介面文字用繁體中文，沿用現有檔案的寫法
- 只支援 Chrome

## Review Focus

1. 外框還沒量到（0×0）或視窗縮到極小：不建 0 px 的畫布、不算出 NaN（Task 4 `fitCanvas` 的測試）
2. 直式某一格放了影片，切到滿版再切回來：影片和拼版都還在（Task 5 `withRoot` 的測試）
3. 彈奏模式切到滿版：六格每一格都跟著鍵盤動，沒有一格是不會動的 look（Task 3、Task 5 的測試）
4. 全螢幕被瀏覽器擋掉（`requestFullscreen` 被拒）：兩欄照樣收起來，`Esc` 和離開鈕都出得來（Task 6 的做法，Task 7 實機確認）
5. 拖視窗大小、進出全螢幕之後：選格的橘框和分隔線仍然對準畫面上的格子（Task 4 讓疊層和畫布用同一組像素數，Task 7 實機確認）

---

## 檔案分工

| 檔案 | 責任 |
|---|---|
| `src/compose/types.ts` | 加 `FormatId` |
| `src/compose/format.ts`（新） | 兩種畫面格式的資料、`outputSize` |
| `src/compose/render.ts` | `WALL_CANVAS`；外框字級改照短邊 |
| `src/compose/footer.ts` | 底欄的字與線改照短邊 |
| `src/compose/layout.ts` | 版型標格式、三個滿版版型、`presetsFor` |
| `src/render/exportVideo.ts` | 尺寸由 `composition.aspect` 算 |
| `src/render/preview.ts` | 畫布可以改尺寸 |
| `src/app/fit.ts`（新） | 外框大小 → 畫布的顯示大小與像素數 |
| `src/app/formatState.ts`（新） | 每種格式一份拼版、全螢幕時的比例 |
| `src/app/App.tsx`、`App.css` | 畫面切換、全螢幕、把上面的東西接起來 |

---

### Task 1: 畫面格式、滿版留白、輸出尺寸

**Files:**
- Modify: `src/compose/types.ts`
- Create: `src/compose/format.ts`
- Test: `src/compose/format.test.ts`
- Modify: `src/compose/render.ts`（`DEFAULT_CANVAS` 下面加 `WALL_CANVAS`）
- Modify: `src/render/exportVideo.ts:20-21,77-86`

**Interfaces:**
- Produces:

```ts
// types.ts
export type FormatId = 'reel' | 'wall';

// render.ts
export const WALL_CANVAS: CanvasStyle = {
  padX: 0.0125, padTop: 0.022, padBottom: 0.075, gap: 0.008, footer: true, signature: 'nagori',
};

// format.ts
export interface Format {
  id: FormatId;
  /** 切換鈕上的字 */
  name: string;
  aspect: { w: number; h: number };
  canvas: CanvasStyle;
  /** 多格輸出時檔名裡的那個字 */
  fileTag: string;
}
export const FORMATS: Record<FormatId, Format>;
/** 輸出像素：短邊 1080，寬高都取最近的偶數（H.264 要求）。 */
export function outputSize(aspect: { w: number; h: number }): { w: number; h: number };
```

`FORMATS` 的值：

| id | name | aspect | canvas | fileTag |
|---|---|---|---|---|
| `reel` | `直式 9:16` | 9:16 | `DEFAULT_CANVAS` | `reel` |
| `wall` | `滿版 16:9` | 16:9 | `WALL_CANVAS` | `wall` |

- [ ] **Step 1: 寫失敗的測試** `src/compose/format.test.ts`

```ts
const cell: LayoutNode = { kind: 'cell', id: 'c1', lookId: 'rings', params: {} };

test('輸出尺寸：短邊 1080，跟著比例', () => {
  expect(outputSize({ w: 9, h: 16 })).toEqual({ w: 1080, h: 1920 });
  expect(outputSize({ w: 16, h: 9 })).toEqual({ w: 1920, h: 1080 });
});

test('輸出的寬高都是偶數', () => {
  for (const [w, h] of [[9, 16], [16, 9], [16, 10], [4, 3], [1, 1], [21, 9]]) {
    const s = outputSize({ w, h });
    expect([s.w % 2, s.h % 2]).toEqual([0, 0]);
    expect(Math.min(s.w, s.h)).toBe(1080);
  }
});

test('兩種畫面各有自己的比例與留白', () => {
  expect(FORMATS.reel).toMatchObject({ name: '直式 9:16', aspect: { w: 9, h: 16 }, fileTag: 'reel' });
  expect(FORMATS.reel.canvas).toBe(DEFAULT_CANVAS);
  expect(FORMATS.wall).toMatchObject({ name: '滿版 16:9', aspect: { w: 16, h: 9 }, fileTag: 'wall' });
  expect(FORMATS.wall.canvas).toBe(WALL_CANVAS);
});

test('滿版留白：四周細邊、細縫、底下一條 81 px 的狀態列', () => {
  const c: Composition = { aspect: FORMATS.wall.aspect, canvas: WALL_CANVAS, root: cell, themeId: 'darkGlow' };
  expect(contentBox(c, 1920, 1080)).toEqual({ box: { x: 24, y: 24, w: 1872, h: 975 }, gap: 15 });
});

test('直式留白沒變', () => {
  const c: Composition = { aspect: FORMATS.reel.aspect, canvas: DEFAULT_CANVAS, root: cell, themeId: 'darkGlow' };
  expect(contentBox(c, 1080, 1920)).toEqual({ box: { x: 54, y: 202, w: 972, h: 1392 }, gap: 32 });
});
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm vitest run src/compose/format.test.ts`
Expected: FAIL，找不到 `./format`

- [ ] **Step 3: 實作** `FormatId`、`WALL_CANVAS`、`format.ts`

`format.ts` 從 `render.ts` 拿兩份留白；`render.ts` 不 import `format.ts`（避免循環）。偶數的取法：`2 * Math.round(x / 2)`。

- [ ] **Step 4: `exportVideo` 的尺寸改由比例算**

刪掉 `EXPORT_WIDTH`、`EXPORT_HEIGHT` 兩個常數（別處沒人用），`const { w, h } = outputSize(composition.aspect)`。函式上面那段註解裡的「1080×1920」改成「尺寸跟著 `composition.aspect`」。其餘不動。

- [ ] **Step 5: 檢查**

Run: `pnpm test && pnpm typecheck && pnpm lint`
Expected: 全綠

---

### Task 2: 字與底欄照短邊縮放

現在外框的字級下限和底欄的字、線都照畫布「寬」算，1920 寬的橫式會大 1.78 倍。改成照短邊：直式的短邊就是寬，結果不變。

**Files:**
- Modify: `src/compose/render.ts:157`（`frameLayout` 的第四個參數）、`:193-201`（呼叫 `drawFooter`）
- Modify: `src/compose/footer.ts`
- Test: `src/compose/render.test.ts`（加一個）、`src/compose/footer.test.ts`（新）

**Interfaces:**
- Produces: `FooterContent` 多一欄 `canvasH: number`（整張畫布的高）。`drawFooter` 的簽名不變

- [ ] **Step 1: 寫失敗的測試**

`render.test.ts` 加：

```ts
test('橫式畫布：字級下限照短邊算，1920×1080 跟 1080 寬的輸出同一把尺', () => {
  const surfaces = new RecordingSurfaceProvider();
  renderFrame({ composition: single, t: 0, readings, surfaces, target: { w: 1920, h: 1080 } });
  const { plot } = frameLayout(1920, 1080, false, 1);
  const look = surfaces.surfaces.get('c1');
  expect([look?.w, look?.h]).toEqual([plot.w, plot.h]);
});
```

`footer.test.ts`：

```ts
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
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm vitest run src/compose/render.test.ts src/compose/footer.test.ts`
Expected: 新的 render 測試 FAIL（plot 的 y、h 不同）；footer 測試 typecheck 不過或滿版那個 FAIL

- [ ] **Step 3: 實作**

- `render.ts`：`frameLayout(rect.w, rect.h, withTitle, Math.min(target.w, target.h) / 1080)`，旁邊的註解一起改成「短邊」；呼叫 `drawFooter` 時多傳 `canvasH: target.h`
- `footer.ts`：`const U = Math.min(c.canvasW, c.canvasH)`。`y`、線的粗細、字級、圓點都乘 `U`；只有 `0.41 * W`（進度線右端）和 `0.43 * W`（時間的 x）留在 `W`。檔頭的註解補一句說明

- [ ] **Step 4: 檢查**

Run: `pnpm test && pnpm typecheck && pnpm lint`
Expected: 全綠；`render.test.ts` 既有的期望值一個都沒改

---

### Task 3: 滿版的版型

**Files:**
- Modify: `src/compose/layout.ts:161-208`（`PRESETS`）
- Test: `src/compose/layout.test.ts`、`src/live/looks.test.ts`

**Interfaces:**
- Consumes: `FormatId`（Task 1）
- Produces:

```ts
export const PRESETS: { id: string; name: string; format: FormatId; build: () => LayoutNode }[];
/** 這種畫面可以選的版型，順序就是按鈕的順序。 */
export function presetsFor(format: FormatId): typeof PRESETS;
```

既有四個版型標 `format: 'reel'`，順序和內容不動（`PRESETS[0]` 仍是 `one`）。後面接四個滿版的，格子照閱讀順序編號：

| id | name | 切法 | 每格的 look |
|---|---|---|---|
| `wall-one` | 一格 | 單格 | c1 `roll` |
| `wall-three` | 三聯 | `s1` row 1/3：c1 ｜ `s2` row 0.5：c2 ｜ c3 | `strata`、`roll`、`rings` |
| `wall-main` | 主＋四 | `s1` row 0.5：c1 ｜ `s2` column 0.5：（`s3` row 0.5：c2 ｜ c3）／（`s4` row 0.5：c4 ｜ c5） | `roll`、`rings`、`strata`、`wheel`、`spectrum` |
| `wall-six` | 六格牆 | `s1` column 0.5：（`s2` row 1/3：c1 ｜ `s3` row 0.5：c2 ｜ c3）／（`s4` row 1/3：c4 ｜ `s5` row 0.5：c5 ｜ c6） | `roll`、`grid`、`strata`、`spectrum`、`wheel`、`glide` |

六格牆的 look 是照 `LIVE_LOOK_IDS` 的位置挑的：彈奏模式下 `liveLayout` 只會換掉 c3、c4，換完剛好是六個彈奏 look 各一個。

- [ ] **Step 1: 寫失敗的測試**

`layout.test.ts` 加：

```ts
describe('presetsFor', () => {
  it('直式是原本四個，順序不變', () => {
    expect(presetsFor('reel').map((p) => p.id)).toEqual(['one', 'stack', 'quad', 'side']);
  });
  it('滿版四個：一格、三聯、主＋四、六格牆', () => {
    expect(presetsFor('wall').map((p) => [p.id, p.name, cellsOf(p.build()).length])).toEqual([
      ['wall-one', '一格', 1],
      ['wall-three', '三聯', 3],
      ['wall-main', '主＋四', 5],
      ['wall-six', '六格牆', 6],
    ]);
  });
  it('六格牆是 3×2，格子照閱讀順序', () => {
    const six = presetsFor('wall').find((p) => p.id === 'wall-six');
    const { cells } = layoutTree(six!.build(), { x: 0, y: 0, w: 1800, h: 1000 });
    expect(cells.map((c) => [c.id, Math.round(c.x), c.y, Math.round(c.w), c.h])).toEqual([
      ['c1', 0, 0, 600, 500], ['c2', 600, 0, 600, 500], ['c3', 1200, 0, 600, 500],
      ['c4', 0, 500, 600, 500], ['c5', 600, 500, 600, 500], ['c6', 1200, 500, 600, 500],
    ]);
  });
});
```

（biome 不收 `!` 的話改用既有測試的寫法：`if (!six) throw new Error(...)`。）

`looks.test.ts` 加：

```ts
test('六格牆在彈奏模式：六格剛好是六個彈奏 look 各一個', () => {
  const six = PRESETS.find((p) => p.id === 'wall-six');
  if (!six) throw new Error('no wall-six');
  expect(cellsOf(liveLayout(six.build())).map((c) => c.lookId)).toEqual([...LIVE_LOOK_IDS]);
});
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm vitest run src/compose/layout.test.ts src/live/looks.test.ts`
Expected: FAIL，`presetsFor` 不存在、找不到 `wall-six`

- [ ] **Step 3: 實作**（照上面的表；`PRESETS` 上方的註解補一句滿版的版型）

- [ ] **Step 4: 檢查**

Run: `pnpm test && pnpm typecheck && pnpm lint`
Expected: 全綠。既有的「only use looks that exist and have unique cell ids」會順便檢查新版型

`App.tsx` 這時還在用 `PRESETS`，直式會多出四顆滿版版型的按鈕；Task 5 會換成 `presetsFor`。

---

### Task 4: 畫布跟著顯示大小

預覽現在固定 540×960 再由 CSS 縮放。改成：App 量外框 → 純函式算出畫布的顯示大小與像素數 → 預覽改尺寸。這個 task 做完，直式看起來跟現在一樣，只是清晰度跟著視窗走。

**Files:**
- Create: `src/app/fit.ts`
- Test: `src/app/fit.test.ts`
- Modify: `src/render/preview.ts`
- Modify: `src/app/App.tsx:36-37,201-222,468-486,882-953`
- Modify: `src/app/App.css:300-320`

**Interfaces:**
- Produces:

```ts
// fit.ts
export interface Size { w: number; h: number }
export const MAX_CANVAS_LONG = 1920;
/**
 * 外框裡能放的最大畫布。aspect 給 null 就是不管比例、整個填滿。
 * css：畫面上的大小（CSS px）。pixels：畫布要畫的像素數，長邊不超過 maxLong，每邊至少 1。
 */
export function fitCanvas(
  container: Size,
  aspect: Size | null,
  maxLong?: number,
): { css: Size; pixels: Size };

// preview.ts
export interface PreviewOptions { host; audio; width: number; height: number; onEnded? }
export interface Preview { /* 既有的 */ resize(width: number, height: number): void }
```

- [ ] **Step 1: 寫失敗的測試** `src/app/fit.test.ts`

```ts
const reel = { w: 9, h: 16 };
const wall = { w: 16, h: 9 };

test('高度先頂到：直式放進寬的外框', () => {
  expect(fitCanvas({ w: 1000, h: 900 }, reel).css).toEqual({ w: 506, h: 900 });
});
test('橫式放進矮的外框', () => {
  expect(fitCanvas({ w: 1000, h: 400 }, wall).css).toEqual({ w: 711, h: 400 });
});
test('寬度先頂到', () => {
  expect(fitCanvas({ w: 800, h: 900 }, wall).css).toEqual({ w: 800, h: 450 });
});
test('沒有比例：整個填滿', () => {
  expect(fitCanvas({ w: 1512, h: 982 }, null)).toEqual({
    css: { w: 1512, h: 982 },
    pixels: { w: 1512, h: 982 },
  });
});
test('長邊最多 1920：顯示大小不變，像素數等比縮', () => {
  expect(fitCanvas({ w: 2560, h: 1440 }, null)).toEqual({
    css: { w: 2560, h: 1440 },
    pixels: { w: 1920, h: 1080 },
  });
  expect(fitCanvas({ w: 1200, h: 2400 }, reel)).toEqual({
    css: { w: 1200, h: 2133 },
    pixels: { w: 1080, h: 1920 },
  });
});
test('上限可以調', () => {
  expect(fitCanvas({ w: 1920, h: 1080 }, null, 1280).pixels).toEqual({ w: 1280, h: 720 });
});
test('外框還沒量到：不出 0 px 的畫布、不出 NaN', () => {
  expect(fitCanvas({ w: 0, h: 0 }, reel)).toEqual({ css: { w: 0, h: 0 }, pixels: { w: 1, h: 1 } });
  expect(fitCanvas({ w: 0, h: 0 }, null).pixels).toEqual({ w: 1, h: 1 });
});
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm vitest run src/app/fit.test.ts`
Expected: FAIL，找不到 `./fit`

- [ ] **Step 3: 實作 `fitCanvas`**

用整數比較決定哪一邊先頂到，避免浮點誤差讓 400 變 399：

```ts
// 有比例時
if (container.w * aspect.h <= container.h * aspect.w) {
  css = { w: container.w, h: Math.floor((container.w * aspect.h) / aspect.w) };
} else {
  css = { w: Math.floor((container.h * aspect.w) / aspect.h), h: container.h };
}
// 像素數
const k = Math.min(1, maxLong / Math.max(css.w, css.h, 1));
pixels = { w: Math.max(1, Math.round(css.w * k)), h: Math.max(1, Math.round(css.h * k)) };
```

- [ ] **Step 4: 跑測試確認通過**

Run: `pnpm vitest run src/app/fit.test.ts`
Expected: PASS

- [ ] **Step 5: `preview.ts` 可以改尺寸**

- `PreviewOptions` 加 `height`，不再自己算 `width × 16/9`
- `width`、`height` 改成可變；`resize(w, h)`：一樣大就什麼都不做，否則設 `canvas.width`／`canvas.height` 後補畫一幀
- 畫布的 inline style 直接設 `width: 100%; height: 100%; display: block`（原本寫死 px 再由 App 改掉）
- 各格的 `p5.Graphics` 不用管：`P5SurfaceProvider.get` 看到尺寸變了會自己重建

- [ ] **Step 6: App 量外框、接上預覽與疊層**

- 刪掉 `PREVIEW_WIDTH`、`PREVIEW_HEIGHT`。`createPreview` 起始給 `width: 540, height: 960`；刪掉 effect 裡把 canvas 改成 100% 的那段
- `.frame` 掛 ref，用 `ResizeObserver` 把 `contentRect` 的寬高（`Math.floor`）存進 state `box: Size`，起始 `{ w: 0, h: 0 }`
- `const fit = useMemo(() => fitCanvas(box, { w: 9, h: 16 }), [box])`（比例在 Task 5、6 換掉）
- `.canvas-host` 用 inline style 給 `fit.css` 的寬高（px）：顯示大小立刻跟著視窗
- 像素數延後套用，拖視窗時才不會每一幀重建畫布：state `pixels: Size`（起始 `{ w: 540, h: 960 }`），`fit.pixels` 變了就 `setTimeout` 120 ms 後 `setPixels`，新的來了取消舊的；`fit.css.w` 或 `fit.css.h` 是 0 時不套用
- `pixels` 變了就 `previewRef.current?.resize(pixels.w, pixels.h)`
- 疊在畫布上的東西全部改用 `pixels`：`edit` 的 `contentBox(composition, pixels.w, pixels.h)`、`cellAt`、`pctX`／`pctY`、拖影片對齊的 `k`、拖分隔線的 `pointer`。疊層和畫布用同一組數字，位置才對得上（Review Focus 5）

- [ ] **Step 7: CSS**

`.canvas-host` 拿掉 `height: 100%`、`max-width: 100%`、`aspect-ratio: 9 / 16`，加 `flex: none`。那段「App 建好 preview 後把 inline 尺寸改成 100%」的註解改成現在的做法。

- [ ] **Step 8: 檢查**

Run: `pnpm test && pnpm typecheck && pnpm lint`
Expected: 全綠

---

### Task 5: 畫面切換，各記各的拼版

**Files:**
- Create: `src/app/formatState.ts`
- Test: `src/app/formatState.test.ts`
- Modify: `src/app/App.tsx`
- Modify: `src/app/App.css`（只有切換鈕的間距，沿用 `.segmented`）

**Interfaces:**
- Consumes: `FORMATS`、`outputSize`（Task 1）；`presetsFor`（Task 3）；`fitCanvas`（Task 4）
- Produces:

```ts
// formatState.ts
export type Roots = Record<FormatId, LayoutNode>;
/** 打開時的拼版。直式：上下兩格換成彈奏 look（原本 App 的 initialLayout）；滿版：六格牆。 */
export function initialRoots(): Roots;
/** 只換掉一種畫面的拼版，另一種原封不動（同一個物件）。 */
export function withRoot(
  roots: Roots,
  format: FormatId,
  update: LayoutNode | ((root: LayoutNode) => LayoutNode),
): Roots;
/** 進彈奏模式：兩種畫面的拼版都過一次 liveLayout。 */
export function liveRoots(roots: Roots): Roots;
```

- [ ] **Step 1: 寫失敗的測試** `src/app/formatState.test.ts`

```ts
const looksOf = (root: LayoutNode) => cellsOf(root).map((c) => c.lookId);

test('打開時：直式上下兩格（鋼琴捲、鼓格），滿版六格牆', () => {
  const r = initialRoots();
  expect(looksOf(r.reel)).toEqual(['roll', 'grid']);
  expect(cellsOf(r.wall)).toHaveLength(6);
});

test('withRoot 只動指定的那種畫面', () => {
  const r = initialRoots();
  const next = withRoot(r, 'wall', (root) => setCellLook(root, 'c1', 'rings'));
  expect(looksOf(next.wall)[0]).toBe('rings');
  expect(next.reel).toBe(r.reel);
  expect(r.wall).not.toBe(next.wall);
});

test('withRoot 也可以直接給新的拼版', () => {
  const r = initialRoots();
  const one: LayoutNode = { kind: 'cell', id: 'c1', lookId: 'rings', params: {} };
  expect(withRoot(r, 'reel', one).reel).toBe(one);
});

test('直式放了影片，改滿版的拼版，影片還在', () => {
  const video = { clipId: 'v1', start: 0, alignX: 0.5, alignY: 0.5, mirror: false, lookOnTop: false };
  const r = withRoot(initialRoots(), 'reel', (root) => setCellVideo(root, 'c1', video));
  const next = withRoot(r, 'wall', (root) => setCellLook(root, 'c2', 'rings'));
  expect(findCell(next.reel, 'c1')?.video).toEqual(video);
});

test('進彈奏模式：兩種畫面的每一格都是彈奏 look', () => {
  const r = withRoot(initialRoots(), 'reel', (root) => setCellLook(root, 'c1', 'strata'));
  const live = liveRoots(r);
  for (const root of [live.reel, live.wall]) {
    expect(cellsOf(root).every((c) => isLiveLook(c.lookId))).toBe(true);
  }
});
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm vitest run src/app/formatState.test.ts`
Expected: FAIL，找不到 `./formatState`

- [ ] **Step 3: 實作 `formatState.ts`**，把 `App.tsx` 的 `initialLayout` 搬進 `initialRoots`

- [ ] **Step 4: 跑測試確認通過**

Run: `pnpm vitest run src/app/formatState.test.ts`
Expected: PASS

- [ ] **Step 5: App 接上**

- state：`format: FormatId`（起始 `'reel'`）、`roots: Roots`（起始 `initialRoots`）。`const root = roots[format]`
- `setRoot` 改成 `useCallback((update) => setRoots((rs) => withRoot(rs, format, update)), [format])`；用到它的 `patchVideo`、`putVideo`、`setLookId` 把它加進 deps
- 進彈奏模式的 effect 裡 `setRoot((r) => liveLayout(r))` 改成 `setRoots(liveRoots)`
- `composition`：`aspect: FORMATS[format].aspect`；`canvas: framed ? { ...FORMATS[format].canvas, signature } : undefined`
- `fit` 的比例換成 `FORMATS[format].aspect`
- 切換鈕：放在「匯入歌曲／即時彈奏」那組下面，一樣用 `.segmented`，兩顆的字是 `FORMATS.reel.name`、`FORMATS.wall.name`。按下去 `setFormat(id)` 並把 `selectedId` 設成那種畫面第一格的 id。輸出進行中（`exporting.status === 'running'`）兩顆都 `disabled`
- 版型按鈕：`PRESETS` 改成 `presetsFor(format)`
- 輸出區：標題改成 `` `輸出 ${size.w}×${size.h}` ``（`size = outputSize(FORMATS[format].aspect)`）；檔名多格時的 `'reel'` 改成 `FORMATS[format].fileTag`

- [ ] **Step 6: 檢查**

Run: `pnpm test && pnpm typecheck && pnpm lint`
Expected: 全綠

---

### Task 6: 全螢幕

**Files:**
- Modify: `src/app/formatState.ts`
- Test: `src/app/formatState.test.ts`
- Modify: `src/app/App.tsx`
- Modify: `src/app/App.css`

**Interfaces:**
- Consumes: `fitCanvas`、`Size`（Task 4）；`format`、`FORMATS`（Task 5）
- Produces:

```ts
// formatState.ts
/** 畫布要守的比例。滿版進全螢幕時是 null：照螢幕自己的形狀鋪滿。 */
export function canvasAspect(format: FormatId, presenting: boolean): Size | null;
```

- [ ] **Step 1: 寫失敗的測試**（加在 `formatState.test.ts`）

```ts
test('畫布的比例：只有滿版的全螢幕不管比例', () => {
  expect(canvasAspect('reel', false)).toEqual({ w: 9, h: 16 });
  expect(canvasAspect('reel', true)).toEqual({ w: 9, h: 16 });
  expect(canvasAspect('wall', false)).toEqual({ w: 16, h: 9 });
  expect(canvasAspect('wall', true)).toBeNull();
});
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `pnpm vitest run src/app/formatState.test.ts`
Expected: FAIL，`canvasAspect` 不存在

- [ ] **Step 3: 實作 `canvasAspect`，跑測試確認通過**

- [ ] **Step 4: App 的全螢幕狀態**

- state：`presenting: boolean`、`idle: boolean`
- `fit` 的比例換成 `canvasAspect(format, presenting)`
- `enterPresent`：先 `setPresenting(true)`，再 `document.documentElement.requestFullscreen?.()`，被拒絕就吞掉錯誤（兩欄已經收起來了，Review Focus 4）。最後把焦點從按鈕移開（`blur`），不然接著按空白鍵會同時觸發按鈕和播放
- `exitPresent`：`document.fullscreenElement` 有東西就 `document.exitFullscreen()`，然後 `setPresenting(false)`
- 聽 `fullscreenchange`：`document.fullscreenElement` 是 null 就 `setPresenting(false)`（瀏覽器內建的 `Esc` 走這條）
- `presenting` 時聽 `keydown` 的 `Escape` → `exitPresent`（全螢幕被擋掉時靠這條）
- `presenting` 時聽 `mousemove`：`setIdle(false)`，重設 2000 ms 的計時，時間到 `setIdle(true)`；離開全螢幕時清掉計時並 `setIdle(false)`
- 既有的鍵盤處理（空白鍵、↑↓、←→、彈奏鍵）不動，全螢幕裡照舊

- [ ] **Step 5: JSX 與 CSS**

- `.app` 的 class 依狀態加 `presenting`、`idle`
- `.stage` 裡加兩顆按鈕（`.stage` 設 `position: relative`）：
  - 沒在全螢幕：`<button className="present-btn">全螢幕</button>`，右上角，樣式比照 `.chip`
  - 全螢幕中：`<button className="present-exit">離開全螢幕 <kbd>Esc</kbd></button>`，右上角，半透明底
- `.app.presenting`：格線只剩一欄；`.panel` 和 `.transport` 不顯示；`.stage` 沒有 padding 和 gap、底色 `#000`；`.canvas-host` 沒有圓角和陰影
- `.app.presenting.idle`：`cursor: none`；`.present-exit` 和 `.cell-hit.on` 的橘框淡掉（`opacity`／`border-color` 加 0.3 s 的 transition）
- 直式進全螢幕不用另外處理：`fitCanvas` 會把 9:16 置中放到最大，兩邊就是 `.stage` 的黑底

- [ ] **Step 6: 檢查**

Run: `pnpm test && pnpm typecheck && pnpm lint`
Expected: 全綠

---

### Task 7: 實機驗收

**Files:**
- Create: `docs/superpowers/notes/2026-11-29-wall-format-check.md`
- Modify（視量測結果）: `src/app/fit.ts`（`MAX_CANVAS_LONG`）、`src/compose/render.ts`（`WALL_CANVAS`）

在 Chrome 開 `pnpm dev`。如果這個環境開不了本機伺服器，把下面的清單交給使用者照著看，結果一樣記下來。

- [ ] **Step 1: 直式沒變。** 打開就是直式、上下兩格；丟 `samples/kill-love-small.mp3`，播放、換 look、拖分隔線、選格的橘框都對得上格子。跟 `main` 的畫面並排比，留白、字級、底欄看不出差別
- [ ] **Step 2: 滿版編輯。** 切到「滿版 16:9」：中間變橫的，六格牆，底下一條細狀態列。四個滿版版型各按一次；切回直式，原本的拼版還在；再切回滿版，剛剛選的版型還在
- [ ] **Step 3: 滿版留白看起來像螢幕牆。** 不像就調 `WALL_CANVAS`（Task 1 的測試期望值跟著改，並在筆記寫下新數字）
- [ ] **Step 4: 全螢幕。** 滿版按「全螢幕」：鋪滿整個螢幕沒有黑邊；滑鼠停 2 秒，游標、橘框、離開鈕淡掉，一動就回來；`Esc` 回到編輯畫面，兩欄回來、畫布大小正確。直式按「全螢幕」：9:16 置中，兩邊黑
- [ ] **Step 5: 全螢幕裡的操作。** 匯入模式：空白鍵播放／暫停，↑↓ 換選中那格的 look，←→ 跳小節，點別格會換選中的格。彈奏模式：按鍵有聲音，六格都跟著動，空白鍵開關節奏
- [ ] **Step 6: 拖視窗大小、進出全螢幕幾次。** 橘框和分隔線仍然對準格子（Review Focus 5）；畫面不糊（像素數有跟上）
- [ ] **Step 7: 全螢幕被擋掉。** 在 DevTools console 跑 `document.documentElement.requestFullscreen = () => Promise.reject(new Error('blocked'))` 再按「全螢幕」：兩欄收起來，`Esc` 和離開鈕都能回來（Review Focus 4）
- [ ] **Step 8: 量每幀時間。** 滿版、彈奏模式、全螢幕、六格牆，開節奏邊彈 10 秒，console 跑：

```js
const a = window.__otoFrameMs; [Math.max(...a).toFixed(1), (a.reduce((x, y) => x + y) / a.length).toFixed(1)]
```

最大值要在 16 以內。超過就把 `MAX_CANVAS_LONG` 降到 1600，再不行 1280，重量一次（`fit.test.ts` 裡預設上限的期望值跟著改）。記下螢幕解析度、畫布像素數、最大值與平均值

- [ ] **Step 9: 輸出兩支。** 直式和滿版各輸出一支 15 秒。輸出區標題分別是 `輸出 1080×1920`、`輸出 1920×1080`；用 `ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 <檔案>`（沒有 ffprobe 就看 Finder 的簡介）確認尺寸；滿版多格的檔名裡是 `wall`
- [ ] **Step 10: 寫筆記** `docs/superpowers/notes/2026-11-29-wall-format-check.md`：每一步的結果、Step 8 的數字、有調過的常數、沒通過或沒看到的項目照實寫
- [ ] **Step 11: 最後檢查**

Run: `pnpm test && pnpm typecheck && pnpm lint`
Expected: 全綠
