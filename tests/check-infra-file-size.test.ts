/**
 * 基础设施层文件长度**硬闸**自检：把 `scripts/gates/check-infra-file-size.cjs` 当黑盒跑在临时工作区，验证它真能按 900 行认出超限文件、且翻闸后不再有任何登记通道（规范 §12.6 R5 姊妹档 / §12.13）。
 * 为什么硬闸：R5/函数长度/非空断言/孪生对的扫描根只有 `src`，判据自己（`scripts/**` 的 .cjs/.mjs 与 `tools/**` 的 .ps1）本在硬闸之外 —— 判据长到读不动时表现是「恒绿」而不是报错；存量已在 ISSUE #1811 第五刀清零，棘轮在 0 上只剩「手改 JSON 登记」一条通道。
 * 出口只有一个：拆。
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe } from "vitest";
import { defineGateRepo, type GateRepo } from "./helpers/gate-repo";

const { test, expect } = defineGateRepo({
  script: "gates/check-infra-file-size.cjs",
  /* 扫描面是三层：`scripts/`（.cjs/.mjs）、`tools/`（.ps1）与根级 `*.config.*`（ISSUE #4612）。 */
  dirs: ["scripts", "tools"],
});

/** 工作区里现存的基线 JSON（递归找 `scripts/` 下 `*.json`）。 */
function globBaselines(root: string): Array<string> {
  const dir = join(root, "scripts");
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).filter((name) => name.endsWith(".json"));
}

/** 造一份 `n` 行的 `.cjs`（阈值 900，取 905 确保越线）。 */
function writeBig(repo: GateRepo, n = 905): void {
  repo.write("scripts/big.cjs", `${"// 拆分候选\n".repeat(n)}module.exports = 1;\n`);
}

describe("check-infra-file-size 硬闸", () => {
  test("900 行以内全绿（`--report` 只出清单，判定档也退 0）", ({ repo }) => {
    repo.write("scripts/small.cjs", "module.exports = 1;\n".repeat(100));
    expect(repo.run().code).toBe(0);
    const report = repo.run(["--report"]);
    expect(report.code).toBe(0);
    expect(report.output).toMatch(/scripts\/\*\*/);
  });

  test("超 900 行即阻断，且点出是哪一份、多少行", ({ repo }) => {
    writeBig(repo);
    const r = repo.run();
    expect(r.code).toBe(1);
    expect(r.output).toMatch(/scripts\/big\.cjs/);
    expect(r.output).toMatch(/90[0-9] 行/);
  });

  test("`tools/**` 的 `.ps1` 同判（不是只扫 scripts/）", ({ repo }) => {
    repo.write("tools/start/Big.ps1", 'Write-Host "x"\n'.repeat(905));
    const r = repo.run();
    expect(r.code).toBe(1);
    expect(r.output).toMatch(/tools\/start\/Big\.ps1/);
  });

  /* ── 根级 *.config.*（ISSUE #4612）：vitest.config.ts 一族住在仓库根，──
   * ── 两个目录根都盖不住；按文件名进面，只扫根层、不递归。 ── */
  describe("根级 *.config.* 也在面内（ISSUE #4612）", () => {
    test("根级配置超 900 行即阻断，并点出文件名", ({ repo }) => {
      repo.write("vitest.config.ts", `${"// 根级配置\n".repeat(905)}export default {};\n`);
      const r = repo.run();
      expect(r.code).toBe(1);
      expect(r.output).toMatch(/vitest\.config\.ts/);
    });

    test("子目录里的 *.config.ts 不在根级面内（只扫根层，不递归）", ({ repo }) => {
      repo.write("nested/inner.config.ts", `${"// 行\n".repeat(905)}export default {};\n`);
      expect(repo.run().code).toBe(0);
    });

    test("根级配置到 800 行进提醒（与目录扫面同一把提醒尺）", ({ repo }) => {
      repo.write("playwright.config.ts", `${"// 行\n".repeat(849)}export default {};`);
      const r = repo.run();
      expect(r.code).toBe(0);
      expect(r.output).toContain("临近拆分提醒");
      expect(r.output).toContain("playwright.config.ts");
    });
  });

  test("`--update` 这个出口**已经不存在**：传了也照样按判定档判（断头用例）", ({ repo }) => {
    /* 翻硬闸时最容易漏的一件事：把 `--update` 的**分支**删了，却留着它的**参数
     * 契约** —— 下一个人照旧跑 `--update` 以为能把违规登记成存量，而脚本默默按
     * 判定档退 1。这里正面钉住：传 `--update` 时既**不**落盘任何 JSON，
     * 也**不**放宽判定。 */
    writeBig(repo);
    const r = repo.run(["--update"]);
    expect(r.code).toBe(1);
    expect(globBaselines(repo.dir)).toEqual([]);
  });

  /* ── 临近拆分提醒（ISSUE #3473）：到 800 就点名规划，不等撞闸 ──
   * 它是读数不是闸：退出码永远由 900 那把尺子独占。边界四格里，
   * 900 恰恰要提醒（硬闸判「超过」，900 本身不红 —— 它是再加一行就撞闸的那格）。 */
  describe("临近拆分提醒（≥800 行，只读数不阻断；ISSUE #3473）", () => {
    /** 造一份按闸的口径恰好 `n` 行的 `.cjs`。
     *
     * 行数口径是 `text.split("\n").length`：末行**不带**换行时它才恰好等于物理行数
     * （带尾换行的 n 行会被数成 n+1 —— 首跑边界用例就是这么红的）。 */
    const writeSized = (repo: GateRepo, n: number) => {
      repo.write("scripts/sized.cjs", `${"// 行\n".repeat(n - 1)}module.exports = 1;`);
    };

    test("850 行：退 0 且点名（提醒不等撞闸）", ({ repo }) => {
      writeSized(repo, 850);
      const r = repo.run();
      expect(r.code).toBe(0);
      expect(r.output).toContain("临近拆分提醒");
      expect(r.output).toContain("scripts/sized.cjs");
    });

    test("799 行不提醒、800 行整提醒（下边界）", ({ repo }) => {
      writeSized(repo, 799);
      expect(repo.run().output).not.toContain("临近拆分提醒");
      writeSized(repo, 800);
      expect(repo.run().output).toContain("临近拆分提醒");
    });

    test("900 行整：提醒在、阻断不在（硬闸判「超过」）", ({ repo }) => {
      writeSized(repo, 900);
      const r = repo.run();
      expect(r.code).toBe(0);
      expect(r.output).toContain("临近拆分提醒");
      expect(r.output).toContain("scripts/sized.cjs");
    });

    test("提醒不接管退出码：与超限文件同跑，红的仍是 900 那把尺子", ({ repo }) => {
      writeSized(repo, 850);
      writeBig(repo);
      const r = repo.run();
      expect(r.code).toBe(1);
      expect(r.output).toContain("scripts/big.cjs");
    });
  });

  describe("新代码按目标值：新建 ≤500 行 / 存量 >500 行不得增长", () => {
    function initGit(repo: GateRepo): void {
      repo.git("init", "-q", "-b", "master", ".");
      repo.git("config", "user.email", "gate@example.com");
      repo.git("config", "user.name", "gate");
      repo.git("config", "commit.gpgsign", "false");
      repo.write("seed.txt", "seed\n");
      repo.git("add", ".");
      repo.commit("chore: seed");
    }

    /** 写一份恰好 `n` 行的脚本（无尾换行，split("\n").length === n）。 */
    function writeExact(repo: GateRepo, rel: string, n: number, mark = ""): void {
      const head = Array.from({ length: n - 1 }, (_, i) => `// row${mark} ${i + 1}`);
      repo.write(rel, `${head.join("\n")}\nmodule.exports = 1;`);
    }

    test("新建脚本 501 行 → 阻断并点名", ({ repo }) => {
      initGit(repo);
      writeExact(repo, "scripts/fresh.cjs", 501);
      repo.git("add", "scripts/fresh.cjs");
      const r = repo.run();
      expect(r.code).toBe(1);
      expect(r.output).toContain("新建文件超过目标值 500 行");
      expect(r.output).toContain("scripts/fresh.cjs");
    });

    test("新建脚本 500 行整 → 放行（边界）", ({ repo }) => {
      initGit(repo);
      writeExact(repo, "scripts/fresh.cjs", 500);
      repo.git("add", "scripts/fresh.cjs");
      const r = repo.run();
      expect(r.code).toBe(0);
      expect(r.output).not.toContain("新建文件超过目标值");
    });

    test("基线 600 行的脚本改到 601 行 → 增长棘轮阻断", ({ repo }) => {
      initGit(repo);
      writeExact(repo, "scripts/legacy.cjs", 600, "a");
      repo.git("add", "scripts/legacy.cjs");
      repo.commit("chore: base");
      writeExact(repo, "scripts/legacy.cjs", 601, "b");
      repo.git("add", "scripts/legacy.cjs");
      const r = repo.run();
      expect(r.code).toBe(1);
      expect(r.output).toContain("基线 600 行");
      expect(r.output).toContain("当前 601 行");
      expect(r.output).toContain("scripts/legacy.cjs");
    });

    test("没被改到的超线脚本 → 不红（不是第二道尺寸闸）", ({ repo }) => {
      initGit(repo);
      writeExact(repo, "scripts/legacy.cjs", 600, "a");
      repo.git("add", "scripts/legacy.cjs");
      repo.commit("chore: base");
      writeExact(repo, "scripts/small.cjs", 10, "s");
      repo.git("add", "scripts/small.cjs");
      const r = repo.run();
      expect(r.code).toBe(0);
      expect(r.output).not.toContain("基线 600 行");
    });
  });
});
