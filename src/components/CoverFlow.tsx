import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTurntable } from "@/audio/turntable";
import { neteaseSongUrl, tracks, type Track } from "@/data/tracks";
import { asset } from "@/lib/asset";

const COUNT = tracks.length;

/** 滚轮换一张：攒够 60px 才算一次，换完 480ms 内不再响应，防止一滑跳过好几首 */
const WHEEL_STEP = 60;
const WHEEL_LOCK = 480;

function PlayPauseGlyph({ playing }: { playing: boolean }) {
  return playing ? (
    <svg aria-hidden viewBox="0 0 24 24" className="h-[44%] w-[44%]" fill="currentColor">
      <rect x="6.4" y="4.6" width="3.8" height="14.8" rx="0.9" />
      <rect x="13.8" y="4.6" width="3.8" height="14.8" rx="0.9" />
    </svg>
  ) : (
    <svg aria-hidden viewBox="0 0 24 24" className="ml-[6%] h-[44%] w-[44%]" fill="currentColor">
      <path d="M8 4.3v15.4c0 .9 1 1.5 1.8 1l11-7.7a1.2 1.2 0 0 0 0-2L9.8 3.3c-.8-.5-1.8.1-1.8 1Z" />
    </svg>
  );
}

interface CoverFlowProps {
  /** 进入这一页时先落在哪一问（1–12） */
  initialQuestion: number;
  /** 用户第一次点击 / 滑动后回调 */
  onUnlock?: () => void;
}

/**
 * 十二张黑胶：三个位置钉死不动 —— 左、中、右各一张，中间完整、播放时慢慢转，
 * 左右两张压暗内旋只露出一截。**换歌只换盘心和标签上的图，整块不位移、不缩放**。
 * 换法有四种：点中间的播放键、点左右两张、键盘 ← →、鼠标滚轮（或触控板）上下滑。
 */
export default function CoverFlow({ initialQuestion, onUnlock }: CoverFlowProps) {
  const { question, phase, isPlaying, playQuestion, toggle } = useTurntable();
  const navigate = useNavigate();

  const indexOfQuestion = useCallback((value: number) => {
    const found = tracks.findIndex((track) => track.number === value);
    return found === -1 ? 0 : found;
  }, []);

  const [activeIndex, setActiveIndex] = useState(() => indexOfQuestion(initialQuestion));
  const activeRef = useRef(activeIndex);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const unlocked = useRef(false);
  const enterTimer = useRef<number | null>(null);
  /** 每点播一次 +1，用来让唱臂重新拨一下 */
  const [swing, setSwing] = useState(0);
  const [leaving, setLeaving] = useState(false);
  /** 刚点播、歌还在响的这段窗口：只有这时下滑是「进问答」，其余时候下滑照常切歌 */
  const [armed, setArmed] = useState(false);

  const prevIndex = (activeIndex - 1 + COUNT) % COUNT;
  const nextIndex = (activeIndex + 1) % COUNT;

  const unlock = useCallback(() => {
    if (unlocked.current) return;
    unlocked.current = true;
    onUnlock?.();
  }, [onUnlock]);

  useEffect(
    () => () => {
      if (enterTimer.current) window.clearTimeout(enterTimer.current);
    },
    [],
  );

  // 别处切了歌（内页右下角的唱片控件），这里的中间那张跟着换
  useEffect(() => {
    const next = indexOfQuestion(question);
    if (next === activeRef.current) return;
    activeRef.current = next;
    setActiveIndex(next);
  }, [question, indexOfQuestion]);

  /** 只换选中的那张：不播放；正在响的那首先停，免得声音和画面错位 */
  const select = useCallback(
    (index: number) => {
      const next = ((index % COUNT) + COUNT) % COUNT;
      if (next === activeRef.current) return;
      activeRef.current = next;
      setActiveIndex(next);
      setArmed(false);
      if (isPlaying) toggle();
    },
    [isPlaying, toggle],
  );

  /**
   * 点播：只有拨片和中间那枚播放键走这里。落针、让臂拨一下、出声，
   * 但**不**急着跳页 —— 想让页面跟过去，再往下滑一下（只在刚点播的这段有效）。
   */
  const pluck = useCallback(
    (track: Track) => {
      unlock();
      if (question === track.number && isPlaying) {
        toggle();
        setArmed(false);
        return;
      }
      playQuestion(track.number);
      setSwing((value) => value + 1);
      setArmed(true);
    },
    [isPlaying, question, playQuestion, toggle, unlock],
  );

  /** 刚点播、还在响的这一张，往下滑 = 整组唱片往左滑走，进年度独白 */
  const enterPage = useCallback(() => {
    setLeaving(true);
    if (enterTimer.current) window.clearTimeout(enterTimer.current);
    enterTimer.current = window.setTimeout(() => {
      // 不管选的是哪一首歌，年度独白都从第一问开始
      navigate("/questions");
    }, 620);
  }, [navigate]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === "ArrowRight") {
        unlock();
        select(activeRef.current + 1);
      } else if (event.key === "ArrowLeft") {
        unlock();
        select(activeRef.current - 1);
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [select, unlock]);

  // 滚轮 / 触控板：平时攒够 60px 换一张（切歌靠下滑）；
  // 刚点播、歌还在响的这段窗口里，下滑才是「离开唱片页，进年度独白」。
  // 向上滑不动作（换歌交给点左右两张唱片），免得滑过头把正在放的歌切掉。
  const playingThis = question === tracks[activeIndex].number && isPlaying;
  const readyToEnter = armed && playingThis;

  // 带着同一首歌回到唱片页时，算作已经选好代表音乐，下滑可以直接再进独白
  useEffect(() => {
    if (playingThis) setArmed(true);
  }, [playingThis]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    let acc = 0;
    let lastAt = 0;
    let lockUntil = 0;

    const onWheel = (event: WheelEvent) => {
      if (leaving) return;
      const now = performance.now();
      const vertical = Math.abs(event.deltaY) >= Math.abs(event.deltaX);
      if (!vertical) return;
      if (now < lockUntil) return;

      // 停了一下再滑，就当重新开始数
      if (now - lastAt > 320) acc = 0;
      lastAt = now;
      acc += event.deltaY;

      if (Math.abs(acc) < WHEEL_STEP) return;
      acc = 0;
      lockUntil = now + WHEEL_LOCK;
      unlock();

      if (readyToEnter) {
        // 只有向下（页面向下）才是「进这一问」；向上不做事
        if (event.deltaY <= 0) return;
        enterPage();
        return;
      }
      select(activeRef.current + (event.deltaY > 0 ? 1 : -1));
    };

    stage.addEventListener("wheel", onWheel, { passive: true });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [enterPage, leaving, readyToEnter, select, unlock]);

  // 手机上同理：在放的时候手指向上划（页面向下）就走
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    let startY = 0;

    const onStart = (event: TouchEvent) => {
      startY = event.touches[0]?.clientY ?? 0;
    };
    const onEnd = (event: TouchEvent) => {
      if (leaving || !readyToEnter) return;
      const endY = event.changedTouches[0]?.clientY ?? startY;
      if (startY - endY < 46) return;
      enterPage();
    };

    stage.addEventListener("touchstart", onStart, { passive: true });
    stage.addEventListener("touchend", onEnd, { passive: true });
    return () => {
      stage.removeEventListener("touchstart", onStart);
      stage.removeEventListener("touchend", onEnd);
    };
  }, [enterPage, leaving, readyToEnter]);

  const activeTrack = tracks[activeIndex];

  const slots = [
    { slot: -1 as const, track: tracks[prevIndex] },
    { slot: 0 as const, track: tracks[activeIndex] },
    { slot: 1 as const, track: tracks[nextIndex] },
  ];

  return (
    <div className="coverflow">
      <div className="coverflow-stage" ref={stageRef}>
        <div className="film-trio" data-leaving={leaving ? "true" : undefined}>
          {slots.map(({ slot, track }) => {
            const isCenter = slot === 0;
            const playingThis = isCenter && question === track.number && isPlaying;

            return (
              <div
                key={slot}
                className="coverflow-card"
                data-slot={slot === 0 ? "center" : slot < 0 ? "left" : "right"}
                data-center={isCenter ? "true" : undefined}
                data-playing={playingThis ? "true" : undefined}
                data-visible="true"
                data-record={track.number}
                role="button"
                tabIndex={0}
                onClick={() => {
                  unlock();
                  if (isCenter) pluck(track);
                  else select(activeIndex + slot);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  if (isCenter) pluck(track);
                  else select(activeIndex + slot);
                }}
                aria-label={
                  isCenter ? `${playingThis ? "暂停" : "播放"}《${track.title}》` : `切到《${track.title}》`
                }
              >
                <span className="vinyl-disc" data-playing={playingThis ? "true" : undefined}>
                  <span className="vinyl-rotor">
                    <span aria-hidden className="vinyl-grooves" />
                    <img
                      src={track.cover}
                      alt=""
                      draggable={false}
                      className="vinyl-label"
                      onError={(event) => {
                        // 先试同名 .png，再退回这一问的第一张照片
                        const image = event.currentTarget;
                        const step = image.dataset.step ?? "0";
                        if (step === "0") {
                          image.dataset.step = "1";
                          image.src = track.cover.replace(/\.jpg$/i, ".png");
                          return;
                        }
                        if (step === "1" && track.coverFallback) {
                          image.dataset.step = "2";
                          image.src = track.coverFallback;
                        }
                      }}
                    />
                  </span>
                  <span aria-hidden className="vinyl-sheen" />
                  {/* 盘心那张小图只给中间那张，只有它会转、会出声 */}
                  {isCenter && (
                    <span aria-hidden className="vinyl-center">
                      <span className="vinyl-arm">
                        <span
                          key={swing}
                          className={"vinyl-arm-swing" + (swing > 0 ? " is-swinging" : "")}
                        >
                          <img src={asset("/images/vinyl-center.png")} alt="" draggable={false} />
                        </span>
                      </span>
                    </span>
                  )}
                  {!isCenter && <span aria-hidden className="vinyl-dim" />}
                  {isCenter && (
                    <>
                      <button
                        type="button"
                        className="vinyl-play"
                        onClick={(event) => {
                          event.stopPropagation();
                          pluck(track);
                        }}
                        aria-label={`${playingThis ? "暂停" : "播放"}《${track.title}》`}
                      >
                        <PlayPauseGlyph playing={playingThis} />
                      </button>
                      {/* 拨片的热区：只在针尖和唱头那一块，点盘子其他地方不播 */}
                      <button
                        type="button"
                        className="vinyl-needle"
                        onClick={(event) => {
                          event.stopPropagation();
                          pluck(track);
                        }}
                        aria-label={`点亮唱针，播放《${track.title}》`}
                      />
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="coverflow-now" aria-live="polite">
        <span>《{activeTrack.title}》</span>
        <span className="coverflow-now-artist">{activeTrack.artist}</span>
      </div>

      <p className="coverflow-lyric">「{activeTrack.lyric}」</p>

      {/* 提示占位常驻：先提醒选歌，选好后才提示如何进入独白 */}
      <p className="coverflow-hint coverflow-hint-swipe">
        {readyToEnter
          ? "下滑 · 从第一问开始"
          : "选择一首作为你的年度代表音乐"}
      </p>

      {phase === "missing" ? (
        <p className="coverflow-hint">
          这首歌还没放进网站 ·{" "}
          <a
            className="coverflow-link"
            href={neteaseSongUrl(activeTrack)}
            target="_blank"
            rel="noreferrer"
          >
            去网易云听 ↗
          </a>
        </p>
      ) : null}
    </div>
  );
}
