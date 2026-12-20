import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router-dom";
import NegativeFilm from "@/components/NegativeFilm";
import BackButton from "@/components/BackButton";
import type { GalleryPhoto } from "@/data/photos";
import { asset } from "@/lib/asset";

/**
 * 3D 照片隧道（全部照片 · 一条真正走得完的隧道）
 *
 * 和上一版最大的区别：
 *   - 不再采样。1402 张全部按顺序排进 176 圈，每圈 8 张；
 *   - 但任何时刻只把镜头附近约 9 圈（70 来张）挂进 DOM，其余按滚动位置
 *     动态换进换出 —— 既“全都在隧道里”，又不会让 1402 个 3D 节点同时参与合成；
 *   - 世界坐标只由滚动位置直接换算成一次 translateZ，不经过 React 重渲染；
 *   - 隧道里关掉每帧的颗粒、滤镜、大阴影和满屏混合模式，这些在滚动时最贵。
 *
 * 坐标约定：每圈照片固定在一个负 z（越负越远），镜头往前走相当于给世界加正 z。
 * 只有当一圈的 z 落在镜头前 LOOKAHEAD 到镜头后 BEHIND 之间时才挂载。
 */
const PER_LAYER = 10;
const Z_GAP = 380;
/** 镜头起点：第一圈就贴在镜头平面上，照片从中心一路铺到画外 */
const CAMERA_START = 0;
/** 镜头前方还要保留多深（负 z） */
const LOOKAHEAD = 2200;
/** 已经越过镜头、可以卸载的距离（正 z）。 */
const NEAR_EXIT = 720;
const BEHIND = NEAR_EXIT;
/** 最后一圈越过 NEAR_EXIT 之后还留的滑行距离（px）。
 *  要等相纸真正全部飞出视口，才自动回到封面，不能在底边留半张框。 */
const EXIT_RUNWAY = 220;
/** 每圈分到多少 vh 的滚动距离：1402 张会得到一条很长的路 */
const VH_PER_LAYER = 18;

type TunnelSlot = {
  id: string;
  src: string;
  ratio: string;
  alt: string;
  frame: string;
  index: number;
  layer: number;
  x: number;
  y: number;
  rotate: number;
  photo: GalleryPhoto;
  /** 宽度的 clamp() 表达式：桌面端按 vw 长，手机端不挤爆 */
  width: string;
};

type LayerRange = { start: number; end: number };

/** 1×1 透明图：真图还没取回来时先撑住胶片框，不让整帧塌成一条线 */
const BLANK =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/**
 * 3D 场景里的 <img> 会被 Chrome 当成“暂时不可见”而不发请求——哪怕 eager、
 * 哪怕已经 fetch 进 HTTP 缓存。绕开的办法是自己在 JS 里取字节，转成 blob URL
 * 再交给 <img>：图片已在内存里，浏览器只需要解码，不再依赖“有没有被看见”。
 *
 * 缓存是模块级的：挂载中的照片直接取，镜头前方几圈预取；滚出窗口太远才回收。
 */
const THUMB_CACHE = new Map<string, string>();
const THUMB_QUEUE: { src: string; high: boolean; layer: number }[] = [];
const THUMB_PENDING = new Set<string>();
const THUMB_ACTIVE = new Set<string>();
const THUMB_WATCHERS = new Map<string, Set<(url: string) => void>>();
const THUMB_FAILED = new Set<string>();
const THUMB_NOTIFY = new Map<string, string>();
const THUMB_LIMIT = 10;
let thumbActive = 0;
let notifyScheduled = false;
let pumpScheduled = false;

/** 同一帧内到货的图一起通知、一起 setState，避免十几张图各自触发一轮 React 渲染 */
function flushThumbNotifications() {
  notifyScheduled = false;
  for (const [src, url] of THUMB_NOTIFY) {
    THUMB_WATCHERS.get(src)?.forEach((notify) => notify(url));
    THUMB_WATCHERS.delete(src);
  }
  THUMB_NOTIFY.clear();
}

function scheduleThumbNotify(src: string, url: string) {
  THUMB_NOTIFY.set(src, url);
  if (notifyScheduled) return;
  notifyScheduled = true;
  // 用定时器而不是 rAF：后台标签页/无头浏览器会把 rAF 降到 1fps，图会一直停在占位
  window.setTimeout(flushThumbNotifications, 16);
}

function pumpThumbs() {
  while (thumbActive < THUMB_LIMIT && THUMB_QUEUE.length > 0) {
    // 眼前挂载的照片优先，且离镜头最近的先来（否则近处的大黑框最扎眼）；
    // 预取的低优先级排在后面。
    let index = -1;
    for (let i = 0; i < THUMB_QUEUE.length; i += 1) {
      const job = THUMB_QUEUE[i];
      if (!job.high) continue;
      if (index < 0 || job.layer < THUMB_QUEUE[index].layer) index = i;
    }
    if (index < 0) index = 0;
    const [job] = THUMB_QUEUE.splice(index >= 0 ? index : 0, 1);
    thumbActive += 1;
    THUMB_ACTIVE.add(job.src);
    void (async () => {
      try {
        const response = await fetch(job.src, { priority: job.high ? "high" : "low" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        THUMB_CACHE.set(job.src, url);
        scheduleThumbNotify(job.src, url);
      } catch {
        THUMB_FAILED.add(job.src);
      } finally {
        THUMB_ACTIVE.delete(job.src);
        THUMB_PENDING.delete(job.src);
        thumbActive -= 1;
        pumpThumbs();
      }
    })();
  }
}

function preloadThumb(src: string, priority: "high" | "low" = "low", layer = 0) {
  if (THUMB_CACHE.has(src) || THUMB_FAILED.has(src)) return;
  const queued = THUMB_QUEUE.find((job) => job.src === src);
  if (queued) {
    if (priority === "high") {
      queued.high = true;
      queued.layer = layer;
    }
    return;
  }
  if (THUMB_PENDING.has(src)) return;
  THUMB_PENDING.add(src);
  THUMB_QUEUE.push({ src, high: priority === "high", layer });
  // 等这一轮挂载的图全部入队后再开工，才能按“离镜头最近优先”排序
  if (!pumpScheduled) {
    pumpScheduled = true;
    queueMicrotask(() => {
      pumpScheduled = false;
      pumpThumbs();
    });
  }
}

/** 把窗口以外的请求（排队的、在飞的、已缓存的）全部清掉。
 *  pending 只看当前挂载的圈，缓存可以多留几圈。 */
function pruneThumbs(keepPending: (src: string) => boolean, keepCached = keepPending) {
  for (let i = THUMB_QUEUE.length - 1; i >= 0; i -= 1) {
    const { src } = THUMB_QUEUE[i];
    if (keepPending(src)) continue;
    THUMB_PENDING.delete(src);
    THUMB_QUEUE.splice(i, 1);
  }
  for (const [src, url] of THUMB_CACHE) {
    if (keepCached(src)) continue;
    THUMB_CACHE.delete(src);
    URL.revokeObjectURL(url);
  }
}

function useBlobThumb(src: string, layer: number) {
  const [thumb, setThumb] = useState<string | undefined>(() => THUMB_CACHE.get(src));
  useEffect(() => {
    const cached = THUMB_CACHE.get(src);
    if (cached) {
      setThumb(cached);
      return;
    }
    let alive = true;
    let watchers = THUMB_WATCHERS.get(src);
    if (!watchers) {
      watchers = new Set();
      THUMB_WATCHERS.set(src, watchers);
    }
    const notify = (url: string) => {
      if (alive) setThumb(url);
    };
    watchers.add(notify);
    preloadThumb(src, "high", layer);
    return () => {
      alive = false;
      watchers.delete(notify);
    };
  }, [src, layer]);
  return thumb;
}

/** 固定种子的伪随机：刷新页面时照片位置不会乱跳 */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** 每张照片一次性算好它所在的圈、在圈上的位置、旋转和宽度 */
function buildSlots(photos: GalleryPhoto[]): TunnelSlot[] {
  return photos.map((photo, index) => {
    const layer = Math.floor(index / PER_LAYER);
    const seat = index % PER_LAYER;
    const rand = mulberry32(index * 7919 + 101);

    // 每圈缓慢转一点，再按 8 个座位均分；最后一点抖动让它不那么规整。
    const angle =
      layer * 0.38 +
      (seat / PER_LAYER) * Math.PI * 2 +
      rand() * 0.24;
    // 每圈半径基本一致，只抖 ±2vw：这样八圈会叠成真正的同心隧道，
    // 每张照片各自随机半径的话只会散成一团照片云。
    const jitter = (rand() - 0.5) * 4;
    const radiusX = 46 + jitter; // vw
    const radiusY = 38 + jitter * 0.7; // vh
    // 不是所有照片都钉在同一圈上：让每一圈有厚有薄，近处的相纸能冲到画外，
    // 远处的相纸落回中心附近，视线才有一条从中心到屏幕边缘的连续通道。
    const radial = 0.62 + rand() * 0.52;

    const width = `clamp(110px, ${(12 + rand() * 4).toFixed(2)}vw, 220px)`;
    const frame = String(index + 1).padStart(3, "0");
    const ratio =
      photo.width && photo.height
        ? `${photo.width} / ${photo.height}`
        : photo.aspect === "portrait"
          ? "2 / 3"
          : photo.aspect === "landscape"
            ? "3 / 2"
            : "1 / 1";

    return {
      id: `tunnel-${photo.id}`,
      src: photo.thumb,
      ratio,
      alt: photo.alt || `照片 ${frame}`,
      frame,
      index,
      layer,
      x: Math.cos(angle) * radiusX * radial,
      y: Math.sin(angle) * radiusY * radial,
      rotate: -8 + rand() * 16,
      photo,
      width,
    };
  });
}

function TunnelPhoto({
  slot,
  eager,
}: {
  slot: TunnelSlot;
  eager: boolean;
}) {
  const thumb = useBlobThumb(slot.src, slot.layer);
  return (
    <div
      data-tunnel-photo
      className="absolute left-1/2 top-1/2"
      style={{
        width: slot.width,
        transform: `translate(-50%, -50%) translate3d(${slot.x}vw, ${slot.y}vh, 0) rotate(${slot.rotate}deg)`,
        backfaceVisibility: "hidden",
        opacity: thumb ? 1 : 0,
        transition: "opacity 240ms ease",
      }}
    >
      <div className="tunnel-photo-hit">
        <NegativeFilm
          src={thumb ?? BLANK}
          ratio={thumb ? undefined : slot.ratio}
          alt={slot.alt}
          code=""
          frame=""
          eager={eager}
        />
      </div>
    </div>
  );
}

export default function PhotoTunnel({
  photos,
}: {
  photos: GalleryPhoto[];
}) {
  const navigate = useNavigate();
  const slots = useMemo(() => buildSlots(photos), [photos]);
  const layerCount = Math.max(1, Math.ceil(photos.length / PER_LAYER));
  const lastLayerZ = Math.max(0, (layerCount - 1) * Z_GAP);
  const travel = lastLayerZ + CAMERA_START + BEHIND + EXIT_RUNWAY;
  const trackHeight = `${Math.max(320, layerCount * VH_PER_LAYER)}vh`;

  const layers = useMemo(() => {
    const grouped: TunnelSlot[][] = Array.from({ length: layerCount }, () => []);
    for (const slot of slots) grouped[slot.layer].push(slot);
    return grouped;
  }, [slots, layerCount]);

  const layerOfSrc = useMemo(
    () => new Map(slots.map((slot) => [slot.src, slot.layer] as const)),
    [slots],
  );

  const [range, setRange] = useState<LayerRange>(() => ({
    start: 0,
    end: Math.min(
      Math.max(0, layerCount - 1),
      Math.max(0, Math.ceil((-CAMERA_START + LOOKAHEAD) / Z_GAP)),
    ),
  }));

  const trackRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef(range);
  const previousStartRef = useRef(range.start);
  const [ended, setEnded] = useState(false);
  const endedRef = useRef(false);
  const leavingRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);
  const [fadingOut, setFadingOut] = useState(false);

  const leaveFor = useCallback(
    (path: string) => {
      if (leavingRef.current) return;
      leavingRef.current = true;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const doc = document as Document & {
        startViewTransition?: (update: () => void) => { finished: Promise<void> };
      };
      if (path === "/" && !reduce && typeof doc.startViewTransition === "function") {
        try {
          const transition = doc.startViewTransition(() => {
            flushSync(() => navigate(path, { replace: true }));
          });
          void transition.finished.catch(() => undefined);
          return;
        } catch {
          /* 浏览器不支持或过渡被打断时，走下面的淡出回退。 */
        }
      }
      if (reduce) {
        navigate(path, { replace: true });
        return;
      }
      setFadingOut(true);
      fallbackTimerRef.current = window.setTimeout(
        () => navigate(path, { replace: true }),
        360,
      );
    },
    [navigate],
  );

  useEffect(
    () => () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    },
    [],
  );

  // 镜头起点先摆好，避免第一帧闪一下
  useLayoutEffect(() => {
    if (worldRef.current) {
      worldRef.current.style.transform = `translate3d(0, 0, ${-CAMERA_START}px)`;
    }
  }, [photos.length]);

  useEffect(() => {
    const track = trackRef.current;
    const world = worldRef.current;
    if (!track || !world || photos.length === 0) return;

    let raf = 0;
    let queued = false;

    const read = () => {
      queued = false;
      const rect = track.getBoundingClientRect();
      const distance = track.offsetHeight - window.innerHeight;
      const p = clamp(distance > 0 ? -rect.top / distance : 0, 0, 1);
      const camera = -CAMERA_START + p * travel;

      world.style.transform = `translate3d(0, 0, ${camera.toFixed(2)}px)`;
      if (barRef.current) barRef.current.style.transform = `scaleX(${p})`;

      // 不设近端安全距离：相纸从隧道中心一路放大，整张飞出屏幕之后才卸载。
      // 720px 正好在 1000px 透视平面之前，避免缩放翻转。
      const start = clamp(
        Math.ceil((camera - NEAR_EXIT) / Z_GAP),
        0,
        layerCount - 1,
      );
      const end = clamp(
        Math.ceil((camera + LOOKAHEAD) / Z_GAP),
        0,
        layerCount - 1,
      );
      const previous = rangeRef.current;
      if (previous.start !== start || previous.end !== end) {
        rangeRef.current = { start, end };
        setRange(rangeRef.current);
      }

      // 最后一圈已经滑到镜头身后；用相纸的真实边界判断是不是全都出画了，
      // 等画面彻底清空一会儿，再像长河读完那样自动退回封面。
      let allOut = true;
      const frames = world.querySelectorAll<HTMLElement>("[data-tunnel-photo]");
      if (frames.length === 0) {
        allOut = false;
      } else {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        for (const frame of frames) {
          const box = frame.getBoundingClientRect();
          if (box.right > 0.5 && box.left < vw - 0.5 && box.bottom > 0.5 && box.top < vh - 0.5) {
            allOut = false;
            break;
          }
        }
      }
      if (allOut && !leavingRef.current) {
        if (exitTimerRef.current === null) {
          exitTimerRef.current = window.setTimeout(() => {
            exitTimerRef.current = null;
            leaveFor("/");
          }, 200);
        }
      } else if (!allOut && exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }

      // 走完最后一圈后进入收尾态；往回退过一段才退出，避免在底边来回抖
      if (p >= 0.995 && !endedRef.current) {
        endedRef.current = true;
        setEnded(true);
      } else if (p < 0.96 && endedRef.current) {
        endedRef.current = false;
        setEnded(false);
      }
    };

    const schedule = () => {
      if (queued) return;
      queued = true;
      raf = requestAnimationFrame(read);
    };

    const onScroll = () => schedule();
    const onResize = () => schedule();

    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
    };
  }, [layerCount, travel, photos.length, leaveFor]);

  // 窗口外的请求立刻清掉；预取等滚动停下来再做，避免快速滚动时把整条隧道排进队列
  useEffect(() => {
    const keepPending = (src: string) => {
      const layer = layerOfSrc.get(src);
      return layer !== undefined && layer >= range.start && layer <= range.end;
    };
    const keepCached = (src: string) => {
      const layer = layerOfSrc.get(src);
      return layer !== undefined && layer >= range.start - 4 && layer <= range.end + 8;
    };
    pruneThumbs(keepPending, keepCached);

    const jumped = Math.abs(range.start - previousStartRef.current) > 4;
    previousStartRef.current = range.start;
    const timer = window.setTimeout(() => {
      if (jumped) return;
      for (let layer = Math.max(0, range.start - 1); layer <= range.end + 4; layer += 1) {
        for (const slot of layers[layer] ?? []) preloadThumb(slot.src, "low", layer);
      }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [range.start, range.end, layers, layerOfSrc]);

  if (photos.length === 0) {
    return <div className="grid min-h-[60vh]" aria-hidden="true" />;
  }

  const mounted = layers.slice(range.start, range.end + 1);

  return (
    <div
      className={`tunnel-page relative bg-[#2a0b0e] text-cream${fadingOut ? " is-leaving" : ""}`}
      data-ended={ended ? "true" : undefined}
      onClick={(event) => {
        if (!endedRef.current || leavingRef.current) return;
        const target = event.target as HTMLElement;
        if (target.closest("a, button, [data-tunnel-ui]")) return;
        leaveFor("/");
      }}
    >
      <BackButton />

      {/* 红丝绒隧道底图：镜头沿着同一条丝绒隧道望向前方的光 */}
      <div aria-hidden className="pointer-events-none fixed inset-0 z-0">
        <img
          src={asset("/images/tunnel-bg.jpg")}
          alt=""
          decoding="async"
          className="h-full w-full object-cover object-[center_55%]"
        />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_35%,rgba(8,2,4,0.32)_72%,rgba(6,1,3,0.62)_100%)]" />
      </div>

      <div ref={trackRef} className="relative z-10" style={{ height: trackHeight }}>
        <div data-tunnel-stage className="sticky top-0 h-dvh overflow-hidden">
          <div
            className="absolute inset-0"
            style={{ perspective: "1000px", perspectiveOrigin: "50% 46%" }}
          >
            <div
              ref={worldRef}
              data-tunnel-world
              className={`absolute inset-0${ended ? " pointer-events-none" : ""}`}
              style={{
                transformStyle: "preserve-3d",
                willChange: "transform",
                backfaceVisibility: "hidden",
              }}
            >
              {mounted.map((layerSlots, index) => {
                const layer = range.start + index;
                return (
                  <div
                    key={layer}
                    className="absolute inset-0"
                    style={{
                      transform: `translateZ(${-layer * Z_GAP}px)`,
                      transformStyle: "preserve-3d",
                    }}
                  >
                    {layerSlots.map((slot) => (
                      <TunnelPhoto
                        key={slot.id}
                        slot={slot}
                        // 3D 变换下的懒加载不可靠：远处的帧会被判定成“不可见”，
                        // 等飞到眼前才加载就只剩黑框。挂进窗口的图一律直接加载。
                        eager
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 暗角压在照片上，亮部只留在中间那道光里 */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-10 bg-[radial-gradient(ellipse_at_center,rgba(8,2,4,0)_38%,rgba(8,2,4,0.18)_66%,rgba(6,1,3,0.44)_100%)]"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-10 bg-[linear-gradient(180deg,rgba(8,2,4,0.45)_0%,rgba(8,2,4,0)_16%,rgba(8,2,4,0)_80%,rgba(8,2,4,0.54)_100%)]"
          />

          <div
            ref={barRef}
            aria-hidden="true"
            className="tunnel-progress"
            style={{ transform: "scaleX(0)" }}
          />

        </div>
      </div>
    </div>
  );
}
