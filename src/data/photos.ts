import photosJson from "./photos.json";
import type { PhotoAspect } from "./album";
import { asset } from "@/lib/asset";

/** 影集只分五种，一张照片只进一格。 */
export type PhotoCategory = "people" | "scenery" | "food" | "group" | "work";

export interface GalleryPhoto {
  id: string;
  src: string;
  thumb: string;
  /** 长河页整张显示用的 1100px 清晰版；老数据没有时回落到 thumb。 */
  big?: string;
  alt: string;
  caption: string;
  date: string;
  location: string;
  aspect: PhotoAspect;
  /** 源图像素尺寸；老数据可能没有（0 / undefined），排版时回落到 aspect。 */
  width?: number;
  height?: number;
  /** 这一张属于哪一问；归到五类里的照片留空。 */
  entry: number | null;
  category: PhotoCategory | null;
  featured: boolean;
}

interface PhotoBook {
  version: number;
  updatedAt: string;
  /** 第 N 问的封面照，值是照片 id；没有就回落到这一问的第一张。 */
  covers: Record<string, string>;
  photos: GalleryPhoto[];
}

export const CATEGORIES = [
  { id: "group", label: "合照", en: "TOGETHER", hint: "两个人及以上" },
  { id: "people", label: "我的", en: "PORTRAITS", hint: "一个人的照片" },
  { id: "scenery", label: "风景", en: "SCENERY", hint: "风景、街道、房间" },
  { id: "food", label: "美食", en: "FOOD", hint: "饭、菜、咖啡" },
  { id: "work", label: "作品", en: "WORKS", hint: "设计、绘画、PPT、摄影" },
] as const satisfies ReadonlyArray<{
  id: PhotoCategory;
  label: string;
  en: string;
  hint: string;
}>;

export type CategoryFilter = "all" | PhotoCategory;

export const CATEGORY_BY_ID = new Map(CATEGORIES.map((category) => [category.id, category]));

export const CATEGORY_LABEL: Record<PhotoCategory, string> = {
  people: "我的",
  scenery: "风景",
  food: "美食",
  group: "合照",
  work: "作品",
};

const book = photosJson as unknown as PhotoBook;

/** 相册里的顺序就是影集的顺序：先按问，再按每问里用户排好的次序。 */
export const galleryPhotos: GalleryPhoto[] = book.photos.map((photo) => ({
  ...photo,
  src: asset(photo.src),
  thumb: asset(photo.thumb),
  big: photo.big ? asset(photo.big) : undefined,
}));

/**
 * 「全部」影集和 3D 隧道的顺序：五类各自按日期排好，再一轮一轮地混着取。
 *
 * 数据本身是一类一堆的（合照 / 人 / 景 / 吃的 / 作品），直接铺开会先看到
 * 一整屏自拍、再一整屏饭。混排以后每一屏都有人、有景、有吃的，同时每类
 * 内部仍然顺着时间往前走；没日期的排在各类末尾。
 */
export const allPhotosInFlow: GalleryPhoto[] = (() => {
  const lanes = CATEGORIES.map((category) =>
    galleryPhotos
      .filter((photo) => photo.category === category.id)
      .sort((a, b) => {
        const left = a.date || "9999-99-99";
        const right = b.date || "9999-99-99";
        return left === right ? a.id.localeCompare(b.id) : left.localeCompare(right);
      }),
  );
  const flow: GalleryPhoto[] = [];
  const longest = Math.max(0, ...lanes.map((lane) => lane.length));
  for (let index = 0; index < longest; index += 1) {
    for (const lane of lanes) {
      const photo = lane[index];
      if (photo) flow.push(photo);
    }
  }
  return flow;
})();

export const totalPhotos = galleryPhotos.length;

export const entryPhotoCount: Record<number, number> = galleryPhotos.reduce<Record<number, number>>(
  (counts, photo) => {
    if (photo.entry == null) return counts;
    counts[photo.entry] = (counts[photo.entry] ?? 0) + 1;
    return counts;
  },
  {},
);

export const categoryCounts: Record<CategoryFilter, number> = {
  all: totalPhotos,
  people: 0,
  scenery: 0,
  food: 0,
  group: 0,
  work: 0,
};

for (const photo of galleryPhotos) {
  if (photo.category) categoryCounts[photo.category] += 1;
}

export const unclassifiedCount = galleryPhotos.filter((photo) => !photo.category).length;

export function isCategory(value: string | null | undefined): value is PhotoCategory {
  return Boolean(value) && CATEGORY_BY_ID.has(value as PhotoCategory);
}

export function photosFor(category: CategoryFilter): GalleryPhoto[] {
  if (category === "all") return galleryPhotos;
  return galleryPhotos.filter((photo) => photo.category === category);
}

export function photosInEntry(entry: number): GalleryPhoto[] {
  return galleryPhotos.filter((photo) => photo.entry === entry);
}

/**
 * 详情页只留一张「本问封面」：先在整理台里指定，没有就取这一问的第一张。
 * 这一问还没有照片时返回 null，不拿别的图硬凑。
 */
export function coverPhotoForEntry(entry: number): GalleryPhoto | null {
  const photoById = galleryPhotos.find((photo) => photo.id === book.covers[String(entry)]);
  if (photoById && photoById.entry === entry) return photoById;
  return photosInEntry(entry)[0] ?? null;
}

export const bookUpdatedAt = book.updatedAt;

export const pad3 = (n: number) => String(n).padStart(3, "0");
