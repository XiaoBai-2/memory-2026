import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  motion,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from "framer-motion";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { useTurntable } from "@/audio/turntable";
import AnswerSheet from "@/components/AnswerSheet";
import BackButton from "@/components/BackButton";
import MiniPlayer from "@/components/MiniPlayer";
import { asset } from "@/lib/asset";
import QuestionSheet from "@/components/QuestionSheet";
import { EASE } from "@/lib/motion";
import {
  album,
  chapterLabel,
  formatDotDate,
  getQuestion,
  pad2,
  type Question,
} from "@/data/album";
import { coverPhotoForEntry, type GalleryPhoto } from "@/data/photos";

/** 每问只留一张封面照，像从整卷里挑出来放在桌上的那一张。 */
function CoverPrint({ photo, question }: { photo: GalleryPhoto; question: Question }) {
  return (
    <motion.figure
      initial={{ opacity: 0, y: 26, rotate: -1.4 }}
      whileInView={{ opacity: 1, y: 0, rotate: -1.4 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.9, ease: EASE }}
      className="question-cover"
    >
      <div className="question-cover-paper">
        <img src={photo.src} alt={photo.alt} loading="lazy" decoding="async" draggable={false} />
      </div>
      <figcaption className="question-cover-caption">
        <span>本问封面 · 第 {pad2(question.number)} 问</span>
        <p>{photo.caption || `${chapterLabel(question.number)} · ${formatDotDate(photo.date)}`}</p>
        <Link to="/gallery" className="question-cover-link">
          去影集看全部照片 →
        </Link>
      </figcaption>
    </motion.figure>
  );
}

export default function QuestionPage() {
  const { number } = useParams();
  const question = getQuestion(Number(number));
  const reduceMotion = useReducedMotion();
  const { selectQuestion, phase } = useTurntable();

  const stageRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [distance, setDistance] = useState(0);
  const [stageHeight, setStageHeight] = useState(0);

  useEffect(() => {
    if (!question) return;
    document.title = `${chapterLabel(question.number)} · ${album.meta.year} 年度独白`;

    const previous = document.body.style.backgroundColor;
    document.body.style.backgroundColor = "#120507";
    return () => {
      document.body.style.backgroundColor = previous;
    };
  }, [question]);

  // 还没选过代表音乐时，直接打开某一问的网址默认切到这一首；
  // 一旦已经在唱片页选好，后面的页面不再自动换歌或停播。
  useEffect(() => {
    if (question && phase === "idle") selectQuestion(question.number);
  }, [question, phase, selectQuestion]);

  // 横向余量 = 胶片总宽 - 视口宽；图片、字体、窗口尺寸变化时重新测量。
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || !question) return;

    const measure = () => {
      // 用 clientWidth 而不是 innerWidth：桌面端滚动条会占掉十几像素，
      // 否则最后一格会被封面区域吃掉一截右侧留白。
      const viewport = document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight = window.innerHeight;
      const next = Math.max(0, track.scrollWidth - viewport);
      setDistance(next);
      // 纵向滚动总长 = 横向余量 + 一屏，胶片刚好在最后一屏的末尾停住，
      // 不会出现「照片走完了、页面还在空卷」的尾巴。
      setStageHeight(next + viewportHeight);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    window.addEventListener("resize", measure);

    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });

    return () => {
      cancelled = true;
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [question]);

  const { scrollYProgress } = useScroll({
    target: stageRef,
    offset: ["start start", "end end"],
  });
  const easedProgress = useSpring(scrollYProgress, {
    stiffness: 120,
    damping: 30,
    mass: 0.4,
  });
  const shift = useTransform(easedProgress, [0, 1], [0, -distance]);

  // 胶片放完后的最后一段滚动：画面渐暗，然后自然进入首页唱片区。
  const handoffRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress: handoffProgress } = useScroll({
    target: handoffRef,
    offset: ["start end", "end end"],
  });
  const veil = useTransform(handoffProgress, [0.08, 1], [0, 1]);
  const navigate = useNavigate();
  const mountedAt = useRef(Date.now());
  const enteredRef = useRef(false);
  useMotionValueEvent(veil, "change", (value) => {
    if (value < 0.97 || enteredRef.current) return;
    if (Date.now() - mountedAt.current < 700) return;
    enteredRef.current = true;
    navigate("/");
  });

  if (!question) {
    return <Navigate to="/" replace />;
  }

  const cover = coverPhotoForEntry(question.number);

  return (
    <div className="relative bg-[#2a0b0e] text-cream">
      <BackButton />
      {/* 幕布底图压暗，保留首页的深酒红剧场感，让相纸成为唯一亮面 */}
      <div aria-hidden className="pointer-events-none fixed inset-0 z-0">
        <img
          src={asset("/images/inner-bg.webp")}
          alt=""
          decoding="async"
          className="h-full w-full object-cover object-[center_42%] opacity-45"
        />
        <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_45%,rgba(18,5,7,0.12)_0%,rgba(18,5,7,0.62)_62%,rgba(10,3,4,0.94)_100%)]" />
        <div className="tex-noise absolute inset-0" />
      </div>

      <div
        ref={stageRef}
        data-question-stage
        style={!reduceMotion && stageHeight ? { height: `${stageHeight}px` } : undefined}
        className={reduceMotion ? "relative" : "relative h-[400vh]"}
      >
        <div
          className={
            reduceMotion ? "relative overflow-x-auto" : "sticky top-0 h-dvh overflow-hidden"
          }
        >
          <motion.div
            ref={trackRef}
            data-gallery-track
            style={reduceMotion ? undefined : { x: shift }}
            className={
              reduceMotion
                ? "flex min-h-dvh w-max items-center gap-[9vw] pr-[9vw] py-28 sm:gap-[6vw] sm:pr-[8vw]"
                : "flex h-full w-max items-center gap-[9vw] pr-[9vw] will-change-transform sm:gap-[6vw] sm:pr-[8vw]"
            }
          >
            <QuestionSheet question={question} />
            <AnswerSheet question={question} />

            {/* 本问封面：整卷里只挑一张，放大了留在这一问的末尾 */}
            {cover ? (
              <section
                aria-label={`${chapterLabel(question.number)}的本期封面`}
                className="relative flex h-full w-[86vw] shrink-0 items-center justify-center sm:w-[56vw] lg:w-[42vw]"
              >
                <CoverPrint photo={cover} question={question} />
              </section>
            ) : null}
          </motion.div>
        </div>
      </div>

      {/* 最后一段滚动：幕色渐合，胶片放完自然入首页唱片区 */}
      <div ref={handoffRef} aria-hidden className="relative h-[70vh]" />
      <motion.div
        aria-hidden
        style={{ opacity: veil }}
        className="pointer-events-none fixed inset-0 z-40 bg-[#2a0b0e]"
      />

      {/* 底部进度：只剩一条细线随纵向滚动填充 */}
      <div data-progress-footer className="pointer-events-none fixed inset-x-0 bottom-0 z-30">
        <div aria-hidden className="h-px w-full bg-cream/10">
          <motion.div
            data-progress-bar
            className="h-px w-full origin-left bg-brass/80"
            style={{ scaleX: reduceMotion ? 1 : easedProgress }}
          />
        </div>
      </div>

      {/* 随身唱片：切歌不静音，随时能停 */}
      <MiniPlayer />
    </div>
  );
}
