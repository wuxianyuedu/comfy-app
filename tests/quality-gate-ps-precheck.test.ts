/**
 * `quality-gate.ps1` 已收敛为 Windows 薄入口：只把 `-Mode` 翻成 `--mode` 调
 * `scripts/gates/quality-gate.mjs` 并透传退出码（唯一实现在 mjs：门禁表、依赖预检、判决全在那里）。
 *
 * 本文件守三件事：
 *   ① 薄入口不得再长出第二份实现（静态：不得含 `$Blocks` / `Get-DepDrift` / `Invoke-Check` / `Get-FileHash`）；
 *   ② 真跑 `-Mode dependencyAudit` 能看到子进程自己的 `[dep-audit]` 标记（证明转发真起了进程，
 *      与「没跑起来被读成通过」相反）；依赖预检的语义断言在 `tests/lockfile-diff.test.ts`；
 *   ③ `scripts/` 与 `tools/` 下每份 `.ps1` 都是 0 个 ParserError（补上「没人解析」那一格）。
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const GATE_PS1 = path.join(ROOT, "scripts", "gates", "quality-gate.ps1");
const gateSrc = fs.readFileSync(GATE_PS1, "utf8");

/** 可用时真跑的 PowerShell 宿主（优先 pwsh 7，它按 UTF-8 输出）。 */
const psExe = (() => {
  for (const candidate of ["pwsh", "powershell"]) {
    try {
      execFileSync(candidate, ["-NoProfile", "-Command", "exit 0"], {
        stdio: "ignore",
      });
      return candidate;
    } catch {
      /* catch-ignore: 探测解释器候选失败时换下一个候选，测试清理可忽略 */
    }
  }
  return "";
})();
const hasPs = psExe !== "";

describe("Windows 薄入口：只转发，不保留第二份实现（静态）", () => {
  it("转发要素在场：调 quality-gate.mjs 的 --mode 并透传退出码", () => {
    for (const needle of ["quality-gate.mjs", "--mode", "$Mode", "exit $LASTEXITCODE"]) {
      expect(gateSrc, `quality-gate.ps1 缺 ${needle}`).toContain(needle);
    }
  });

  it("实现层关键字不得回流（门禁表 / 依赖预检 / 运行器 / 哈希比对）", () => {
    for (const forbidden of [
      "$Blocks",
      "Get-DepDrift",
      "Invoke-Check",
      "Get-KnownFailedFilesFromShared",
      "Get-FileHash",
      "function ",
    ]) {
      expect(gateSrc, `quality-gate.ps1 又出现了第二份实现：${forbidden}`).not.toContain(forbidden);
    }
  });

  it("「没跑起来」有自己的 [skip] 标签，不退化成通过（同三态标签口径）", () => {
    expect(gateSrc).toContain("[skip] 一键门禁（没跑起来");
    // 调用前清空 $LASTEXITCODE，再判 $null —— 否则 `&` 起不来时会读到上一步留下的值
    expect(gateSrc).toContain("$global:LASTEXITCODE = $null");
    expect(gateSrc).toContain("if ($null -eq $LASTEXITCODE)");
  });
});

describe.skipIf(!hasPs)("薄入口真跑（有 PowerShell 宿主时）", () => {
  it("真状态 -Mode dependencyAudit：要看见子进程自己的 [dep-audit] 标记", () => {
    // 跑**真仓库**而不是假检出：这条要钉的就是「这台机器上的真门禁真的执行了」。
    // `[dep-audit]` 前缀在脚本的三条出口（有新增/无新增/拿不到 registry）里都会打，
    // 所以它只在「进程根本没起来」时缺席 —— 正是本条要抓的那一种。
    const r = spawnSync(
      psExe,
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", GATE_PS1, "-Mode", "dependencyAudit"],
      { cwd: ROOT, encoding: "utf8", timeout: 240_000 },
    );
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
    expect(out).toContain("[dep-audit]");
    expect(out).not.toContain("（没跑起来：");
    // 不锁 status：真有基线外新增时它该退 1（那是 #1331 的判据），本条只问「跑没跑」。
  }, 240_000);

  it("所有 .ps1 必须可解析（scripts/ 与 tools/ 全量 sweep）", () => {
    const files: Array<string> = [];
    for (const base of ["scripts", "tools"]) {
      const walk = (dir: string): void => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, e.name);
          if (e.isDirectory()) {
            walk(p);
          } else if (e.name.endsWith(".ps1")) {
            files.push(p);
          }
        }
      };
      walk(path.join(ROOT, base));
    }
    expect(files.length).toBeGreaterThan(0);
    // 一次进程内跑完所有解析：逐份 spawn 在这个仓的机器上比解析本身贵两个数量级。
    // 路径**不转义反斜杠**：单引号串里 `\` 就是字面量，而翻倍后开头那两个 `\`
    // 会被 .NET 当成 UNC 前缀看（同一条坑见 quality-gate.ps1 的历史注释）。
    const script = files
      .map(
        (f) =>
          `$e=$null;[System.Management.Automation.Language.Parser]::ParseFile(` +
          `'${f}',[ref]$null,[ref]$e)|Out-Null;` +
          `if($e.Count -gt 0){"BROKEN: ${f} " + $e.Count}`,
      )
      .join("\n");
    const out = execFileSync(psExe, ["-NoProfile", "-Command", script], {
      encoding: "utf8",
    });
    expect(out.trim(), `有 .ps1 解析失败：\n${out}`).toBe("");
  });
});
