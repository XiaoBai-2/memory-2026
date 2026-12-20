import { Link, type LinkProps } from "react-router-dom";
import { ArrowGlyph } from "@/components/Glyph";

type BackButtonProps = {
  /** 返回目标；全站默认回封面页 */
  to?: string;
  /** 无障碍名称，默认「返回封面页」 */
  label?: string;
  className?: string;
} & Omit<LinkProps, "to" | "className" | "aria-label">;

/**
 * 全站统一的返回键：只有图形、不写文字，固定在左上角。
 * 桌面端由 ProximityGate 控制成「靠近才显形」，触屏则常驻可见。
 */
export default function BackButton({
  to = "/",
  label = "返回封面页",
  className,
  ...rest
}: BackButtonProps) {
  return (
    <Link
      {...rest}
      to={to}
      className={`site-back${className ? ` ${className}` : ""}`}
      aria-label={label}
      data-tw-ui=""
    >
      <ArrowGlyph />
    </Link>
  );
}
