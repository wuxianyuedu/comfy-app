// @affected-source package.json
// @affected-source knip.json
// @affected-source scripts/gates/.on-demand-duties.json
// @affected-source scripts/gates/quality-gate.mjs
/**
 * knip 未使用依赖 / 未引用文件 / 幽灵依赖只读盘点（ISSUE #5423）。
 *
 * 首阶段只出读数、不判红、不自动删除；与 check-dead-exports（地基层值导出零消费硬闸）
 * 互补，待 knip 存量清零后再收编硬闸。未使用依赖棘轮在清单收窄到可信后另做，不在本用例锁定。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function readJson(rel: string): unknown {
  const parsed: unknown = JSON.parse(read(rel));
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(`JSON 顶层不是对象：${rel}`);
  }
  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((v) => typeof v === "string");
}

function isStringArray(value: unknown): value is Array<string> {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

type PackageJson = {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
};

type KnipWorkspace = {
  entry?: Array<string>;
  ignore?: Array<string>;
  ignoreDependencies?: Array<string>;
  ignoreExportsUsedInFile?: boolean;
  project?: Array<string>;
};

type KnipJson = {
  $schema?: string;
  ignoreDependencies?: Array<string>;
  workspaces?: Record<string, KnipWorkspace>;
};

type OnDemandDuties = {
  duties: Array<{
    executor?: string;
    fact: { gate?: string; kind: string; script?: string };
    id: string;
  }>;
};

function readPackageJson(rel: string): PackageJson {
  const parsed = readJson(rel);
  if (
    !isRecord(parsed) ||
    !isStringRecord(parsed["scripts"]) ||
    !isStringRecord(parsed["devDependencies"]) ||
    !isStringRecord(parsed["dependencies"])
  ) {
    throw new Error(`package.json 形态不符：${rel}`);
  }
  return {
    scripts: parsed["scripts"],
    devDependencies: parsed["devDependencies"],
    dependencies: parsed["dependencies"],
  };
}

function readKnipWorkspace(value: unknown): KnipWorkspace {
  if (!isRecord(value)) {
    return {};
  }
  return {
    ...(isStringArray(value["entry"]) ? { entry: value["entry"] } : {}),
    ...(isStringArray(value["project"]) ? { project: value["project"] } : {}),
    ...(isStringArray(value["ignore"]) ? { ignore: value["ignore"] } : {}),
    ...(isStringArray(value["ignoreDependencies"])
      ? { ignoreDependencies: value["ignoreDependencies"] }
      : {}),
    ...(typeof value["ignoreExportsUsedInFile"] === "boolean"
      ? { ignoreExportsUsedInFile: value["ignoreExportsUsedInFile"] }
      : {}),
  };
}

function readKnipJson(rel: string): KnipJson {
  const parsed = readJson(rel);
  if (!isRecord(parsed)) {
    throw new Error(`knip.json 形态不符：${rel}`);
  }
  const workspaces: Record<string, KnipWorkspace> = {};
  if (isRecord(parsed["workspaces"])) {
    for (const [name, workspace] of Object.entries(parsed["workspaces"])) {
      workspaces[name] = readKnipWorkspace(workspace);
    }
  }
  return {
    ...(typeof parsed["$schema"] === "string" ? { $schema: parsed["$schema"] } : {}),
    ...(Object.keys(workspaces).length > 0 ? { workspaces } : {}),
    ...(isStringArray(parsed["ignoreDependencies"])
      ? { ignoreDependencies: parsed["ignoreDependencies"] }
      : {}),
  };
}

function readOnDemandDuties(rel: string): OnDemandDuties {
  const parsed = readJson(rel);
  if (!isRecord(parsed) || !Array.isArray(parsed["duties"])) {
    throw new Error(`duties 形态不符：${rel}`);
  }
  return {
    duties: parsed["duties"].map((duty) => {
      if (!isRecord(duty) || !isRecord(duty["fact"])) {
        throw new Error(`duty 形态不符：${rel}`);
      }
      const fact = duty["fact"];
      return {
        id: typeof duty["id"] === "string" ? duty["id"] : "",
        fact: {
          kind: typeof fact["kind"] === "string" ? fact["kind"] : "",
          ...(typeof fact["gate"] === "string" ? { gate: fact["gate"] } : {}),
          ...(typeof fact["script"] === "string" ? { script: fact["script"] } : {}),
        },
        ...(typeof duty["executor"] === "string" ? { executor: duty["executor"] } : {}),
      };
    }),
  };
}

describe("deps:unused (knip 只读清单，ISSUE #5423)", () => {
  it("package.json 暴露 pnpm deps:unused，且 knip 固定版本非 latest", () => {
    const pkg = readPackageJson("package.json");
    expect(pkg.scripts["deps:unused"]).toBe(
      "node scripts/devtools/deps-unused.mjs --include files,dependencies,unlisted,exports,types --no-exit-code",
    );
    expect(pkg.devDependencies["knip"]).toBe("6.59.0");
    expect(pkg.devDependencies["knip"]).not.toMatch(/^\^/);
    expect(pkg.devDependencies["knip"]).not.toBe("latest");
    // knip 是工具，不是运行时依赖
    expect(pkg.dependencies["knip"]).toBeUndefined();
  });

  it("deps:unused 只读五维度、不判红、不自动删除", () => {
    const script = readPackageJson("package.json").scripts["deps:unused"] ?? "";
    expect(script).toContain("--include files,dependencies,unlisted,exports,types");
    expect(script).toContain("--no-exit-code");
    expect(script).not.toContain("--fix");
    expect(script).not.toContain("--allow-remove-files");
    expect(script).not.toContain("--fix-type");
  });

  it("跨平台外壳注入 SKIP_ENV_VALIDATION，且不经 shell 起本地 knip", () => {
    const wrapper = read("scripts/devtools/deps-unused.mjs");
    // knip 把 next.config.js 当入口加载会触发 src/env.js 校验；仓库既有口径是注入这枚旗标
    expect(wrapper).toContain('SKIP_ENV_VALIDATION: process.env["SKIP_ENV_VALIDATION"] ?? "1"');
    // knip 6 的 exports 不暴露 package.json ⇒ 问垫片名字，而不是按包名正推（§12.18 复用）
    expect(wrapper).toContain('resolveBinEntryByName("knip"');
    expect(wrapper).not.toContain("shell: true");
    expect(wrapper).not.toContain("--fix");
  });

  it("knip.json 入口齐全、忽略生成物/构建产物，不隐藏 shadcn", () => {
    const knip = readKnipJson("knip.json");
    expect(knip.$schema).toContain("knip/schema.json");
    const ws = knip.workspaces?.["."] ?? {};
    const entry = ws.entry ?? [];
    const project = ws.project ?? [];
    const ignore = ws.ignore ?? [];

    // 入口不漏：Next App Router + scripts + e2e + storybook + tools
    expect(entry.some((e) => e.includes("src/app/**/{page,route,layout}.tsx"))).toBe(true);
    expect(entry.some((e) => e.includes("scripts/**"))).toBe(true);
    expect(entry.some((e) => e.includes("e2e/**"))).toBe(true);
    expect(entry.some((e) => e.includes(".storybook/**"))).toBe(true);
    expect(entry.some((e) => e.includes("tools/**"))).toBe(true);

    // project 含 src + scripts + tests（同域单测算消费方，与 §12.16 同口径）
    expect(project.some((p) => p.includes("src/**"))).toBe(true);
    expect(project.some((p) => p.includes("scripts/**"))).toBe(true);
    expect(project.some((p) => p.includes("tests/**"))).toBe(true);

    // 忽略生成物 / 构建产物 / 临时目录
    for (const ignored of [
      "docs/generated/**",
      "docs/api/**",
      ".next/**",
      "src-tauri/target/**",
      "log/**",
      ".tmp/**",
    ]) {
      expect(ignore).toContain(ignored);
    }

    // 字符串路径入口：运行期由 esbuild / vitest 按路径加载，knip 沿静态图看不到
    expect(entry).toContain("src/server/codefilm/three-page-script.ts");
    expect(entry).toContain("tests/stubs/server-only.ts");
    // 架构锚点：被用例按文本断言而非 import 消费，不是活入口也不是死文件
    expect(ignore).toContain("src/lib/core/index.ts");

    // 同文件自用不算死导出：与 check-dead-exports「同文件消费」及 §12.16 口径一致
    expect(ws.ignoreExportsUsedInFile).toBe(true);

    // 配置键 / 动态路径消费方（oxlint settings、a11y 规则表、typedoc bin 路径）
    const ignoredDeps = [...(knip.ignoreDependencies ?? []), ...(ws.ignoreDependencies ?? [])];
    for (const dep of ["eslint-import-resolver-oxc", "eslint-plugin-jsx-a11y", "typedoc"]) {
      expect(ignoredDeps).toContain(dep);
    }
    // shadcn 不隐藏：它的「同域消费/barrel 不误报」靠 knip 入口，不靠 ignoreDependencies 掩盖
    expect(ignoredDeps).not.toContain("shadcn");
  });

  it("按需档登记：gate-not-in-all depsUnused，quality-gate run:false", () => {
    const duties = readOnDemandDuties("scripts/gates/.on-demand-duties.json").duties;
    const row = duties.find((d) => d.id === "deps-unused");
    expect(row).toBeDefined();
    expect(row?.fact.kind).toBe("gate-not-in-all");
    expect(row?.fact.gate).toBe("depsUnused");
    expect(row?.executor ?? "").toContain("pnpm deps:unused");

    // 跨平台外壳本身也登记在按需召唤台账（判据执行者台账的 onDemand 那一格）
    const wrapper = duties.find((d) => d.id === "deps-unused-wrapper");
    expect(wrapper).toBeDefined();
    expect(wrapper?.fact.kind).toBe("on-demand-ledger");
    expect(wrapper?.fact.script).toBe("deps-unused.mjs");

    const qualityGate = read("scripts/gates/quality-gate.mjs");
    expect(qualityGate).toMatch(/depsUnused:\s*\{[\s\S]*?run:\s*false/);
    // 不进每次提交硬闸
    const hook = read(".githooks/pre-commit");
    expect(hook).not.toContain("deps:unused");
  });
});
