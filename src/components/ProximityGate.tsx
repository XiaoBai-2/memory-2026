import { useEffect } from "react";

/**
 * 全站「靠近才亮」：照片、封面和正文始终可见，功能性控件平时完全透明，
 * 只有鼠标靠近（约 100px）才显形。显形样式在 index.css / questions-typewriter.css
 * 里由 [data-prox="lit"] 控制；触屏没有悬停，不启用这一套隐藏逻辑。
 */
const CANDIDATES = [
  ".site-back",
  ".reel-back",
  ".theater-back",
  ".theater-sound",
  ".projection-play",
  ".vinyl-play",
  ".tw-back",
  ".tw-pencil",
  ".tw-done",
  ".tw-edit-actions",
  ".prox",
].join(",");

/** 指针离控件边缘多近算「靠近」 */
const NEAR_RADIUS = 100;

function distanceToRect(x: number, y: number, rect: DOMRect) {
  const dx = Math.max(rect.left - x, 0, x - rect.right);
  const dy = Math.max(rect.top - y, 0, y - rect.bottom);
  return Math.hypot(dx, dy);
}

export default function ProximityGate() {
  useEffect(() => {
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    if (!finePointer.matches) return;

    let frame = 0;
    let x = -1e4;
    let y = -1e4;
    let lit: HTMLElement | null = null;

    const setLit = (next: HTMLElement | null) => {
      if (lit === next) return;
      if (lit) lit.removeAttribute("data-prox");
      lit = next;
      if (next) next.setAttribute("data-prox", "lit");
    };

    const measure = () => {
      frame = 0;
      let best: HTMLElement | null = null;
      let bestDistance = NEAR_RADIUS;

      const candidates = document.querySelectorAll<HTMLElement>(CANDIDATES);
      for (const element of candidates) {
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (
          rect.bottom < -NEAR_RADIUS ||
          rect.top > window.innerHeight + NEAR_RADIUS ||
          rect.right < -NEAR_RADIUS ||
          rect.left > window.innerWidth + NEAR_RADIUS
        ) {
          continue;
        }
        const distance = distanceToRect(x, y, rect);
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = element;
        }
      }
      setLit(best);
    };

    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      x = event.clientX;
      y = event.clientY;
      schedule();
    };

    const leave = () => {
      x = -1e4;
      y = -1e4;
      schedule();
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("mouseleave", leave);
    window.addEventListener("blur", leave);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    schedule();

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("mouseleave", leave);
      window.removeEventListener("blur", leave);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
      if (lit) lit.removeAttribute("data-prox");
    };
  }, []);

  return null;
}
