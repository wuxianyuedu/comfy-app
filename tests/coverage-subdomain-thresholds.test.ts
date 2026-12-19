/**
 * 覆盖率门槛的**覆盖面**判据自测（ISSUE #5444，规范 §18.6）。
 *
 * 判据本体是纯函数（`evaluateSubdomains`），用例直接喂替身数据 —— 三种缺口形状
 * （没有桶 / 有桶但收集面没进 / 目录里没有源码文件）各自一条，正控（都登记齐了要绿）
 * 一条。末尾一条集成用例跑真脚本：它判的是**本仓现在这一刻**每个 `src/lib` 子域
 * 都有桶，新开一个子域却不登记门槛时那一条会当场红。
 *
 * 为什么这条判据值得有：它的「对面」是要跑全量覆盖率才出结论的那一档
 *（`check:all` / 每日档 `--enforce-coverage`），而全量不在 PR 档（§13.5.21）——
 * 于是一条 PR 新增子域、门槛一个没登记，可以一路绿到次日，甚至永远不红。
 * 这里补的是**登记**这一步的零数据依赖执行者。
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

type Findings = {
  noBucket: Array<string>;
  noCollect: Array<string>;
  noProbe: Array<string>;
};

type Evaluate = (input: {
  buckets: Array<string>;
  include: Array<string>;
  libDir: string;
  root: string;
  subdomains: Array<string>;
}) => Findings;

type GateModule = { evaluateSubdomains: Evaluate };

const SCRIPT = path.resolve(
  import.meta.dirname,
  "../scripts/gates/check-coverage-subdomain-thresholds.cjs",
);
const requireCjs = createRequire(import.meta.url);

/** `.cjs` 判据没有类型：出口形状在这里做运行时守卫，不走 `as` 断言。 */
function isGateModule(value: unknown): value is GateModule {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  /* 用 `in` 收窄，不写 `as` 断言（断言会把「形状不对」变成静默通过）——
   * 与 `tests/coverage-targets-exist.test.ts` 的 `isFormatModule` 同形。 */
  return (
    typeof value === "object" &&
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    value !== null &&
    "evaluateSubdomains" in value &&
    typeof value.evaluateSubdomains === "function"
  );
}

const loaded: unknown = requireCjs(SCRIPT);
if (!isGateModule(loaded)) {
  throw new Error("覆盖率覆盖面判据的出口形状不对（缺 evaluateSubdomains）");
}
const { evaluateSubdomains } = loaded;

/** 造一个只有 `src/lib/<name>/` 的世界 —— `root` 由调用方给，判据按它算相对路径。 */
function sandbox(subdomains: Array<string>): { libDir: string; root: string } {
  const root = mkdtempSync(path.join(tmpdir(), "cov-subdomain-"));
  const libDir = path.join(root, "src", "lib");
  for (const name of subdomains) {
    const dir = path.join(libDir, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "index.ts"), "export const x = 1;\n");
  }
  return { root, libDir };
}

describe("覆盖率门槛的覆盖面（每个 src/lib 子域都有桶，§18.6）", () => {
  it("子域、桶、收集面三样齐了就是绿的（正控：判据不许恒红）", () => {
    const { root, libDir } = sandbox(["alpha"]);
    const findings = evaluateSubdomains({
      subdomains: ["alpha"],
      buckets: ["src/lib/alpha/**"],
      include: ["src/lib/**"],
      libDir,
      root,
    });
    expect(findings).toEqual({ noBucket: [], noCollect: [], noProbe: [] });
  });

  it("新增子域却没有门槛桶 ⇒ 点名（这就是 §18.6「新增子域必须同批设门槛」的机器形态）", () => {
    const { root, libDir } = sandbox(["alpha", "beta"]);
    const findings = evaluateSubdomains({
      subdomains: ["alpha", "beta"],
      buckets: ["src/lib/alpha/**"],
      include: ["src/lib/**"],
      libDir,
      root,
    });
    expect(findings.noBucket).toHaveLength(1);
    expect(findings.noBucket[0]).toContain("src/lib/beta/");
  });

  it("逐文件桶也算桶（不逼人非写目录级 glob）—— 但收集面仍要整目录在场", () => {
    const { root, libDir } = sandbox(["alpha"]);
    const findings = evaluateSubdomains({
      subdomains: ["alpha"],
      buckets: ["src/lib/alpha/index.ts"],
      include: ["src/lib/alpha/index.ts"],
      libDir,
      root,
    });
    /* 这一半判的是「桶认不认」：逐文件键照样命中，不该报成「没有桶」。 */
    expect(findings.noBucket).toEqual([]);
    /* 另一半是**刻意**不放过：`include` 只点了子域里的一个文件，子域里第二份文件
     * 不进报告 —— 那是 `ui/file-picker.tsx` 那一族的静默失效，收集面必须是整目录。 */
    expect(findings.noCollect).toEqual(["src/lib/alpha/"]);
  });

  it("桶登记了但整目录不在收集面里 ⇒ 静默失效，也要点名（ui/file-picker.tsx 那一族）", () => {
    const { root, libDir } = sandbox(["alpha"]);
    const findings = evaluateSubdomains({
      subdomains: ["alpha"],
      buckets: ["src/lib/alpha/**"],
      /* 收集面只点了子域里的一个文件：新增的第二个文件照样掉出报告，
       * 所以「整目录在场」才是判据认的那一档。 */
      include: ["src/lib/alpha/index.ts"],
      libDir,
      root,
    });
    expect(findings.noCollect).toEqual(["src/lib/alpha/"]);
  });

  it("目录里一个源码文件都没有 ⇒ 跳过并念出来，不冒充「已覆盖」也不冒充「有缺口」", () => {
    const { root, libDir } = sandbox([]);
    mkdirSync(path.join(libDir, "empty"), { recursive: true });
    writeFileSync(path.join(libDir, "empty", "empty.test.ts"), "import { it } from 'vitest';\n");
    const findings = evaluateSubdomains({
      subdomains: ["empty"],
      buckets: [],
      include: ["src/lib/**"],
      libDir,
      root,
    });
    expect(findings.noProbe).toEqual(["src/lib/empty/"]);
    expect(findings.noBucket).toEqual([]);
  });

  it("本仓此刻：每个 src/lib 子域都有门槛桶且整目录在收集面里（改了却没登记就是这条红）", () => {
    /* 集成那一半：真脚本、真门槛表、真目录。退出码 0 才算过 —— 它不是「本判据
     * 自测绿」，而是「这个仓库现在这一刻是齐的」的读数。 */
    const out = execFileSync(process.execPath, [SCRIPT], {
      cwd: path.resolve(import.meta.dirname, ".."),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(out).toContain("个子域都有门槛桶");
  });
});
