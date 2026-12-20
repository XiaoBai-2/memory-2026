import { album, pad2, type Question } from "@/data/album";

/**
 * 一问的回信：一张摊在深色桌面上的米色信纸，背后垫一张略深的衬纸。
 * 不做带边框的卡片，只让纸本身承接正文；首字下沉，落款压纸脚。
 */
export default function AnswerSheet({ question }: { question: Question }) {
  return (
    <section
      aria-label={`第 ${pad2(question.number)} 问的回信`}
      className="relative h-dvh w-[92vw] shrink-0 overflow-hidden sm:w-[68vw] lg:w-[58vw]"
    >
      <div className="letter-sheet">
        <div className="letter-sheet-stack">
          <div aria-hidden className="letter-sheet-back" />
          <article
            className="letter-sheet-paper"
            tabIndex={0}
            aria-label={`第 ${pad2(question.number)} 问的回答，可上下滚动阅读`}
          >
            <header className="letter-sheet-head">
              <span className="letter-sheet-kicker">回信 · 第 {pad2(question.number)} 问</span>
              <span className="letter-sheet-date">{album.meta.yearLabel}</span>
            </header>

            <p className="letter-sheet-body">{question.content}</p>

            <footer className="letter-sheet-foot">
              <span>第 {pad2(question.number)} 问 · {album.meta.yearLabel}</span>
              <span className="letter-sheet-music">
                配乐《{question.songTitle}》 - {question.songArtist}
              </span>
              <span aria-hidden className="letter-sheet-seal">
                {album.meta.year}
              </span>
            </footer>
          </article>
          <span aria-hidden className="letter-sheet-watermark">
            {pad2(question.number)}
          </span>
        </div>
      </div>
    </section>
  );
}
