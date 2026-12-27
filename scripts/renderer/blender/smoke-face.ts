import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { compileBlenderJob } from "../../../src/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "../../../src/lib/codefilm/contract-schema";
import { checkContract } from "../../../src/lib/codefilm/qa-rules";
import { renderBlender } from "../../../src/server/codefilm/render-blender-core";

const FRAMES = 24;
const SIZE = "480x270";
const OUT = path.resolve(process.env["SMOKE_OUT"] ?? path.join(".tmp", "smoke-face"));
const SAMPLE_SECOND = 0.9;
const PIXEL_DELTA = 32;
const MIN_CHANGED_PIXELS = 80;

type Action = { actionRef: string; params: Record<string, number>; t?: number };

const CASES: Array<{
  actions: Array<Action>;
  camera: {
    position: { x: number; y: number; z: number };
    target: { x: number; y: number; z: number };
  };
  name: string;
}> = [
  {
    actions: [{ actionRef: "smile", params: { amount: 1 }, t: 0 }],
    name: "smile",
    camera: { position: { x: 0, y: -1.2, z: 1.35 }, target: { x: 0, y: 0, z: 1.25 } },
  },
  {
    actions: [{ actionRef: "surprised", params: { amount: 1 }, t: 0 }],
    name: "surprised",
    camera: { position: { x: 0, y: -1.2, z: 1.35 }, target: { x: 0, y: 0, z: 1.25 } },
  },
  {
    actions: [{ actionRef: "wave", params: { angle: 55, hand: 0 }, t: 0 }],
    name: "wave-hand",
    camera: { position: { x: 0.3, y: -1.6, z: 1.1 }, target: { x: 0.2, y: 0, z: 0.95 } },
  },
];

function contractFor(
  actions: Array<Action>,
  camera: {
    position: { x: number; y: number; z: number };
    target: { x: number; y: number; z: number };
  },
) {
  return codeFilmContractSchema.parse({
    meta: { fps: 24, title: "face smoke" },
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
        actions: actions.map((a) => ({ ...a, actorId: "hero" })),
        cameraSpec: { lens: 35, position: camera.position, target: camera.target },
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
    process.stdout.write("FACE 跳过：没有设置 COMFYAPP_BLENDER（本机未装 Blender 时属正常）\n");
    return;
  }
  mkdirSync(OUT, { recursive: true });
  const renderCase = async (
    name: string,
    actions: Array<Action>,
    camera: {
      position: { x: number; y: number; z: number };
      target: { x: number; y: number; z: number };
    },
  ) => {
    const dir = path.join(OUT, name);
    mkdirSync(dir, { recursive: true });
    const contract = contractFor(actions, camera);
    const report = checkContract(contract);
    if (!report.ok) {
      throw new Error(`合同未过静态 QA：${JSON.stringify(report.issues)}`);
    }
    const job = compileBlenderJob(contract, "s1");
    writeFileSync(path.join(dir, "job.json"), JSON.stringify(job, null, 2), "utf8");
    const result = await renderBlender(job, name, { blenderBin: () => blender, root: () => dir });
    return grayFrame(result.outputPath, SAMPLE_SECOND);
  };

  const firstCase = CASES[0];
  if (!firstCase) {
    throw new Error("smoke-face: 缺少用例");
  }
  const control = await renderCase("control", [], firstCase.camera);
  const results = await Promise.all(
    CASES.map(async (item) => ({
      frame: await renderCase(item.name, item.actions, item.camera),
      item,
    })),
  );
  let failed = 0;
  for (const { frame, item } of results) {
    const { changed, max } = diffPixels(frame, control);
    const ok = changed >= MIN_CHANGED_PIXELS;
    if (!ok) {
      failed += 1;
    }
    process.stdout.write(
      `FACE ${ok ? "PASS" : "FAIL"} ${item.name} 改变像素 ${changed}（阈值 ${MIN_CHANGED_PIXELS}）最大灰阶差 ${max}\n`,
    );
  }
  if (failed > 0) {
    process.exitCode = 1;
  }
}

void main();
