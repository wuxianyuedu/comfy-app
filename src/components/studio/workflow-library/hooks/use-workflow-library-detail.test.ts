import { describe, expect, it } from "vitest";

import { snapshotActionsVisibleToDev } from "./use-workflow-library-detail";

describe("快照按钮的开发版门控（#5664）", () => {
  it("只有开发构建显示「存为官方版 / 存为在线版」", () => {
    expect(snapshotActionsVisibleToDev("development")).toBe(true);
    /* 正式包与测试环境都不显示：正式分发没有源码基线，测试也不该冒出维护入口。 */
    expect(snapshotActionsVisibleToDev("production")).toBe(false);
    expect(snapshotActionsVisibleToDev("test")).toBe(false);
    expect(snapshotActionsVisibleToDev(undefined)).toBe(false);
  });
});
