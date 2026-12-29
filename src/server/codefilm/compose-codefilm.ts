/**
 * `compose-codefilm.ts` — 代码成片的成片合成：按合同 timeline 顺序拼接「每镜采用的片段」。
 *
 * 复用既有执行者，不新写 ffmpeg 链：命令执行走 `~/server/film/compose-ffmpeg` 的
 * `runFFmpeg`（带超时与 stderr 尾部收集）；地址→磁盘的换算走 `artifactDiskPath`
 * 的唯一映射。本文件只多做两件代码成片独有的事：
 *  1. 从渲染历史里挑片（adopted 指针 > 最近一次 DONE）并排成交付顺序（纯函数在
 *     `~/lib/codefilm/compose-plan`）；
 *  2. 合成后 ffprobe 自检时长 = 各切片时长之和（验收口径），不符就拒绝交付。
 *
 * 时长探针复用 `~/server/film/film-quality` 的 `probeFilm`（stdout pipe 口径唯一出处）；
 * 只从读数里取 `duration` 秒，合成特有的 ±0.35s 容差仍由本文件判。
 */
import "server-only";

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";

import { TRPCError } from "@trpc/server";

import {
  planCodeFilmCompose,
  planComposeTransitions,
  type ReadyShotRender,
} from "~/lib/codefilm/compose-plan";
import { getSettingsSync } from "~/lib/app-settings/app-settings.server";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { codeFilmRepository, codeFilmRenderRepository } from "~/lib/core/repository-codefilm";
import { artifactDiskPath, artifactUrl, filmsRoot, generatedRoot } from "~/lib/media/output-paths";
import { errorText } from "~/lib/error-message";
import { trimFixed } from "~/lib/number-format";
import { killProcessTree } from "~/lib/process/kill-process-tree";
import { runFFmpeg } from "~/server/film/compose-ffmpeg";
import { definedPropsOf } from "~/server/lib/defined-props";
import { probeFilm } from "~/server/film/film-quality";
import type { CodeFilm } from "~/server/db/schema";

/** 合成的最小依赖面（测试注入假 ffmpeg / 假探针 / 临时产物根）。 */
export type ComposeCodeFilmDeps = {
  /** Blender 可执行文件的解析（默认设置项 `blenderPath`）；只在配乐生成时用。 */
  blenderBin?: () => string;
  /** 时长探针（秒）；拿不到返回 null。 */
  probeDuration?: (file: string) => Promise<number | null>;
  /** 产物根（默认 `generated/`）。 */
  root?: () => string;
  /** ffmpeg 执行（默认 `runFFmpeg`；签名与它一致：args / cwd / timeout）。 */
  run?: (
    args: Array<string>,
    cwd?: string,
    timeoutMs?: number,
  ) => Promise<{ code: number; stderr: string }>;
  /** 生成配乐 WAV（默认起 Blender CLI 的 score.py）；code=0 视为成功。 */
  score?: (
    seconds: number,
    preset: "dusk" | "night",
    wavPath: string,
  ) => Promise<{ code: number; stderr: string }>;
};

export type ComposeCodeFilmResult = {
  /** 实测成片时长（ffprobe）。 */
  durationSec: number;
  outputUrl: string;
  /** 磁盘路径（"在文件夹里打开"用）。 */
  path: string;
};

/** 默认 Blender 解析：设置项由 app-settings.server 读盘（与 render-runner 同一口径）。 */
function defaultBlenderBin(): string {
  return (getSettingsSync().blenderPath ?? "").trim();
}

/** 默认配乐生成：起 Blender 无头跑 `score.py` 写 WAV；超时杀整棵进程树。 */
function runBlenderScore(
  blenderBin: () => string,
): (
  seconds: number,
  preset: "dusk" | "night",
  wavPath: string,
) => Promise<{ code: number; stderr: string }> {
  return (seconds, preset, wavPath) =>
    new Promise((resolve) => {
      const bin = blenderBin().trim();
      if (bin === "") {
        resolve({ code: 1, stderr: "没有配置 Blender 路径（设置 → 代码成片），无法生成配乐" });
        return;
      }
      const script = path.join(process.cwd(), "scripts", "renderer", "blender", "score.py");
      const cp = spawn(/* turbopackIgnore: true */ bin, [
        "--background",
        "--factory-startup",
        "--python",
        script,
        "--",
        wavPath,
        String(seconds),
        preset,
      ]);
      let err = "";
      cp.stderr.on("data", (chunk: Buffer) => {
        err += chunk.toString("utf8");
      });
      const timer = setTimeout(() => {
        if (cp.pid !== undefined) {
          void killProcessTree({ detached: false, force: true, pid: cp.pid });
        }
      }, 180_000);
      cp.on("error", (error) => {
        clearTimeout(timer);
        resolve({ code: -2, stderr: `启动 Blender 失败：${error.message}` });
      });
      cp.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? -1, stderr: err });
      });
    });
}

/** 落盘名只允许安全字符（复用与 render-blender 同一形状的收敛）。 */
function safeId(id: string): string {
  return id.replaceAll(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "codefilm";
}

/** 默认时长探针：复用 film-quality 的 probeFilm（拿不到 JSON 时返回 null）。 */
async function defaultProbeDuration(file: string): Promise<number | null> {
  const probe = await probeFilm(file);
  return probe?.duration ?? null;
}

/** concat 清单里一行：`file '<path>'`（路径里的单引号按 ffmpeg 规则转义；Windows 反斜杠转正斜杠）。 */
function concatLine(file: string): string {
  const normalized = file.replaceAll("\\", "/").replaceAll("'", String.raw`'\''`);
  return `file '${normalized}'`;
}

/** 挑片：每镜优先 adopted，其次最近一次 DONE（历史不删，指针只影响合成）。 */
async function pickReadyRenders(
  filmId: string,
  shotIds: Array<string>,
): Promise<Array<ReadyShotRender>> {
  const picked = await Promise.all(
    shotIds.map(async (shotId) => {
      const adopted =
        (await codeFilmRenderRepository.findAdoptedByShot(filmId, shotId)) ??
        (await codeFilmRenderRepository.findLatestDoneByShot(filmId, shotId));
      return adopted !== null && adopted.outputUrl !== null
        ? { outputUrl: adopted.outputUrl, renderId: adopted.id, shotId }
        : null;
    }),
  );
  return picked.filter((item): item is ReadyShotRender => item !== null);
}

type ComposePlan = NonNullable<ReturnType<typeof planCodeFilmCompose>["plan"]>;
type ComposeContract = ReturnType<typeof codeFilmContractSchema.parse>;

function resolveDiskFiles(plan: ComposePlan, root: string): Array<string> {
  const diskFiles: Array<string> = [];
  for (const [i, slice] of plan.slices.entries()) {
    const disk = artifactDiskPath(slice.outputUrl, root);
    if (disk === null) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `片段地址不在产物根内：${String(plan.slices[i]?.outputUrl ?? "")}`,
      });
    }
    diskFiles.push(disk);
  }
  return diskFiles;
}

function composeArgsOf(
  plan: ComposePlan,
  contract: ComposeContract,
  diskFiles: ReadonlyArray<string>,
  listPath: string,
  outputPath: string,
): { args: Array<string>; expectedDurationSec: number } {
  /* 剪辑节奏（L3）：全硬切 ⇒ concat（快、不重编码）；任何转场 ⇒ 一条 filter 图里
   * 「硬切用 concat filter、软切用 xfade」——两者可以混用，且都不落临时片段。 */
  const transitions = planComposeTransitions(
    plan,
    contract.timeline.cuts.map((cut) => ({
      atFrame: cut.atFrame,
      kind: cut.kind,
      ...definedPropsOf({ duration: cut.duration }),
    })),
    contract.meta.fps,
  );
  const soft = transitions.filter((transition) => transition.kind !== "hard");
  if (soft.length === 0) {
    return {
      args: ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", outputPath],
      expectedDurationSec: plan.expectedDurationSec,
    };
  }
  const inputs = diskFiles.flatMap((file) => ["-i", file]);
  const filters: Array<string> = [];
  let last = "0:v";
  for (const [i, transition] of transitions.entries()) {
    const out = i === transitions.length - 1 ? "vout" : `v${i}`;
    if (transition.kind === "hard") {
      filters.push(`[${last}][${i + 1}:v]concat=n=2:v=1:a=0[${out}]`);
    } else {
      const kindMap = {
        dissolve: "fade",
        fade_black: "fadeblack",
        fade_white: "fadewhite",
        wipe: "wipeleft",
      } as const;
      const kind = kindMap[transition.kind];
      filters.push(
        `[${last}][${i + 1}:v]xfade=transition=${kind}:duration=${transition.duration}:offset=${transition.offset}[${out}]`,
      );
    }
    last = out;
  }
  return {
    args: [
      "-y",
      ...inputs,
      "-filter_complex",
      filters.join(";"),
      "-map",
      "[vout]",
      "-c:v",
      "libx264",
      "-preset",
      "slow",
      "-crf",
      "16",
      "-pix_fmt",
      "yuv420p",
      outputPath,
    ],
    expectedDurationSec: plan.expectedDurationSec - soft.reduce((sum, t) => sum + t.duration, 0),
  };
}

async function applyScoreIfNeeded(args: {
  contract: ComposeContract;
  deps: ComposeCodeFilmDeps;
  expectedDurationSec: number;
  outputPath: string;
  workDir: string;
}): Promise<void> {
  /* 配乐（L3 声音）：合同 `render.musicRef` 为 `dusk` / `night` ⇒ 按成片时长生成确定性
   * WAV，再二次 mux（视频流 copy、只加 aac 音轨），时长与画面均不变。 */
  const musicRef = args.contract.render?.musicRef;
  if (musicRef === undefined) {
    return;
  }
  const wavPath = path.join(args.workDir, "score.wav");
  const makeScore = args.deps.score ?? runBlenderScore(args.deps.blenderBin ?? defaultBlenderBin);
  const scored = await makeScore(args.expectedDurationSec, musicRef, wavPath);
  if (scored.code !== 0) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: errorText(new Error(scored.stderr), "配乐生成失败"),
    });
  }
  const muxedPath = path.join(args.workDir, "with_music.mp4");
  const muxed = await (args.deps.run ?? runFFmpeg)(
    [
      "-y",
      "-i",
      args.outputPath,
      "-i",
      wavPath,
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-shortest",
      muxedPath,
    ],
    undefined,
    180_000,
  );
  if (muxed.code !== 0) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: errorText(new Error(muxed.stderr), "配乐混流失败"),
    });
  }
  await fs.copyFile(muxedPath, args.outputPath);
  await fs.rm(muxedPath, { force: true });
}

function assertComposeDuration(
  durationSec: number | null,
  expectedDurationSec: number,
  listPath: string,
  outputPath: string,
): number {
  /* 验收口径：成片时长 = 各切片时长之和（合同 timeline 的帧数 / fps）。
   * 探针拿不到 = 「没量到」，不冒充通过（与 film-quality 同一话术）。 */
  if (durationSec === null) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `成片拼接成功但时长探针没跑起来（没量到，不等于通过）：${outputPath}`,
    });
  }
  if (Math.abs(durationSec - expectedDurationSec) > 0.35) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message:
        `成片时长不符：实测 ${trimFixed(durationSec, 3) ?? "?"}s，期望 ` +
        `${trimFixed(expectedDurationSec, 3) ?? "?"}s（各切片之和 − 转场；清单 ${listPath}）`,
    });
  }
  return durationSec;
}

/** 合成一部代码成片：挑片 → 写 concat 清单 → ffmpeg 拼接 → ffprobe 自检 → 回写成片地址。 */
export async function composeCodeFilm(
  film: CodeFilm,
  deps: ComposeCodeFilmDeps = {},
): Promise<ComposeCodeFilmResult> {
  const contract = codeFilmContractSchema.parse(film.contract);
  const shotIds = contract.shots.map((shot) => shot.id);
  const ready = await pickReadyRenders(film.id, shotIds);
  const { issues, plan } = planCodeFilmCompose(contract, ready);
  if (plan === null) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `还不能合成：${issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")}`,
    });
  }

  const root = deps.root?.() ?? generatedRoot();
  const diskFiles = resolveDiskFiles(plan, root);

  const workDir = path.join(root, "renders", `compose_${safeId(film.id)}`);
  await fs.mkdir(workDir, { recursive: true });
  const listPath = path.join(workDir, "concat.txt");
  await fs.writeFile(listPath, `${diskFiles.map((file) => concatLine(file)).join("\n")}\n`, "utf8");

  const filmsDir = filmsRoot(root);
  await fs.mkdir(filmsDir, { recursive: true });
  const outputPath = path.join(filmsDir, `codefilm_${safeId(film.id)}.mp4`);

  const { args, expectedDurationSec } = composeArgsOf(
    plan,
    contract,
    diskFiles,
    listPath,
    outputPath,
  );
  const encoded = await (deps.run ?? runFFmpeg)(args, undefined, 300_000);
  if (encoded.code !== 0) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: errorText(
        new Error(encoded.stderr),
        `成片拼接失败（${diskFiles.length} 个片段，清单 ${listPath}）`,
      ),
    });
  }

  await applyScoreIfNeeded({ contract, deps, expectedDurationSec, outputPath, workDir });

  const durationSec = assertComposeDuration(
    await (deps.probeDuration ?? defaultProbeDuration)(outputPath),
    expectedDurationSec,
    listPath,
    outputPath,
  );

  const outputUrl = artifactUrl(["films", path.basename(outputPath)]);
  await codeFilmRepository.setFinalVideo(film.id, outputUrl);
  return { durationSec, outputUrl, path: outputPath };
}
