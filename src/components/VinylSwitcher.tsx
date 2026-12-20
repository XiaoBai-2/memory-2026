import { useState } from "react";
import { useTurntable } from "@/audio/turntable";
import "./VinylSwitcher.css";

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {dir === "left" ? (
        <path d="M14.5 5.5 8 12l6.5 6.5" />
      ) : (
        <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />
      )}
    </svg>
  );
}

function ToggleGlyph({ playing }: { playing: boolean }) {
  return playing ? (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6.6" y="5" width="3.4" height="14" rx="0.8" />
      <rect x="14" y="5" width="3.4" height="14" rx="0.8" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 4.6v14.8c0 .8.9 1.3 1.6.9l11.2-7.4a1.1 1.1 0 0 0 0-1.8L8.6 3.7A1.1 1.1 0 0 0 7 4.6Z" />
    </svg>
  );
}

/**
 * 页面右下角的迷你唱片：单独一张黑胶 + 上一首 / 暂停播放 / 下一首。
 * 只切歌和播放，不负责跳页；音乐和落针状态与唱片页共用同一个转盘。
 * 独白页、详情页及其他内页都在右下角用它切歌，首页与年度音乐页不显示。
 */
export default function VinylSwitcher() {
  const { track, isPlaying, toggle, next, prev } = useTurntable();
  const [brokenCover, setBrokenCover] = useState<string | null>(null);
  const cover = brokenCover === track.cover ? track.coverFallback : track.cover;

  return (
    <div
      className="tw-vinyl"
      data-tw-ui
      title={`第 ${track.number} 问 · ${track.title}`}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="tw-vinyl-disc" data-playing={isPlaying} aria-hidden="true">
        <img
          className="tw-vinyl-label"
          src={cover}
          alt=""
          draggable={false}
          decoding="async"
          onError={() => {
            if (brokenCover !== track.cover) setBrokenCover(track.cover);
          }}
        />
        <span className="tw-vinyl-hole" />
      </div>

      <div className="tw-vinyl-controls" role="group" aria-label="切换背景音乐">
        <button
          type="button"
          className="tw-vinyl-btn"
          aria-label="上一首"
          title="上一首"
          onClick={prev}
        >
          <Chevron dir="left" />
        </button>
        <button
          type="button"
          className="tw-vinyl-btn is-toggle"
          aria-label={isPlaying ? "暂停" : "播放"}
          title={isPlaying ? "暂停" : "播放"}
          onClick={toggle}
        >
          <ToggleGlyph playing={isPlaying} />
        </button>
        <button
          type="button"
          className="tw-vinyl-btn"
          aria-label="下一首"
          title="下一首"
          onClick={next}
        >
          <Chevron dir="right" />
        </button>
      </div>
    </div>
  );
}
