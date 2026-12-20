import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getTrack, tracks, type Track } from "@/data/tracks";

/** idle=还没选曲；loading=正在取音频；playing / paused；missing=音频文件不存在 */
export type PlaybackPhase = "idle" | "loading" | "playing" | "paused" | "missing";

interface TurntableValue {
  question: number;
  track: Track;
  tracks: Track[];
  phase: PlaybackPhase;
  isPlaying: boolean;
  /** 已播放秒数 */
  elapsed: number;
  /** 总时长秒数，未加载到元数据时为 0 */
  duration: number;
  /** 0–1 */
  progress: number;
  /** 只切歌，不自动播放（用于直接打开某一问的页面） */
  selectQuestion: (question: number) => void;
  /** 切歌并立即播放（必须在点击手势里调用，否则浏览器会拦截） */
  playQuestion: (question: number) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
}

const TurntableContext = createContext<TurntableValue | null>(null);

const DEFAULT_QUESTION = 1;

export function TurntableProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const questionRef = useRef(DEFAULT_QUESTION);
  // 换 src 时 audio 也会触发 pause 事件，用这个标记区分「换曲」与「用户暂停」
  const switchingRef = useRef(false);

  const [question, setQuestion] = useState(DEFAULT_QUESTION);
  const [phase, setPhase] = useState<PlaybackPhase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = "metadata";
    audio.loop = true;
    audio.volume = 0.62;

    const syncDuration = () => {
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    };
    const onTimeUpdate = () => {
      setElapsed(audio.currentTime);
      if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
    };
    const onPlay = () => {
      // play() 一调用就会触发 play，此时可能还在缓冲；真正的“开声”由 playing 事件负责
      switchingRef.current = false;
    };
    const onPlaying = () => {
      switchingRef.current = false;
      setPhase("playing");
    };
    const onPause = () => {
      if (switchingRef.current) return;
      setPhase((current) => (current === "missing" ? current : "paused"));
    };
    const onError = () => {
      switchingRef.current = false;
      setPhase("missing");
      setElapsed(0);
      setDuration(0);
    };
    const onWaiting = () => {
      if (!audio.paused) setPhase("loading");
    };

    audio.addEventListener("loadedmetadata", syncDuration);
    audio.addEventListener("durationchange", syncDuration);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("error", onError);
    audio.addEventListener("waiting", onWaiting);
    audioRef.current = audio;

    // 预先挂上当前这首的音源：时长先读出来，缺文件也能在首屏就提示
    audio.src = getTrack(questionRef.current).src;
    audio.load();

    return () => {
      audio.pause();
      audio.removeEventListener("loadedmetadata", syncDuration);
      audio.removeEventListener("durationchange", syncDuration);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("error", onError);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeAttribute("src");
      audio.load();
      audioRef.current = null;
    };
  }, []);

  const selectQuestion = useCallback((target: number) => {
    if (questionRef.current === target) return;

    questionRef.current = target;
    setQuestion(target);
    setElapsed(0);
    setDuration(0);

    const audio = audioRef.current;
    if (!audio) return;

    switchingRef.current = true;
    audio.pause();
    audio.src = getTrack(target).src;
    audio.load();
    setPhase("idle");
  }, []);

  const playQuestion = useCallback((target: number) => {
    const audio = audioRef.current;
    if (!audio) return;

    const nextSrc = getTrack(target).src;
    // 同一问但还没挂上音源（比如首屏直接点封面一问）也要补上 src，否则 play() 会悬住
    if (questionRef.current !== target || audio.getAttribute("src") !== nextSrc) {
      questionRef.current = target;
      setQuestion(target);
      setElapsed(0);
      setDuration(0);

      switchingRef.current = true;
      audio.pause();
      audio.src = nextSrc;
      audio.load();
    }

    setPhase("loading");
    // 在点击手势内同步调用 play()，浏览器才认这次用户交互
    void audio.play().catch(() => {
      setPhase(audio.error ? "missing" : "paused");
    });
  }, []);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!audio.paused) {
      audio.pause();
      setPhase("paused");
      return;
    }

    if (!audio.getAttribute("src")) {
      playQuestion(questionRef.current);
      return;
    }

    setPhase("loading");
    void audio.play().catch(() => {
      setPhase(audio.error ? "missing" : "paused");
    });
  }, [playQuestion]);

  const step = useCallback(
    (delta: number) => {
      const count = tracks.length;
      const target = ((questionRef.current - 1 + delta + count) % count) + 1;
      playQuestion(target);
    },
    [playQuestion],
  );

  const next = useCallback(() => step(1), [step]);
  const prev = useCallback(() => step(-1), [step]);

  const value = useMemo<TurntableValue>(
    () => ({
      question,
      track: getTrack(question),
      tracks,
      phase,
      isPlaying: phase === "playing",
      elapsed,
      duration,
      progress: duration > 0 ? Math.min(1, elapsed / duration) : 0,
      selectQuestion,
      playQuestion,
      toggle,
      next,
      prev,
    }),
    [question, phase, elapsed, duration, selectQuestion, playQuestion, toggle, next, prev],
  );

  return <TurntableContext.Provider value={value}>{children}</TurntableContext.Provider>;
}

export function useTurntable(): TurntableValue {
  const value = useContext(TurntableContext);
  if (!value) throw new Error("useTurntable 必须在 <TurntableProvider> 内使用");
  return value;
}

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
