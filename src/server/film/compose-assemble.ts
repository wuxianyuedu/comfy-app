/* sequential-await: 转场合并依赖上一对合并产物、分组拼装须按镜序串行 */
/**
 * 成片拼装阶段（IO）：全硬切走 concat demuxer 快路径；有转场时把相邻镜对
 * 两两合并（叠化 xfade / 黑场 fade）再 concat，避免整片走单条巨型 filter graph。
 */
import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { INLINE_SNIPPET_MAX, clampText } from "~/lib/text-clamp";
import type { FilmEncodeProfileId } from "~/lib/film/film-output";
import type { Transition } from "~/lib/workshop/types";
import { runFFmpeg } from "./compose-ffmpeg";
import {
  buildConcatArgs,
  buildTransitionMergeArgs,
  mergeTransitionDuration,
} from "./compose-transitions";
import { probeFilm } from "./film-quality";

/** 按生效转场把镜头切成若干连续组：组内相邻镜有 dissolve / fade，组间是 cut。 */
export function groupShotIndexes(transitions: ReadonlyArray<Transition>): Array<Array<number>> {
  const groups: Array<Array<number>> = [];
  let current: Array<number> = [0];
  for (let index = 0; index < transitions.length; index += 1) {
    if (transitions[index] === "cut") {
      groups.push(current);
      current = [index + 1];
    } else {
      current.push(index + 1);
    }
  }
  groups.push(current);
  return groups;
}

async function allSegmentsHaveAudio(segPaths: ReadonlyArray<string>): Promise<boolean> {
  const probes = await Promise.all(segPaths.map((file) => probeFilm(file)));
  return probes.length > 0 && probes.every((probe) => probe?.hasAudio === true);
}

type MergeGroupArgs = {
  durations: ReadonlyArray<number>;
  encodeProfile?: FilmEncodeProfileId | undefined;
  indexes: ReadonlyArray<number>;
  segPaths: ReadonlyArray<string>;
  tmpDir: string;
  transitions: ReadonlyArray<Transition>;
  withAudio: boolean;
};

async function mergeGroup(args: MergeGroupArgs): Promise<{ duration: number; file: string }> {
  const { indexes, segPaths, durations, encodeProfile, transitions, withAudio, tmpDir } = args;
  const firstIndex = indexes[0] ?? 0;
  let currentFile = segPaths[firstIndex] ?? "";
  let currentDuration = durations[firstIndex] ?? 0;
  for (let step = 1; step < indexes.length; step += 1) {
    const nextIndex = indexes[step] ?? firstIndex + step;
    const transition = transitions[nextIndex - 1] ?? "cut";
    if (transition === "cut") {
      continue;
    }
    const out = path.join(tmpDir, `merge_${firstIndex}_${step}.mp4`);
    const res = await runFFmpeg(
      buildTransitionMergeArgs({
        encodeProfile,
        first: currentFile,
        firstDuration: currentDuration,
        out,
        second: segPaths[nextIndex] ?? "",
        secondDuration: durations[nextIndex] ?? 0,
        transition,
        withAudio,
      }),
      tmpDir,
      300_000,
    );
    if (res.code !== 0) {
      throw new Error(
        `转场合并失败（第 ${nextIndex + 1} 镜前，${transition}）：${clampText(res.stderr, { maxLength: INLINE_SNIPPET_MAX, marker: "" })}`,
      );
    }
    currentFile = out;
    currentDuration = mergeTransitionDuration(
      currentDuration,
      durations[nextIndex] ?? 0,
      transition,
    );
  }
  return { duration: currentDuration, file: currentFile };
}

function concatList(files: ReadonlyArray<string>): string {
  return files.map((file) => `file '${path.basename(file)}'`).join("\n");
}

async function runConcat(args: {
  encodeProfile?: FilmEncodeProfileId | undefined;
  listPath: string;
  out: string;
  tmpDir: string;
  transitions: boolean;
  withAudio: boolean;
}): Promise<void> {
  const { encodeProfile, listPath, out, transitions, withAudio, tmpDir } = args;
  const res = await runFFmpeg(
    buildConcatArgs({ encodeProfile, listPath, out, transitions, withAudio }),
    tmpDir,
  );
  if (res.code !== 0) {
    throw new Error(
      `拼接失败：${clampText(res.stderr, { maxLength: INLINE_SNIPPET_MAX, marker: "" })}`,
    );
  }
}

/** 拼装全部已归一化镜头，返回成片拼接阶段的输出路径。 */
export async function assembleFilmClips(args: {
  durations: ReadonlyArray<number>;
  encodeProfile?: FilmEncodeProfileId | undefined;
  segPaths: ReadonlyArray<string>;
  tmpDir: string;
  transitions: ReadonlyArray<Transition>;
}): Promise<string> {
  const { encodeProfile, segPaths, durations, transitions, tmpDir } = args;
  const listPath = path.join(tmpDir, "segs.txt");
  const concatPath = path.join(tmpDir, "concat.mp4");
  const groups = groupShotIndexes(transitions);
  const hasTransitions = groups.length !== segPaths.length;
  if (!hasTransitions) {
    await fs.writeFile(listPath, concatList(segPaths), "utf8");
    await runConcat({
      encodeProfile,
      listPath,
      out: concatPath,
      transitions: false,
      withAudio: true,
      tmpDir,
    });
    return concatPath;
  }
  const withAudio = await allSegmentsHaveAudio(segPaths);
  const groupFiles: Array<string> = [];
  for (const indexes of groups) {
    const merged = await mergeGroup({
      encodeProfile,
      indexes,
      segPaths,
      durations,
      transitions,
      withAudio,
      tmpDir,
    });
    groupFiles.push(merged.file);
  }
  await fs.writeFile(listPath, concatList(groupFiles), "utf8");
  await runConcat({
    encodeProfile,
    listPath,
    out: concatPath,
    transitions: true,
    withAudio,
    tmpDir,
  });
  return concatPath;
}
