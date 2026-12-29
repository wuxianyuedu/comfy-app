import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { compileBlenderJob } from "../../../src/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "../../../src/lib/codefilm/contract-schema";
import { checkContract } from "../../../src/lib/codefilm/qa-rules";
import { renderBlender } from "../../../src/server/codefilm/render-blender-core";

/**
 * VRM 多角色 + 表情/口型冒烟：同镜双角色（seed_san + vrm1_constraint_twist），
 * A 角色做口型 aa，B 角色做 happy 表情；与无表情对照片对比像素差。
 *
 * 用法：
 *   COMFYAPP_BLENDER="D:/Program Files/Blender Foundation/Blender 5.3/blender.exe" \
 *     pnpm exec tsx scripts/renderer/blender/smoke-vrm-face.ts
 */
const FRAMES = 24;
const SIZE = "480x270";
const OUT = path.resolve(process.env["SMOKE_OUT"] ?? path.join(".tmp", "smoke-vrm-face"));
const SAMPLE_SECOND = 0.5;
const PIXEL_DELTA = 24;
const MIN_CHANGED_PIXELS = 80;

type Action = { actionRef: string; actorId: string; params: Record<string, number>; t: number };

function contractFor(actions: Array<Action>) {
  return codeFilmContractSchema.parse({
    meta: { fps: 24, title: "VRM 表情口型冒烟" },
    characters: [
      { id: "a", modelRef: "seed_san", name: "A" },
      { id: "b", modelRef: "vrm1_constraint_twist", name: "B" },
    ],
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
        actions,
        cameraSpec: {
          lens: 50,
          position: { x: 0, y: -1.8, z: 1.25 },
          target: { x: 0, y: 0, z: 1.05 },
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
    if (delta > PIXEL_DELTA) {
      changed += 1;
    }
  }
  return { changed, max };
}

async function renderCase(name: string, actions: Array<Action>, blender: string): Promise<Buffer> {
  const dir = path.join(OUT, name);
  mkdirSync(dir, { recursive: true });
  const contract = contractFor(actions);
  const report = checkContract(contract);
  if (!report.ok) {
    throw new Error(`合同未过静态 QA：${JSON.stringify(report.issues)}`);
  }
  const job = compileBlenderJob(contract, "s1");
  writeFileSync(path.join(dir, "job.json"), JSON.stringify(job, null, 2), "utf8");
  const result = await renderBlender(job, name, { blenderBin: () => blender, root: () => dir });
  return grayFrame(result.outputPath, SAMPLE_SECOND);
}

async function main() {
  const blender = process.env["COMFYAPP_BLENDER"] ?? "";
  if (blender.trim() === "") {
    process.stdout.write("VRM-FACE 跳过：没有设置 COMFYAPP_BLENDER（本机未装 Blender 时属正常）\n");
    return;
  }
  mkdirSync(OUT, { recursive: true });

  const control = await renderCase("control", [], blender);
  const viseme = await renderCase(
    "viseme-aa",
    [{ actionRef: "viseme", actorId: "a", params: { aa: 1, ee: 0, ih: 0, oh: 0, ou: 0 }, t: 0 }],
    blender,
  );
  const emotion = await renderCase(
    "emotion-happy",
    [
      {
        actionRef: "emotion",
        actorId: "b",
        params: { angry: 0, happy: 1, relaxed: 0, sad: 0, surprised: 0 },
        t: 0,
      },
    ],
    blender,
  );

  let failed = 0;
  for (const [name, frame] of [
    ["viseme-aa", viseme],
    ["emotion-happy", emotion],
  ] as const) {
    const { changed, max } = diffPixels(frame, control);
    const ok = changed >= MIN_CHANGED_PIXELS;
    if (!ok) {
      failed += 1;
    }
    process.stdout.write(
      `VRM-FACE ${ok ? "PASS" : "FAIL"} ${name} 改变像素 ${changed}（阈值 ${MIN_CHANGED_PIXELS}）最大灰阶差 ${max}\n`,
    );
  }
  if (failed > 0) {
    process.exitCode = 1;
  }
}

void main();
