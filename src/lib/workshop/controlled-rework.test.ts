/**
 * 受控返修恢复判据（ISSUE #5506 G-QA-REDO）：
 * 参数继承、追溯链、「不覆盖原产物」不变量、批量换 seed/换模型保留约束、
 * 新任务 vs 变体可读、G-QA-VER 联动、导出。
 */
import { describe, expect, it } from "vitest";

import { appendVersion, type ContentVersion } from "./content-version";
import { isPlainRecord, isUnknownArray } from "../is-record";
import {
  appendReworkVersion,
  reworkVersionRecord,
  batchChangeOnlyTouches,
  planRework,
  preservedConstraintsIntact,
  REWORK_FORM_LABEL,
  REWORK_KIND_LABEL,
  reworkExportCsv,
  reworkExportJson,
  reworkExportRow,
  reworkExportRows,
  reworkFormOf,
  reworkFormLabel,
  reworkKindLabel,
  reworkScopeLabel,
  selectReworkTargets,
  traceChain,
  type ReworkInput,
  type ReworkTaskRef,
} from "./controlled-rework";

const ORIGINAL_SNAPSHOT = {
  seed: 42,
  model: "wan2.2",
  mode: "img2video",
  composition: { shotType: "medium", aspectRatio: "16:9" },
  references: ["ref-a", "ref-b"],
  referenceImages: ["ref-a", "ref-b"],
  prompt: "雨夜霓虹",
  negativePrompt: "模糊",
  motion: "slow-push",
  size: "1280x720",
  steps: 20,
};

function baseInput(overrides: Partial<ReworkInput> = {}): ReworkInput {
  return {
    kind: "rerun",
    shotId: "shot-1",
    originalTaskId: "task-orig",
    originalSnapshot: ORIGINAL_SNAPSHOT,
    newTaskId: "task-new",
    createdAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}
describe("planRework · 参数继承", () => {
  it("无显式变更时全部继承原任务快照，changed 为空、inherited 含全部原键", () => {
    const plan = planRework(baseInput());
    expect(plan.changeSummary.changed).toEqual([]);
    expect(plan.changeSummary.inherited.sort()).toEqual(Object.keys(ORIGINAL_SNAPSHOT).sort());
    expect(plan.params).toMatchObject({ seed: 42, model: "wan2.2", mode: "img2video" });
    expect(plan.changeSummary.lines.some((l) => l.includes("参数无显式变更"))).toBe(true);
  });

  it("显式 overrides 只叠加在原快照上，其余继承；changed 记录 from→to", () => {
    const plan = planRework(baseInput({ overrides: { steps: 30, seed: 7 } }));
    expect(plan.params).toMatchObject({ steps: 30, seed: 7, model: "wan2.2", mode: "img2video" });
    const keys = plan.changeSummary.changed.map((c) => c.key).sort();
    expect(keys).toEqual(["seed", "steps"]);
    const seedChange = plan.changeSummary.changed.find((c) => c.key === "seed");
    expect(seedChange).toMatchObject({ from: 42, to: 7 });
    expect(plan.changeSummary.inherited).toContain("model");
    expect(plan.changeSummary.inherited).not.toContain("seed");
  });

  it("overrides 与原值相同不算变更", () => {
    const plan = planRework(baseInput({ overrides: { seed: 42 } }));
    expect(plan.changeSummary.changed).toEqual([]);
  });

  it("originalSnapshot 脏值收窄为空快照，不炸", () => {
    const plan = planRework(baseInput({ originalSnapshot: "not-an-object" }));
    expect(plan.original).toEqual({});
    expect(plan.params).toEqual({});
  });
});

describe("planRework · 不覆盖原产物的不变量", () => {
  it("不改入参；original 深拷贝留存；params 与 original 解耦", () => {
    const snapshot = { seed: 1, composition: { shotType: "wide" }, references: ["x"] };
    const snapshotBefore = structuredClone(snapshot);
    const input = baseInput({ originalSnapshot: snapshot, overrides: { seed: 99 } });
    const plan = planRework(input);

    expect(snapshot).toEqual(snapshotBefore); // 入参未被改动
    expect(plan.original).toEqual(snapshotBefore); // 原快照原样留存
    expect(plan.params["seed"]).toBe(99); // 变更落在新任务参数
    expect(plan.original["seed"]).toBe(1); // 原快照里的 seed 没被覆盖
    expect(plan.original).not.toBe(snapshot); // 深拷贝
    // params 与 original 解耦：改 params 不影响 original
    const paramsRefs = plan.params["references"];
    if (isUnknownArray(paramsRefs)) {
      paramsRefs.push("y");
    }
    const originalRefs = plan.original["references"];
    expect(isUnknownArray(originalRefs) ? originalRefs : null).toEqual(["x"]);
  });

  it("preservesOriginal 恒为 true；新任务 id 不复用原任务 id；parentId=原任务", () => {
    const plan = planRework(baseInput());
    expect(plan.preservesOriginal).toBe(true);
    expect(plan.newTaskId).toBe("task-new");
    expect(plan.newTaskId).not.toBe(plan.originalTaskId);
    expect(plan.parentId).toBe("task-orig");
    expect(plan.originalTaskId).toBe("task-orig");
  });

  it("无原任务 id 时 parentId=null、originalTaskId=null", () => {
    const plan = planRework(baseInput({ originalTaskId: null }));
    expect(plan.parentId).toBeNull();
    expect(plan.originalTaskId).toBeNull();
  });
});

describe("planRework · 返修形态：新任务 vs 原任务变体", () => {
  it("局部重绘 / 放大修复默认 variant（原任务变体，安全形态）", () => {
    expect(reworkFormOf("local-redraw")).toBe("variant");
    expect(reworkFormOf("upscale")).toBe("variant");
    expect(planRework(baseInput({ kind: "local-redraw" })).form).toBe("variant");
    expect(planRework(baseInput({ kind: "upscale" })).form).toBe("variant");
  });

  it("单镜重跑 / 换 seed / 换模型默认 new-task", () => {
    expect(reworkFormOf("rerun")).toBe("new-task");
    expect(reworkFormOf("reseed")).toBe("new-task");
    expect(reworkFormOf("swap-model")).toBe("new-task");
  });

  it("可显式指定 form；formReading / label 可读", () => {
    const plan = planRework(baseInput({ kind: "rerun", form: "variant" }));
    expect(plan.form).toBe("variant");
    expect(plan.formLabel).toBe("原任务变体");
    expect(plan.formReading).toBe(`${REWORK_KIND_LABEL.rerun} → 原任务变体`);
    expect(reworkFormLabel("new-task")).toBe(REWORK_FORM_LABEL["new-task"]);
    expect(reworkKindLabel("upscale")).toBe("放大修复");
    expect(reworkScopeLabel("failed-only")).toBe("仅重跑失败镜");
  });

  it("局部重绘区域归一 0~1；非 local-redraw region=null；不改原产物", () => {
    const plan = planRework(
      baseInput({ kind: "local-redraw", region: { x: -1, y: 0.5, width: 2, height: 0.3 } }),
    );
    expect(plan.region).toEqual({ x: 0, y: 0.5, width: 1, height: 0.3 });
    expect(plan.form).toBe("variant");
    expect(plan.changeSummary.lines.some((l) => l.includes("局部重绘区域"))).toBe(true);
    expect(
      planRework(baseInput({ kind: "rerun", region: { x: 0, y: 0, width: 1, height: 1 } })).region,
    ).toBeNull();
  });
});

describe("planRework · 批量换 seed / 换模型保留约束", () => {
  it("reseed：只动 seed，构图/参考图/模式等保留约束不变", () => {
    const original = baseInput().originalSnapshot;
    const plan = planRework(
      baseInput({ kind: "reseed", scope: "batch", overrides: { seed: 1234 } }),
    );
    expect(plan.kind).toBe("reseed");
    expect(plan.scope).toBe("batch");
    expect(plan.params["seed"]).toBe(1234);
    expect(preservedConstraintsIntact(original, plan.params)).toBe(true);
    expect(batchChangeOnlyTouches(original, plan.params, ["seed"])).toBe(true);
    expect(plan.changeSummary.changed.map((c) => c.key)).toEqual(["seed"]);
    expect(plan.changeSummary.preservedConstraints).toEqual(
      expect.arrayContaining([
        "mode",
        "composition",
        "references",
        "motion",
        "prompt",
        "negativePrompt",
      ]),
    );
  });

  it("swap-model：只动 model，构图/参考图/模式保留", () => {
    const original = baseInput().originalSnapshot;
    const plan = planRework(
      baseInput({ kind: "swap-model", scope: "batch", overrides: { model: "wan2.1" } }),
    );
    expect(plan.params["model"]).toBe("wan2.1");
    expect(preservedConstraintsIntact(original, plan.params)).toBe(true);
    expect(batchChangeOnlyTouches(original, plan.params, ["model"])).toBe(true);
    expect(plan.changeSummary.changed.map((c) => c.key)).toEqual(["model"]);
  });

  it("batchChangeOnlyTouches：越权变更被判否", () => {
    const original = { seed: 1, composition: { shotType: "wide" }, mode: "img2video" };
    expect(batchChangeOnlyTouches(original, { ...original, seed: 2 }, ["seed"])).toBe(true);
    expect(
      batchChangeOnlyTouches(
        original,
        { ...original, seed: 2, composition: { shotType: "close" } },
        ["seed"],
      ),
    ).toBe(false);
  });

  it("preservedConstraintsIntact：原快照没有的约束键不强制；有的必须一致", () => {
    expect(preservedConstraintsIntact({ seed: 1 }, { seed: 2 })).toBe(true);
    expect(preservedConstraintsIntact({ mode: "a" }, { mode: "b" })).toBe(false);
    expect(preservedConstraintsIntact({ mode: "a" }, {})).toBe(false);
  });
});

describe("planRework · G-QA-VER 联动", () => {
  it("给 newVersionId 时产出 appendVersion 入参：父=原版本、不抹历史、reason 非空", () => {
    const plan = planRework(
      baseInput({
        kind: "local-redraw",
        newVersionId: "ver-rework-1",
        originalVersion: 3,
        contentKind: "shot",
        entityId: "shot-1",
        reason: "肢体畸变返修",
      }),
    );
    expect(plan.versionInput).not.toBeNull();
    expect(plan.versionInput).toMatchObject({
      id: "ver-rework-1",
      kind: "shot",
      entityId: "shot-1",
      parentVersion: 3,
      reason: "肢体畸变返修",
    });
  });

  it("appendReworkVersion：新增一个版本，原版本栈不变、不抹历史", () => {
    const base: ContentVersion = {
      author: "本机",
      createdAt: "2026-11-01T00:00:00.000Z",
      entityId: "shot-1",
      id: "ver-3",
      kind: "shot",
      locked: false,
      reason: "原始",
      snapshot: { seed: 42 },
      version: 3,
    };
    const versions = appendVersion([], { ...base, id: "ver-1", snapshot: { a: 1 } }) ?? [];
    const v2 = appendVersion(versions, {
      author: "本机",
      createdAt: "2026-11-02T00:00:00.000Z",
      entityId: "shot-1",
      id: "ver-2",
      kind: "shot",
      parentVersion: 1,
      reason: "二版",
      snapshot: { a: 2 },
    });
    expect(v2).not.toBeNull();
    const before = JSON.stringify(v2);

    const plan = planRework(
      baseInput({
        newVersionId: "ver-rework",
        originalVersion: 2,
        entityId: "shot-1",
        reason: "返修",
        overrides: { seed: 9 },
      }),
    );
    const after = appendReworkVersion(v2 ?? [], plan);
    expect(after.length).toBe((v2 ?? []).length + 1);
    expect(JSON.stringify(v2)).toBe(before); // 入参不被改动
    const added = after.at(-1);
    expect(added?.id).toBe("ver-rework");
    expect(added?.parentVersion).toBe(2);
    expect(after.slice(0, -1)).toEqual(v2); // 历史不抹
  });

  it("未给 newVersionId 时 versionInput=null，appendReworkVersion 原样返回副本", () => {
    const plan = planRework(baseInput());
    expect(plan.versionInput).toBeNull();
    const versions: Array<ContentVersion> = [];
    expect(appendReworkVersion(versions, plan)).toEqual([]);
  });
});

describe("traceChain · parentId 追溯链", () => {
  const tasks: Array<ReworkTaskRef> = [
    { id: "task-orig", parentId: null, ok: true, kind: null },
    { id: "task-rerun", parentId: "task-orig", ok: false, kind: "rerun" },
    { id: "task-redraw", parentId: "task-rerun", ok: true, kind: "local-redraw" },
    { id: "task-upscale", parentId: "task-redraw", ok: true, kind: "upscale" },
  ];

  it("从自身回到根，返回 根→…→自身 顺序", () => {
    const chain = traceChain(tasks, "task-upscale");
    expect(chain.map((t) => t.id)).toEqual([
      "task-orig",
      "task-rerun",
      "task-redraw",
      "task-upscale",
    ]);
  });

  it("失败与成功都在链上有可查记录", () => {
    const chain = traceChain(tasks, "task-upscale");
    expect(chain.find((t) => t.id === "task-rerun")?.ok).toBe(false);
    expect(chain.filter((t) => t.ok === true).map((t) => t.id)).toEqual([
      "task-orig",
      "task-redraw",
      "task-upscale",
    ]);
  });

  it("防环；找不到父即止；不改入参；未知 id → 空链", () => {
    const cyclic: Array<ReworkTaskRef> = [
      { id: "a", parentId: "b" },
      { id: "b", parentId: "a" },
    ];
    const snapshot = JSON.stringify(cyclic);
    expect(
      traceChain(cyclic, "a")
        .map((t) => t.id)
        .sort(),
    ).toEqual(["a", "b"]);
    expect(JSON.stringify(cyclic)).toBe(snapshot);
    expect(traceChain(tasks, "nope")).toEqual([]);
    expect(traceChain([{ id: "x", parentId: "missing" }], "x").map((t) => t.id)).toEqual(["x"]);
  });
});

describe("selectReworkTargets · 返修范围", () => {
  const shots = [
    { id: "s1", failed: true },
    { id: "s2", failed: false },
    { id: "s3", failed: true },
  ];

  it("single-shot：仅指定镜；不存在 → 空", () => {
    expect(selectReworkTargets("single-shot", shots, "s2")).toEqual(["s2"]);
    expect(selectReworkTargets("single-shot", shots, "nope")).toEqual([]);
    expect(selectReworkTargets("single-shot", shots)).toEqual([]);
  });

  it("failed-only：仅重跑失败镜", () => {
    expect(selectReworkTargets("failed-only", shots)).toEqual(["s1", "s3"]);
  });

  it("batch：全部", () => {
    expect(selectReworkTargets("batch", shots)).toEqual(["s1", "s2", "s3"]);
  });
});

describe("导出报告 · 返修入口可读 + JSON/CSV", () => {
  it("reworkExportRow：含形态、原/新任务、parentId、变更与保留约束、不覆盖原产物", () => {
    const plan = planRework(
      baseInput({ kind: "upscale", overrides: { scale: 2 }, reason: "放大修复" }),
    );
    const row = reworkExportRow(plan);
    expect(row).toMatchObject({
      shotId: "shot-1",
      kind: "upscale",
      kindLabel: "放大修复",
      form: "variant",
      formLabel: "原任务变体",
      originalTaskId: "task-orig",
      newTaskId: "task-new",
      parentId: "task-orig",
      preservesOriginal: true,
      changedKeys: ["scale"],
    });
    expect(row.preservedConstraints.length).toBeGreaterThan(0);
    expect(row.summary.length).toBeGreaterThan(0);
  });

  it("reworkExportJson / reworkExportCsv：同源导出，CSV 含表头且转义", () => {
    const rows = reworkExportRows([planRework(baseInput({ reason: '含,逗号 "引号"' }))]);
    const jsonText = reworkExportJson(rows);
    expect(jsonText).toContain('"formLabel": "新任务"');
    const parsed: unknown = JSON.parse(jsonText);
    expect(Array.isArray(parsed)).toBe(true);

    const csv = reworkExportCsv(rows);
    const lines = csv.split("\n");
    expect(lines[0]).toContain("shotId");
    expect(lines[0]).toContain("preservesOriginal");
    expect(lines[0]).toContain("parentId");
    expect(lines[1]).toContain("true");
    expect(csv).toContain('"含,逗号 ""引号"""'); // CSV 转义
  });

  it("reworkVersionRecord：versionInput→recordVersion 入参；未给 newVersionId→null；纯函数不写库", () => {
    const plan = planRework(
      baseInput({
        newVersionId: "v",
        originalVersion: 2,
        entityId: "shot-1",
        reason: "返修",
        overrides: { seed: 9 },
      }),
    );
    const rec = reworkVersionRecord(plan);
    expect(rec).toMatchObject({
      entityId: "shot-1",
      kind: "shot",
      parentVersion: 2,
      reason: "返修",
    });
    expect(isPlainRecord(rec?.snapshot) ? rec.snapshot["seed"] : null).toBe(9);
    expect(plan.versionInput?.snapshot).toEqual(rec?.snapshot);
    expect(reworkVersionRecord(planRework(baseInput()))).toBeNull();
  });
});
