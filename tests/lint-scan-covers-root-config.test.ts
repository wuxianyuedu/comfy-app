import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { isRecord } from "~/lib/is-record";

/* `lint:oxlint` 末尾曾用裸名 `*.config.{js,mjs,cjs,ts}`：oxlint 对它不做 shell 式路径展开、
 * 自己也不补 `./`，名字全落空且 `Found 0 warnings` 照打，根目录配置静默不判。
 * 改成带 `./` 的 brace-glob 后又反过来把扫描面交给了 shell —— bash 会展开成根目录配置文件，
 * dash 原样传给 oxlint 找不到文件，两侧判的不是同一批文件。
 * 这里守：扫描面必须显式列出根目录配置文件（不依赖 shell 展开），且 `next.config.js`
 * 不再带 `oxlint-disable`。 */

function readString(pkg: unknown, key: string): string {
  if (isRecord(pkg) && isRecord(pkg["scripts"])) {
    const value = pkg["scripts"][key];
    return typeof value === "string" ? value : "";
  }
  return "";
}

function rootConfigFiles(): Array<string> {
  return readdirSync(".")
    .filter((name) => /^(?<base>.+)\.config\.(?<ext>js|mjs|cjs|ts)$/.test(name))
    .sort();
}

describe("lint 扫描面覆盖根目录配置", () => {
  const pkg: unknown = JSON.parse(readFileSync("package.json", "utf8"));
  const lintScript = readString(pkg, "lint:oxlint");

  it("`lint:oxlint` 存在且不依赖 shell brace-glob 展开", () => {
    expect(lintScript).not.toBe("");
    expect(lintScript).not.toContain("*.config.{js,mjs,cjs,ts}");
    expect(lintScript).not.toContain("./*.config.");
  });

  it("`lint:oxlint` 显式列出当前根目录全部配置文件", () => {
    const configs = rootConfigFiles();
    expect(configs.length).toBeGreaterThan(0);
    for (const name of configs) {
      expect(lintScript).toContain(name);
    }
  });

  it("`next.config.js` 没有 `oxlint-disable` 死豁免", () => {
    const nextConfig = readFileSync("next.config.js", "utf8");
    expect(nextConfig).not.toContain("oxlint-disable");
  });
});
