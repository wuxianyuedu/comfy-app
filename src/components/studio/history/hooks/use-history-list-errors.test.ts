/**
 * 列表 / 详情失败态的**纯派生**契约（ISSUE #5697）：失败 ≠ 没有记录 ≠ 不存在。
 *
 * 这一层刻意不碰 React —— 判据（哪一条算「服务不可达」、哪一条算「确实不存在」）
 * 是纯函数，可直接单测；hook 侧只做接线。
 */
import { describe, expect, it } from "vitest";

import { deriveHistoryErrorState } from "./use-history-list-errors";

describe("deriveHistoryErrorState（#5697）", () => {
  it("没失败：四个字段都是空档（不冒充失败）", () => {
    const state = deriveHistoryErrorState({
      detailError: null,
      detailFailed: false,
      listError: null,
      listFailed: false,
    });
    expect(state.listError).toBeNull();
    expect(state.listUnreachable).toBe(false);
    expect(state.detailError).toBeNull();
    expect(state.detailMissing).toBe(false);
  });

  it("列表失败：给可读文案；服务不可达时另给一枚标记", () => {
    const state = deriveHistoryErrorState({
      detailError: null,
      detailFailed: false,
      listError: new Error("Failed to fetch"),
      listFailed: true,
    });
    expect(state.listError).toContain("网络请求失败");
    expect(state.listUnreachable).toBe(true);
  });

  it("业务失败不算服务不可达（那该说「这次请求有问题」）", () => {
    const state = deriveHistoryErrorState({
      detailError: null,
      detailFailed: false,
      listError: new Error("no such table: task"),
      listFailed: true,
    });
    expect(state.listError).toContain("no such table");
    expect(state.listUnreachable).toBe(false);
  });

  it("详情失败与确实不存在分开：NOT_FOUND 才算「不存在」", () => {
    const failed = deriveHistoryErrorState({
      detailError: new Error("boom"),
      detailFailed: true,
      listError: null,
      listFailed: false,
    });
    expect(failed.detailError).toBe("boom");
    expect(failed.detailMissing).toBe(false);

    const missing = deriveHistoryErrorState({
      detailError: { data: { code: "NOT_FOUND" }, message: "not found" },
      detailFailed: true,
      listError: null,
      listFailed: false,
    });
    expect(missing.detailMissing).toBe(true);
  });
});
