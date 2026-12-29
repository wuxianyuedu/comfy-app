/** 真机冒烟（P4-A）：一份合同 → 编译作业 → 起真 Blender 渲帧 → ffmpeg 合 mp4 → ffprobe 核对。
 *
 *  只在本机装了 Blender 时跑，不进 CI 单测（机器上没有 Blender 时应当跳过而不是红）。
 *
 *  用法（仓库根）：
 *    COMFYAPP_BLENDER="D:/Program Files/Blender Foundation/Blender 5.3/blender.exe" \
 *      pnpm exec tsx scripts/renderer/blender/smoke.ts
 *
 *  可选参数/环境变量：
 *    SMOKE_OUT     产物目录（默认 .tmp/blender-smoke）
 *    SMOKE_FRAMES  帧数（默认 48 = 24fps 的 2 秒）
 *    SMOKE_SIZE    画面尺寸（默认 640x360）
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { codeFilmContractSchema } from "../../../src/lib/codefilm/contract-schema";
import { compileBlenderJob } from "../../../src/lib/codefilm/blender-job";
import { isRecord } from "../../../src/lib/is-record";
import { checkContract } from "../../../src/lib/codefilm/qa-rules";
import { renderBlender } from "../../../src/server/codefilm/render-blender-core";

const FRAMES = Number(process.env["SMOKE_FRAMES"] ?? 48);
const SIZE = process.env["SMOKE_SIZE"] ?? "640x360";
const OUT = path.resolve(process.env["SMOKE_OUT"] ?? path.join(".tmp", "blender-smoke"));

async function main() {
  const blender = process.env["COMFYAPP_BLENDER"] ?? "";
  if (blender.trim() === "") {
    process.stdout.write(
      "SMOKE 跳过：没有设置 COMFYAPP_BLENDER（本机未装 Blender 时这是正常结果）\n",
    );
    return;
  }
  const contract = codeFilmContractSchema.parse({
    meta: { fps: 24, title: "Blender 冒烟" },
    /* P4-D / L2：角色与行走动作进冒烟夹具（引擎侧 character.py 真搭一次）。 */
    characters: [
      { id: "hero", name: "主角" },
      {
        id: "guest",
        hair: { styleId: "twin_tails", color: "#4a3326" },
        outfit: { presetId: "traveler_coat", color: "#6b5a3a" },
      },
    ],
    props: [
      // 离台面留出浮沉的下限：纸最低也只能到 0.13 m（台面在 0），避免与台面共面 z-fighting
      {
        color: "#d7263d",
        id: "sheet",
        kind: "sheet",
        position: { x: 0, y: 1.6, z: 0.16 },
        size: 0.7,
      },
    ],
    qaRules: { maxFrames: 500, maxShots: 8 },
    render: {
      backend: "blender",
      bloom: { quality: "High", size: 0.4, strength: 0.25, threshold: 1 },
      lineStyle: { presetRef: "sketch" },
      outlineWidth: 2,
      paletteRef: "paper_red",
      samples: 16,
      setPresetRefs: ["window_room"],
      lights: [
        {
          color: "#ffe3c4",
          direction: { x: -0.5, y: -0.6, z: 0.62 },
          keyLight: true,
          strength: 0.55,
        },
      ],
      size: SIZE,
      skyRef: "dusk",
    },
    renderBackend: "code",
    shots: [
      {
        actions: [
          { actionRef: "walk", actorId: "hero", t: 0 },
          { actionRef: "run", actorId: "hero", t: 0.3 },
          { actionRef: "jump", actorId: "guest", t: 0.2 },
          { actionRef: "fold", actorId: "sheet", t: 0 },
          { actionRef: "hover", actorId: "sheet", t: Math.min(2, FRAMES / 24 / 3) },
        ],
        cameraSpec: {
          fstop: 2.8,
          lens: 24,
          /* 角色冒烟：机位对准站在原点的角色（P4-D / L2 的抽帧证据）。 */
          position: { x: 0, y: -2.4, z: 1.2 },
          composition: "low_angle",
          move: { moveRef: "push", params: { distance: 0.8 } },
          target: { x: 0, y: 0, z: 0.9 },
        },
        description: "红纸在窗台上对折，然后轻轻浮起",
        duration: FRAMES / 24,
        id: "s1",
        index: 0,
      },
    ],
    timeline: { shots: [{ endFrame: FRAMES, shotId: "s1", startFrame: 0 }], totalFrames: FRAMES },
  });
  const report = checkContract(contract);
  if (!report.ok) {
    throw new Error(`合同未过静态 QA：${JSON.stringify(report.issues)}`);
  }
  const job = compileBlenderJob(contract, "s1");
  mkdirSync(OUT, { recursive: true });
  writeFileSync(path.join(OUT, "job.json"), JSON.stringify(job, null, 2), "utf8");
  process.stdout.write(
    `SMOKE 作业：${job.frames} 帧 @ ${job.size.join("x")}、${job.sets.length} 件场景、${job.props.length} 件道具\n`,
  );

  const started = Date.now();
  const result = await renderBlender(job, "smoke", {
    blenderBin: () => blender,
    root: () => OUT,
  });
  {
    const seconds = (Date.now() - started) / 1000;
    const probe = execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-show_entries",
        "stream=width,height,nb_frames",
        "-of",
        "json",
        result.outputPath,
      ],
      { encoding: "utf8" },
    );
    const parsedProbe: unknown = JSON.parse(probe);
    const info = isRecord(parsedProbe) ? parsedProbe : {};
    const streams = Array.isArray(info["streams"]) ? info["streams"] : [];
    const first: Record<string, unknown> = isRecord(streams[0]) ? streams[0] : {};
    const format = isRecord(info["format"]) ? info["format"] : {};
    const [w, h] = SIZE.split("x").map(Number);
    const frames = typeof first["nb_frames"] === "string" ? Number(first["nb_frames"]) : 0;
    const duration = typeof format["duration"] === "string" ? Number(format["duration"]) : 0;
    const ok =
      first["width"] === w &&
      first["height"] === h &&
      frames === job.frames &&
      Math.abs(duration - job.frames / job.fps) < 0.15;
    process.stdout.write(
      `SMOKE ${ok ? "PASS" : "FAIL"} 用时 ${seconds.toFixed(1)}s 产物 ${result.outputPath} ` +
        `分辨率 ${String(first["width"])}x${String(first["height"])} 帧数 ${frames} 时长 ${duration.toFixed(3)}s ` +
        `（期望 ${w}x${h} / ${job.frames} 帧 / ${(job.frames / job.fps).toFixed(3)}s）\n`,
    );
    if (!ok) {
      process.exitCode = 1;
    }
  }
}

void main();
