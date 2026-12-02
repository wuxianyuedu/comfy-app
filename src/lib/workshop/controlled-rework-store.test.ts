/**
 * 受控返修落 G-QA-VER 版本库（ISSUE #5506 / #5593）：新版本、不覆盖原产物、不抹历史。
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  getContentVersionSnapshot,
  resetContentVersionStoreForTest,
} from "./content-version-store";
import { planRework, type ReworkInput } from "./controlled-rework";
import { recordReworkVersion } from "./controlled-rework-store";

afterEach(resetContentVersionStoreForTest);

function baseInput(overrides: Partial<ReworkInput> = {}): ReworkInput {
  return {
    kind: "local-redraw",
    shotId: "shot-1",
    originalTaskId: "task-orig",
    originalSnapshot: { seed: 1, mode: "img2video", composition: { shotType: "medium" } },
    newTaskId: "task-new",
    createdAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("recordReworkVersion", () => {
  it("versionInput=null（未给 newVersionId）→ false、不写库", () => {
    expect(recordReworkVersion(planRework(baseInput()))).toBe(false);
    expect(getContentVersionSnapshot().versions).toEqual([]);
  });

  it("落一个新版本：父=原版本、不抹历史、不覆盖原产物", () => {
    // 先有原版本 v1
    expect(
      recordReworkVersion(
        planRework(baseInput({ newVersionId: "seed-v", reason: "原始", entityId: "shot-1" })),
      ),
    ).toBe(true);
    const before = getContentVersionSnapshot().versions;
    const originalVersion = before.at(-1)?.version;

    const plan = planRework(
      baseInput({
        newVersionId: "rework-v",
        originalVersion,
        entityId: "shot-1",
        reason: "局部重绘返修",
        overrides: { seed: 9 },
      }),
    );
    const ok = recordReworkVersion(plan);
    expect(ok).toBe(true);

    const after = getContentVersionSnapshot().versions;
    expect(after.length).toBe(before.length + 1);
    // 原版本不被改写
    expect(after.slice(0, before.length)).toEqual(before);
    const added = after.at(-1);
    expect(added?.parentVersion).toBe(originalVersion);
    expect(added?.kind).toBe("shot");
    expect(added?.entityId).toBe("shot-1");
    expect(added?.reason).toBe("局部重绘返修");
    // 不覆盖原产物：原 seed 在原版本里仍为 1
    const original = after.find((v) => v.version === originalVersion);
    expect(original?.snapshot).toMatchObject({ seed: 1 });
  });
});
