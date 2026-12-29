/** 合同 v2 + 程序化渲染作业的纯逻辑测试（P4-A）。
 *
 *  三条线：合同 schema（v2 带默认值、旧合同不受影响）、QA（只在带 render 块时判、
 *  每条错带字段路径）、作业映射（预设展开 / 度→弧度 / 动作参数合并 / 帧数与尺寸）。
 */
import { describe, expect, it } from "vitest";

import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { checkContract } from "~/lib/codefilm/qa-rules";
import { BlenderJobError, blenderJobSchema, compileBlenderJob } from "~/lib/codefilm/blender-job";
import {
  BUILTIN_PALETTES,
  BUILTIN_SETS,
  BUILTIN_SKIES,
  findPalette,
} from "~/lib/codefilm/builtins";

/** 可变夹具：各字段本身就是 Record，便于构造非法输入而不用在用例里到处断言。 */
type MutableContract = {
  meta: Record<string, unknown>;
  props: Array<Record<string, unknown>>;
  qaRules: Record<string, unknown>;
  render: Record<string, unknown>;
  renderBackend: string;
  sets: Array<Record<string, unknown>>;
  shots: Array<Record<string, unknown>>;
  timeline: { shots: Array<Record<string, unknown>>; totalFrames: number };
};

/** 一份单镜合法合同：窗边房间预设 + 一张会折的红纸。 */
function blenderContract(): MutableContract {
  return {
    meta: { fps: 24, title: "纸鹤测试" },
    props: [
      {
        color: "#d7263d",
        id: "sheet",
        kind: "sheet",
        position: { x: 0, y: 1.6, z: 0.05 },
        size: 0.7,
      },
    ],
    qaRules: { maxFrames: 500, maxShots: 8 },
    render: {
      backend: "blender",
      outlineWidth: 2,
      paletteRef: "paper_red",
      setPresetRefs: ["window_room"],
      size: "640x360",
      samples: 8,
      skyRef: "dusk",
    },
    renderBackend: "code",
    sets: [],
    shots: [
      {
        actions: [{ actionRef: "fold", actorId: "sheet", params: { angle: 150 }, t: 0.5 }],
        cameraSpec: {
          lens: 40,
          position: { x: 1, y: 0.2, z: 0.6 },
          target: { x: 0, y: 1.6, z: 0.1 },
        },
        duration: 3,
        id: "s1",
        index: 0,
      },
    ],
    timeline: { shots: [{ endFrame: 72, shotId: "s1", startFrame: 0 }], totalFrames: 72 },
  };
}

describe("codefilm / 合同 v2", () => {
  it("旧合同（无 render 块）逐字段等价：不补 render、镜头无机位也能过", () => {
    const legacy = {
      meta: { title: "旧片" },
      renderBackend: "comfy",
      shots: [{ duration: 2, id: "s1", index: 0 }],
      timeline: { shots: [{ endFrame: 48, shotId: "s1", startFrame: 0 }], totalFrames: 48 },
    };
    const contract = codeFilmContractSchema.parse(legacy);
    expect(contract.render).toBeUndefined();
    expect(contract.sets).toEqual([]);
    expect(contract.props).toEqual([]);
    expect(contract.shots[0]?.actions).toEqual([]);
    expect(checkContract(contract)).toEqual({ issues: [], ok: true });
  });

  it("v2 合同解析成功：render 默认值补齐、镜头带机位与动作", () => {
    const contract = codeFilmContractSchema.parse(blenderContract());
    expect(contract.render?.backend).toBe("blender");
    expect(contract.render?.outlineColor).toBe("#3a1620");
    expect(contract.render?.bloom).toBeUndefined();
    expect(contract.shots[0]?.cameraSpec?.lens).toBe(40);
    expect(contract.props[0]?.rotationDeg).toEqual({ x: 0, y: 0, z: 0 });
    expect(checkContract(contract)).toEqual({ issues: [], ok: true });
  });

  it("非法颜色 / 尺寸写法在字段路径上报错", () => {
    const raw = blenderContract();
    raw.render["paletteRef"] = undefined;
    raw.render["palette"] = { base: "red", id: "x" };
    const bad = codeFilmContractSchema.safeParse(raw);
    expect(bad.success).toBe(false);
    expect(
      bad.success ? [] : bad.error.issues.some((i) => i.path.join(".").includes("palette")),
    ).toBe(true);

    const raw2 = blenderContract();
    raw2.render["size"] = "1280*720";
    const bad2 = codeFilmContractSchema.safeParse(raw2);
    expect(bad2.success).toBe(false);
  });
});

describe("codefilm / QA v2", () => {
  it("Blender 后端缺机位被拒绝，且路径指到 shots[0].cameraSpec", () => {
    const raw = blenderContract();
    raw.shots = [{ ...raw.shots[0], cameraSpec: undefined }];
    const contract = codeFilmContractSchema.parse(raw);
    const report = checkContract(contract);
    expect(report.ok).toBe(false);
    expect(report.issues.some((i) => i.path === "shots[0].cameraSpec")).toBe(true);
  });

  it("未知预设 / 未知动作 / 未知参数键逐条报路径", () => {
    const raw = blenderContract();
    raw.render["paletteRef"] = "no-such-palette";
    raw.render["setPresetRefs"] = ["no-such-set"];
    raw.shots = [
      {
        ...raw.shots[0],
        actions: [{ actionRef: "moonwalk", actorId: "sheet", t: 0 }],
      },
    ];
    const contract = codeFilmContractSchema.parse(raw);
    const paths = checkContract(contract).issues.map((i) => i.path);
    expect(paths).toContain("render.paletteRef");
    expect(paths).toContain("render.setPresetRefs[0]");
    expect(paths).toContain("shots[0].actions[0].actionRef");

    const raw2 = blenderContract();
    raw2.shots = [
      {
        ...raw2.shots[0],
        actions: [{ actionRef: "fold", actorId: "sheet", params: { wobble: 1 }, t: 0 }],
      },
    ];
    const paths2 = checkContract(codeFilmContractSchema.parse(raw2)).issues.map((i) => i.path);
    expect(paths2).toContain("shots[0].actions[0].params.wobble");
  });

  it("道具引用与时间越界被拒绝", () => {
    const raw = blenderContract();
    raw.shots = [
      {
        ...raw.shots[0],
        actions: [{ actionRef: "fold", actorId: "ghost", t: 9 }],
      },
    ];
    const report = checkContract(codeFilmContractSchema.parse(raw));
    const paths = report.issues.map((i) => i.path);
    expect(paths).toContain("shots[0].actions[0].actorId");
    expect(paths).toContain("shots[0].actions[0].t");
  });

  it("道具 id 重复被拒绝", () => {
    const raw = blenderContract();
    const prop = raw.props[0] ?? {};
    raw.props = [prop, { ...prop }];
    const paths = checkContract(codeFilmContractSchema.parse(raw)).issues.map((i) => i.path);
    expect(paths).toContain("props[1].id");
  });
});

/** 所有场景件的旋转都为零（拆到模块级：用例里再套一层回调会触发嵌套上限）。 */
function allZeroRotations(sets: Array<{ rotation: [number, number, number] }>): boolean {
  return sets.every((piece) => piece.rotation.every((value) => value === 0));
}

describe("codefilm / blender-job", () => {
  it("没有机位边界的场景预设 ⇒ camera.bounds 为 null（不钳制）", () => {
    const raw = blenderContract();
    raw.render["setPresetRefs"] = ["cloud_floor"];
    const job = compileBlenderJob(codeFilmContractSchema.parse(raw), "s1");
    expect(job.camera.bounds).toBeNull();
  });

  it("作业映射：预设展开、度→弧度、动作参数合并、帧数与尺寸", () => {
    const contract = codeFilmContractSchema.parse(blenderContract());
    const job = compileBlenderJob(contract, "s1");
    expect(job.version).toBe(1);
    expect(job.fps).toBe(24);
    expect(job.frames).toBe(72);
    expect(job.size).toEqual([640, 360]);
    expect(job.samples).toBe(8);
    expect(job.camera.lens).toBe(40);
    expect(job.camera.fstop).toBeNull();
    // 机位安全边界来自预设（室内：后墙内侧到窗墙内侧），驱动据此钳制运镜
    expect(job.camera.bounds).toEqual({
      max: [2.2, 1.6, 1.85],
      min: [-2.2, -2.42, 0.3],
    });
    // 内置 window_room 展开成场景件与灯
    expect(job.sets.length).toBeGreaterThanOrEqual(BUILTIN_SETS[0]?.pieces.length ?? 0);
    expect(job.lights).toHaveLength(2);
    expect(job.lights.some((l) => l.keyLight)).toBe(true);
    // 配色与天穹来自预设；天穹里的 x/y/z 保持对象形状（驱动按字段读）
    expect(job.palette.base).toBe(findPalette("paper_red")?.base);
    expect(job.sky["id"]).toBe("dusk");
    // 动作参数：内置 angle=180 被合同覆盖成 150，其余键补默认
    expect(job.props[0]?.actions[0]).toMatchObject({
      duration: 4,
      id: "fold",
      params: { angle: 150, hinge: 0 },
      t: 0.5,
    });
    // 度→弧度：旋转默认 0，场景件也应为 0
    expect(allZeroRotations(job.sets)).toBe(true);
    // 作业本身能过作业 schema（compile 内部已 parse 一次，这里再显式验一次）
    expect(blenderJobSchema.safeParse(job).success).toBe(true);
  });

  it("内联场景 + 内联配色/天穹也走同一条映射", () => {
    const raw = blenderContract();
    raw.render["setPresetRefs"] = [];
    raw.render["paletteRef"] = undefined;
    raw.render["palette"] = { base: "#d7263d", id: "inline" };
    raw.render["skyRef"] = undefined;
    raw.render["sky"] = { id: "inline-sky" };
    raw.render["lights"] = [
      {
        color: "#ffe3c4",
        direction: { x: -0.5, y: -0.6, z: 0.62 },
        keyLight: true,
        strength: 0.55,
      },
    ];
    raw.sets = [
      {
        color: "#e9d7c0",
        id: "wall",
        kind: "box",
        position: { x: 0, y: 0, z: 1 },
        size: { x: 2, y: 2, z: 0.2 },
      },
    ];
    const job = compileBlenderJob(codeFilmContractSchema.parse(raw), "s1");
    expect(job.sets.map((s) => s.id)).toEqual(["wall"]);
    expect(job.palette.base).toBe("#d7263d");
    expect(job.sky["id"]).toBe("inline-sky");
    expect(job.lights.length).toBeGreaterThan(0);
  });

  it("缺 render 块 / 后端不是 blender / 未知镜头都抛 BlenderJobError", () => {
    const legacy = codeFilmContractSchema.parse({
      meta: { title: "旧片" },
      shots: [{ duration: 2, id: "s1", index: 0 }],
      timeline: { shots: [{ endFrame: 48, shotId: "s1", startFrame: 0 }], totalFrames: 48 },
    });
    expect(() => compileBlenderJob(legacy, "s1")).toThrow(BlenderJobError);

    const raw = blenderContract();
    raw.render["backend"] = "three";
    const contract = codeFilmContractSchema.parse(raw);
    expect(() => compileBlenderJob(contract, "s1")).toThrow(/只给 blender 后端用/);
    raw.render["backend"] = "blender";
    const ok = codeFilmContractSchema.parse(raw);
    expect(() => compileBlenderJob(ok, "nope")).toThrow(/没有镜头 nope/);
  });

  it("内置注册表自洽：三套表都有唯一 id", () => {
    const ids = (rows: ReadonlyArray<{ id: string }>) => rows.map((row) => row.id);
    expect(new Set(ids(BUILTIN_PALETTES)).size).toBe(BUILTIN_PALETTES.length);
    expect(new Set(ids(BUILTIN_SETS)).size).toBe(BUILTIN_SETS.length);
    expect(new Set(ids(BUILTIN_SKIES)).size).toBe(BUILTIN_SKIES.length);
    expect(BUILTIN_SKIES.every((sky) => sky.id.length > 0)).toBe(true);
  });
  it("配乐 musicRef：只接受内置预设 dusk / night，none 与未知值被拒", () => {
    const raw = blenderContract();
    raw.render["musicRef"] = "night";
    expect(codeFilmContractSchema.parse(raw).render?.musicRef).toBe("night");
    raw.render["musicRef"] = "none";
    expect(codeFilmContractSchema.safeParse(raw).success).toBe(false);
    raw.render["musicRef"] = "jazz";
    expect(codeFilmContractSchema.safeParse(raw).success).toBe(false);
  });
});
