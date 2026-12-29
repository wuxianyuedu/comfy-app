/** P4-A：Blender 渲染执行器的行为测试。
 *
 *  拒绝路径逐条断言「报错 + 副作用未发生」（§11.2.1）；成功路径用假驱动写出帧、假 ffmpeg
 *  写出 mp4，核作业落盘、帧数与返回的 URL。真 Blender 冒烟不进单测（现场无 Blender 的
 *  机器也要能跑绿），见 `scripts/renderer/blender/smoke.ts`。
 */
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { compileBlenderJob } from "~/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { isRecord } from "~/lib/is-record";
import {
  renderBlender,
  resolveBlenderEngineDir,
  videoFiltersForOutline,
} from "~/server/codefilm/render-blender";

/** 一份合法的单镜合同（帧数小，便于假驱动写帧）。 */
function contract() {
  return codeFilmContractSchema.parse({
    meta: { fps: 24, title: "渲染执行器测试" },
    props: [
      {
        color: "#d7263d",
        id: "sheet",
        kind: "sheet",
        position: { x: 0, y: 1.6, z: 0.05 },
        size: 0.7,
      },
    ],
    render: {
      backend: "blender",
      lights: [
        {
          color: "#ffe3c4",
          direction: { x: -0.5, y: -0.6, z: 0.62 },
          keyLight: true,
          strength: 0.55,
        },
      ],
      paletteRef: "paper_red",
      setPresetRefs: ["window_room"],
      size: "320x180",
      skyRef: "dusk",
    },
    renderBackend: "code",
    shots: [
      {
        actions: [{ actionRef: "fold", actorId: "sheet", t: 0 }],
        cameraSpec: {
          lens: 40,
          position: { x: 1, y: 0.2, z: 0.6 },
          target: { x: 0, y: 1.6, z: 0.1 },
        },
        duration: 0.5,
        id: "s1",
        index: 0,
      },
    ],
    timeline: { shots: [{ endFrame: 12, shotId: "s1", startFrame: 0 }], totalFrames: 12 },
  });
}

/** 临时产物根 + 一个带 driver.py 与 engine/__init__.py 的假载荷目录。 */
function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "codefilm-blender-"));
  const engineDir = path.join(root, "engine-payload");
  mkdirSync(path.join(engineDir, "engine"), { recursive: true });
  writeFileSync(path.join(engineDir, "driver.py"), "# fake driver\n", "utf8");
  writeFileSync(path.join(engineDir, "engine", "__init__.py"), "", "utf8");
  return { engineDir, root };
}

/** 拒绝路径的错误消息（`err` 是 `unknown`，先守卫再读）。 */
function messageOf(error: unknown): string {
  return isRecord(error) && typeof error["message"] === "string" ? error["message"] : "";
}

/** 取 argv 的第 index 项（负数为倒数），不是字符串就当场报错——比断言更能指出问题。 */
function arg(args: Array<string>, index: number): string {
  const value = args.at(index);
  if (typeof value !== "string") {
    throw new Error(`argv 第 ${index} 项缺失：${JSON.stringify(args)}`);
  }
  return value;
}

const PROBE_OK = () => Promise.resolve({ ok: true, version: "5.3.0" });

describe("codefilm / render-blender", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("未配置 Blender：PRECONDITION_FAILED 且不写作业、不起驱动", async () => {
    const runDriver = vi.fn();
    const err = await renderBlender(compileBlenderJob(contract(), "s1"), "r1", {
      blenderBin: () => "",
      runDriver,
    }).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(runDriver).not.toHaveBeenCalled();
  });

  it("Blender 版本探测失败：报错带路径与原因，不起驱动", async () => {
    const runDriver = vi.fn();
    const err = await renderBlender(compileBlenderJob(contract(), "s1"), "r1", {
      blenderBin: () => "C:/fake/blender.exe",
      probe: () =>
        Promise.resolve({
          message: "Blender 4.5.3 低于引擎要求的主版本 5",
          ok: false,
          version: "4.5.3",
        }),
      runDriver,
    }).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(messageOf(err)).toContain("主版本 5");
    expect(runDriver).not.toHaveBeenCalled();
  });

  it("缺 ffmpeg / 缺载荷目录都被拦，且不起驱动", async () => {
    const { root } = fixture();
    const job = compileBlenderJob(contract(), "s1");
    const runDriver = vi.fn();
    const noFfmpeg = await renderBlender(job, "r1", {
      blenderBin: () => "C:/fake/blender.exe",
      engineDir: () => path.join(root, "nope"),
      ffmpegAvailable: () => Promise.resolve(false),
      probe: PROBE_OK,
      root: () => root,
      runDriver,
    }).catch((error: unknown) => error);
    expect(noFfmpeg).toMatchObject({ code: "PRECONDITION_FAILED" });
    const noPayload = await renderBlender(job, "r1", {
      blenderBin: () => "C:/fake/blender.exe",
      engineDir: () => path.join(root, "nope"),
      probe: PROBE_OK,
      root: () => root,
      runDriver,
    }).catch((error: unknown) => error);
    expect(messageOf(noPayload)).toContain("渲染载荷");
    expect(runDriver).not.toHaveBeenCalled();
  });

  it("驱动非零退出：INTERNAL_SERVER_ERROR 并把 failed.json 带进消息", async () => {
    const { engineDir, root } = fixture();
    const err = await renderBlender(compileBlenderJob(contract(), "s1"), "r1", {
      blenderBin: () => "C:/fake/blender.exe",
      engineDir: () => engineDir,
      probe: PROBE_OK,
      root: () => root,
      runDriver: (args) => {
        const workDir = path.dirname(arg(args, -1));
        writeFileSync(
          path.join(workDir, "failed.json"),
          JSON.stringify({ error: "boom-from-driver" }),
          "utf8",
        );
        return Promise.resolve({ code: 1, stderr: "traceback tail" });
      },
    }).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(messageOf(err)).toContain("boom-from-driver");
    /* 失败保留帧目录：排障需要现场。 */
    expect(existsSync(path.join(root, "renders", "r1", "frames"))).toBe(true);
  });

  it("帧数不符：INTERNAL_SERVER_ERROR，不进 ffmpeg", async () => {
    const { engineDir, root } = fixture();
    const runFfmpeg = vi.fn();
    const err = await renderBlender(compileBlenderJob(contract(), "s1"), "r1", {
      blenderBin: () => "C:/fake/blender.exe",
      engineDir: () => engineDir,
      probe: PROBE_OK,
      root: () => root,
      runDriver: () => Promise.resolve({ code: 0, stderr: "" }),
      runFfmpeg,
    }).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(messageOf(err)).toContain("渲染帧数不符");
    expect(runFfmpeg).not.toHaveBeenCalled();
  });

  it("成功：作业落盘、写满帧、ffmpeg 带 fps 与帧序列、返回 films URL", async () => {
    const { engineDir, root } = fixture();
    const job = compileBlenderJob(contract(), "s1");
    let jobWritten: unknown = {};
    let ffmpegArgs: Array<string> = [];
    const result = await renderBlender(job, "shot-1", {
      blenderBin: () => "C:/fake/blender.exe",
      engineDir: () => engineDir,
      probe: PROBE_OK,
      root: () => root,
      runDriver: async (args) => {
        const jobPath = arg(args, -2);
        const framesDir = arg(args, -1);
        jobWritten = JSON.parse(await readFile(jobPath, "utf8"));
        for (let i = 1; i <= job.frames; i += 1) {
          writeFileSync(path.join(framesDir, `f_${String(i).padStart(4, "0")}.png`), "", "utf8");
        }
        return { code: 0, stderr: "" };
      },
      runFfmpeg: (args) => {
        ffmpegArgs = args;
        return Promise.resolve({ code: 0, stderr: "" });
      },
    });
    expect(result.frames).toBe(12);
    expect(result.version).toBe("5.3.0");
    expect(result.clipUrl).toContain("shot-1.mp4");
    expect(isRecord(jobWritten) ? jobWritten["frames"] : null).toBe(12);
    expect(isRecord(jobWritten) ? jobWritten["shotId"] : null).toBe("s1");
    expect(isRecord(jobWritten) ? jobWritten["version"] : null).toBe(1);
    expect(ffmpegArgs).toContain("-framerate");
    expect(ffmpegArgs).toContain("24");
    expect(ffmpegArgs.some((item) => item.endsWith("f_%04d.png"))).toBe(true);
    expect(ffmpegArgs.at(-1)).toBe(result.outputPath);
    /* 旧合同（无 lineStyle）的编码滤镜必须与旧路径逐字相同。 */
    expect(arg(ffmpegArgs, ffmpegArgs.indexOf("-vf") + 1)).toBe("vignette=angle=PI/5");
    /* 成功即清帧：长片逐镜帧目录会撑满磁盘（1080p 每镜上百 MB）。 */
    expect(existsSync(path.join(root, "renders", "shot-1", "frames"))).toBe(false);
  });

  it("编码滤镜：无颗粒保持暗角；dots 网点 / watercolor 水彩边缘各叠确定性噪声", () => {
    expect(videoFiltersForOutline({ paperGrain: 0, paperMode: "dots" })).toBe(
      "vignette=angle=PI/5",
    );
    expect(videoFiltersForOutline({ paperGrain: 0.2, paperMode: "dots" })).toBe(
      "vignette=angle=PI/5,noise=alls=4:allf=p:all_seed=7",
    );
    expect(videoFiltersForOutline({ paperGrain: 0.3, paperMode: "watercolor" })).toBe(
      "vignette=angle=PI/5,gblur=sigma=0.5,noise=alls=6:allf=u:all_seed=7",
    );
  });

  it("载荷目录默认值可由 COMFYAPP_BLENDER_ENGINE 覆盖", () => {
    const previous = process.env["COMFYAPP_BLENDER_ENGINE"];
    process.env["COMFYAPP_BLENDER_ENGINE"] = "D:/custom/blender-payload";
    try {
      expect(resolveBlenderEngineDir("G:/co")).toBe("D:/custom/blender-payload");
      delete process.env["COMFYAPP_BLENDER_ENGINE"];
      expect(resolveBlenderEngineDir("G:/co")).toBe(
        path.join("G:/co", "scripts", "renderer", "blender"),
      );
    } finally {
      if (previous === undefined) {
        delete process.env["COMFYAPP_BLENDER_ENGINE"];
      } else {
        process.env["COMFYAPP_BLENDER_ENGINE"] = previous;
      }
    }
  });
});
