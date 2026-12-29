import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { compileBlenderJob } from "../../../src/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "../../../src/lib/codefilm/contract-schema";
import { checkContract } from "../../../src/lib/codefilm/qa-rules";
import { renderBlender } from "../../../src/server/codefilm/render-blender-core";

/**
 * Freestyle 墨线增强档冒烟：同合同渲 default / enhanced，对比帧并输出哈希。
 *
 * 用法（仓库根）：
 *   COMFYAPP_BLENDER="D:/Program Files/Blender Foundation/Blender 5.3/blender.exe" \
 *     pnpm exec tsx scripts/renderer/blender/smoke-freestyle.ts
 *
 * 可选环境变量：
 *   SMOKE_OUT     产物目录（默认 .tmp/smoke-freestyle）
 *   SMOKE_FRAMES  帧数（默认 24；120 可做墙钟对比）
 *   SMOKE_SIZE    分辨率（默认 480x270；1920x1080 做近景抽帧对比）
 */
const FRAMES = Math.max(3, Math.round(Number(process.env["SMOKE_FRAMES"] ?? "24")));
const SIZE = process.env["SMOKE_SIZE"] ?? "480x270";
const OUT = path.resolve(process.env["SMOKE_OUT"] ?? path.join(".tmp", "smoke-freestyle"));

function contractFor(lineQuality: "default" | "enhanced") {
  return codeFilmContractSchema.parse({
    meta: { fps: 24, title: `freestyle-${lineQuality}` },
    characters: [{ id: "hero", name: "主角" }],
    qaRules: { maxFrames: 300, maxShots: 4 },
    render: {
      backend: "blender",
      lineStyle: { presetRef: "clean_anime" },
      outlineWidth: 2,
      paletteRef: "cloud_white",
      samples: 8,
      setPresetRefs: ["window_room"],
      size: SIZE,
      skyRef: "dusk",
    },
    renderBackend: "code",
    shots: [
      {
        actions: [{ actionRef: "wave", actorId: "hero", params: { angle: 45, hand: 0 }, t: 0 }],
        cameraSpec: {
          lens: 50,
          position: { x: 0.2, y: -1.4, z: 1.2 },
          target: { x: 0, y: 0, z: 1.0 },
        },
        duration: FRAMES / 24,
        id: "s1",
        index: 0,
        lineQuality,
      },
    ],
    timeline: { shots: [{ endFrame: FRAMES, shotId: "s1", startFrame: 0 }], totalFrames: FRAMES },
  });
}

function extractPng(video: string, outPath: string, seconds: number): void {
  execFileSync(
    "ffmpeg",
    ["-loglevel", "error", "-y", "-ss", String(seconds), "-i", video, "-frames:v", "1", outPath],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
}

function sha256File(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function grayFrame(video: string, seconds: number): Buffer {
  return execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-ss",
      String(seconds),
      "-i",
      video,
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "-",
    ],
    { maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] },
  );
}

function diffPixels(a: Buffer, b: Buffer): { changed: number; max: number } {
  const length = Math.min(a.length, b.length);
  let changed = 0;
  let max = 0;
  for (let i = 0; i < length; i += 1) {
    const delta = Math.abs((a[i] ?? 0) - (b[i] ?? 0));
    if (delta > max) {
      max = delta;
    }
    if (delta > 16) {
      changed += 1;
    }
  }
  return { changed, max };
}

async function renderOne(lineQuality: "default" | "enhanced", blender: string) {
  const dir = path.join(OUT, lineQuality);
  mkdirSync(dir, { recursive: true });
  const contract = contractFor(lineQuality);
  const report = checkContract(contract);
  if (!report.ok) {
    throw new Error(`合同未过静态 QA：${JSON.stringify(report.issues)}`);
  }
  const job = compileBlenderJob(contract, "s1");
  writeFileSync(path.join(dir, "job.json"), JSON.stringify(job, null, 2), "utf8");
  const t0 = Date.now();
  const result = await renderBlender(job, lineQuality, {
    blenderBin: () => blender,
    root: () => dir,
  });
  const wallMs = Date.now() - t0;
  return { outputPath: result.outputPath, wallMs };
}

async function main() {
  const blender = process.env["COMFYAPP_BLENDER"] ?? "";
  if (blender.trim() === "") {
    process.stdout.write(
      "FREESTYLE 跳过：没有设置 COMFYAPP_BLENDER（本机未装 Blender 时属正常）\n",
    );
    return;
  }
  mkdirSync(OUT, { recursive: true });

  const def = await renderOne("default", blender);
  const enh = await renderOne("enhanced", blender);

  // 抽帧对比：中间帧 + 连续 3 帧（反闪烁/稳定性观测用）。
  const sampleSec = Math.max(0, (Math.floor(FRAMES / 2) - 1) / 24);
  const defPng = path.join(OUT, "default-mid.png");
  const enhPng = path.join(OUT, "enhanced-mid.png");
  extractPng(def.outputPath, defPng, sampleSec);
  extractPng(enh.outputPath, enhPng, sampleSec);

  const defGray = grayFrame(def.outputPath, sampleSec);
  const enhGray = grayFrame(enh.outputPath, sampleSec);
  const diff = diffPixels(defGray, enhGray);

  // 连续 3 帧线宽稳定性（enhanced 相邻帧差异应存在但不应是整帧噪声爆炸；这里给出读数）。
  const seq = [0, 1, 2].map((i) =>
    grayFrame(enh.outputPath, Math.max(0, (Math.floor(FRAMES / 2) - 1 + i) / 24)),
  );
  const s0 = seq[0];
  const s1 = seq[1];
  const s2 = seq[2];
  if (!s0 || !s1 || !s2) {
    throw new Error("smoke-freestyle: 缺少连续帧样本");
  }
  const seq01 = diffPixels(s0, s1);
  const seq12 = diffPixels(s1, s2);

  process.stdout.write(`FREESTYLE default wall=${def.wallMs}ms frames=${FRAMES} size=${SIZE}\n`);
  process.stdout.write(`FREESTYLE enhanced wall=${enh.wallMs}ms frames=${FRAMES} size=${SIZE}\n`);
  process.stdout.write(
    `FREESTYLE delta default-vs-enhanced changed=${diff.changed} max=${diff.max} (mid frame)\n`,
  );
  process.stdout.write(
    `FREESTYLE enhanced seq frame0-1 changed=${seq01.changed} max=${seq01.max}\n`,
  );
  process.stdout.write(
    `FREESTYLE enhanced seq frame1-2 changed=${seq12.changed} max=${seq12.max}\n`,
  );
  process.stdout.write(`FREESTYLE default mid sha256=${sha256File(defPng)}\n`);
  process.stdout.write(`FREESTYLE enhanced mid sha256=${sha256File(enhPng)}\n`);
  process.stdout.write(`FREESTYLE artifacts=${OUT}\n`);
}

void main();
