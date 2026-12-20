import ChapterLights from "@/components/ChapterLights";
import { album } from "@/data/album";
import { CHAPTERS } from "@/data/chapters";
import { asset } from "@/lib/asset";
import { useState } from "react";

/*
 * 首页：封面就是 hero-bg.webp 本身，标题烘焙在那张图里，桌面不再叠字。
 * 八个入口散在标题四周的暗处：底下横排四个，左右各两个。
 * 这是桌面横屏的固定排版，手机竖屏由 App.tsx 的 LandscapeGate 提示横过来。
 */
/* 从照片长河回到封面时，封面图已经在浏览器里了；直接让它可见，避免回程再淡入一次。 */
let coverHeroLoadedOnce = false;

export default function HomePage() {
  const { year, title } = album.meta;
  const [homeLoaded, setHomeLoaded] = useState(coverHeroLoadedOnce);

  return (
    <main className="relative min-h-[100svh] overflow-hidden bg-[#2a0b0e] text-cream">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[1] hidden lg:block">
        {/* 1KB 的缩略图先顶上，把整幅构图先铺出来，再等 190KB 的原图压上去 */}
        <img
          src={asset("/images/hero-bg-tiny.webp")}
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-[center_45%]"
        />
        <img
          src={asset("/images/hero-bg-1600.webp")}
          srcSet={`${asset("/images/hero-bg-1200.webp")} 1200w, ${asset("/images/hero-bg-1600.webp")} 1600w`}
          sizes="100vw"
          alt=""
          fetchPriority="high"
          decoding="async"
          onLoad={() => {
            coverHeroLoadedOnce = true;
            setHomeLoaded(true);
          }}
          className={`absolute inset-0 h-full w-full object-cover object-[center_45%] transition-opacity duration-700 ${
            homeLoaded ? "opacity-100" : "opacity-0"
          }`}
        />
        <div className="absolute inset-0 bg-[radial-gradient(120%_100%_at_50%_42%,rgba(8,2,4,0)_34%,rgba(8,2,4,0.28)_72%,rgba(8,2,4,0.82)_100%)]" />
        <div className="absolute inset-x-0 bottom-0 h-[46%] bg-gradient-to-t from-[#080203]/95 via-[#080203]/55 to-transparent" />
        <div className="tex-noise absolute inset-0" />
      </div>

      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[1] lg:hidden">
        <div className="absolute inset-0 bg-[#2a0b0e]" />
        <div className="absolute inset-0 bg-[radial-gradient(80%_50%_at_50%_28%,rgba(207,158,88,0.2),transparent_72%)]" />
        <div className="absolute inset-x-0 bottom-0 h-[58%] bg-gradient-to-t from-[#080203]/95 via-[#080203]/60 to-transparent" />
        <div className="tex-noise absolute inset-0" />
      </div>

      <div className="relative z-10 flex min-h-[100svh] flex-col">
        <h1 id="hero-title" className="sr-only">
          {title}：{CHAPTERS.map((chapter) => chapter.name).join("、")}
        </h1>

        <div className="px-6 pt-[15svh] text-center lg:hidden">
          <p className="font-flow text-[clamp(1.05rem,4.2vw,1.35rem)] italic tracking-[0.06em] text-cream/60">
            This is my
          </p>
          <p className="mt-1 font-flow text-[clamp(4.2rem,16vw,6.4rem)] italic leading-[0.95] text-cream-bright">
            Memory
          </p>
          <p className="mt-1 font-flow text-[clamp(1.5rem,6.4vw,2rem)] italic tracking-[0.04em] text-brass/80">
            of {year}
          </p>
        </div>

        <div className="min-h-[16svh] flex-1 lg:min-h-[34svh]" />

        <ChapterLights />
      </div>
    </main>
  );
}
