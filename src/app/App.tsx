import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Stage } from '../analysis/analyzeAudio';
import { bpmAt } from '../analysis/tempo';
import type { SourceKind } from '../analysis/types';
import { FORMATS, outputSize } from '../compose/format';
import {
  cellsOf,
  findCell,
  layoutTree,
  presetsFor,
  ratioAt,
  removeCell,
  setCellLook,
  setCellVideo,
  setRatio,
  splitCell,
} from '../compose/layout';
import { contentBox, DEFAULT_CANVAS } from '../compose/render';
import { themes } from '../compose/themes';
import type { Composition, FormatId, LayoutNode, Split, VideoLayer } from '../compose/types';
import { dragAlign, newVideoLayer } from '../compose/video';
import { nextBeats } from '../live/beat';
import { isDiceKey, isTypingTarget, liveKeyFor, releasesAll } from '../live/input';
import { KEY_HINT, KEY_MAP } from '../live/keys';
import { isLiveLook, liveLayout } from '../live/looks';
import { createLiveSession } from '../live/readings';
import { createSynth } from '../live/synth';
import { type LookGroupId, lookGroup } from '../looks/groups';
import { looks } from '../looks/registry';
import { exportVideo } from '../render/exportVideo';
import { createPreview, type Preview } from '../render/preview';
import { type ExportLength, exportRange } from '../render/range';
import {
  type Clip,
  clipErrorText,
  loadClip,
  mediaKind,
  pickMedia,
  stillsOf,
  unusedStillIds,
  videoFiles,
  videoUrls,
} from './clips';
import { eligibleLooks, rollAll, rollLayout, rollLooks } from './dice';
import { fitCanvas, type Size } from './fit';
import {
  canvasAspect,
  emptyHistory,
  type History,
  initialRoots,
  liveRoots,
  popHistory,
  pushHistory,
  type Roots,
  withRoot,
} from './formatState';
import { useProject } from './useProject';
import './App.css';

/** 外框還沒量到之前先用的像素數 */
const INITIAL_PIXELS: Size = { w: 540, h: 960 };
/** 全螢幕時滑鼠停這麼久，游標和選格框就淡掉（毫秒） */
const IDLE_MS = 2000;
/** 拖視窗時等這麼久沒再變才重建畫布（毫秒） */
const RESIZE_SETTLE_MS = 120;

/** 依樂器分組。頻譜不是單一樂器，是整首混音的頻率能量。 */
const LOOK_GROUPS: { id: LookGroupId; name: string; note: string }[] = [
  { id: 'drums', name: '鼓', note: '跟著鼓點' },
  { id: 'bass', name: 'Bass', note: '跟著低音音高' },
  { id: 'chords', name: '和弦', note: '跟著和弦與調' },
  { id: 'notes', name: '音符', note: '跟著轉譜出的音符' },
  { id: 'spectrum', name: '整首頻譜', note: '跟著混音的頻率能量' },
  { id: 'mix', name: '綜合', note: '同時聽多種樂器' },
];

const GROUPED_LOOKS = LOOK_GROUPS.map((g) => ({
  ...g,
  looks: Object.values(looks)
    .filter((lk) => lookGroup(lk) === g.id)
    .sort((a, b) => a.number - b.number),
})).filter((g) => g.looks.length > 0);

/** 鍵盤上下切換照分組後的順序走 */
const LOOK_LIST = GROUPED_LOOKS.flatMap((g) => g.looks);

/** 彈奏模式只列讀得到彈奏資料的 look */
const LIVE_GROUPED_LOOKS = GROUPED_LOOKS.map((g) => ({
  ...g,
  looks: g.looks.filter((lk) => isLiveLook(lk.id)),
})).filter((g) => g.looks.length > 0);
const LIVE_LOOK_LIST = LIVE_GROUPED_LOOKS.flatMap((g) => g.looks);

function clock(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

const ERROR_TEXT = {
  'need-audio': '需要音檔',
  'parse-failed': '解析失敗',
  'no-beat': '分析不到節拍',
  aborted: '已取消',
} as const;

const SOURCE_TEXT: Record<SourceKind, string> = {
  midi: 'MIDI',
  audio: '音訊',
  stem: '分軌',
  none: '無',
};

const LENGTHS: { id: ExportLength; name: string }[] = [
  { id: 15, name: '15 秒' },
  { id: 30, name: '30 秒' },
  { id: 'full', name: '整首' },
];

/** 骰子的三種骰法：全部、只換 look、只換拼版 */
const DICE = { all: rollAll, looks: rollLooks, layout: rollLayout };
type DiceKind = keyof typeof DICE;

type ExportState =
  | { status: 'idle' }
  | { status: 'running'; percent: number }
  | { status: 'done'; url: string; fileName: string }
  | { status: 'error'; message: string };

/** 檔名：歌名-look-起點，去掉檔案系統不收的字元。 */
function exportFileName(song: string, lookId: string, start: number): string {
  const safe = song.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'nagori';
  return `${safe}-${lookId}-${clock(start).replace(':', 'm')}s.mp4`;
}

const STAGE_TEXT: Record<Stage, string> = {
  decode: '解碼音檔',
  separate: '分軌（第一次約一分鐘）',
  spectrum: '算頻譜',
  rhythm: '找節拍',
  drums: '找鼓點',
  chords: '找和弦',
  bass: '找 bass',
  notes: '轉譜（找音符）',
};

export function App() {
  const { state, drop, setTempo } = useProject();
  const [themeId, setThemeId] = useState<string>('darkGlow');
  /** 質感強度 0..1：整張畫面最後蓋的顆粒、光暈、暗角、紙紋。0 = 不蓋。預設關著，要的人自己拉 */
  const [finish, setFinish] = useState(0);
  // 畫面：直式（Reels）或滿版（橫式螢幕牆）。拼版各記各的，輸出跟著畫面走
  const [format, setFormat] = useState<FormatId>('reel');
  const [roots, setRoots] = useState<Roots>(initialRoots);
  /** 骰子換掉的拼版，給「上一組」用；每種畫面各記各的 */
  const [history, setHistory] = useState<History>(emptyHistory);
  /** 全螢幕：兩欄和播放列收起來，畫布放到最大（滿版時照螢幕的形狀鋪滿） */
  const [presenting, setPresenting] = useState(false);
  /** 全螢幕時滑鼠一陣子沒動 */
  const [idle, setIdle] = useState(false);
  const root = roots[format];
  const setRoot = useCallback(
    (update: LayoutNode | ((r: LayoutNode) => LayoutNode)) =>
      setRoots((rs) => withRoot(rs, format, update)),
    [format],
  );
  const [selectedId, setSelectedId] = useState('c1');
  const [framed, setFramed] = useState(true);
  const [signature, setSignature] = useState(DEFAULT_CANVAS.signature);
  const selectedCell = findCell(root, selectedId) ?? cellsOf(root)[0];
  const lookId = selectedCell.lookId;
  const [clips, setClips] = useState<Record<string, Clip>>({});
  const [clipError, setClipError] = useState<string | null>(null);
  const selectedVideo = selectedCell.video;
  const selectedClip = selectedVideo ? clips[selectedVideo.clipId] : undefined;
  /** 選中的格子放的是圖片（不會動，沒有起點） */
  const selectedStill = selectedClip?.kind === 'image';
  const mediaWord = selectedStill ? '圖片' : '影片';
  const patchVideo = useCallback(
    (cellId: string, patch: Partial<VideoLayer>) =>
      setRoot((r) => {
        const v = findCell(r, cellId)?.video;
        return v ? setCellVideo(r, cellId, { ...v, ...patch }) : r;
      }),
    [setRoot],
  );
  /** 影片或圖片放進一格：新的從歌的 0 秒開始、置中；換一個沿用原本的起點與設定。 */
  const putMedia = useCallback(
    async (cellId: string, file: File) => {
      setClipError(null);
      try {
        const clip = await loadClip(file);
        setClips((cs) => ({ ...cs, [clip.id]: clip }));
        setRoot((r) => {
          const old = findCell(r, cellId)?.video;
          return setCellVideo(
            r,
            cellId,
            old ? { ...old, clipId: clip.id } : newVideoLayer(clip.id),
          );
        });
        setSelectedId(cellId);
      } catch {
        setClipError(clipErrorText(file.name, mediaKind(file) ?? 'video'));
      }
    },
    [setRoot],
  );
  const setLookId = useCallback(
    (id: string) => setRoot((r) => setCellLook(r, selectedCell.id, id)),
    [selectedCell.id, setRoot],
  );
  const [playing, setPlaying] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [now, setNow] = useState(0);
  const [exportLength, setExportLength] = useState<ExportLength>(15);
  const [snap, setSnap] = useState(true);
  const [exporting, setExporting] = useState<ExportState>({ status: 'idle' });
  const exportAbort = useRef<AbortController | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  /** 舞台外框的大小（CSS px）；還沒量到是 0×0 */
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  /** 畫布實際畫的像素數；疊在畫布上的選格框與分隔線也用這組數字換算 */
  const [pixels, setPixels] = useState<Size>(INITIAL_PIXELS);
  const audioRef = useRef<HTMLAudioElement>(null);
  const previewRef = useRef<Preview | null>(null);

  // 匯入：丟歌進來分析、播放、輸出。彈奏：鍵盤出聲，畫面即時跟著彈的東西
  const [mode, setMode] = useState<'import' | 'live'>('import');
  const liveMode = mode === 'live';
  const [beatOn, setBeatOn] = useState(false);
  /** 彈奏模式裡開關自動節奏；不在彈奏模式是 null */
  const toggleBeatRef = useRef<(() => void) | null>(null);
  const lookGroups = liveMode ? LIVE_GROUPED_LOOKS : GROUPED_LOOKS;
  const lookList = liveMode ? LIVE_LOOK_LIST : LOOK_LIST;

  /** 骰子可以抽的 look：彈奏模式只有彈奏用的；載入歌之後避開這首歌讀不到資料的 */
  const dicePool = useMemo(
    () =>
      eligibleLooks({
        live: liveMode,
        readings: state.status === 'ready' ? state.readings : undefined,
      }),
    [liveMode, state],
  );
  /** 骰一次：換掉的那份記進「上一組」。種子在按下去的這一刻取，骰法本身是純函式 */
  const roll = useCallback(
    (kind: DiceKind) => {
      const seed = Math.floor(Math.random() * 2 ** 32);
      const next = DICE[kind]({ root, format, pool: dicePool, seed });
      if (next === root) return;
      setHistory((h) => pushHistory(h, format, root));
      setRoot(next);
      if (kind !== 'looks') setSelectedId('c1');
    },
    [root, format, dicePool, setRoot],
  );
  const undo = useCallback(() => {
    const { history: rest, root: prev } = popHistory(history, format);
    if (!prev) return;
    setHistory(rest);
    // 在匯入模式骰的、到彈奏模式才回來：不會動的 look 照樣換掉
    setRoot(liveMode ? liveLayout(prev) : prev);
    setSelectedId('c1');
  }, [history, format, liveMode, setRoot]);

  const songTitle = state.status === 'ready' ? state.name : undefined;
  const composition = useMemo<Composition>(
    () => ({
      aspect: FORMATS[format].aspect,
      root,
      themeId,
      finish,
      title: songTitle,
      canvas: framed ? { ...FORMATS[format].canvas, signature } : undefined,
    }),
    [format, themeId, finish, root, songTitle, framed, signature],
  );

  useEffect(() => {
    const host = hostRef.current;
    const audio = audioRef.current;
    if (!host || !audio) return;
    const preview = createPreview({
      host,
      audio,
      width: INITIAL_PIXELS.w,
      height: INITIAL_PIXELS.h,
      onEnded: () => setPlaying(false),
    });
    previewRef.current = preview;
    return () => {
      preview.destroy();
      previewRef.current = null;
    };
  }, []);

  // 量舞台外框：畫布的顯示大小與像素數都從它算
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.floor(entry.contentRect.width);
      const h = Math.floor(entry.contentRect.height);
      setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = useMemo(
    () => fitCanvas(box, canvasAspect(format, presenting)),
    [box, format, presenting],
  );
  const fitW = fit.pixels.w;
  const fitH = fit.pixels.h;
  const measured = fit.css.w > 0 && fit.css.h > 0;
  // 顯示大小立刻跟著視窗（CSS）；像素數等視窗停下來才換，拖的時候不會每一幀重建畫布
  useEffect(() => {
    if (!measured) return;
    const timer = window.setTimeout(
      () => setPixels((p) => (p.w === fitW && p.h === fitH ? p : { w: fitW, h: fitH })),
      RESIZE_SETTLE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [fitW, fitH, measured]);

  useEffect(() => {
    previewRef.current?.resize(pixels.w, pixels.h);
  }, [pixels]);

  // 彈奏模式：要在建立預覽的 effect 之後，previewRef 才有東西
  useEffect(() => {
    const preview = previewRef.current;
    if (!liveMode || !preview) return;
    // 切到彈奏：兩種畫面的格子裡不是彈奏用的 look 都換掉，免得有格子不跟著鍵盤動
    setRoots(liveRoots);
    // setLive 會停掉正在播的歌
    setPlaying(false);
    const session = createLiveSession();
    const synth = createSynth();
    /** 第一次按鍵的 timeStamp（毫秒）；之前時間停在 0 */
    let zero: number | null = null;
    const secs = (ms: number) => (zero === null ? 0 : (ms - zero) / 1000);
    preview.setLive({ now: () => secs(performance.now()), readings: (t) => session.readings(t) });
    /** 彈奏時間 0 對應的音訊時鐘秒數；AudioContext 建好後才有 */
    let audioZero: number | null = null;
    const syncAudio = () => {
      if (audioZero !== null) return;
      const at = synth.time();
      if (at !== null) audioZero = at - secs(performance.now());
    };
    /** 自動節奏打開的彈奏時間；關著是 null */
    let beatFrom: number | null = null;
    /** 已經預排到哪（從 beatFrom 起算的秒數） */
    let scheduledUntil = 0;
    // 自動節奏：用音訊時鐘預排，不靠畫面迴圈，拍子才不會跟著掉幀抖
    const scheduleBeat = () => {
      if (beatFrom === null || audioZero === null) return;
      const r = nextBeats(scheduledUntil, secs(performance.now()) - beatFrom);
      scheduledUntil = r.until;
      for (const h of r.hits) synth.drum(h.kind, audioZero + beatFrom + h.time);
    };
    const beatTimer = window.setInterval(scheduleBeat, 25);
    toggleBeatRef.current = () => {
      const ms = performance.now();
      if (zero === null) zero = ms;
      const t = secs(ms);
      if (beatFrom === null) {
        synth.wake();
        syncAudio();
        beatFrom = t;
        scheduledUntil = 0;
        session.beat(true, t);
        scheduleBeat();
        setBeatOn(true);
      } else {
        beatFrom = null;
        session.beat(false, t);
        setBeatOn(false);
      }
    };

    const onDown = (e: KeyboardEvent) => {
      const key = liveKeyFor({
        code: e.code,
        repeat: e.repeat,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        target: (e.target as HTMLElement | null)?.tagName ?? '',
        type: (e.target as HTMLInputElement | null)?.type,
      });
      if (!key) return;
      e.preventDefault();
      if (zero === null) zero = e.timeStamp;
      const t = secs(e.timeStamp);
      if (key.kind === 'note') {
        session.noteOn(key.midi, t);
        synth.noteOn(key.midi);
      } else {
        session.drum(key.drum, t);
        synth.drum(key.drum);
      }
      syncAudio();
    };
    // 放開一定要收，不管修飾鍵
    const onUp = (e: KeyboardEvent) => {
      if (releasesAll(e.key)) {
        session.releaseAll(secs(e.timeStamp));
        synth.allOff();
        return;
      }
      const key = KEY_MAP[e.code];
      if (key?.kind !== 'note') return;
      session.noteOff(key.midi, secs(e.timeStamp));
      synth.noteOff(key.midi);
    };
    // 按著鍵切到別的視窗收不到 keyup：全部放開，音才不會卡住
    const onBlur = () => {
      session.releaseAll(secs(performance.now()));
      synth.allOff();
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.clearInterval(beatTimer);
      toggleBeatRef.current = null;
      setBeatOn(false);
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
      synth.allOff();
      synth.close();
      preview.setLive(null);
    };
  }, [liveMode]);

  useEffect(() => {
    previewRef.current?.setComposition(composition);
  }, [composition]);

  useEffect(() => {
    previewRef.current?.setClips(videoUrls(clips), stillsOf(clips));
  }, [clips]);

  // 沒有任何一格在用的圖片：放掉解好的那張圖。輸出中不動，輸出正拿著這些圖在畫
  const exportRunning = exporting.status === 'running';
  useEffect(() => {
    if (exportRunning) return;
    // 「上一組」裡的拼版也算在用：按回去的時候圖要還在
    const ids = unusedStillIds(clips, [roots.reel, roots.wall, ...history.reel, ...history.wall]);
    if (ids.length === 0) return;
    for (const id of ids) clips[id]?.still?.close();
    setClips((cs) => {
      const next = { ...cs };
      for (const id of ids) delete next[id];
      return next;
    });
  }, [clips, roots, history, exportRunning]);

  const audioUrl = state.status === 'ready' ? state.audioUrl : null;
  useEffect(() => {
    // 任何非 ready 的狀態（分析中、錯誤）都先停下舊歌
    previewRef.current?.pause();
    setPlaying(false);
    const audio = audioRef.current;
    if (audio && audioUrl) audio.src = audioUrl;
  }, [audioUrl]);

  useEffect(() => {
    if (state.status === 'ready') previewRef.current?.setReadings(state.readings);
  }, [state]);

  const togglePlay = useCallback(async () => {
    const preview = previewRef.current;
    if (!preview || state.status !== 'ready') return;
    if (playing) {
      preview.pause();
      setPlaying(false);
    } else {
      await preview.play();
      setPlaying(true);
    }
  }, [playing, state.status]);

  const ready = state.status === 'ready' ? state : null;
  const tempo = ready?.readings.tempo;
  const bpm = tempo ? Math.round(bpmAt(tempo, 0) * 10) / 10 : 0;
  const offset = tempo?.offset ?? 0;
  const beat = bpm > 0 ? 60 / bpm : 0.5;
  const candidates = ready?.readings.rhythm?.candidates ?? [];

  // 播放時間：給播放列顯示
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const tick = () => setNow(audio.currentTime);
    audio.addEventListener('timeupdate', tick);
    audio.addEventListener('emptied', tick);
    return () => {
      audio.removeEventListener('timeupdate', tick);
      audio.removeEventListener('emptied', tick);
    };
  }, []);

  const duration = ready?.readings.duration ?? 0;
  const pct = duration > 0 ? Math.min(100, (now / duration) * 100) : 0;
  const currentLook = looks[lookId];

  const range = useMemo(
    () =>
      tempo ? exportRange({ length: exportLength, playhead: now, snap, tempo, duration }) : null,
    [tempo, exportLength, now, snap, duration],
  );

  const seek = useCallback(
    (t: number) => {
      if (!ready) return;
      const clamped = Math.max(0, Math.min(duration, t));
      previewRef.current?.seek(clamped);
      setNow(clamped);
    },
    [ready, duration],
  );

  const scrubTo = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    seek(((e.clientX - box.left) / box.width) * duration);
  };

  // 換歌就收掉上一次的輸出
  // biome-ignore lint/correctness/useExhaustiveDependencies: audioUrl 是觸發條件，effect 本身不讀它
  useEffect(() => {
    exportAbort.current?.abort();
    setExporting((s) => {
      if (s.status === 'done') URL.revokeObjectURL(s.url);
      return { status: 'idle' };
    });
  }, [audioUrl]);

  const runExport = async () => {
    if (!ready || !range || exporting.status === 'running') return;
    previewRef.current?.pause();
    setPlaying(false);
    if (exporting.status === 'done') URL.revokeObjectURL(exporting.url);
    const ac = new AbortController();
    exportAbort.current = ac;
    setExporting({ status: 'running', percent: 0 });
    let shown = 0;
    try {
      const blob = await exportVideo({
        composition,
        readings: ready.readings,
        audioUrl: ready.audioUrl,
        range,
        clips: videoFiles(clips),
        stills: stillsOf(clips),
        signal: ac.signal,
        onProgress: (f) => {
          const percent = Math.floor(f * 100);
          if (percent !== shown) {
            shown = percent;
            setExporting({ status: 'running', percent });
          }
        },
      });
      if (ac.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const fileName = exportFileName(
        ready.name,
        root.kind === 'cell' ? lookId : FORMATS[format].fileTag,
        range.start,
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      setExporting({ status: 'done', url, fileName });
    } catch (err) {
      if (ac.signal.aborted) {
        setExporting({ status: 'idle' });
        return;
      }
      setExporting({ status: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };

  // 拼版：畫布像素座標下的格子與切線，蓋在畫布上給人點、拖
  const edit = useMemo(() => {
    const content = contentBox(composition, pixels.w, pixels.h);
    return { ...layoutTree(composition.root, content.box, content.gap), gap: content.gap };
  }, [composition, pixels]);
  const multi = root.kind === 'split';
  const overlayRef = useRef<HTMLDivElement>(null);
  /** 螢幕座標落在哪一格（拖影片進來時用）；不在畫布上回 undefined。 */
  const cellAt = (clientX: number, clientY: number): string | undefined => {
    const host = overlayRef.current?.getBoundingClientRect();
    if (!host) return undefined;
    const x = ((clientX - host.left) / host.width) * pixels.w;
    const y = ((clientY - host.top) / host.height) * pixels.h;
    return edit.cells.find((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)?.id;
  };
  /** 在選中的影片格上拖：移動 cover 裁切的對齊點。 */
  const alignDrag = useRef<{ x: number; y: number; ax: number; ay: number } | null>(null);
  const pctX = (v: number) => `${(v / pixels.w) * 100}%`;
  const pctY = (v: number) => `${(v / pixels.h) * 100}%`;

  const split = (direction: Split['direction']) => {
    const r = splitCell(root, selectedCell.id, direction);
    setRoot(r.root);
    setSelectedId(r.newCellId);
  };
  const remove = () => {
    const next = removeCell(root, selectedCell.id);
    setRoot(next);
    setSelectedId(cellsOf(next)[0].id);
  };

  const enterPresent = useCallback(() => {
    // 先收起兩欄：瀏覽器不給全螢幕（被擋、不支援）時，至少畫布還是放到最大
    setPresenting(true);
    // 焦點留在按鈕上的話，接著按空白鍵會同時觸發按鈕和播放
    (document.activeElement as HTMLElement | null)?.blur();
    try {
      document.documentElement.requestFullscreen?.()?.catch(() => {});
    } catch {
      // 同步丟出來的也一樣不管
    }
  }, []);
  const exitPresent = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    setPresenting(false);
  }, []);

  // 瀏覽器內建的 Esc（或其他方式）離開全螢幕：跟著收回來
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setPresenting(false);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // 全螢幕中：Esc 離開（全螢幕被擋掉時只剩這條路）；滑鼠停一陣子就把游標和選格框淡掉
  useEffect(() => {
    if (!presenting) return;
    let timer = 0;
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') exitPresent();
    };
    wake();
    window.addEventListener('mousemove', wake);
    window.addEventListener('mousedown', wake);
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      setIdle(false);
      window.removeEventListener('mousemove', wake);
      window.removeEventListener('mousedown', wake);
      window.removeEventListener('keydown', onKey);
    };
  }, [presenting, exitPresent]);

  // 鍵盤：空白鍵播放／暫停（彈奏模式是開關節奏），↑↓ 換 look，←→ 跳一小節，R 骰一組
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      // 只有在打字的欄位才讓開；滑桿、勾選框上照樣能用（拖完質感滑桿焦點會留在上面）
      if (el && isTypingTarget(el.tagName, (el as HTMLInputElement).type)) return;
      const dice = isDiceKey({
        code: e.code,
        repeat: e.repeat,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        target: el?.tagName ?? '',
        type: (el as HTMLInputElement | null)?.type,
      });
      if (dice) {
        e.preventDefault();
        roll('all');
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (e.repeat) return;
        if (liveMode) toggleBeatRef.current?.();
        else void togglePlay();
      } else if (liveMode && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        return;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const bar = (60 / (bpm || 120)) * 4;
        seek(now + (e.key === 'ArrowRight' ? bar : -bar));
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const i = lookList.findIndex((lk) => lk.id === lookId);
        const n = lookList.length;
        const next = lookList[(i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n];
        setLookId(next.id);
        document.getElementById(`look-${next.id}`)?.scrollIntoView({ block: 'nearest' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, lookId, setLookId, seek, now, bpm, lookList, liveMode, roll]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 整頁是拖放區，沒有鍵盤對應的操作
    <div
      className={`app${dragging ? ' dragging' : ''}${presenting ? ' presenting' : ''}${idle ? ' idle' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragging) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.relatedTarget === null) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const files = Array.from(e.dataTransfer.files);
        const { media, rest } = pickMedia(files);
        if (media) void putMedia(cellAt(e.clientX, e.clientY) ?? selectedCell.id, media);
        if (rest.length > 0) {
          setMode('import');
          drop(rest);
        }
      }}
    >
      <aside className="panel panel--left">
        <h1 className="logo">
          nagori<span>.</span>
        </h1>

        <div className="segmented mode-switch">
          <button type="button" className={liveMode ? '' : 'on'} onClick={() => setMode('import')}>
            匯入歌曲
          </button>
          <button type="button" className={liveMode ? 'on' : ''} onClick={() => setMode('live')}>
            即時彈奏
          </button>
        </div>

        <div className="segmented format-switch">
          {Object.values(FORMATS).map((f) => (
            <button
              key={f.id}
              type="button"
              className={f.id === format ? 'on' : ''}
              disabled={exporting.status === 'running'}
              onClick={() => {
                setFormat(f.id);
                setSelectedId(cellsOf(roots[f.id])[0].id);
              }}
            >
              {f.name}
            </button>
          ))}
        </div>

        {liveMode && (
          <p className="note">
            用鍵盤彈，畫面跟著動。按 <kbd>空白</kbd> 或下方按鈕開關節奏。
          </p>
        )}

        {!liveMode && (
          <label className="drop">
            <strong>{ready ? '換一首歌' : '拖入音檔'}</strong>
            <span>或點這裡選檔・附 .mid 更準</span>
            <input
              type="file"
              multiple
              accept=".mp3,.wav,.aiff,.aif,.flac,.m4a,.ogg,.mid,.midi"
              onChange={(e) => {
                if (e.target.files) drop(Array.from(e.target.files));
                e.target.value = '';
              }}
            />
          </label>
        )}

        {!liveMode && state.status === 'analyzing' && (
          <div>
            <p className="status">
              分析中・{STAGE_TEXT[state.stage]} {Math.round(state.fraction * 100)}%
            </p>
            <div className="progress">
              <div style={{ width: `${Math.round(state.fraction * 100)}%` }} />
            </div>
          </div>
        )}
        {!liveMode && state.status === 'error' && (
          <p className="error">{ERROR_TEXT[state.reason]}</p>
        )}

        {!liveMode && ready && (
          <section>
            <p className="song-name">{ready.name}</p>
            <dl className="stats">
              <div>
                <dt>BPM</dt>
                <dd>{bpm}</dd>
              </div>
              <div>
                <dt>調</dt>
                <dd>{ready.readings.key?.name ?? '–'}</dd>
              </div>
              <div>
                <dt>長度</dt>
                <dd>{clock(ready.readings.duration)}</dd>
              </div>
              <div>
                <dt>鼓點</dt>
                <dd>{ready.readings.drums.length}</dd>
              </div>
              <div>
                <dt>和弦</dt>
                <dd>{ready.readings.chords?.length ?? 0}</dd>
              </div>
              <div>
                <dt>Bass</dt>
                <dd>{ready.readings.bass?.length ?? 0}</dd>
              </div>
            </dl>
            {ready.readings.drums.length === 0 && <p className="error">找不到鼓</p>}
            {ready.readings.source && (
              <p className="source">
                {Object.entries(ready.readings.source)
                  .map(([k, v]) => `${k}:${SOURCE_TEXT[v as SourceKind]}`)
                  .join('  ')}
              </p>
            )}
            {ready.notes.map((n) => (
              <p key={n} className="note">
                {n}
              </p>
            ))}
          </section>
        )}

        {!liveMode && ready && candidates.length > 0 && (
          <details className="tune">
            <summary>節拍校正</summary>
            <div>
              <div className="section-label">BPM 候選</div>
              <div className="chips">
                {candidates.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setTempo(c, offset)}
                    className={`chip${Math.abs(c - bpm) < 0.05 ? ' on' : ''}`}
                  >
                    {c}
                  </button>
                ))}
              </div>
              <div className="section-label">第一拍 {Math.round(offset * 1000)} ms</div>
              <div className="chips">
                {(
                  [
                    ['−1 拍', -beat],
                    ['−10ms', -0.01],
                    ['+10ms', 0.01],
                    ['+1 拍', beat],
                  ] as const
                ).map(([label, d]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setTempo(bpm, offset + d)}
                    className="chip"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </details>
        )}

        <section className="compose">
          <div className="section-label">拼版</div>
          <div className="chips">
            {presetsFor(format).map((p) => (
              <button
                key={p.id}
                type="button"
                className="chip"
                onClick={() => {
                  setRoot(liveMode ? liveLayout(p.build()) : p.build());
                  setSelectedId('c1');
                }}
              >
                {p.name}
              </button>
            ))}
          </div>
          <div className="chips">
            <button
              type="button"
              className="chip"
              title="換一組拼版，每一格也換 look（R）"
              onClick={() => roll('all')}
            >
              🎲 全部
            </button>
            <button
              type="button"
              className="chip"
              title="切法不動，每一格換一個 look"
              onClick={() => roll('looks')}
            >
              🎲 look
            </button>
            <button
              type="button"
              className="chip"
              title="換拼版，原本的 look 搬過去"
              onClick={() => roll('layout')}
            >
              🎲 拼版
            </button>
            <button
              type="button"
              className="chip"
              title="回到上一次按骰子之前"
              onClick={undo}
              disabled={history[format].length === 0}
            >
              ↶ 上一組
            </button>
          </div>
          <p className="compose-sel">
            選中 <b>{selectedCell.id}</b>・
            {selectedVideo && !selectedVideo.lookOnTop
              ? mediaWord
              : `${selectedVideo ? `${mediaWord}＋` : ''}${String(looks[lookId]?.number ?? 0).padStart(2, '0')} ${looks[lookId]?.name ?? ''}`}
          </p>
          <div className="chips">
            <button type="button" className="chip" onClick={() => split('row')}>
              ┃ 左右切
            </button>
            <button type="button" className="chip" onClick={() => split('column')}>
              ━ 上下切
            </button>
            <button type="button" className="chip" onClick={remove} disabled={!multi}>
              刪這格
            </button>
          </div>
          <div className="video-box">
            <label className="chip file-chip">
              {selectedVideo ? '換一個' : '＋ 放影片或圖片'}
              <input
                type="file"
                accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm,image/jpeg,image/png,image/webp,image/avif,image/gif,.jpg,.jpeg,.png,.webp,.avif,.gif"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void putMedia(selectedCell.id, f);
                  e.target.value = '';
                }}
              />
            </label>
            {selectedVideo && (
              <button
                type="button"
                className="chip"
                onClick={() => setRoot((r) => setCellVideo(r, selectedCell.id, undefined))}
              >
                拿掉
              </button>
            )}
          </div>
          {clipError && <p className="error">{clipError}</p>}
          {selectedVideo && (
            <div className="video-opts">
              <p className="note">
                {selectedClip?.name ?? '素材遺失'}
                {selectedStill ? '' : `・${clock(selectedClip?.duration ?? 0)}`}
                ・拖畫面調位置
              </p>
              {!selectedStill && (
                <label className="field">
                  歌的第幾秒開始播
                  <input
                    type="number"
                    step={0.1}
                    value={Math.round(selectedVideo.start * 100) / 100}
                    onChange={(e) =>
                      patchVideo(selectedCell.id, { start: Number(e.target.value) || 0 })
                    }
                  />
                </label>
              )}
              <div className="chips">
                {!selectedStill && (
                  <button
                    type="button"
                    className="chip"
                    onClick={() => patchVideo(selectedCell.id, { start: now })}
                  >
                    從播放線開始
                  </button>
                )}
                <button
                  type="button"
                  className="chip"
                  onClick={() => patchVideo(selectedCell.id, { alignX: 0.5, alignY: 0.5 })}
                >
                  置中
                </button>
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={selectedVideo.lookOnTop}
                  onChange={(e) => patchVideo(selectedCell.id, { lookOnTop: e.target.checked })}
                />
                上面疊 look（去背）
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={selectedVideo.mirror}
                  onChange={(e) => patchVideo(selectedCell.id, { mirror: e.target.checked })}
                />
                鏡像
              </label>
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={framed} onChange={(e) => setFramed(e.target.checked)} />
            安全區與底欄
          </label>
          {framed && (
            <label className="field">
              簽名
              <input value={signature} onChange={(e) => setSignature(e.target.value)} />
            </label>
          )}
        </section>

        {!liveMode && ready && range && (
          <section className="export">
            <div className="section-label">
              輸出 {outputSize(FORMATS[format].aspect).w}×{outputSize(FORMATS[format].aspect).h}
            </div>
            <div className="segmented">
              {LENGTHS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setExportLength(l.id)}
                  className={l.id === exportLength ? 'on' : ''}
                  disabled={exporting.status === 'running'}
                >
                  {l.name}
                </button>
              ))}
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={snap}
                onChange={(e) => setSnap(e.target.checked)}
                disabled={exportLength === 'full' || exporting.status === 'running'}
              />
              起點吸附小節
            </label>
            <p className="export-range">
              {clock(range.start)} – {clock(range.end)}
              <span>・從播放線起</span>
            </p>
            {exporting.status === 'running' ? (
              <div>
                <p className="status">
                  逐幀輸出中 {exporting.percent}%
                  <button
                    type="button"
                    className="link"
                    onClick={() => exportAbort.current?.abort()}
                  >
                    取消
                  </button>
                </p>
                <div className="progress">
                  <div style={{ width: `${exporting.percent}%` }} />
                </div>
              </div>
            ) : (
              <button type="button" className="export-go" onClick={runExport}>
                輸出 mp4
              </button>
            )}
            {exporting.status === 'done' && (
              <a className="note" href={exporting.url} download={exporting.fileName}>
                已下載 {exporting.fileName}
              </a>
            )}
            {exporting.status === 'error' && <p className="error">{exporting.message}</p>}
          </section>
        )}

        {liveMode ? (
          <p className="hint-keys">
            <kbd>空白</kbd> 節奏 <kbd>↑</kbd>
            <kbd>↓</kbd> 換 look <kbd>R</kbd> 隨機
          </p>
        ) : (
          <p className="hint-keys">
            <kbd>空白</kbd> 播放 <kbd>↑</kbd>
            <kbd>↓</kbd> 換 look <kbd>←</kbd>
            <kbd>→</kbd> 跳一小節 <kbd>R</kbd> 隨機
          </p>
        )}
      </aside>

      <main className="stage">
        {presenting ? (
          <button type="button" className="present-exit" onClick={exitPresent}>
            離開全螢幕 <kbd>Esc</kbd>
          </button>
        ) : (
          <button
            type="button"
            className="present-btn"
            onClick={enterPresent}
            title="畫布放到最大，兩欄收起來；Esc 離開"
          >
            全螢幕
          </button>
        )}
        <div className="frame" ref={frameRef}>
          <div className="canvas-host" style={{ width: fit.css.w, height: fit.css.h }}>
            <div ref={hostRef} className="canvas-mount" />
            <div className="overlay" ref={overlayRef}>
              {edit.cells.map((c) => {
                const v = findCell(root, c.id)?.video;
                const clip = v ? clips[v.clipId] : undefined;
                const pannable = c.id === selectedCell.id && v && clip;
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-label={`選 ${c.id}`}
                    className={`cell-hit${multi ? '' : ' solo'}${multi && c.id === selectedCell.id ? ' on' : ''}${pannable ? ' pan' : ''}`}
                    style={{ left: pctX(c.x), top: pctY(c.y), width: pctX(c.w), height: pctY(c.h) }}
                    onClick={() => setSelectedId(c.id)}
                    onPointerDown={(e) => {
                      if (!pannable) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      alignDrag.current = {
                        x: e.clientX,
                        y: e.clientY,
                        ax: v.alignX,
                        ay: v.alignY,
                      };
                    }}
                    onPointerMove={(e) => {
                      const start = alignDrag.current;
                      if (!pannable || !start || !e.currentTarget.hasPointerCapture(e.pointerId))
                        return;
                      const host = overlayRef.current?.getBoundingClientRect();
                      if (!host) return;
                      const k = pixels.w / host.width;
                      const dx = (e.clientX - start.x) * k * (v.mirror ? -1 : 1);
                      const dy = (e.clientY - start.y) * k;
                      const a = dragAlign(clip, c, { x: start.ax, y: start.ay }, dx, dy);
                      patchVideo(c.id, { alignX: a.x, alignY: a.y });
                    }}
                    onPointerUp={() => {
                      alignDrag.current = null;
                    }}
                  />
                );
              })}
              {edit.dividers.map((d) => {
                const row = d.direction === 'row';
                const style = row
                  ? { left: pctX(d.box.x + d.at), top: pctY(d.box.y), height: pctY(d.box.h) }
                  : { top: pctY(d.box.y + d.at), left: pctX(d.box.x), width: pctX(d.box.w) };
                return (
                  <div
                    key={d.splitId}
                    className={`divider ${row ? 'divider--row' : 'divider--column'}`}
                    style={style}
                    onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                    onPointerMove={(e) => {
                      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                      const host = e.currentTarget.parentElement?.getBoundingClientRect();
                      if (!host) return;
                      const pointer = {
                        x: ((e.clientX - host.left) / host.width) * pixels.w,
                        y: ((e.clientY - host.top) / host.height) * pixels.h,
                      };
                      setRoot((r) => setRatio(r, d.splitId, ratioAt(d, pointer, edit.gap)));
                    }}
                  />
                );
              })}
            </div>
          </div>
        </div>
        {liveMode ? (
          <div className="transport live-hint">
            <button
              type="button"
              className={`play${beatOn ? ' on' : ''}`}
              onClick={() => toggleBeatRef.current?.()}
              aria-label={beatOn ? '停止節奏' : '開始節奏'}
              title={beatOn ? '停止節奏（空白鍵）' : '開始節奏（空白鍵）'}
            >
              {beatOn ? '■' : '▶'}
            </button>
            <span>{KEY_HINT}</span>
          </div>
        ) : (
          <div className="transport">
            <button
              type="button"
              className="play"
              onClick={togglePlay}
              disabled={!ready}
              aria-label={playing ? '暫停' : '播放'}
            >
              {playing ? '❚❚' : '▶'}
            </button>
            <div className="transport-info">
              <div className="transport-title">
                <span>
                  {ready ? ready.name : '還沒有歌'}
                  {currentLook && (
                    <span className="look-count">
                      {'  '}· {String(currentLook.number).padStart(2, '0')} {currentLook.name}
                    </span>
                  )}
                </span>
                <span>
                  {clock(now)} / {clock(duration)}
                </span>
              </div>
              <div
                className={`scrub${ready ? '' : ' off'}`}
                role="slider"
                tabIndex={0}
                aria-label="播放位置"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(now)}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  scrubTo(e);
                }}
                onPointerMove={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) scrubTo(e);
                }}
              >
                {range && duration > 0 && (
                  <div
                    className="scrub-range"
                    style={{
                      left: `${(range.start / duration) * 100}%`,
                      width: `${((range.end - range.start) / duration) * 100}%`,
                    }}
                  />
                )}
                <div className="scrub-fill" style={{ width: `${pct}%` }} />
                <div className="scrub-head" style={{ left: `${pct}%` }} />
              </div>
            </div>
          </div>
        )}
        {/* biome-ignore lint/a11y/useMediaCaption: 預覽用的音軌，無字幕 */}
        <audio ref={audioRef} />
      </main>

      <aside className="panel panel--right">
        <div className="right-head">
          <div>
            <div className="section-label">主題</div>
            <div className="segmented">
              {Object.values(themes).map((th) => (
                <button
                  key={th.id}
                  type="button"
                  onClick={() => setThemeId(th.id)}
                  className={th.id === themeId ? 'on' : ''}
                >
                  {th.name}
                </button>
              ))}
            </div>
            <label className="finish">
              質感
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={Math.round(finish * 100)}
                onChange={(e) => setFinish(Number(e.target.value) / 100)}
              />
              <output>{Math.round(finish * 100)}</output>
            </label>
          </div>
          <div className="section-label" style={{ margin: 0 }}>
            Looks <span className="look-count">{lookList.length}</span>
          </div>
        </div>
        <div className="look-list">
          {lookGroups.map((g) => (
            <section key={g.id} className="look-group">
              <h3 className="look-group-head">
                {g.name} <span className="look-count">{g.looks.length}</span>
                <small>{g.note}</small>
              </h3>
              {g.looks.map((lk) => (
                <button
                  key={lk.id}
                  id={`look-${lk.id}`}
                  type="button"
                  onClick={() => setLookId(lk.id)}
                  className={`look${lk.id === lookId ? ' on' : ''}`}
                >
                  <span className="look-num">{String(lk.number).padStart(2, '0')}</span>
                  <span className="look-name">{lk.name}</span>
                </button>
              ))}
            </section>
          ))}
        </div>
      </aside>
    </div>
  );
}
