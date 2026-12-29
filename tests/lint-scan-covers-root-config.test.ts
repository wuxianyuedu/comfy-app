import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { isRecord } from "~/lib/is-record";

/* ISSUE #5573：`lint:oxlint` 末尾的 `*.config.{js,mjs,cjs,ts}` 是**裸名**，oxlint 对它
 * 不做 shell 式路径展开、自己也不补 `./`，4 个名字全落空且 `Found 0 warnings` 照打，
 * 根目录 7 份配置静默不判；而 `next.config.js` 里那条死豁免一旦被扫到就退 1。
 * 这里守：扫描面形态必须是 oxlint 能展开的 `./*.config.{...}`，且 `next.config.js`
 * 不再带 `oxlint-disable`。 */

function readString(pkg: unknown, key: string): string {
  if (isRecord(pkg) && isRecord(pkg["scripts"])) {
    const value = pkg["scripts"][key];
    return typeof value === "string" ? value : "";
  }
  return "";
}

describe("lint 扫描面覆盖根目录配置（ISSUE #5573）", () => {
  const pkg: unknown = JSON.parse(readFileSync("package.json", "utf8"));
  const lintScript = readString(pkg, "lint:oxlint");

  it("`lint:oxlint` 存在且扫 `./*.config.{js,mjs,cjs,ts}`（带 `./`，不是静默丢掉的裸名）", () => {
    expect(lintScript).not.toBe("");
    expect(lintScript).toContain("./*.config.{js,mjs,cjs,ts}");
  });

  it("不再用裸 `*.config.{...}` 扫描面", () => {
    expect(lintScript).not.toMatch(/(?<lead>^|\s)\*\.config\./);
  });

  it("`next.config.js` 没有 `oxlint-disable` 死豁免", () => {
    const nextConfig = readFileSync("next.config.js", "utf8");
    expect(nextConfig).not.toContain("oxlint-disable");
  });
});
