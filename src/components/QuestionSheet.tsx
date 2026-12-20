import { pad2, type Question } from "@/data/album";
import { asset } from "@/lib/asset";

/**
 * 一问的题面：红色打字机卷着一张纸，纸上只有问题。
 * 全屏宽，横向胶片里每一问都从这一格开始。
 */
export default function QuestionSheet({ question }: { question: Question }) {
  return (
    <section
      aria-label={`第 ${pad2(question.number)} 问的问题`}
      className="relative h-dvh w-screen shrink-0 overflow-hidden"
    >
      <div className="letter-stage">
        <div className="letter-frame relative">
          <img
            src={asset("/images/typewriter-letter.png")}
            alt={`一台卷着信纸的红色打字机，纸上是第 ${pad2(question.number)} 问的问题`}
            loading="lazy"
            decoding="async"
            className="block w-full select-none drop-shadow-[0_34px_60px_rgba(0,0,0,0.5)]"
          />

          <div className="letter-paper absolute left-[28.6%] top-[8.6%] h-[33.2%] w-[42.8%]">
            <div className="letter-lines relative flex h-full flex-col pb-[5%] pl-[11%] pr-[8%] pt-[6.5%]">
              <p className="text-[0.88em] tracking-[0.18em] text-ink/45">
                第 {pad2(question.number)} 问
              </p>
              <p className="mt-[0.65em] text-[1.12em] leading-[1.8] tracking-[0.01em] text-ink/90">
                {question.question}
              </p>
            </div>
            <span
              aria-hidden
              className="absolute inset-y-[5%] left-[8%] w-px bg-[#9c3a30]/25"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
