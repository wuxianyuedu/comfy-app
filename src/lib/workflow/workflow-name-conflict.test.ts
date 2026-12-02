/**
 * 转本地同名冲突纯判据（ISSUE #5659）契约。
 */
import { describe, expect, it } from "vitest";

import {
  isLocalDiskWorkflowName,
  sameWorkflowName,
  uniqueWorkflowName,
  workflowNameKey,
} from "./workflow-name-conflict";

describe("sameWorkflowName", () => {
  it("trim 后逐字比较，空名不算同名", () => {
    expect(sameWorkflowName(" a ", "a")).toBe(true);
    expect(sameWorkflowName("a", "b")).toBe(false);
    expect(sameWorkflowName("", "")).toBe(false);
    expect(sameWorkflowName(null, null)).toBe(false);
  });
});

describe("isLocalDiskWorkflowName", () => {
  it("只认本地磁盘行（sourcePath 非空）且同名", () => {
    expect(isLocalDiskWorkflowName({ name: "x", sourcePath: "/p/x.json" }, "x")).toBe(true);
    expect(isLocalDiskWorkflowName({ name: "x", sourcePath: null }, "x")).toBe(false);
    expect(isLocalDiskWorkflowName({ name: "x", sourcePath: "" }, "x")).toBe(false);
    expect(isLocalDiskWorkflowName({ name: "y", sourcePath: "/p/y.json" }, "x")).toBe(false);
  });
});

describe("uniqueWorkflowName", () => {
  it("不冲突原样返回；冲突追加 (n) 取最小可用", () => {
    expect(uniqueWorkflowName("x", ["y"])).toBe("x");
    expect(uniqueWorkflowName("x", ["x"])).toBe("x (2)");
    expect(uniqueWorkflowName("x", ["x", "x (2)"])).toBe("x (3)");
    expect(uniqueWorkflowName("x", ["x", "x (3)"])).toBe("x (2)");
    expect(uniqueWorkflowName("", ["x"])).toBe("workflow");
  });
});

describe("workflowNameKey", () => {
  it("非字符串按空串", () => {
    expect(workflowNameKey(undefined)).toBe("");
    expect(workflowNameKey(42)).toBe("");
  });
});
