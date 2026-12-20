/**
 * 站点可能部署在域名根目录，也可能部署在 GitHub Pages 的项目子路径
 * （例如 https://name.github.io/memory-2026/）。数据文件里仍保存
 * "/photos/..." 这样的根相对路径，渲染前统一在这里补上 Vite 的 base。
 */
const normalized = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

export const appBase = normalized;
export const appBasename = normalized === "/" ? "/" : normalized.slice(0, -1);

export function asset(path: string): string {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return path;
  return `${appBase}${path.slice(1)}`;
}
