/** P3 可测部分：四类几何 QA（穿模 / 脚滑 / 抖动 / 突现）+ RenderPlan 编译。 */
import { describe, expect, it } from "vitest";

import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { checkGeometry } from "~/lib/codefilm/geometry-qa";
import { checkContract } from "~/lib/codefilm/qa-rules";
import { compileRenderPlan } from "~/lib/codefilm/render-plan";

/** 测试用可变合同形状：各字段本身就是 Record / 数组，构造变体无需窄化断言。 */
type Vec = { x: number; y: number; z: number };
type MutableLayout = Array<{
  bounds?: { height: number; width: number };
  id: string;
  kind: string;
  position: Vec;
}>;
type MutableShot = {
  actionBeats: Array<Record<string, unknown>>;
  characterIds: Array<string>;
  description: string;
  duration: number;
  id: string;
  index: number;
};
type MutableContract = {
  layout: MutableLayout;
  meta: Record<string, unknown>;
  renderBackend: string;
  shots: Array<MutableShot>;
  timeline: {
    shots: Array<Record<string, unknown>>;
    totalFrames: number;
  };
};

/** 基础合同：两个角色站位错开，一镜一动作，comfy 后端。 */
function base(): MutableContract {
  return {
    meta: { title: "打斗", fps: 24 },
    layout: [
      {
        id: "hero",
        kind: "character",
        position: { x: 0, y: 0, z: 0 },
        bounds: { width: 1, height: 2 },
      },
      {
        id: "foe",
        kind: "character",
        position: { x: 6, y: 0, z: 0 },
        bounds: { width: 1, height: 2 },
      },
    ],
    shots: [
      {
        id: "s1",
        index: 0,
        description: "对峙",
        duration: 1,
        characterIds: ["hero", "foe"],
        actionBeats: [
          { t: 0, actorId: "hero", action: "挥拳", actionRef: "punch", targetId: "foe" },
        ],
      },
    ],
    timeline: {
      totalFrames: 24,
      shots: [{ shotId: "s1", startFrame: 0, endFrame: 24 }],
    },
    renderBackend: "comfy",
  };
}

describe("codefilm / geometry QA", () => {
  it("合法合同四类检测零问题", () => {
    expect(checkGeometry(codeFilmContractSchema.parse(base()))).toEqual([]);
  });

  it("穿模：两个有边界实体站位重叠被拒", () => {
    const raw = base();
    raw.layout[1]!.position = { x: 0, y: 0, z: 0 };
    const issues = checkGeometry(codeFilmContractSchema.parse(raw));
    expect(issues.some((i) => i.message.includes("穿模"))).toBe(true);
  });

  it("脚滑：位移招式无前置命中被拒", () => {
    const raw = base();
    raw.shots[0]!.actionBeats = [
      { t: 0, actorId: "foe", action: "被击退", actionRef: "knockback" },
    ];
    const issues = checkGeometry(codeFilmContractSchema.parse(raw));
    expect(issues.some((i) => i.message.includes("脚滑"))).toBe(true);
  });

  it("抖动：同一帧同一角色不同姿态被拒", () => {
    const raw = base();
    raw.shots[0]!.actionBeats = [
      {
        t: 0,
        actorId: "hero",
        action: "自定义",
        keyframes: [
          { t: 0, pose: "姿态甲" },
          { t: 0, pose: "姿态乙" },
        ],
      },
    ];
    const issues = checkGeometry(codeFilmContractSchema.parse(raw));
    expect(issues.some((i) => i.message.includes("抖动"))).toBe(true);
  });

  it("突现：节拍引用未在 characterIds 声明的角色被拒", () => {
    const raw = base();
    raw.shots[0]!.characterIds = ["hero"];
    const issues = checkGeometry(codeFilmContractSchema.parse(raw));
    expect(issues.some((i) => i.message.includes("突现"))).toBe(true);
  });

  it("几何 QA 只在 code 后端接入，comfy 路径不误判重叠", () => {
    const raw = base();
    raw.layout[1]!.position = { x: 0, y: 0, z: 0 };
    expect(checkContract(codeFilmContractSchema.parse(raw)).ok).toBe(true);
    raw.renderBackend = "code";
    expect(checkContract(codeFilmContractSchema.parse(raw)).ok).toBe(false);
  });
});

describe("codefilm / RenderPlan", () => {
  it("合同编译成实体 + 帧指令，全部为声明式数据", () => {
    const plan = compileRenderPlan(codeFilmContractSchema.parse(base()));
    expect(plan.entities).toHaveLength(2);
    expect(plan.entities[0]).toMatchObject({ id: "hero", kind: "box" });
    expect(plan.frames.length).toBeGreaterThan(0);
    expect(plan.frames[0]).toMatchObject({ frame: 0, shotId: "s1" });
    expect(plan.totalFrames).toBe(24);
  });

  it("计划不含可执行代码字段", () => {
    const plan = compileRenderPlan(codeFilmContractSchema.parse(base()));
    const json = JSON.stringify(plan);
    expect(json).not.toContain("function");
    expect(json).not.toContain("eval");
  });

  it("bounds 缺省时用 1×1 占位，场景实体映射成球", () => {
    const raw = base();
    raw.layout = [
      { id: "hero", kind: "character", position: { x: 0, y: 0, z: 0 } },
      { id: "chair", kind: "prop", position: { x: 3, y: 0, z: 0 } },
    ];
    const plan = compileRenderPlan(codeFilmContractSchema.parse(raw));
    expect(plan.entities[0]?.size).toEqual({ height: 1, width: 1 });
    expect(plan.entities[1]?.kind).toBe("sphere");
  });

  it("穿模检测跳过无 bounds 的实体与不同平面的实体", () => {
    const raw = base();
    raw.layout = [
      { id: "hero", kind: "character", position: { x: 0, y: 0, z: 0 } },
      {
        id: "foe",
        kind: "character",
        position: { x: 0, y: 0, z: 5 },
        bounds: { width: 1, height: 2 },
      },
    ];
    expect(checkGeometry(codeFilmContractSchema.parse(raw))).toEqual([]);
  });
});
