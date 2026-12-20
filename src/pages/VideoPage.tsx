import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import BackButton from "@/components/BackButton";
import { album, pad2, questionFilmSrc, questions } from "@/data/album";
import clipsJson from "@/data/clips.json";
import { EASE } from "@/lib/motion";
import { asset } from "@/lib/asset";

type Film = {
  key: string;
  number: number;
  src: string;
  poster: string;
  label: string;
};

/* 已上传的成片优先；没有上传时退回十二问的旧片 */
type ClipEntry = { id: string; src: string; poster: string };

/* 已上传的成片优先；模板里 clips.json 是空的，就退回十二问的片子 */
const clipEntries = (clipsJson.clips ?? []) as ClipEntry[];
const clipFilms: Film[] = clipEntries.map((clip, index) => ({
  key: clip.id,
  number: index + 1,
  src: asset(clip.src),
  poster: asset(clip.poster),
  label: `第 ${pad2(index + 1)} 段`,
}));

const questionFilms: Film[] = questions.map((question) => ({
  key: `question-${question.number}`,
  number: question.number,
  src: questionFilmSrc(question.number),
  poster: asset(`/videos/posters/${pad2(question.number)}.jpg`),
  label: `第 ${pad2(question.number)} 段`,
}));

const allFilms = clipFilms.length > 0 ? clipFilms : questionFilms;

function SoundGlyph({ on }: { on: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="19"
      height="19"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 9.2v5.6h3.1L11.5 18V6L7.1 9.2Z" />
      {on ? (
        <>
          <path d="M15 8.8a4.4 4.4 0 0 1 0 6.4" />
          <path d="M17.9 6a8 8 0 0 1 0 12" />
        </>
      ) : (
        <path d="m15.2 9.4 5.2 5.2m0-5.2-5.2 5.2" />
      )}
    </svg>
  );
}

function PlayGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
      <path d="M8.4 5.4 18.6 12 8.4 18.6Z" />
    </svg>
  );
}

export default function VideoPage() {
  const [params, setParams] = useSearchParams();
  const [playable, setPlayable] = useState<number[] | null>(null);

  const parsed = Number(params.get("v"));
  const requested =
    Number.isInteger(parsed) && parsed >= 1 && parsed <= allFilms.length ? parsed : 1;

  /* 只留横片；元数据回来之前先按全量放，避免页面空着 */
  const pool = playable
    ? allFilms.filter((item) => playable.includes(item.number))
    : allFilms;
  const activeNumber = pool.some((item) => item.number === requested)
    ? requested
    : (pool[0]?.number ?? requested);
  const film = pool.find((item) => item.number === activeNumber) ?? pool[0] ?? allFilms[0];

  const trackRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  /* 视频默认带声音播放；只有访客自己点扬声器（或按 M）才会静音。 */
  const [muted, setMuted] = useState(false);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);

  const reduceMotion = useReducedMotion();

  /* 逐段探测比例，竖向的直接从播放列表里去掉 */
  useEffect(() => {
    let cancelled = false;
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText =
      "position:fixed;left:-9999px;top:0;width:0;height:0;overflow:hidden;opacity:0;pointer-events:none";
    document.body.appendChild(host);

    const probe = (src: string) =>
      new Promise<boolean>((resolve) => {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.muted = true;
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          video.removeAttribute("src");
          video.load();
          video.remove();
          resolve(ok);
        };
        video.onloadedmetadata = () =>
          finish(video.videoWidth > 0 && video.videoWidth >= video.videoHeight);
        video.onerror = () => finish(false);
        window.setTimeout(() => finish(false), 6000);
        video.src = src;
        host.appendChild(video);
      });

    Promise.all(allFilms.map((item) => probe(item.src))).then((ok) => {
      if (cancelled) return;
      const kept = allFilms.filter((_, index) => ok[index]).map((item) => item.number);
      setPlayable(kept.length ? kept : allFilms.map((item) => item.number));
    });

    return () => {
      cancelled = true;
      host.remove();
    };
  }, []);

  useEffect(() => {
    if (!playable) return;
    if (!playable.includes(requested)) {
      setParams({ v: String(playable[0]) }, { replace: true });
    }
  }, [playable, requested, setParams]);

  useEffect(() => {
    document.title = `年度放映 · ${album.meta.year}`;
    const previous = document.body.style.backgroundColor;
    const previousScheme = document.documentElement.style.colorScheme;
    document.body.style.backgroundColor = "#070203";
    document.documentElement.style.colorScheme = "dark";
    return () => {
      document.body.style.backgroundColor = previous;
      document.documentElement.style.colorScheme = previousScheme;
    };
  }, []);

  useEffect(() => {
    setReady(false);
    setPlaying(false);
  }, [film.src]);

  const startPlayback = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      await video.play();
    } catch {
      /* 自动播放被拦下时停在封面上，点画面即可 */
    }
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      void startPlayback();
    } else {
      video.pause();
    }
  }, [startPlayback]);

  const toggleSound = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (muted) {
      setMuted(false);
      video.muted = false;
      video.volume = 0;
      const startedAt = performance.now();
      const ramp = (now: number) => {
        const target = videoRef.current;
        if (!target) return;
        const level = Math.max(0, Math.min(1, (now - startedAt) / 420));
        target.volume = level;
        if (level < 1) requestAnimationFrame(ramp);
      };
      requestAnimationFrame(ramp);
      if (video.paused) void startPlayback();
    } else {
      setMuted(true);
      video.muted = true;
      video.volume = 1;
    }
  }, [muted, startPlayback]);

  const selectFilm = useCallback(
    (number: number) => {
      if (number === activeNumber) return;
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set("v", String(number));
          return next;
        },
        { replace: true },
      );
    },
    [activeNumber, setParams],
  );

  /* 胶片条窄屏可横向拖动：换片后把当前格滚到中间 */
  useEffect(() => {
    const track = trackRef.current;
    const cell = track?.querySelector<HTMLElement>(".strip-cell.is-active");
    if (!track || !cell) return;
    const trackBox = track.getBoundingClientRect();
    const cellBox = cell.getBoundingClientRect();
    const delta = cellBox.left + cellBox.width / 2 - (trackBox.left + trackBox.width / 2);
    track.scrollTo({
      left: Math.max(0, track.scrollLeft + delta),
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [activeNumber, reduceMotion]);

  useEffect(() => {
    const index = pool.findIndex((item) => item.number === activeNumber);

    const step = (direction: number) => {
      const next = pool[Math.max(0, Math.min(pool.length - 1, index + direction))];
      if (next) selectFilm(next.number);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.closest("input") || target.closest("textarea"))) return;

      if (event.code === "Space") {
        if (target && (target.closest("button") || target.closest("a"))) return;
        event.preventDefault();
        togglePlay();
      } else if (event.key === "ArrowRight") {
        step(1);
      } else if (event.key === "ArrowLeft") {
        step(-1);
      } else if (event.key.toLowerCase() === "m") {
        toggleSound();
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeNumber, pool, selectFilm, togglePlay, toggleSound]);

  return (
    <main className="reel-page theater-page">
      <h1 className="sr-only">年度放映</h1>

      <div className="theater-bg" aria-hidden="true">
        <img src={asset("/images/theater.jpg")} alt="" fetchPriority="high" decoding="async" />
      </div>
      <div className="reel-grain film-grain" aria-hidden="true" />

      <BackButton />

      <button
        type="button"
        className={`theater-sound${muted ? "" : " is-on"}`}
        aria-pressed={!muted}
        aria-label={muted ? "打开声音" : "关闭声音"}
        onClick={toggleSound}
      >
        <SoundGlyph on={!muted} />
      </button>

      <div className="projection-area">
        <div className="projection">
          <div className="projection-screen">
            <AnimatePresence initial={false}>
              <motion.img
                key={film.poster}
                src={film.poster}
                alt=""
                className="projection-poster"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.5, ease: EASE }}
              />
            </AnimatePresence>

            <video
              key={film.src}
              ref={videoRef}
              src={film.src}
              muted={muted}
              autoPlay
              loop
              playsInline
              preload="auto"
              aria-label={film.label}
              className={`projection-video${ready ? " is-ready" : ""}`}
              onCanPlay={() => {
                setReady(true);
                void startPlayback();
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onClick={togglePlay}
            />

            {ready && !playing && (
              <button type="button" className="projection-play" aria-label="播放" onClick={togglePlay}>
                <PlayGlyph />
              </button>
            )}
          </div>
        </div>
      </div>

      <nav className="reel-strip" aria-label="影片">
        <div className="strip-track" ref={trackRef}>
          {pool.map((item) => {
            const active = item.number === activeNumber;
            return (
              <button
                key={item.key}
                type="button"
                className={`strip-cell${active ? " is-active" : ""}`}
                aria-current={active ? "true" : undefined}
                aria-label={item.label}
                onClick={() => (active ? togglePlay() : selectFilm(item.number))}
              >
                <img src={item.poster} alt="" loading="lazy" decoding="async" />
              </button>
            );
          })}
        </div>
      </nav>
    </main>
  );
}
