/**
 * Markdown 标题结构判据自检：锁住 `scripts/gates/check-doc-heading-structure.cjs` 的
 * `checkDocHeadingStructure()`（`pnpm doc:check` 的一族，口径见 `docs/reference-facts.md` §3.11）。
 * 现场：`docs/README.md` 首屏两行逐字相同的 H1，而 `doc:check` 照旧退 0 —— 引用的判据只管
 * 路径 / 锚点 / 值，不管标题本身的形状。探针写盘落一次性克隆（`tests/helpers/probe-worktree.ts`）。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createDocGateProbe } from "./helpers/probe-worktree.ts";

const REAL_ROOT = process.cwd();
/** 一次性克隆：判据脚本与文档都从它里面读 / 写，真实工作树一次不被写。 */
const PROBE = createDocGateProbe(REAL_ROOT);
const REPO_ROOT = PROBE.dir;
const CHECK = join(REPO_ROOT, "scripts", "gates/check-doc-references.cjs");

afterAll(() => {
  PROBE.dispose();
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** `execFileSync` 抛出的失败对象：逐字段 `typeof` 收窄，脏值按既有默认回落。 */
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

/** `main()` 里那一行是不是**独立语句**（注掉后仍含同一段字面量，`toContain` 会误判成在场）。 */
function isCalledInMain(script: string, call: string): boolean {
  const mainBody = script.slice(script.indexOf("function main()"));
  const escaped = call.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(`^[ \\t]*${escaped};$`, "m").test(mainBody);
}

/** 把一段文本追加到克隆里的文档末尾，跑一次真脚本再还原。 */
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

describe("Markdown 标题结构（checkDocHeadingStructure）", () => {
  it("已接入 main 流程（定义了却没人调用 = 没有执行者）", () => {
    const script = readFileSync(CHECK, "utf8");
    expect(script).toContain("checkDocHeadingStructure(problems)");
    expect(isCalledInMain(script, "checkDocHeadingStructure(problems)")).toBe(true);
  });

  it("重复 H1（同文本两行）→ 红，并把两处行号都点出来", () => {
    const { code, output } = withDocProbe("docs/README.md", "# 重复的总标题");
    expect(code, "重复 H1 必须让 doc:check 红").not.toBe(0);
    expect(output).toContain("单篇出现了");
    expect(output).toContain("docs/README.md:L");
  });

  it("同级别同文本的第二个标题 → 红（锚点会撞车）", () => {
    const { code, output } = withDocProbe("docs/product/README.md", "## 6. 维护规则");
    expect(code).not.toBe(0);
    expect(output).toContain("逐字相同");
  });

  it("治理索引类文档层级跳级 → 红；规范分篇的既有形态不判", () => {
    const skipped = withDocProbe("docs/README.md", "#### 跳级探针");
    expect(skipped.code, "治理索引类跳级必须红").not.toBe(0);
    expect(skipped.output).toContain("层级跳级");
    // 规范分篇承接母章小节号（H1 之后直接是 H3 / H4 是既有形态），判它等于给正确的文档造假红
    const standards = withDocProbe(
      "docs/standards/09-路由与导航.md",
      ["##### 9.99.9.9 跳级探针"].join("\n"),
    );
    expect(standards.code, standards.output).toBe(0);
  });

  it("围栏代码块里的 `# 注释` 不算标题（不误报）", () => {
    const { code, output } = withDocProbe(
      "docs/README.md",
      ["```bash", "# 这是注释不是标题", "```"].join("\n"),
    );
    expect(code, output).toBe(0);
    expect(output).toContain("[doc:check] ✓");
  });

  it("当前仓库基线为绿，且面内确有多个标题（绿不是空转）", () => {
    const { code, output } = runCheck();
    expect(code, output).toBe(0);
    const headings = readFileSync(join(REPO_ROOT, "docs/README.md"), "utf8").match(/^#{1,6} /gm);
    expect(headings?.length ?? 0).toBeGreaterThan(2);
    expect(existsSync(join(REPO_ROOT, "AGENTS.md"))).toBe(true);
  });
});
