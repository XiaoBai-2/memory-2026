import type { CSSProperties } from "react";

type NegativeFilmProps = {
  src: string;
  alt: string;
  /** 左侧信息带上的胶片参数，例如 "TRA 400 · 36EXP" */
  code?: string;
  /** 右侧帧号，例如 "01" */
  frame?: string;
  /** 透明通道用，比如隧道里的重复副本 */
  ariaHidden?: boolean;
  eager?: boolean;
  /** 图片还没加载出来时，用它先占住画面比例，避免胶片框塌成一条线 */
  ratio?: string;
  className?: string;
  style?: CSSProperties;
};

/**
 * 35mm 负片边框。
 *
 * 尺寸完全由内部照片的原始比例撑开：
 * - 根元素宽度交给父容器（100%），高度 = 照片按原比例铺满后的高度 + 上下 0.5em 边距；
 * - 左右胶片边距用 em（相对单位），跟随字号一起缩放，不写死 px；
 * - 照片 `width:100%; height:auto`，不裁切、不变形。
 */
export default function NegativeFilm({
  src,
  alt,
  code = "TRA 400 · 36EXP",
  frame = "01",
  ariaHidden,
  eager,
  ratio,
  className,
  style,
}: NegativeFilmProps) {
  return (
    <figure
      className={["neg-frame", className].filter(Boolean).join(" ")}
      aria-hidden={ariaHidden || undefined}
      style={style}
    >
      <span className="neg-rail neg-rail-left" aria-hidden="true">
        <span className="neg-info">{code}</span>
      </span>

      <span className="neg-photo-wrap">
        <img
          src={src}
          alt={ariaHidden ? "" : alt}
          draggable={false}
          decoding="async"
          loading={eager ? "eager" : "lazy"}
          className="neg-photo"
          style={ratio ? { aspectRatio: ratio } : undefined}
        />
      </span>

      <span className="neg-rail neg-rail-right" aria-hidden="true">
        <i className="neg-tri" />
        <span className="neg-framenum">{frame}</span>
      </span>

      <span className="neg-grain" aria-hidden="true" />
    </figure>
  );
}
