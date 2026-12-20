import { useEffect } from "react";
import PhotoTunnel from "@/components/PhotoTunnel";
import { album } from "@/data/album";
import { allPhotosInFlow } from "@/data/photos";

/**
 * 年度拾光 · 光影隧道（/gallery，旧地址 /tunnel/1 兼容）
 *
 * 全部照片按日期排成一线，一张不落地排进 3D 隧道；照片只作展示，单击不放大。
 */
export default function TunnelPage() {
  const photos = allPhotosInFlow;

  useEffect(() => {
    document.title = `年度拾光 · ${album.meta.title}`;
    const previous = document.body.style.backgroundColor;
    document.body.style.backgroundColor = "#120507";
    return () => {
      document.body.style.backgroundColor = previous;
    };
  }, []);

  return (
    <PhotoTunnel photos={photos} />
  );
}
