/** 动作生效冒烟：turn / sit / jump 各渲一条 24 帧短片，与「无动作对照片」同帧比像素。
 *
 *  背景：动作曾经烘焙到没有子级的 `root` 空物体上 —— 渲染不报错、帧也照出，
 *  但画面上什么都没动。线条的逐帧「呼吸」（boil）让任意两帧都不同，所以判据不能
 *  比首尾帧；这里另渲一条**无动作**的对照片，拿动作片与对照片在**同一帧**做逐像素
 *  比较：渲染本身有采样噪声（实测最大灰阶差 ~13），所以判「差异 > 32 的像素数」
 *  是否过百 —— 噪声档为 0，真动作是成千上万。
 *
 *  只在本机装了 Blender 时跑，不进 CI（没有 Blender 时跳过而不是红）。
 *
 *  用法（仓库根）：
 *    COMFYAPP_BLENDER="D:/Program Files/Blender Foundation/Blender 5.3/blender.exe" \
 *      pnpm exec tsx scripts/renderer/blender/smoke-motion.ts
 *
 *  可选环境变量：
 *    SMOKE_OUT  产物目录（默认 .tmp/smoke-motion）
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { compileBlenderJob } from "../../../src/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "../../../src/lib/codefilm/contract-schema";
import { checkContract } from "../../../src/lib/codefilm/qa-rules";
import { renderBlender } from "../../../src/server/codefilm/render-blender-core";

const FRAMES = 24;
const SIZE = "480x270";
const OUT = path.resolve(process.env["SMOKE_OUT"] ?? path.join(".tmp", "smoke-motion"));
/* 0.9 处三个动作都已明显进行（turn 81° / sit 90% / jump 0.12m）。 */
const SAMPLE_SECOND = 0.9;
/* 单像素灰阶差超过它才算「变了」：采样噪声实测最大 ~13。 */
const PIXEL_DELTA = 32;
/* 真动作会改变成千上万个像素；噪声档为 0。 */
const MIN_CHANGED_PIXELS = 100;

/** 三个动作各自独立一条：互不干扰，与对照片的差异只可能来自该动作。 */
const CASES = [
  { actionRef: "turn", params: { angle: 90 } },
  { actionRef: "sit", params: { height: 0.45 } },
  { actionRef: "jump", params: { height: 0.4 } },
] as const;

function contractFor(actionRef: string | null, params: Record<string, number>) {
  return codeFilmContractSchema.parse({
    meta: { fps: 24, title: actionRef === null ? "动作对照" : `动作冒烟 ${actionRef}` },
    characters: [{ id: "hero", name: "主角" }],
    qaRules: { maxFrames: 200, maxShots: 4 },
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
        actions: actionRef === null ? [] : [{ actionRef, actorId: "hero", params, t: 0 }],
        cameraSpec: {
          lens: 24,
          position: { x: 0, y: -2.4, z: 1.2 },
          target: { x: 0, y: 0, z: 0.9 },
        },
        duration: FRAMES / 24,
        id: "s1",
        index: 0,
      },
    ],
    timeline: { shots: [{ endFrame: FRAMES, shotId: "s1", startFrame: 0 }], totalFrames: FRAMES },
  });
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
    { maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] },
  );
}

/** 同帧逐像素比较：返回「灰阶差 > PIXEL_DELTA 的像素数」与最大灰阶差。 */
function diffPixels(a: Buffer, b: Buffer): { changed: number; max: number } {
  const length = Math.min(a.length, b.length);
  let changed = 0;
  let max = 0;
  for (let i = 0; i < length; i += 1) {
    const delta = Math.abs((a[i] ?? 0) - (b[i] ?? 0));
    if (delta > max) {
      max = delta;
    }
    if (delta > PIXEL_DELTA) {
      changed += 1;
    }
  }
  return { changed, max };
}

async function main() {
  const blender = process.env["COMFYAPP_BLENDER"] ?? "";
  if (blender.trim() === "") {
    process.stdout.write("MOTION 跳过：没有设置 COMFYAPP_BLENDER（本机未装 Blender 时属正常）\n");
    return;
  }
  mkdirSync(OUT, { recursive: true });
  const renderCase = async (actionRef: string | null, params: Record<string, number>) => {
    const slug = actionRef ?? "control";
    const dir = path.join(OUT, slug);
    mkdirSync(dir, { recursive: true });
    const contract = contractFor(actionRef, params);
    const report = checkContract(contract);
    if (!report.ok) {
      throw new Error(`合同未过静态 QA：${JSON.stringify(report.issues)}`);
    }
    const job = compileBlenderJob(contract, "s1");
    writeFileSync(path.join(dir, "job.json"), JSON.stringify(job, null, 2), "utf8");
    const result = await renderBlender(job, slug, { blenderBin: () => blender, root: () => dir });
    return grayFrame(result.outputPath, SAMPLE_SECOND);
  };

  const control = await renderCase(null, {});
  /* 四条都是独立渲染：并行发起（各 24 帧、480×270），不串行等在循环里。 */
  const results = await Promise.all(
    CASES.map(async (item) => ({ frame: await renderCase(item.actionRef, item.params), item })),
  );
  let failed = 0;
  for (const { frame, item } of results) {
    const { changed, max } = diffPixels(frame, control);
    const ok = changed >= MIN_CHANGED_PIXELS;
    if (!ok) {
      failed += 1;
    }
    process.stdout.write(
      `MOTION ${ok ? "PASS" : "FAIL"} ${item.actionRef} 改变像素 ${changed}（阈值 ${MIN_CHANGED_PIXELS}）最大灰阶差 ${max}\n`,
    );
  }
  if (failed > 0) {
    process.exitCode = 1;
  }
}

void main();
