import { Link } from "react-router-dom";
import { useTurntable } from "@/audio/turntable";
import { chapterLabel } from "@/data/album";

function MiniGlyph({ playing }: { playing: boolean }) {
  return playing ? (
    <svg aria-hidden viewBox="0 0 24 24" className="h-3 w-3" fill="currentColor">
      <rect x="6.5" y="5" width="3.4" height="14" rx="0.8" />
      <rect x="14.1" y="5" width="3.4" height="14" rx="0.8" />
    </svg>
  ) : (
    <svg aria-hidden viewBox="0 0 24 24" className="ml-0.5 h-3 w-3" fill="currentColor">
      <path d="M7 4.6v14.8c0 .8.9 1.3 1.6.9l11.2-7.4a1.1 1.1 0 0 0 0-1.8L8.6 3.7A1.1 1.1 0 0 0 7 4.6Z" />
    </svg>
  );
}

/** 详情页右下角的随身唱片：切歌不静音，随时能停。 */
export default function MiniPlayer() {
  const { track, question, phase, isPlaying, toggle } = useTurntable();

  const caption =
    phase === "missing"
      ? "缺音频"
      : phase === "loading"
        ? "落针中"
        : isPlaying
          ? "33⅓"
          : phase === "paused"
            ? "已暂停"
            : "未开声";

  return (
    <div className="fixed bottom-[72px] right-4 z-40 sm:bottom-[84px] sm:right-8">
      <div className="prox flex items-center gap-2.5 rounded-full border border-brass/25 bg-[#140609]/85 py-1.5 pl-1.5 pr-1.5 shadow-[0_18px_40px_-22px_rgba(0,0,0,0.95)] backdrop-blur-md">
        <Link
          to="/#vinyl"
          aria-label="回到唱片页"
          className="relative block h-9 w-9 shrink-0 rounded-full"
        >
          <span className="absolute inset-0 rounded-full bg-[#0c0807] shadow-[inset_0_0_0_1px_rgba(195,160,106,0.25)]" />
          <span
            data-playing={isPlaying}
            className="vinyl-badge absolute inset-[2px] overflow-hidden rounded-full"
          >
            <img src={track.cover} alt="" className="h-full w-full object-cover" />
            <span className="absolute left-1/2 top-1/2 h-[3px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-cream/80" />
          </span>
        </Link>

        <div className="min-w-0 max-w-[150px]">
          <p className="truncate text-[11px] tracking-[0.06em] text-cream/90">{track.title}</p>
          <p className="truncate text-[8.5px] tracking-[0.2em] text-cream/40">
            {chapterLabel(question)} · {caption}
          </p>
        </div>

        <button
          type="button"
          onClick={toggle}
          aria-label={isPlaying ? "暂停" : "播放"}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-brass/40 text-brass transition-colors hover:bg-brass/15 hover:text-cream-bright"
        >
          <MiniGlyph playing={isPlaying} />
        </button>
      </div>
    </div>
  );
}
