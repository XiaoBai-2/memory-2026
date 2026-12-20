import type { PhotoCategory } from "./photos";

export type ChapterId =
  | "songs"
  | "questions"
  | "group"
  | "stills"
  | "food"
  | "creations"
  | "films"
  | "archive";

export interface Chapter {
  id: ChapterId;
  name: string;
  en: string;
  path: string;
  left: string;
  top: string;
  aria: string;
  /** 四个照片章节各自唯一对应一类照片，彼此不混。 */
  category?: PhotoCategory;
}

/**
 * 年度册唯一的章节顺序，首页、路由、逐页转场都从这里取。
 *
 * 原声 → 独白 → 群像 → 剧照 → 滋味 → 创作 → 放映 → 拾光
 */
export const CHAPTERS: readonly Chapter[] = [
  {
    id: "songs",
    name: "年度原声",
    en: "THE SOUNDTRACK",
    path: "/music",
    left: "7%",
    top: "66%",
    aria: "十二问和十二首歌",
  },
  {
    id: "questions",
    name: "年度独白",
    en: "SOLILOQUIES",
    path: "/questions",
    left: "14%",
    top: "79%",
    aria: "十二个问题与十二封回信",
  },
  {
    id: "group",
    name: "年度群像",
    en: "ENSEMBLE",
    path: "/gallery/group",
    category: "group",
    left: "26.56%",
    top: "90%",
    aria: "这一年的合照",
  },
  {
    id: "stills",
    name: "年度剧照",
    en: "STILLS",
    path: "/gallery/people",
    category: "people",
    left: "42.19%",
    top: "90%",
    aria: "这一年一个人的照片",
  },
  {
    id: "food",
    name: "年度滋味",
    en: "TASTE & DAYS",
    path: "/gallery/food",
    category: "food",
    left: "57.81%",
    top: "90%",
    aria: "这一年吃过的饭",
  },
  {
    id: "creations",
    name: "年度创作",
    en: "CREATIONS",
    path: "/gallery/work",
    category: "work",
    left: "73.44%",
    top: "90%",
    aria: "插画、表情包、网页与 AI 作品",
  },
  {
    id: "films",
    name: "年度放映",
    en: "SCREENING",
    path: "/videos",
    left: "86%",
    top: "79%",
    aria: "十二段会动的日子",
  },
  {
    id: "archive",
    name: "年度拾光",
    en: "PHOTO ARCHIVE",
    path: "/gallery",
    left: "93%",
    top: "66%",
    aria: "这一年留下的全部照片",
  },
];

export function chapterAt(index: number): Chapter | undefined {
  return CHAPTERS[index];
}

export function nextChapter(id: ChapterId): Chapter | undefined {
  const index = CHAPTERS.findIndex((chapter) => chapter.id === id);
  return index >= 0 ? CHAPTERS[index + 1] : undefined;
}

export function chapterByPhotoCategory(
  category: PhotoCategory | null | undefined,
): Chapter | undefined {
  if (!category) return undefined;
  return CHAPTERS.find((chapter) => chapter.category === category);
}
