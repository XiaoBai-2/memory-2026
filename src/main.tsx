import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

// 主样式表在 index.html 里是 media="print" 异步取的，等它到位再挂载，
// 免得先闪一屏没样式的骨架（首屏那层模糊封面会一直顶着）
const ready =
  (window as Window & { __cssReady?: Promise<void> }).__cssReady ?? Promise.resolve();

ready.then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  // 字体样式表单独成块（见 src/fonts.css），等首屏 DOM 开始渲染后再取，
  // 不再和主样式一起挡住 React 挂载。字体就位后浏览器按 unicode-range 自动替换。
  void import("./fonts.css").catch((error) => {
    // 取不到字体表时正文继续用回退字体，不能因此让页面报错或卡住
    console.warn("字体样式表加载失败，已使用回退字体", error);
  });
});
