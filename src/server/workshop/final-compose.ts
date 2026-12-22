/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// ── 成片合成（MCP 本地）──────────────────────────────────────────
// 复用界面 FinalComposer 的「合成清单」语义：把分镜按序拼成时间线，写出 JSON
// 清单（data/workshop-compositions/<sessionId>.json）。当 ffmpeg 可用且片段为
// 本地文件时，可额外调用 ffmpeg 把片段（视频）或静帧（图片按 duration 占位）
// 合成为最终 mp4。不依赖 server-only，纯 Node 可跑。
import { errorText } from "~/lib/error-message";
import { fixed } from "~/lib/number-format";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { DEFAULT_SIZE_SPEC, sizeSpecToWxH, type SizeSpec } from "~/lib/media/size-presets";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import type { Shot } from "~/lib/workshop/types";
import { workshopDataPath } from "./data-root";

const COMPOSE_DIR = workshopDataPath("workshop-compositions");
const execFileP = promisify(execFile);

/** 成片画幅：视频场景的 16:9 1k（= 1280×720）。
 *
 *  尺寸只在 `lib/size-presets` 里定义，这里不写像素字面量 —— 用户在「尺寸表配置」
 *  里改过视频场景的 16:9 1k，合成出来的片子跟着改（ISSUE #3972：换算时现读
 *  生效表，不再用编译进包的默认快照 —— 那样这句话只是 nominally 成立）。 */
const COMPOSE_SIZE: SizeSpec = { ...DEFAULT_SIZE_SPEC, ratio: "16:9 横屏" };

export type CompositionSegment = {
  clipUrl: string | null;
  dialogue: string;
  durationSec: number;
  imageUrl: string | null;
  motion: string;
  order: number;
  prompt: string;
  scene: string;
  shotId: string;
  shotType: string;
  transition: string;
};

export type CompositionPlan = {
  exportedAt: string;
  project: string;
  segments: Array<CompositionSegment>;
  totalDurationSec: number;
  totalShots: number;
};

export type RenderResult = {
  note?: string;
  ok: boolean;
  outputPath?: string;
};

/** 由分镜构建有序合成清单（与界面 FinalComposer.exportPlan 对齐）。 */
export function buildCompositionPlan(title: string, shots: Array<Shot>): CompositionPlan {
  const segments: Array<CompositionSegment> = shots.map((shot, i) => ({
    order: i + 1,
    shotId: shot.id,
    scene: shot.sceneHeading,
    shotType: shot.shotType,
    prompt: shot.prompt,
    imageUrl: shot.imageUrl ?? null,
    clipUrl: shot.clipUrl ?? null,
    durationSec: typeof shot.duration === "number" && shot.duration > 0 ? shot.duration : 4,
    motion: shot.motion ?? "medium",
    transition: shot.transition ?? "cut",
    dialogue: shot.dialogue ?? "",
  }));
  const totalDurationSec = segments.reduce((acc, s) => acc + s.durationSec, 0);
  return {
    project: title,
    exportedAt: new Date().toISOString(),
    totalShots: segments.length,
    /* 「按一位小数写数」走 `~/lib/number-format`（规范 16 §16.2.4.54）。 */
    totalDurationSec: Number(fixed(totalDurationSec, 1) ?? "0"),
    segments,
  };
}

export async function writeCompositionPlan(
  sessionId: string,
  plan: CompositionPlan,
): Promise<string> {
  await fs.mkdir(COMPOSE_DIR, { recursive: true });
  const file = path.join(COMPOSE_DIR, `${sessionId}.json`);
  await fs.writeFile(file, JSON.stringify(plan, null, 2), "utf8");
  return file;
}

function localPathOf(ref: string | null): string | null {
  if (ref === null || ref === "") {
    return null;
  }
  if (ref.startsWith("file://")) {
    return ref.slice("file://".length);
  }
  if (/^https?:\/\//i.test(ref)) {
    return null;
  } // 远程引用暂不处理
  return ref;
}

/**
 * 用 ffmpeg 把本地片段合成为成片 mp4（最佳努力）：视频按 duration 截断并缩放到成片画幅，仅图片的镜头
 * 按 duration 以静帧占位；任一片段不可用则跳过，无可用本地片段则仅返回清单。
 */
export async function renderComposition(
  plan: CompositionPlan,
  outputName: string,
): Promise<RenderResult> {
  const ff = process.env.FFMPEG_PATH ?? "ffmpeg";
  try {
    await execFileP(ff, ["-version"], { timeout: 5000 });
  } catch {
    return {
      ok: false,
      note: "未找到 ffmpeg（配置 FFMPEG_PATH 或加入 PATH 后可合成成片），本次仅产出合成清单",
    };
  }

  await fs.mkdir(COMPOSE_DIR, { recursive: true });
  const tmpDir = path.join(COMPOSE_DIR, `.tmp-${outputName}`);
  await fs.mkdir(tmpDir, { recursive: true });

  /* 生效的尺寸表现读磁盘（ISSUE #3972）：设置里改过视频场景的 16:9 1k，
   * 合成画幅跟着变 —— 不再用模块加载时算死的那份默认快照。 */
  const sizeTable = await loadSizePresetTable();
  /** ffmpeg 的 `scale` 过滤器用 `W:H` 写法（不是 WxH）。 */
  const composeScale = sizeSpecToWxH(COMPOSE_SIZE, "video", sizeTable).replace("x", ":");

  const segs: Array<string> = [];
  for (const s of plan.segments) {
    const clip = localPathOf(s.clipUrl);
    const img = localPathOf(s.imageUrl);
    const src = clip ?? img;
    if (src === null) {
      continue;
    }
    const tmp = path.join(tmpDir, `seg-${s.order}.mp4`);
    const scale = `scale=${composeScale}`;
    const args =
      clip === null
        ? [
            "-loop",
            "1",
            "-i",
            src,
            "-t",
            String(s.durationSec),
            "-r",
            "25",
            "-vf",
            scale,
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-an",
            tmp,
          ]
        : [
            "-i",
            src,
            "-t",
            String(s.durationSec),
            "-vf",
            scale,
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-an",
            tmp,
          ];
    try {
      await execFileP(ff, args, { timeout: 120_000 });
      segs.push(tmp);
    } catch {
      /* catch-ignore: 单片段渲染失败 → 跳过 */
    }
  }

  if (segs.length === 0) {
    await fs.rm(tmpDir, { recursive: true, force: true });
    return {
      ok: false,
      note: "没有可用的本地片段（clipUrl/imageUrl 需为本地路径），仅产出合成清单",
    };
  }

  const listFile = path.join(tmpDir, "list.txt");
  await fs.writeFile(
    listFile,
    segs.map((p) => `file '${p.replaceAll("'", String.raw`'\''`)}'`).join("\n"),
    "utf8",
  );
  const out = path.join(COMPOSE_DIR, `${outputName}.mp4`);
  /* 成片先落在正式目录旁的 `.part` 临时名、成功后 rename 到位（ISSUE #3879）：
   * 原先 concat 直接写 `<outputName>.mp4`，中途失败只清 tmpDir——半成品坏片
   * 留在正式产物目录里，窗口期内被读到就是坏片。同目录 rename 原子且不跨盘，
   * 正式目录里要么没有这个文件、要么是完整的。 */
  const outTmp = path.join(COMPOSE_DIR, `.${outputName}.mp4.part`);
  try {
    await execFileP(ff, ["-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", outTmp], {
      timeout: 300_000,
    });
  } catch (error) {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.rm(outTmp, { force: true });
    return {
      ok: false,
      note: errorText(error, "ffmpeg 合成失败"),
    };
  }
  await fs.rename(outTmp, out);
  await fs.rm(tmpDir, { recursive: true, force: true });
  return { ok: true, outputPath: out };
}
