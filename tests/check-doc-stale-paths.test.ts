/**
 * 「文档里的代码落点还在树上吗」判据自检：锁住 `scripts/gates/check-doc-stale-paths.cjs` 的
 * `checkDocStalePaths()`（`pnpm doc:check` 的一族）。
 *
 * 现场：`docs/product/feature-specs.md` 这类文档把代码落点当作需求状态「代码在哪」的验收依据，
 * 组件一重构那批路径就集体失效，而 `pnpm doc:check` 照旧为绿 —— 只有人工探针
 * `pnpm doc:stale-scan` 看得见（只出候选、恒退 0 ⇒ 不进任何门禁）。
 *
 * 钉四件：① 判据真的接进 `main()`；② 确定过期落点必须红且点名文件行号；
 * ③ 历史语境 / 免判形态不误报；④ 当前仓库基线为绿，且绿不是靠「面内没有落点」换来的。
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { createDocGateProbe } from "./helpers/probe-worktree.ts";
import { FEATURE_SPECS_FILES } from "../scripts/docs/doc-facts.cjs";

const PROBE = createDocGateProbe(process.cwd());
const REPO_ROOT = PROBE.dir;
const CHECK = join(REPO_ROOT, "scripts", "gates/check-doc-references.cjs");

afterAll(() => {
  PROBE.dispose();
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function execFailure(error: unknown): { code: number; output: string } {
  const fields = isRecord(error) ? error : null;
  const status = fields?.["status"];
  const stdout = fields?.["stdout"];
  const stderr = fields?.["stderr"];
  return {
    code: typeof status === "number" ? status : 1,
    output: `${typeof stdout === "string" ? stdout : ""}${typeof stderr === "string" ? stderr : ""}`,
  };
}

function runCheck(): { code: number; output: string } {
  try {
    const output = execFileSync(process.execPath, [CHECK], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, output };
  } catch (error) {
    return execFailure(error);
  }
}

/** 写完读回核对：被占用 / 内容不符就重试，避免探针把脏文本留在克隆里。 */
function writeText(abs: string, text: string): void {
  let lastError = "";
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      writeFileSync(abs, text, "utf8");
      if (readFileSync(abs, "utf8") === text) {
        return;
      }
      lastError = "写回后读回的内容与预期不一致";
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(`写入失败（重试 8 次仍未成功）：${abs} —— ${lastError}`);
}

/** `main()` 里那一行是不是独立语句（注掉后仍含同一段字面量，`toContain` 会误判成在场）。 */
function isCalledInMain(script: string, call: string): boolean {
  const mainBody = script.slice(script.indexOf("function main()"));
  const escaped = call.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(`^[ \\t]*${escaped};$`, "m").test(mainBody);
}

/** 往克隆里的一份文档末尾追加探针，跑一次真脚本再还原。 */
function withDocProbe(doc: string, appended: string): { code: number; output: string } {
  const target = join(REPO_ROOT, doc);
  const original = readFileSync(target, "utf8");
  writeText(target, `${original}\n${appended}\n`);
  try {
    return runCheck();
  } finally {
    writeText(target, original);
  }
}

describe("文档代码落点的陈旧判据（checkDocStalePaths）", () => {
  it("已接入 main 流程（定义了却没人调用 = 没有执行者）", () => {
    const script = readFileSync(CHECK, "utf8");
    expect(script).toContain("checkDocStalePaths(problems)");
    expect(isCalledInMain(script, "checkDocStalePaths(problems)")).toBe(true);
  });

  it("入库目录里查不到的落点 → 红，点名文件与行号并给出三条修法", () => {
    const { code, output } = withDocProbe(
      "docs/product/overview.md",
      "临时探针：落点 `src/components/studio/panels/NoSuchPanel.tsx`。",
    );
    expect(code, "失效落点必须让 doc:check 红").not.toBe(0);
    expect(output).toContain("docs/product/overview.md:L");
    expect(output).toContain("NoSuchPanel.tsx");
    expect(output).toContain("文档陈旧候选的确定过期档");
  });

  it("历史语境与免判形态不误报：已下线的落点、第三方包、纯类名、通配都不判", () => {
    const { code, output } = withDocProbe(
      "docs/product/overview.md",
      [
        "临时探针：`src/components/studio/panels/GonePanel.tsx` 已删除（那一屏整块撤掉了）。",
        "第三方包 `zod/lib/index.js`、类名 `useWorkspaceStore`、通配 `src/features/**`。",
      ].join("\n"),
    );
    expect(code, output).toBe(0);
    expect(output).toContain("[doc:check] ✓");
  });

  it("当前仓库基线为绿，且绿不是靠「面内没有落点」换来的", () => {
    const { code, output } = runCheck();
    expect(code, output).toBe(0);
    const specs = FEATURE_SPECS_FILES.map((rel) => readFileSync(join(REPO_ROOT, rel), "utf8")).join(
      "\n",
    );
    const landed = specs.match(/`src\/[A-Za-z0-9_./-]+\.(?:ts|tsx)`/g) ?? [];
    expect(landed.length).toBeGreaterThan(50);
  });
});
