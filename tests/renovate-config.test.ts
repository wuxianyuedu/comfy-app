/**
 * `renovate.json` 的形态判据（ISSUE #5425）：钉住「每周一次 / 分组 / 不自动合并 /
 * 双锁面 / 不碰硬规则 2 的钉死项」这几条，防止后续改配置时静默松掉。
 * 真正的执行者是平台侧 Renovate（启用需外部身份），本用例只判配置形状。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CONFIG_PATH = path.resolve(import.meta.dirname, "..", "renovate.json");
const RAW = readFileSync(CONFIG_PATH, "utf8");

/** @param {unknown} value @returns {boolean} */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const parsed: unknown = JSON.parse(RAW);
if (!isRecord(parsed)) {
  throw new Error("renovate.json 不是对象");
}
const rules: Array<unknown> = Array.isArray(parsed["packageRules"]) ? parsed["packageRules"] : [];
const ruleRecords = rules.filter(isRecord);

/** @param {unknown} value @returns {boolean} */
function hasAutomergeTrue(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(hasAutomergeTrue);
  }
  if (!isRecord(value)) {
    return false;
  }
  if (value["automerge"] === true) {
    return true;
  }
  return Object.values(value).some(hasAutomergeTrue);
}

describe("renovate.json（ISSUE #5425）", () => {
  it("周排班、Asia/Shanghai、replace + conflicted，且不自动合并", () => {
    expect(parsed["$schema"]).toContain("renovatebot.com/renovate-schema.json");
    expect(parsed["timezone"]).toBe("Asia/Shanghai");
    expect(parsed["schedule"]).toEqual(["before 5am on monday"]);
    expect(parsed["rangeStrategy"]).toBe("replace");
    expect(parsed["rebaseWhen"]).toBe("conflicted");
    expect(parsed["automerge"]).toBe(false);
    expect(parsed["separateMajorMinor"]).toBe(true);
    expect(hasAutomergeTrue(parsed)).toBe(false);
  });

  it("分组：pnpm devDeps / prod 非 major、tauri(npm)、cargo(src-tauri) 四组都在", () => {
    const groups = ruleRecords
      .map((rule) => rule["groupName"])
      .filter((name): name is string => typeof name === "string");
    expect(groups).toContain("pnpm devDependencies (non-major)");
    expect(groups).toContain("pnpm dependencies (non-major)");
    expect(groups).toContain("tauri (npm)");
    expect(groups).toContain("cargo (src-tauri)");
  });

  it("双锁面都进管理面：npm 与 cargo 的 matchManagers 都在", () => {
    const managers = ruleRecords.flatMap((rule) =>
      Array.isArray(rule["matchManagers"]) ? rule["matchManagers"].map(String) : [],
    );
    expect(managers).toContain("npm");
    expect(managers).toContain("cargo");
  });

  it("不碰硬规则 2 的钉死项（minimumReleaseAge / allowBuilds / verifyDepsBeforeRun）", () => {
    expect(RAW).not.toContain("minimumReleaseAge");
    expect(RAW).not.toContain("allowBuilds");
    expect(RAW).not.toContain("verifyDepsBeforeRun");
  });
});
