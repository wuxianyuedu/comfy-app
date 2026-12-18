import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { compileBlenderJob } from "../../../src/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "../../../src/lib/codefilm/contract-schema";
import { checkContract } from "../../../src/lib/codefilm/qa-rules";
import { renderBlender } from "../../../src/server/codefilm/render-blender-core";

/**
 * 线稿样式真机冒烟：同合同渲染 clean_anime / manga_ink / sketch（以及 enhanced 抖动），
 * 输出中间帧与量化读数（线宽方差、短段占比、颗粒强度），供验收复跑。
 *
 * 用法（仓库根）：
 *   COMFYAPP_BLENDER="<本机 Blender 路径>" pnpm exec tsx scripts/renderer/blender/smoke-linestyle.ts
 *
 * 可选环境变量：SMOKE_OUT（默认 .tmp/smoke-linestyle）、SMOKE_FRAMES（默认 6）、SMOKE_SIZE（默认 320x180）。
 */
const FRAMES = Math.max(3, Math.round(Number(process.env.SMOKE_FRAMES ?? "6")));
const SIZE = process.env.SMOKE_SIZE ?? "320x180";
const OUT = path.resolve(process.env.SMOKE_OUT ?? path.join(".tmp", "smoke-linestyle"));

type CaseItem = {
  lineQuality?: "default" | "enhanced";
  lineStyle: Record<string, unknown>;
  name: string;
};

const CASES: Array<CaseItem> = [
  { lineStyle: { presetRef: "clean_anime" }, name: "clean" },
  { lineStyle: { presetRef: "manga_ink" }, name: "manga" },
  { lineStyle: { presetRef: "sketch" }, name: "sketch" },
  { lineQuality: "enhanced", lineStyle: { presetRef: "clean_anime" }, name: "enhanced" },
  {
    lineQuality: "enhanced",
    lineStyle: { presetRef: "sketch", jitter: 1, taper: 1 },
    name: "enhanced-jitter",
  },
];

function contractFor(item: CaseItem) {
  return codeFilmContractSchema.parse({
    meta: { fps: 24, title: `linestyle-${item.name}` },
    characters: [{ id: "hero", name: "主角" }],
    qaRules: { maxFrames: 300, maxShots: 4 },
    render: {
      backend: "blender",
      lineStyle: item.lineStyle,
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
        lineQuality: item.lineQuality ?? "default",
      },
    ],
    timeline: { shots: [{ endFrame: FRAMES, shotId: "s1", startFrame: 0 }], totalFrames: FRAMES },
  });
}

function extractMid(video: string, outPath: string): void {
  const sec = Math.max(0, (Math.floor(FRAMES / 2) - 1) / 24);
  execFileSync(
    "ffmpeg",
    ["-loglevel", "error", "-y", "-ss", String(sec), "-i", video, "-frames:v", "1", outPath],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
}

function grayPixels(file: string): Buffer {
  return execFileSync(
    "ffmpeg",
    ["-loglevel", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "gray", "-"],
    { maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] },
  );
}

/** 量化读数：暗线水平连续段（≤12px）的均值/方差、短段占比；亮区相邻像素差的均值（颗粒强度）。 */
function frameMetrics(file: string): string {
  const [width, height] = SIZE.split("x").map(Number);
  const w = width ?? 320;
  const h = height ?? 180;
  const data = grayPixels(file);
  const runs: Array<number> = [];
  let brightCount = 0;
  let grainSum = 0;
  for (let y = 0; y < h; y += 1) {
    let run = 0;
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const v = data[i] ?? 0;
      if (v < 70) {
        run += 1;
      } else if (run > 0) {
        if (run <= 12) {
          runs.push(run);
        }
        run = 0;
      }
      if (x + 1 < w) {
        const next = data[i + 1] ?? 0;
        if (v > 120 && next > 120) {
          brightCount += 1;
          grainSum += Math.abs(v - next);
        }
      }
    }
    if (run > 0 && run <= 12) {
      runs.push(run);
    }
  }
  const count = runs.length;
  const mean = count > 0 ? runs.reduce((sum, n) => sum + n, 0) / count : 0;
  const variance =
    count > 0 ? runs.reduce((sum, n) => sum + (n - mean) * (n - mean), 0) / count : 0;
  const shortRate = count > 0 ? runs.filter((n) => n <= 2).length / count : 0;
  const grain = brightCount > 0 ? grainSum / brightCount : 0;
  return (
    `runs=${count} meanW=${mean.toFixed(2)} varW=${variance.toFixed(2)} ` +
    `short<=2=${(shortRate * 100).toFixed(1)}% grain=${grain.toFixed(3)}`
  );
}

async function main() {
  const blender = process.env.COMFYAPP_BLENDER ?? "";
  if (blender.trim() === "") {
    process.stdout.write(
      "LINESTYLE 跳过：没有设置 COMFYAPP_BLENDER（本机未装 Blender 时属正常）\n",
    );
    return;
  }
  mkdirSync(OUT, { recursive: true });
  for (const item of CASES) {
    const dir = path.join(OUT, item.name);
    mkdirSync(dir, { recursive: true });
    const contract = contractFor(item);
    const report = checkContract(contract);
    if (!report.ok) {
      throw new Error(`合同未过静态 QA：${JSON.stringify(report.issues)}`);
    }
    const job = compileBlenderJob(contract, "s1");
    writeFileSync(path.join(dir, "job.json"), JSON.stringify(job, null, 2), "utf8");
    const start = Date.now();
    // oxlint-disable-next-line no-await-in-loop -- 逐样式顺序渲染，产物目录与读数互不覆盖
    const result = await renderBlender(job, item.name, {
      blenderBin: () => blender,
      root: () => dir,
    });
    const wallMs = Date.now() - start;
    const mid = path.join(dir, "mid.png");
    extractMid(result.outputPath, mid);
    process.stdout.write(
      `LINESTYLE ${item.name} wall=${wallMs}ms frames=${result.frames} ${frameMetrics(mid)}\n`,
    );
  }
}

void main();
