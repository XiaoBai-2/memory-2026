import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import BackButton from "@/components/BackButton";
import NegativeFilm from "@/components/NegativeFilm";
import { asset } from "@/lib/asset";
import { CHAPTERS, chapterByPhotoCategory } from "@/data/chapters";
import {
  CATEGORY_BY_ID,
  isCategory,
  photosFor,
  type GalleryPhoto,
} from "@/data/photos";

const GAP = 52;
/* 滚轮/触控板一次惯性滚动只切一张，停手这么久后才算下一次手势。 */
const WHEEL_GESTURE_IDLE = 320;

function photoRatio(photo: GalleryPhoto) {
  if (photo.width && photo.height) return photo.width / photo.height;
  if (photo.aspect === "portrait") return 3 / 4;
  if (photo.aspect === "square") return 1;
  return 3 / 2;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/* 日期升序；同一天的按照片 id 排，保证整条长河从头到尾的顺序稳定。 */
function orderedPhotos(list: GalleryPhoto[]) {
  return [...list].sort((a, b) => {
    const left = a.date || "9999-99-99";
    const right = b.date || "9999-99-99";
    return left === right ? a.id.localeCompare(b.id) : left.localeCompare(right);
  });
}

/* 不再按章节分页：合照 → 我的 → 美食 → 作品，四类照片依次接成一条向前的长河。 */
const REEL_CATEGORIES = CHAPTERS.flatMap((chapter) => (chapter.category ? [chapter.category] : []));
const RIVER_PHOTOS = REEL_CATEGORIES.flatMap((category) => orderedPhotos(photosFor(category)));

/**
 * 一条一路向下的照片长河。
 *
 * - 进入某个章节时，从那一类的第一张开始，依次读完后面的照片（合照 → 我的 → 美食 → 作品），
 *   不切换页面；读完作品最后一张，再往下滑就丝滑地滑回封面。
 * - 只允许向下滚。无论一次滚轮滚了多远，每次都只前进一张；
 *   从某一类进入时，第一张左边只用这一类自己的最后几张照片补满，不借用其他章节。
 * - 所有照片停稳时都有一张在正中间；当前这一张就是接下来要继续阅读的第一张。
 */
export default function CategoryReelPage() {
  const { category: raw } = useParams<{ category: string }>();
  const navigate = useNavigate();
  const category = isCategory(raw) ? raw : null;
  const chapter = chapterByPhotoCategory(category);
  const meta = category ? CATEGORY_BY_ID.get(category) : null;

  /* 从当前章节的第一张开始，一直读到作品最后一张；前面已经翻过的章节不再回头。 */
  const photos = useMemo(() => {
    if (!category) return [];
    const start = RIVER_PHOTOS.findIndex((photo) => photo.category === category);
    return start < 0 ? RIVER_PHOTOS : RIVER_PHOTOS.slice(start);
  }, [category]);

  /* 当前这一类自己的全部照片：只用于入口第一张左侧的补位。 */
  const ownPhotos = useMemo(
    () => (category ? orderedPhotos(photosFor(category)) : []),
    [category],
  );

  const [viewport, setViewport] = useState(() => ({
    width: typeof window === "undefined" ? 1440 : window.innerWidth,
    height: typeof window === "undefined" ? 900 : window.innerHeight,
  }));

  const trackRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef(0);
  const currentRef = useRef(0);
  const snapIndexRef = useRef(0);
  const wheelLockRef = useRef(false);
  const wheelTimerRef = useRef<number | null>(null);
  const cooldownRef = useRef(0);
  const animRef = useRef<{ from: number; to: number; start: number; dur: number } | null>(null);
  const restRef = useRef(false);
  const leavingRef = useRef(false);
  const fallbackTimerRef = useRef<number | null>(null);
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    leavingRef.current = false;
    setFadingOut(false);
    if (fallbackTimerRef.current !== null) window.clearTimeout(fallbackTimerRef.current);
    fallbackTimerRef.current = null;
  }, [category]);

  useEffect(
    () => () => {
      if (fallbackTimerRef.current !== null) window.clearTimeout(fallbackTimerRef.current);
    },
    [],
  );

  const geometry = useMemo(() => {
    if (!photos.length) {
      return {
        cards: [] as Array<{ width: number; height: number }>,
        prevCards: [] as Array<{ width: number; height: number }>,
        lefts: [] as number[],
        snaps: [] as number[],
        prevCount: 0,
        prevStart: 0,
        prevWidth: 0,
        mainStart: 0,
        firstCenter: 0,
        anchorOffset: 0,
      };
    }
    const baseHeight = clamp(viewport.height * 0.5, 280, 600);
    const maxWidth = Math.min(viewport.width * 0.82, baseHeight * 1.9);
    const sizeCard = (photo: GalleryPhoto) => {
      const width = clamp(baseHeight * photoRatio(photo), 148, maxWidth);
      return { width: Math.round(width), height: Math.round(width / photoRatio(photo)) };
    };
    const cards = photos.map(sizeCard);
    const prevCards = ownPhotos.map(sizeCard);
    const lefts: number[] = [];
    let width = 0;
    for (const card of cards) {
      lefts.push(width);
      width += card.width + GAP;
    }
    const firstCenter = cards[0].width / 2;
    /* 每张卡停在正中间时的位移，以第一张居中为 0。 */
    const snaps = cards.map((card, i) => lefts[i] + card.width / 2 - firstCenter);

    /* 只从当前这一类自己的末尾往前取照片，直到第一张左边的半屏被完全铺满。
       它们只负责补画面左侧的空位，不进入向前的阅读顺序。 */
    const needed = viewport.width / 2 - firstCenter - GAP;
    let prevCount = 0;
    let prevWidth = 0;
    for (let i = prevCards.length - 1; i >= 0 && prevWidth < needed; i -= 1) {
      prevWidth += prevCards[i].width + (prevCount > 0 ? GAP : 0);
      prevCount += 1;
    }
    const prevStart = prevCards.length - prevCount;
    const mainStart = prevWidth > 0 ? prevWidth + GAP : 0;
    const anchorOffset = viewport.width / 2 - mainStart - firstCenter;
    return {
      cards,
      prevCards,
      lefts,
      snaps,
      prevCount,
      prevStart,
      prevWidth,
      mainStart,
      firstCenter,
      anchorOffset,
    };
  }, [ownPhotos, photos, viewport]);

  const hasPhotos = geometry.snaps.length > 0;

  /* 慢慢停到某一张的正中间：缓入缓出，速度跟距离成正比但封顶。 */
  const startTween = useCallback((to: number) => {
    const from = currentRef.current;
    const dist = Math.abs(to - from);
    targetRef.current = to;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || dist < 1) {
      currentRef.current = to;
      animRef.current = null;
      return;
    }
    animRef.current = {
      from,
      to,
      start: performance.now(),
      dur: clamp(500 + dist * 0.6, 500, 1300),
    };
  }, []);

  /* 作品最后一张读完以后，顺着向下的方向交回封面。
     支持 View Transition 的浏览器让旧画面向上退场、封面从下方接上来；
     其余浏览器先让长河淡出，再切回封面。减少动态效果时不加过渡，直接回封面。 */
  const leaveToCover = useCallback(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const doc = document as Document & {
      startViewTransition?: (update: () => void) => { finished: Promise<void> };
    };
    if (!reduce && typeof doc.startViewTransition === "function") {
      try {
        const transition = doc.startViewTransition(() => {
          flushSync(() => navigate("/", { replace: true }));
        });
        void transition.finished.catch(() => undefined);
        return;
      } catch {
        /* 浏览器不支持或过渡被打断时，走下面的淡出回退。 */
      }
    }
    if (reduce) {
      navigate("/", { replace: true });
      return;
    }
    setFadingOut(true);
    fallbackTimerRef.current = window.setTimeout(() => navigate("/", { replace: true }), 360);
  }, [navigate]);

  /* 向下走一格：永远只到下一张；最后一张之后，再往下滑就回封面。 */
  const stepForward = useCallback(() => {
    const snaps = geometry.snaps;
    if (!snaps.length || leavingRef.current) return false;
    const now = performance.now();
    if (now < cooldownRef.current) return false;
    cooldownRef.current = now + 300;

    const last = snaps.length - 1;
    const index = snapIndexRef.current;
    if (index >= last) {
      leavingRef.current = true;
      leaveToCover();
      return true;
    }
    snapIndexRef.current = index + 1;
    startTween(snaps[index + 1]);
    return true;
  }, [geometry, leaveToCover, startTween]);

  /* 滚轮：只认向下滚。不管一次滚多大都只走下一张；
     触控板的惯性会连续发很多 wheel 事件，停手 320ms 才解锁下一次。 */
  useEffect(() => {
    if (!hasPhotos) return;
    const holdLock = () => {
      if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = window.setTimeout(() => {
        wheelLockRef.current = false;
        wheelTimerRef.current = null;
      }, WHEEL_GESTURE_IDLE);
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.deltaY <= 0) return;
      if (wheelLockRef.current) {
        holdLock();
        return;
      }
      if (performance.now() < cooldownRef.current) return;
      wheelLockRef.current = true;
      holdLock();
      stepForward();
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("wheel", onWheel);
      if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = null;
      wheelLockRef.current = false;
    };
  }, [hasPhotos, stepForward]);

  /* 一帧一帧把照片搬到目标位置；停下来之后才把焦点（放大 + 景深）对上去。 */
  useEffect(() => {
    if (!hasPhotos) return;
    targetRef.current = 0;
    currentRef.current = 0;
    snapIndexRef.current = 0;
    animRef.current = null;
    restRef.current = false;
    trackRef.current?.classList.remove("is-rest");

    const applyFocus = (travel: number) => {
      const track = trackRef.current;
      if (!track) return;
      const vw = window.innerWidth;
      const dead = vw * 0.02;
      const span = Math.max(240, vw * 0.3);
      const half = vw * 0.5;
      /* 子元素顺序：左侧补位副本（可选）→ 主照片流。 */
      const groups = [
        ...(geometry.prevCount > 0
          ? [{ start: geometry.prevStart, offset: 0, count: geometry.prevCount }]
          : []),
        { start: 0, offset: geometry.mainStart, count: geometry.cards.length },
      ];
      for (let copy = 0; copy < groups.length; copy += 1) {
        const group = track.children[copy] as HTMLElement | undefined;
        const { start, offset, count } = groups[copy];
        if (!group) continue;
        for (let j = 0; j < group.children.length && j < count; j += 1) {
          const i = start + j;
          const card = geometry.cards[i];
          const rel =
            offset + (geometry.lefts[i] - geometry.lefts[start]) + card.width / 2 - geometry.mainStart - geometry.firstCenter;
          const dx = Math.abs(rel - travel);
          if (dx > half + card.width) continue;
          const raw = clamp(1 - (dx - dead) / span, 0, 1);
          const focus = raw * raw * (3 - 2 * raw);
          const el = group.children[j] as HTMLElement | undefined;
          el?.style.setProperty("--focus", focus.toFixed(3));
        }
      }
    };

    let raf = 0;
    const tick = (now: number) => {
      const anim = animRef.current;
      if (anim) {
        const progress = clamp((now - anim.start) / anim.dur, 0, 1);
        const eased = progress < 0.5 ? 2 * progress * progress : 1 - Math.pow(-2 * progress + 2, 2) / 2;
        currentRef.current = anim.from + (anim.to - anim.from) * eased;
        if (progress >= 1) {
          currentRef.current = anim.to;
          animRef.current = null;
        }
      }
      const travel = clamp(currentRef.current, 0, geometry.snaps[geometry.snaps.length - 1] ?? 0);
      const track = trackRef.current;
      if (track) {
        track.style.transform = `translate3d(${Math.round(geometry.anchorOffset - travel)}px, 0, 0)`;
        const atRest = !animRef.current && Math.abs(targetRef.current - currentRef.current) < 0.5;
        if (atRest !== restRef.current) {
          restRef.current = atRest;
          track.classList.toggle("is-rest", atRest);
          if (atRest) applyFocus(travel);
        }
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [geometry, hasPhotos]);

  /* 键盘也只向前：↓ / → / 空格走下一张，↑ / ← / Home 不再往回翻。 */
  useEffect(() => {
    if (!hasPhotos) return;
    const onKey = (event: KeyboardEvent) => {
      switch (event.key) {
        case "ArrowRight":
        case "ArrowDown":
        case " ":
          event.preventDefault();
          stepForward();
          break;
        case "ArrowLeft":
        case "ArrowUp":
        case "Home":
          event.preventDefault();
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasPhotos, stepForward]);

  if (!category || !chapter || !meta) {
    return <Navigate to="/" replace />;
  }

  const renderCard = (
    photo: GalleryPhoto,
    size: { width: number; height: number } | undefined,
    copy: number,
    label: string,
  ) => {
    if (!size) return null;
    return (
      <div
        key={`${copy}-${photo.id}`}
        className="river-card"
        style={{ width: size.width }}
      >
        <NegativeFilm
          className="river-card-film"
          src={photo.big || photo.thumb}
          alt={photo.alt || photo.caption || `${label}照片`}
          code=""
          frame=""
          ariaHidden={copy !== 0}
          eager
          ratio={
            photo.width && photo.height
              ? `${photo.width} / ${photo.height}`
              : undefined
          }
        />
      </div>
    );
  };

  return (
    <main className={`river-page${fadingOut ? " is-leaving" : ""}`}>
      <div className="reel-bg river-bg" aria-hidden="true">
        <img src={asset("/images/stage-bg.webp")} alt="" fetchPriority="high" decoding="async" />
      </div>
      <div className="reel-vignette" aria-hidden="true" />
      <div className="reel-grain tex-noise" aria-hidden="true" />

      <header className="river-top">
        <BackButton />
      </header>

      <div
        className="river-stage"
        aria-label={`${chapter.name}起头的照片长河：合照、我的、美食、作品依次相接；向下滚动每次只看下一张，作品最后一张之后回到封面`}
      >
        <div
          className="river-track"
          ref={trackRef}
          style={{ transform: `translate3d(${Math.round(geometry.anchorOffset)}px, 0, 0)` }}
        >
          {/* 主照片流第一张之前，只用当前这一类的最后几张照片把左侧补满。 */}
          {geometry.prevCount > 0 ? (
            <div className="river-copy river-copy-prev" aria-hidden="true">
              {ownPhotos.slice(geometry.prevStart).map((photo, offset) =>
                renderCard(photo, geometry.prevCards[geometry.prevStart + offset], 2, meta.label),
              )}
            </div>
          ) : null}
          <div className="river-copy river-copy-main">
            {photos.map((photo, index) => renderCard(photo, geometry.cards[index], 0, meta.label))}
          </div>
        </div>
      </div>
    </main>
  );
}
