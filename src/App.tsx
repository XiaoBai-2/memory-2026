import { lazy, Suspense, useEffect, useState } from "react";
import { MotionConfig } from "framer-motion";
import { BrowserRouter, HashRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { TurntableProvider } from "@/audio/turntable";
import HomePage from "@/pages/HomePage";
import ProximityGate from "@/components/ProximityGate";
import VinylSwitcher from "@/components/VinylSwitcher";
import { appBasename } from "@/lib/asset";

/* 首屏只留首页，其余页面点进去再下 */
const QuestionPage = lazy(() => import("@/pages/QuestionPage"));
const QuestionsPage = lazy(() => import("@/pages/QuestionsPage"));
const TunnelPage = lazy(() => import("@/pages/TunnelPage"));
const MusicPage = lazy(() => import("@/pages/MusicPage"));
const CategoryReelPage = lazy(() => import("@/pages/CategoryReelPage"));
const VideoPage = lazy(() => import("@/pages/VideoPage"));

const PageFallback = () => <div className="min-h-[100svh] bg-[#2a0b0e]" />;

/**
 * 这套画面只做横屏，没有竖版。
 * 竖屏时整屏盖一层提示，手机必须把手机横过来才能看，不给跳过的入口。
 */
function LandscapeGate() {
  const [portrait, setPortrait] = useState(false);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    // 页面按 1440 宽排版，手机浏览器会把整页缩放着看，
    // 竖屏时不管什么设备都盖上提示，横过来就按桌面版整体缩放。
    const sync = () => {
      const scale = window.visualViewport?.scale ?? 1;
      const vertical = window.innerHeight > window.innerWidth;
      setPortrait(vertical);
      setZoom(scale > 0 && scale < 1 ? scale : 1);
    };
    sync();
    window.visualViewport?.addEventListener("resize", sync);
    window.addEventListener("resize", sync);
    return () => {
      window.visualViewport?.removeEventListener("resize", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);

  if (!portrait) return null;

  return (
    <div className="fixed inset-0 z-[999] bg-[#2a0b0e]">
      {/*
        页面被浏览器按 1440 宽整体缩小了，这层提示得反着放大回来，
        不然在手机上只剩几个像素高的字。
      */}
      <div
        className="absolute inset-0 flex flex-col items-center justify-center gap-6 px-10 text-center"
        style={{ transform: `scale(${1 / zoom})` }}
      >
        <div className="relative h-16 w-28 rounded-lg border border-[#c9a87a]/60">
          <div className="absolute inset-y-2 left-1/2 w-px -translate-x-1/2 bg-[#c9a87a]/25" />
        </div>
        <p className="font-serif text-2xl tracking-[0.35em] text-[#e8dcc6]">请横屏观看</p>
        <p className="max-w-xs text-sm leading-7 text-[#8a7a66]">
          这台年度册只有横屏，竖着拿会少掉大半画面。请把手机横过来，或者用电脑打开。
        </p>
      </div>
    </div>
  );
}

function ScrollToTop() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (hash) {
      const timer = window.setTimeout(() => {
        const target = document.querySelector(hash);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }, 60);
      return () => window.clearTimeout(timer);
    }
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [pathname, hash]);

  return null;
}

/**
 * 除了首页和年度音乐页，其他内页只在右下角放迷你唱片切歌。
 * 独白页自己控制唱片的出现时机（打完字后才显示、编辑时隐藏），这里不重复渲染。
 * 年度拾光页（/gallery，含旧地址 /tunnel/1）只留照片和返回键，不放任何音乐控件或装饰。
 */
function GlobalMusicSwitcher() {
  const { pathname } = useLocation();
  if (
    pathname === "/" ||
    pathname.startsWith("/music") ||
    pathname === "/questions" ||
    pathname === "/gallery" ||
    pathname === "/gallery/" ||
    pathname.startsWith("/tunnel")
  ) {
    return null;
  }
  return <VinylSwitcher />;
}

function AnimatedRoutes() {
  const location = useLocation();

  return (
    <Suspense fallback={<PageFallback />}>
      <Routes location={location}>
          <Route path="/" element={<HomePage />} />
          {/* 01 年度原声 → 02 年度独白 */}
          <Route path="/music" element={<MusicPage />} />
          <Route path="/music/:number" element={<MusicPage />} />
          <Route path="/questions" element={<QuestionsPage />} />
          {/* 03–06 四个照片章节入口：从所选那一类起头沿同一条长河向下读，最后一张之后回封面 */}
          <Route path="/gallery/:category" element={<CategoryReelPage />} />
          {/* 07 年度放映 */}
          <Route path="/videos" element={<VideoPage />} />
          {/* 08 年度拾光：全部照片的 3D 隧道，走完后单击回封面 */}
          <Route path="/gallery" element={<TunnelPage />} />
          {/* 每一问都进同一套详情页：打字机上写问题，长信里写回答 */}
          <Route path="/question/:number" element={<QuestionPage />} />
          {/* 3D 照片隧道的老地址：/gallery 现在就是它，这里保留兼容 */}
          <Route path="/tunnel/1" element={<TunnelPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  // 离线版导出后可能放在任意子路径。hash 路由让页面地址始终停留在静态文件
  // 所在目录，刷新、前进后退都不需要服务器配置重写规则。
  const useHashRouter = import.meta.env.VITE_HASH_ROUTER === "1";
  const Router = useHashRouter ? HashRouter : BrowserRouter;
  // 首页挂载后闲时把其余页面提前取好，点进去不再等分块加载出现空白
  useEffect(() => {
    const load = () => {
      void Promise.all([
        import("@/pages/QuestionPage"),
        import("@/pages/QuestionsPage"),
        import("@/pages/TunnelPage"),
        import("@/pages/MusicPage"),
        import("@/pages/CategoryReelPage"),
        import("@/pages/VideoPage"),
      ]);
    };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback;
    if (idle) {
      const id = idle(load, { timeout: 2500 });
      const cancel = (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
      return () => cancel?.(id);
    }
    const id = window.setTimeout(load, 900);
    return () => window.clearTimeout(id);
  }, []);

  // index.html 里那层 1KB 缩略图只在挂载前顶着，挂载完淡出摘掉
  useEffect(() => {
    const boot = document.getElementById("boot-bg");
    if (!boot) return;
    const timer = window.setTimeout(() => {
      boot.style.transition = "opacity 400ms ease-out";
      boot.style.opacity = "0";
      window.setTimeout(() => boot.remove(), 450);
    }, 120);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <TurntableProvider>
        <Router basename={useHashRouter ? undefined : appBasename}>
          <LandscapeGate />
          <ProximityGate />
          <ScrollToTop />
          <AnimatedRoutes />
          <GlobalMusicSwitcher />
        </Router>
      </TurntableProvider>
    </MotionConfig>
  );
}
