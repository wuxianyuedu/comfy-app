/**
 * `docs/standards/05-类型安全.md` 的编译器开关表与 `tsconfig.json` 双向对账；文档里的 TypeScript
 * 大版本必须与 `package.json` 锁定的 `typescriptN` 别名一致（只认 tsconfig / package，文档是读者面）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { isRecord } from "~/lib/is-record";

const ROOT = path.resolve(import.meta.dirname, "..");
const DOC_05 = path.join(ROOT, "docs/standards/05-类型安全.md");
const DOC_README = path.join(ROOT, "docs/standards/README.md");
const SWITCH_SECTION = "### 5.0 编译器开关清单";
const REQUIRED_SWITCHES = [
  "exactOptionalPropertyTypes",
  "noPropertyAccessFromIndexSignature",
  "noImplicitOverride",
  "noUncheckedSideEffectImports",
  "isolatedDeclarations",
];

function readCompilerOptions(): Record<string, unknown> {
  const parsed = ts.readConfigFile(path.join(ROOT, "tsconfig.json"), (file) =>
    readFileSync(file, "utf8"),
  );
  if (parsed.error) {
    throw new Error(
      `tsconfig.json 解析失败：${ts.flattenDiagnosticMessageText(parsed.error.messageText, "\n")}`,
    );
  }
  const config: unknown = parsed.config;
  if (!isRecord(config)) {
    throw new Error("tsconfig.json 解析结果不是对象");
  }
  const options = config["compilerOptions"];
  if (!isRecord(options)) {
    throw new Error("tsconfig.json 没有 compilerOptions");
  }
  return options;
}

function readDocSwitches(): Map<string, { reason: string; state: string }> {
  const text = readFileSync(DOC_05, "utf8");
  const start = text.indexOf(SWITCH_SECTION);
  if (start === -1) {
    throw new Error(`05-类型安全.md 里找不到章节「${SWITCH_SECTION}」`);
  }
  const after = text.slice(start + SWITCH_SECTION.length);
  const nextHeading = after.search(/\n#{2,3}\s/);
  const body = nextHeading === -1 ? after : after.slice(0, nextHeading);
  const rows = new Map<string, { reason: string; state: string }>();
  for (const line of body.split(/\r?\n/)) {
    const m =
      /^\|\s*`(?<name>[A-Za-z0-9_]+)`\s*\|\s*(?<state>开|关)\s*\|\s*(?<reason>.*?)\s*\|$/.exec(
        line.trim(),
      );
    if (m?.groups?.["name"]) {
      rows.set(m.groups["name"], {
        reason: m.groups["reason"] ?? "",
        state: m.groups["state"] ?? "",
      });
    }
  }
  return rows;
}

describe("TypeScript 编译器开关：文档表 ⇄ tsconfig", () => {
  it("每个布尔 compilerOption 在文档表里有且状态一致；五个待表态开关全部入表", () => {
    const options = readCompilerOptions();
    const doc = readDocSwitches();
    const booleanOptions = Object.entries(options).filter(
      ([, value]) => typeof value === "boolean",
    );
    expect(booleanOptions.length).toBeGreaterThan(15);
    for (const [name, value] of booleanOptions) {
      expect(doc.has(name), `文档开关表缺少 \`${name}\``).toBe(true);
      expect(doc.get(name)?.state, `${name} 的状态与 tsconfig 不一致`).toBe(
        value === true ? "开" : "关",
      );
      expect(
        [...(doc.get(name)?.reason ?? "")].length,
        `${name} 的理由过短`,
      ).toBeGreaterThanOrEqual(8);
    }
    for (const name of REQUIRED_SWITCHES) {
      expect(doc.get(name), `五个待表态开关缺 ${name}`).toBeDefined();
      expect(doc.get(name)?.reason.length ?? 0).toBeGreaterThan(4);
    }
    const extra = [...doc.keys()].filter((name) => !(name in options));
    expect(extra, "文档表里有 tsconfig 不认识的开关").toEqual([]);
  });

  it("文档里写的 TypeScript 大版本与 package.json 锁定别名一致", () => {
    const pkg: unknown = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    if (!isRecord(pkg) || !isRecord(pkg["devDependencies"])) {
      throw new Error("package.json 缺 devDependencies");
    }
    const raw = pkg["devDependencies"]["typescript"];
    expect(typeof raw).toBe("string");
    const major = /typescript(?<major>\d+)/.exec(String(raw))?.groups?.["major"];
    expect(major, "package.json 的 typescript 别名没有大版本后缀").toBeDefined();
    for (const file of [DOC_05, DOC_README]) {
      const head = readFileSync(file, "utf8").split(/\r?\n/).slice(0, 8).join("\n");
      expect(head, `${path.basename(file)} 版本号与 package.json 不一致`).toContain(
        `TypeScript ${major}`,
      );
      expect(head).not.toMatch(/TypeScript\s+7\b/);
    }
  });
});
