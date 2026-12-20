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
});
