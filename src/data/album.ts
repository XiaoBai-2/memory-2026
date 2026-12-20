import albumJson from "./album.json";
import questionsJson from "./questions.json";
import easterEggJson from "./questions.easter-egg.json";
import { asset } from "@/lib/asset";

export type PhotoAspect = "landscape" | "portrait" | "square";

export interface Photo {
  id: string;
  src: string;
  alt: string;
  caption: string;
  date: string;
  location: string;
  aspect: PhotoAspect;
}

/** questions.json 里的一条原始问题。 */
interface QuestionSource {
  id: string;
  question: string;
  song: string;
  lyric: string;
  content: string;
  /** 编辑台保存时写入的时间戳：比浏览器本地副本新时，网页以这里为准 */
  updatedAt?: string;
}

/** 一问的完整内容：问题、配乐、回信、照片和影像。 */
export interface Question {
  id: number;
  number: number;
  question: string;
  /** 原始写法：《逃亡》 - 蒋敦豪 */
  song: string;
  songTitle: string;
  songArtist: string;
  /** 从歌词里挑的一句，放在音乐页的唱片下面 */
  lyric: string;
  /** public/audio 下的实际文件名（歌与问的对应关系变过，文件名不再等于问号） */
  audio: string;
  /** 长正文，详情页里按信纸排版 */
  content: string;
  /** questions.json 里最后一次编辑的时间（编辑台写入） */
  updatedAt?: string;
  photos: Photo[];
  /** 可选：这一问电视里要放的影像；缺省读 /videos/01.mp4 */
  film?: string;
}

export interface AlbumMeta {
  year: number;
  title: string;
  titleEn: string;
  subtitle: string;
  issue: string;
  edition: string;
  coverPhotoId: string;
  coverCaption: string;
  colophon: string;
  yearLabel: string;
}

export interface Album {
  meta: AlbumMeta;
  questions: Question[];
  /** 影集五类（people/scenery/food/group/work）的照片池：手机上传的照片先落在这里，不归入某一问。 */
  categories?: Record<string, Photo[]>;
}

/** album.json 里跟照片一起、属于「版式」的那部分。文字一律来自 questions.json。 */
interface AlbumEntry {
  id: number;
  number: number;
  photos: Photo[];
  film?: string;
}

export const rawQuestions = questionsJson as QuestionSource[];

/**
 * 模板自带的十二封回信（彩蛋）。编辑台的填写页只读 questions.json 的 content，
 * 不会显示这里的内容；一旦某一问的 content 被填写，就以填写内容为准、直接覆盖彩蛋。
 */
const easterEggAnswers = easterEggJson as Record<string, string>;

/**
 * 音频与视频都按「第几问」起名，换素材时替换同名文件即可：
 *   public/audio/01.mp3 … 12.mp3
 *   public/videos/01.mp4 … 12.mp4（也可以在 album.json 里用 film 字段单独指定某一问）
 */
const audioFor = (n: number) => `${String(n).padStart(2, "0")}.mp3`;

/** 把《逃亡》 - 蒋敦豪 拆成曲名和歌手，音乐页的卡片直接用。 */
export function parseSong(song: string): { title: string; artist: string } {
  const matched = song.match(/^《(.+?)》\s*[-－—–]\s*(.+)$/);
  if (matched) {
    return { title: matched[1].trim(), artist: matched[2].trim() };
  }
  return { title: song.replace(/[《》]/g, "").trim(), artist: "" };
}

const byNumber = new Map(rawQuestions.map((question) => [Number(question.id), question]));

export const questions: Question[] = (albumJson as unknown as { entries: AlbumEntry[] }).entries.map(
  (entry) => {
    const source = byNumber.get(entry.number);
    if (!source) {
      throw new Error(`questions.json 缺少第 ${entry.number} 问`);
    }

    const { title, artist } = parseSong(source.song);

    return {
      id: entry.id,
      number: entry.number,
      question: source.question,
      song: source.song,
      songTitle: title,
      songArtist: artist,
      lyric: source.lyric,
      audio: audioFor(entry.number),
      content: source.content.trim() ? source.content : easterEggAnswers[String(source.id)] ?? "",
      updatedAt: source.updatedAt,
      photos: entry.photos.map((photo) => ({ ...photo, src: asset(photo.src) })),
      film: entry.film ? asset(entry.film) : undefined,
    };
  },
);

export const album: Album = {
  meta: (albumJson as unknown as { meta: AlbumMeta }).meta,
  questions,
};

export const pad2 = (n: number) => String(n).padStart(2, "0");

export const questionPath = (n: number) => `/question/${n}`;

export function getQuestion(n: number): Question | undefined {
  return questions.find((question) => question.number === n);
}

/** 这一问的影像：album.json 里写了 film 就用它，否则回到 /videos/01.mp4 这样的默认约定。 */
export function questionFilmSrc(n: number): string {
  return getQuestion(n)?.film ?? asset(`/videos/${String(n).padStart(2, "0")}.mp4`);
}

export function getPhotoById(id: string): Photo | undefined {
  for (const question of questions) {
    const photo = question.photos.find((p) => p.id === id);
    if (photo) return photo;
  }
  return undefined;
}

export function getAdjacentQuestions(n: number) {
  return {
    prev: questions.find((question) => question.number === n - 1) ?? null,
    next: questions.find((question) => question.number === n + 1) ?? null,
  };
}

const CN_NUMERALS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];

/** 「第X问」。 */
export function chapterLabel(n: number): string {
  return `第${CN_NUMERALS[n - 1] ?? n}问`;
}

export function formatDotDate(iso: string): string {
  return iso.replaceAll("-", ".");
}

export function formatLongDate(iso: string): string {
  const [year, m, day] = iso.split("-");
  return `${year} 年 ${Number(m)} 月 ${Number(day)} 日`;
}

export const coverPhoto = getPhotoById(album.meta.coverPhotoId);
