import { useEffect, useRef } from "react";
import { useParams } from "react-router-dom";
import CoverFlow from "@/components/CoverFlow";
import BackButton from "@/components/BackButton";
import { useTurntable } from "@/audio/turntable";
import { asset } from "@/lib/asset";

const QUESTION_COUNT = 12;

export default function MusicPage() {
  const { number } = useParams();
  const { question, isPlaying, selectQuestion } = useTurntable();

  const parsed = Number(number);
  const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= QUESTION_COUNT;
  const initialQuestion = valid ? parsed : question;

  // 直接打开 /music/3 这种地址：先把唱片柜切到这一张，但不自动发声，等用户点
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    if (initialQuestion !== question) selectQuestion(initialQuestion);
  }, [initialQuestion, question, selectQuestion]);

  // 这一页锁死成一屏：滚轮只用来换唱片，页面本身和背景都不跟着滚
  useEffect(() => {
    const previousBody = document.body.style.overflow;
    const previousHtml = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousBody;
      document.documentElement.style.overflow = previousHtml;
    };
  }, []);

  return (
    <main
      className="music-page relative flex h-[100svh] flex-col overflow-hidden bg-[#2a0b0e] text-cream"
      data-playing={isPlaying ? "true" : undefined}
    >
      <BackButton />

      <div aria-hidden className="pointer-events-none fixed inset-0">
        <img
          src={asset("/images/music-bg-2.jpg")}
          alt=""
          aria-hidden
          className="music-bg h-full w-full object-cover object-center"
        />
        {/* 只在四角压暗，中间让红丝绒和光束透出来 */}
        <span className="absolute inset-0 bg-[radial-gradient(155%_115%_at_50%_44%,rgba(5,1,2,0)_22%,rgba(5,1,2,0.34)_74%,rgba(3,1,1,0.72))]" />
        <span className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-[#080203]/55 to-transparent" />
        <span className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#080203]/80 to-transparent" />
      </div>

      <header className="music-head pointer-events-none relative z-20 flex items-center justify-end px-5 pt-5 sm:px-8 sm:pt-7">
        <span aria-hidden className="relative block h-6 w-6">
          <span className="vinyl-badge absolute inset-0 rounded-full border border-brass/40 bg-[#0b0605]" />
          <span className="absolute left-1/2 top-1/2 h-[3px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-brass/80" />
        </span>
      </header>

      <div className="music-title-wrap relative z-10 mt-[clamp(0.1rem,0.8vh,0.5rem)] px-5 text-center">
        <h1 className="music-title">
          <span className="music-title-line">My Year in Songs</span>
        </h1>
      </div>

      <div className="music-stage-wrap relative z-10 flex min-h-0 flex-1 items-center pb-6">
        <CoverFlow initialQuestion={initialQuestion} />
      </div>
    </main>
  );
}
