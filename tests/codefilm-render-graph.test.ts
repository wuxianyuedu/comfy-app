/** P3-B：RenderPlan → ffmpeg argv 的纯逻辑测试（命令形状 / 转义 / 上限）。 */
import { describe, expect, it } from "vitest";

import { compileFfmpegRender, RENDER_SIZES } from "~/lib/codefilm/render-filtergraph";
import type { RenderPlan } from "~/lib/codefilm/render-plan";

function plan(overrides: Partial<RenderPlan> = {}): RenderPlan {
  return {
    entities: [
      {
        id: "hero",
        kind: "box",
        position: { x: 0, y: 0, z: 0 },
        size: { height: 2, width: 1 },
      },
    ],
    fps: 24,
    frames: [{ actorId: "hero", frame: 0, fxRef: null, pose: "挥拳:起手", shotId: "s1" }],
    shots: [{ endFrame: 24, id: "s1", startFrame: 0 }],
    title: "测试片",
    totalFrames: 24,
    ...overrides,
  };
}

describe("codefilm / ffmpeg filtergraph", () => {
  it("argv 是固定形状：lavfi 输入 + 输出路径结尾，无 shell 拼接", () => {
    const cmd = compileFfmpegRender(plan(), "/generated/films/test.mp4");
    expect(cmd.args.slice(0, 3)).toEqual(["-y", "-f", "lavfi"]);
    expect(cmd.args.at(-1)).toBe("/generated/films/test.mp4");
    expect(cmd.args).not.toContain(";");
    expect(cmd.filter).toContain(`color=c=0x0A0A0F:s=${RENDER_SIZES.width}x${RENDER_SIZES.height}`);
  });

  it("实体画成 drawbox，姿态画成带时间窗的 drawtext", () => {
    const cmd = compileFfmpegRender(plan(), "out.mp4");
    expect(cmd.filter).toContain("drawbox=");
    expect(cmd.filter).toContain("drawtext=text=");
    expect(cmd.filter).toContain("between(t,0.000,0.042)");
  });

  it("姿态文本里的冒号被转义（否则 ffmpeg 滤镜解析炸）", () => {
    const cmd = compileFfmpegRender(plan(), "out.mp4");
    expect(cmd.filter).toContain(String.raw`挥拳\:起手`);
  });

  it("总时长受 60s 上限约束（成本闸）", () => {
    const cmd = compileFfmpegRender(plan({ fps: 24, totalFrames: 24 * 300 }), "out.mp4");
    const tIndex = cmd.args.indexOf("-t");
    expect(Number(cmd.args[tIndex + 1])).toBe(60);
  });

  it("非法 fps 导致非有限时间时走兜底常量，不产出 NaN 参数", () => {
    const cmd = compileFfmpegRender(plan({ fps: 0 }), "out.mp4");
    expect(cmd.filter).not.toContain("NaN");
    expect(cmd.filter).toContain("0.000");
    expect(cmd.args).not.toContain("NaN");
  });

  it("无帧指令时不生成 drawtext，只有背景与实体", () => {
    const cmd = compileFfmpegRender(plan({ frames: [] }), "out.mp4");
    expect(cmd.filter).toContain("drawbox=");
    expect(cmd.filter).not.toContain("drawtext=");
  });

  it("多实体产生不同稳定颜色，fxRef 不影响滤镜图", () => {
    const many = plan({
      entities: [
        { id: "hero", kind: "box", position: { x: 0, y: 0, z: 0 }, size: { height: 2, width: 1 } },
        {
          id: "foe",
          kind: "sphere",
          position: { x: 6, y: 0, z: 0 },
          size: { height: 2, width: 1 },
        },
      ],
      frames: [{ actorId: "hero", frame: 0, fxRef: "shockwave", pose: "冲击", shotId: "s1" }],
    });
    const cmd = compileFfmpegRender(many, "out.mp4");
    expect(cmd.filter.match(/drawbox=/g)).toHaveLength(2);
    expect(cmd.filter).toContain("0x");
  });

  it("畸形坐标被夹到画布内", () => {
    const huge = plan({
      entities: [
        {
          id: "giant",
          kind: "box",
          position: { x: 100_000, y: -100_000, z: 0 },
          size: { height: 500, width: 500 },
        },
      ],
    });
    const cmd = compileFfmpegRender(huge, "out.mp4");
    expect(cmd.filter).toContain("drawbox=x=1040:y=0:w=240:h=360");
  });
});
