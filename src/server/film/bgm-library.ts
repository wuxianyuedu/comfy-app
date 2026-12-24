/** BGM 曲库读取：内置程序化预设 + `films/bgm` 下的上传文件（名字 / 时长 / 标签 / 循环点）。 */
import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { filmBgmRoot } from "~/lib/media/output-paths";
import { isSafeBgmName } from "~/lib/film/bgm-name";
import { PRESET_TRACKS, uploadedTrackInfo, type BgmTrackInfo } from "~/lib/film/bgm-library";
import { extOfPath } from "~/lib/media/mime-ext";

import { probeFilm } from "./film-quality";

const AUDIO_EXTENSIONS = new Set(["aac", "flac", "m4a", "mp3", "ogg", "opus", "wav", "webm"]);

export type DurationProbe = (file: string) => Promise<{ duration: number | null } | null>;

function isAudioName(name: string): boolean {
  if (/^preset-(?:dusk|night)\.wav$/i.test(name)) {
    return false;
  }
  return isSafeBgmName(name) && AUDIO_EXTENSIONS.has(extOfPath(name));
}

/** 列出曲库：预设在前，上传曲目按文件名排序；时长读不到落 null（不臆造）。 */
export async function listBgmLibrary(
  root: string = filmBgmRoot(),
  probe: DurationProbe = probeFilm,
): Promise<Array<BgmTrackInfo>> {
  let names: Array<string> = [];
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    const found: Array<string> = [];
    for (const entry of entries) {
      if (entry.isFile() && isAudioName(entry.name)) {
        found.push(entry.name);
      }
    }
    names = found.sort();
  } catch {
    /* catch-ignore: BGM 目录不存在等于还没有上传曲目，只返回内置预设 */
  }
  const uploaded = await Promise.all(
    names.map(async (name) => {
      const probed = await probe(path.join(root, name)).catch(() => null);
      return uploadedTrackInfo(name, { durationSec: probed?.duration ?? null });
    }),
  );
  return [...PRESET_TRACKS, ...uploaded];
}
