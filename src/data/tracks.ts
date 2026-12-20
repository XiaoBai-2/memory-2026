import { questions } from "./album";
import { asset } from "@/lib/asset";

/**
 * 十二问各配一首歌。
 *
 * 音频文件放在 `public/audio/01.mp3` … `12.mp3`；换歌只要替换同名文件，
 * 曲名 / 歌手 / 网易云 id 跟着 questions.json 里那一问的 `song` 走。
 */
export interface Track {
  /** 对应的那一问（1–12），也是唱片编号 */
  number: number;
  /** A 面 / B 面：1–6 为 A 面，7–12 为 B 面 */
  side: "A" | "B";
  /** 该面里的序号（A1–A6、B1–B6） */
  slot: number;
  title: string;
  /** 歌手 / 演奏者，对应封面流里歌名下面那一行 */
  artist: string;
  /** 这一问的问题，摆在唱片下方当注脚 */
  question: string;
  /** 从歌词里挑的一句，摆在歌手下面 */
  lyric: string;
  /** 音频地址（public 下） */
  src: string;
  /**
   * 封面图：默认找 `public/covers/NN.jpg`（NN = 问序，两位）。
   * 没有这一张时退回这一问的第一张照片（`coverFallback`）。
   */
  cover: string;
  /** 兜底封面：这一问拍的第一张照片 */
  coverFallback: string;
  /** 网易云歌曲 id；查不到就换成网易云搜索，不瞎猜一个 id */
  neteaseId?: string;
}

/**
 * 网易云只有「搜一下」这条路：模板里不带具体歌曲 id，
 * 换歌以后链接会自动变成搜索结果，不会指到别人的歌上。
 * 想精确指向某一首，就在 questions.json 那一问外面维护一张「曲名|歌手 → id」的表。
 */
const NETEASE_IDS: Record<string, string> = {};

export const neteaseSongUrl = (track: Track) => {
  const id = NETEASE_IDS[`${track.title}|${track.artist}`] ?? track.neteaseId;
  return id
    ? `https://music.163.com/song?id=${id}`
    : neteaseSearchUrl(track);
};

export const neteaseSearchUrl = (track: Track) =>
  `https://music.163.com/#/search/m/?s=${encodeURIComponent(
    `${track.title} ${track.artist}`.trim(),
  )}&type=1`;

export const tracks: Track[] = questions.map((question) => ({
  number: question.number,
  side: question.number <= 6 ? "A" : "B",
  slot: question.number <= 6 ? question.number : question.number - 6,
  title: question.songTitle,
  artist: question.songArtist,
  question: question.question,
  lyric: question.lyric,
  // 文件名可能带中文（小美满 / 蜕变），要做 URL 编码再交给 audio 元素
  src: asset(`/audio/${encodeURIComponent(question.audio)}`),
  // 专辑封面：public/covers/01.jpg … 12.jpg；缺了就用这一问的第一张照片
  cover: asset(`/covers/${String(question.number).padStart(2, "0")}.jpg`),
  coverFallback: question.photos[0]?.src ?? "",
  neteaseId: NETEASE_IDS[`${question.songTitle}|${question.songArtist}`],
}));

export function getTrack(number: number): Track {
  return tracks.find((track) => track.number === number) ?? tracks[0];
}

export const sideLabel = (track: Track) => `${track.side}${track.slot}`;
