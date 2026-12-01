// @vitest-environment happy-dom
/**
 * 本机版本库的读写契约（ISSUE #5503）：store 只做存储与通知，判据走 content-version。
 * 每个用例先复位，不互相污染；localStorage 出口由 happy-dom 提供。
 */
import { beforeEach, describe, expect, it } from "vitest";

import {
  branchVersion,
  getContentVersionServerSnapshot,
  getContentVersionSnapshot,
  lockVersion,
  recordVersion,
  resetContentVersionStoreForTest,
  rollbackVersion,
} from "~/lib/workshop/content-version-store";

beforeEach(() => {
  resetContentVersionStoreForTest();
});

describe("本机版本库", () => {
  it("服务端快照恒为空库，与 SSR 首帧一致", () => {
    expect(getContentVersionServerSnapshot()).toEqual({ version: 0, versions: [] });
  });

  it("存版本要求原因；成功后版本递增，可锁定 / 解锁", () => {
    expect(recordVersion({ entityId: "s1", kind: "shot", reason: "  ", snapshot: {} })).toBe(false);
    expect(getContentVersionSnapshot().versions).toHaveLength(0);

    expect(
      recordVersion({ entityId: "s1", kind: "shot", reason: "首版", snapshot: { prompt: "a" } }),
    ).toBe(true);
    expect(
      recordVersion({ entityId: "s1", kind: "shot", reason: "改构图", snapshot: { prompt: "b" } }),
    ).toBe(true);
    const versions = getContentVersionSnapshot().versions;
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
    expect(versions[1]?.parentVersion).toBeUndefined();

    lockVersion(versions[0]!.id, true);
    expect(getContentVersionSnapshot().versions[0]?.locked).toBe(true);
    lockVersion(versions[0]!.id, false);
    expect(getContentVersionSnapshot().versions[0]?.locked).toBe(false);
  });

  it("回滚复制目标快照为新版本，分支试拍独立成栈", () => {
    recordVersion({ entityId: "s1", kind: "shot", reason: "首版", snapshot: { prompt: "a" } });
    const first = getContentVersionSnapshot().versions[0]!;
    expect(rollbackVersion(first.id, "回到首版")).toBe(true);
    const afterRollback = getContentVersionSnapshot().versions;
    expect(afterRollback[1]).toMatchObject({ parentVersion: 1, snapshot: { prompt: "a" } });

    expect(branchVersion(first.id, "试拍A", "换构图")).toBe(true);
    const versions = getContentVersionSnapshot().versions;
    expect(versions[2]?.branch).toBe("试拍A");
    expect(branchVersion(first.id, "  ", "空分支名")).toBe(false);
  });
});
