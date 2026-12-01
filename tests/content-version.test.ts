/**
 * 统一版本模型纯判据（ISSUE #5503）：版本栈、锁定、回滚、分支试拍与 diff。
 * 视图与本机版本库共用这一份判据，不在 UI 里另算。
 */
import { describe, expect, it } from "vitest";

import {
  appendVersion,
  branchFrom,
  diffVersions,
  hasDiff,
  nextVersionNumber,
  normalizeVersion,
  normalizeVersions,
  rollbackTo,
  setLocked,
  versionStackOf,
  type ContentVersion,
} from "~/lib/workshop/content-version";

const at = "2026-12-01T00:00:00.000Z";

function v(
  version: number,
  snapshot: unknown,
  extra: Partial<ContentVersion> = {},
): ContentVersion {
  return {
    author: "本机",
    createdAt: at,
    entityId: "shot-1",
    id: `v${version}`,
    kind: "shot",
    locked: false,
    reason: `第 ${version} 版`,
    snapshot,
    version,
    ...extra,
  };
}

describe("版本归一与版本栈", () => {
  it("脏记录跳过，整库按 version 稳定排序", () => {
    expect(normalizeVersion("bad")).toBeNull();
    expect(normalizeVersions([v(2, {}), "bad", v(1, {})]).map((x) => x.version)).toEqual([1, 2]);
  });

  it("版本号严格递增；同对象的版本栈新→旧，分支单独成栈", () => {
    const versions = [v(1, {}, { branch: undefined }), v(2, {}, { branch: "试拍A" }), v(3, {})];
    expect(nextVersionNumber(versions)).toBe(4);
    expect(versionStackOf(versions, "shot", "shot-1").map((x) => x.version)).toEqual([3, 1]);
    expect(versionStackOf(versions, "shot", "shot-1", "试拍A").map((x) => x.version)).toEqual([2]);
    expect(versionStackOf(versions, "scene", "shot-1")).toEqual([]);
  });
});

describe("版本写入", () => {
  it("原因必填；父版本锁定不能继续改；不改原数组", () => {
    const base = [v(1, { prompt: "a" })];
    expect(
      appendVersion(base, {
        author: "本机",
        createdAt: at,
        entityId: "shot-1",
        id: "v2",
        kind: "shot",
        reason: "  ",
        snapshot: {},
      }),
    ).toBeNull();
    expect(
      appendVersion(base, {
        author: "本机",
        createdAt: at,
        entityId: "shot-1",
        id: "v2",
        kind: "shot",
        parentVersion: 1,
        reason: "改构图",
        snapshot: {},
      })?.map((x) => x.version),
    ).toEqual([1, 2]);
    expect(base).toHaveLength(1);

    const locked = [v(1, {}, { locked: true })];
    expect(
      appendVersion(locked, {
        author: "本机",
        createdAt: at,
        entityId: "shot-1",
        id: "v2",
        kind: "shot",
        parentVersion: 1,
        reason: "继续改",
        snapshot: {},
      }),
    ).toBeNull();
  });

  it("锁定 / 解锁只改目标，找不到 id 原样返回", () => {
    const base = [v(1, {}), v(2, {})];
    const locked = setLocked(base, "v1", true);
    expect(locked[0]?.locked).toBe(true);
    expect(locked[1]?.locked).toBe(false);
    expect(setLocked(locked, "missing", true)).toEqual(locked);
    expect(setLocked(locked, "v1", false)[0]?.locked).toBe(false);
  });

  it("回滚复制目标快照为新版本，不抹历史；目标存在且原因必填", () => {
    const base = [v(1, { prompt: "a" }), v(2, { prompt: "b" })];
    const next = rollbackTo(base, "v1", { createdAt: at, id: "v3", reason: "回到首版" });
    expect(next).not.toBeNull();
    expect(next?.[2]).toMatchObject({ parentVersion: 1, snapshot: { prompt: "a" }, version: 3 });
    expect(base).toHaveLength(2);
    expect(rollbackTo(base, "missing", { createdAt: at, id: "v3", reason: "x" })).toBeNull();
    expect(rollbackTo(base, "v1", { createdAt: at, id: "v3", reason: "  " })).toBeNull();
  });

  it("分支试拍标记 branch，主线版本不受影响", () => {
    const base = [v(1, { prompt: "a" })];
    const next = branchFrom(base, "v1", {
      branch: "试拍A",
      createdAt: at,
      id: "v2",
      reason: "换个构图",
    });
    expect(next?.[1]).toMatchObject({ branch: "试拍A", parentVersion: 1, version: 2 });
    /* 主线只含原版；试拍版在独立分支栈里，不污染主线。 */
    expect(versionStackOf(next ?? [], "shot", "shot-1").map((x) => x.version)).toEqual([1]);
    expect(versionStackOf(next ?? [], "shot", "shot-1", "试拍A").map((x) => x.version)).toEqual([
      2,
    ]);
    expect(
      branchFrom(base, "v1", { branch: "  ", createdAt: at, id: "v2", reason: "x" }),
    ).toBeNull();
  });
});

describe("版本 diff", () => {
  it("键路径级新增 / 改动 / 删除，结果稳定排序", () => {
    const diff = diffVersions(
      { prompt: "旧", seed: 1, ref: ["a", "b"] },
      { prompt: "新", ref: ["a", "c"], model: "flux" },
    );
    expect(diff.added).toEqual(["model"]);
    expect(diff.changed).toEqual(["prompt", "ref[1]"]);
    expect(diff.removed).toEqual(["seed"]);
    expect(hasDiff(diff)).toBe(true);
  });

  it("同快照 diff 为空", () => {
    expect(hasDiff(diffVersions({ a: 1 }, { a: 1 }))).toBe(false);
  });
});
