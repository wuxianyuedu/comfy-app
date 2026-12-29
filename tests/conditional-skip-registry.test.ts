/**
 * 条件性 skip 必须**登记**：谁在什么条件下暗掉、暗掉几处。动因：`pnpm test` 全绿时「23 skipped」是唯一线索，却不说明「绿的是哪一种」—— 产物档在无 `.next/standalone` 的检出上整块不跑（同 §11.7 不可信绿灯）。
 * 判据三条：① 每处条件性/无条件 skip 站点都落在 `REGISTERED` 且数量对得上（多一处或删站点都红）；② tier（env/platform/artifact/manual）+ why 必填；③ 报数须带「全量绿 ≠ 产物级判据跑过」。
 * 扫描边界：先过 `stripComments`；只认语句起始位置的站点（断言里的字符串不算）；别名只认同文件 `const X = it.skipIf(...)` 后以 `X(` 开头的行 —— 三条各由「判据不是空转」那组用例钉住。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "./helpers/strip-comments";

const ROOT = path.resolve(import.meta.dirname, "..");

/** 档位：缺工具 / 平台分叉 / 缺构建产物 / 人工挂起。 */
/* SAFETY: 类型断言已复核 */
const TIERS = ["env", "platform", "artifact", "manual"] as const;
type Tier = (typeof TIERS)[number];

type Registration = {
  /** 该文件内这个守卫的站点数（别名按调用点计）。 */
  count: number;
  /** 仓库相对路径。 */
  file: string;
  /** `skipIf` 括号里的守卫文本（已去空白）；无条件 skip 记 `"skip"`。 */
  guard: string;
  tier: Tier;
  why: string;
};

/**
 * 登记表。新增/删除条件性 skip 时**同批**改这里，并说明理由。
 * `artifact` 那两条最需要盯：不是「这台机器没装东西」，而是「没构建就整块不判」，
 * 报覆盖率与报「全绿」时都得单独说一句。
 */
const REGISTERED: Array<Registration> = [
  {
    file: "tests/log-common-invoke.test.ts",
    guard: "!hasPs",
    count: 1,
    tier: "env",
    why:
      "没有 PowerShell 时跑不了 `Invoke-Logged` 的三态真跑（ISSUE #1350 的判决本就长在 " +
      "Windows 双击构建侧，两个宿主各跑一遍）；同文件的静态判据（ASCII 标签 + 三个入口共用" +
      "同一份结论）不分平台，始终在判",
  },
  {
    file: "tests/build-all-failure-hint.test.ts",
    guard: "hosts.length === 0",
    count: 1,
    tier: "env",
    why:
      "没有 PowerShell 宿主时，`build-all.ps1` 的真宿主 Parser sweep 跑不了（判据本就长在 " +
      "Windows 双击构建侧，与 log-common-invoke 同族）；同文件 6 条静态形态契约（三档失败出口 / " +
      "日志尾部读取面 / os error 5 壳提示 / 失败仍先于发布 / UTF-8 BOM）不分平台，始终在判。" +
      "按 §13.6.3 三态口径，没跑起来的那一格如实跳过，不读成「语法判过了」（ISSUE #3468）",
  },
  {
    file: "tests/quality-gate-ps-precheck.test.ts",
    guard: "!hasPs",
    count: 3,
    tier: "env",
    why:
      "PATH 上没有 PowerShell 时，依赖预检三态、运行器「没跑起来必须判红」（ISSUE #1345）" +
      "与「每份 .ps1 都可解析」那条 sweep 都跑不了（判据本就长在 Windows 侧）；" +
      "同文件里静态与 Node 侧断言不分平台，始终在判",
  },
  {
    file: "tests/check-file-structure.test.ts",
    guard: "!psExe",
    count: 6,
    tier: "env",
    why: "PATH 上没有 PowerShell 时，进程枚举那组判据跑不了（Windows 侧专属机制）",
  },
  {
    file: "tests/log-run-layout.test.ts",
    guard: "!PYTHON_OK",
    count: 2,
    tier: "env",
    why: "两条拿 Python 的 zipfile 验包的用例（最严格的解压端：Bad CRC-32 当场报）在没有 Python 的机器上跳不过去 —— 它在这里是独立验证端，缺了它只该让这两条「没跑」，不该让流水线红。缺件的真实后果由 `.cnb.yml` 的工具链自证正面回答（E2E @critical 的主链路会以「执行器起不来」失败）",
  },
  {
    file: "src/app/api/logs/diagnostics/route.test.ts",
    guard: "!PYTHON_OK",
    count: 1,
    tier: "env",
    why: "同 log-run-layout：`/api/logs/diagnostics` 的打包契约拿 Python 的 zipfile 解开产物验（不靠「文件存在」），没有 Python 时这一条跳不起",
  },
  {
    file: "tests/e2e-fake-comfyui-executor-env.test.ts",
    guard: "!PYTHON_OK",
    count: 1,
    tier: "env",
    why: "「在本机真跑一次」要真的解析出一个解释器；机器上一个都没有时它无从判起。纯断言的其余各条（候选顺序 / env 形状 / 接线在位）不分环境，始终在判",
  },
  {
    file: "tests/check-file-structure.test.ts",
    guard: "!python",
    count: 4,
    tier: "env",
    why: "没有 Python 时，前台归属（Job Object 交接）那组判据跑不了",
  },
  {
    file: "tests/base-check-snapshot-link.test.ts",
    guard: "!DIR_SYMLINK_OK",
    count: 1,
    tier: "platform",
    why:
      "⑥dir symlink 那条要真建 `symlinkSync(..., 'dir')`（MSYS `ln -s` 形态），Windows 没开开发者模式时建不出来 ⇒ 这一向如实跳过；" +
      "junction 形态与「摘链先于 worktree remove」的其余各条不分平台，始终在判",
  },
  {
    file: "tests/worktree-remove.test.ts",
    guard: "!DIR_SYMLINK_OK",
    count: 1,
    tier: "platform",
    why:
      "②dir symlink 与上一份同族：假 worktree 里要先真建一条目录符号链接，才判得了「移除只摘链接本体、目标 shim 仍在」；" +
      "建不出来时这一向不判，junction 形态与清理三态始终在判",
  },
  {
    file: "tests/ship-merge-state.test.ts",
    guard: 'process.platform === "win32"',
    count: 1,
    tier: "platform",
    why:
      "那一组是「真仓库 + 真合并态」的证据（造树要 `git merge-tree --write-tree` ≥ 2.38、" +
      "解基线树要 `tar` 在位），Windows 节点上两样都可能不在；同文件其余 6 条（登记面不许漂 / " +
      "读数三形 / `--root` 缺值退 2 / 红不短路）不分平台，始终在判",
  },
  {
    file: "tests/ship-preflight-merge-state.test.ts",
    guard: 'process.platform === "win32"',
    count: 3,
    tier: "platform",
    why:
      "三条依赖 tar 解包接线的用例（ISSUE #5611）：`withTarStub()` 建的是无扩展名 sh shim，" +
      "Windows 上 `spawnSync` 按 PATHEXT 解析不到它、落到系统 tar.exe 解出空树；" +
      "同文件其余 4 条（树造不出来 / 冲突 / --dry-run / 基线取不到）不分平台，始终在判",
  },
  {
    file: "tests/ship-merge-state.test.ts",
    guard: "!hasBase",
    count: 1,
    tier: "env",
    why:
      "`origin/master` 取不到时没有合并态的两端可比（裸克隆 / 未 fetch 的检出）；" +
      "这是「这台机器上量不出来」，不是「合并态没问题」—— 同文件那 6 条不分基线的仍在判",
  },
  {
    file: "tests/cross-platform-launcher.test.ts",
    guard: 'process.platform === "win32"',
    count: 1,
    tier: "platform",
    why: "POSIX 进程组分支只在非 Windows 上判",
  },
  {
    file: "tests/cross-platform-launcher.test.ts",
    guard: 'process.platform !== "win32"',
    count: 1,
    tier: "platform",
    why: "Windows 分支只在 Windows 上判",
  },
  {
    file: "tests/dev-launcher-toolchain-gate.test.ts",
    guard: 'process.platform === "win32"',
    count: 13,
    tier: "platform",
    why: "经 needsPosixExec 别名：corepack / .ps1 宿主形态与 pnpm 探测记忆化那组判据只在 POSIX 上跑",
  },
  {
    file: "src/lib/process/kill-process-tree.windows.test.ts",
    guard: "ON_WINDOWS",
    count: 2,
    tier: "platform",
    why: "假 taskkill 得是 Node 能直接 spawn 的 shebang 脚本（Windows 上只能是 .cmd，而 Node 自 CVE-2024-27980 起禁止直接 spawn 批处理）—— 这两条在 Windows 上没有等价的可注入形态。守卫取 `tests/helpers/platform-fixtures` 的共享常量，档位与理由同源",
  },
  {
    file: "tests/app-port-vectors-timeout-classification.test.ts",
    guard: 'process.platform === "win32"',
    count: 1,
    tier: "platform",
    why: "经 needsPosixExec 别名：「没有执行位 ⇒ missing」那条要写一个 `#!/bin/sh` 的假命令再 `chmod` 出执行位，而 Windows 上 libuv 不解析 shebang、`chmodSync` 也不存执行位（ISSUE #1959 换到自托管 Windows 节点时当场照出来的）。同一组里的 `present-but-nonzero` 那条原先用同一份夹具，现已改用两个平台都真能起的 `process.execPath`，**不再 skip** —— 计数从 2 降到 1 就是这件事的读数",
  },
  {
    file: "tests/ci-ga-verdict-judge.test.ts",
    guard: "NO_LOCAL_SH",
    count: 3,
    tier: "platform",
    why: "经 needsSh 别名（ISSUE #6653）：这几条比的是 `.cnb.yml` 内联那份 **sh** 与 Node 那份同输入同输出，`runInline()` 用 `execFileSync` 起真 `sh` 进程；本机 Windows 的 PATH 上没有 sh ⇒ 收 0 行输出，15 条全报 `expected [] to deeply equal [...]`，红的形状与「判据写错」逐字同形。守卫按**平台**判而不是探测 sh：装了 Git Bash 的 Windows 上 sh 可能存在，一探就把对拍对象换成 Git Bash 的 sh（不再是平台 runner 上真正跑的那一份，等于把判据换弱）。计数 3 是**站点**数不是用例数：13 条对拍共用循环体那一处 +「线上那份自报行认得出身份」+ #6480「内联那份打出来的自报行…」；同组里「旧形状仍认不出」是纯文本判据、本机判得了，所以走逐条别名而不是整组跳",
  },
  {
    file: "tests/standalone-runtime-completeness.test.ts",
    guard: "!artifactUsable",
    count: 1,
    tier: "artifact",
    why: "产物根不在、或根在但里面那份 `next` 已悬（standalone 的 `node_modules/<pkg>` 是指向 pnpm store 的链接，任何一次 `pnpm install` 都会让它悬空）时整块不跑：这两种都只意味着「这台机器没有可用的产物」，必须先 pnpm build，否则「绿」不含产物级判据 —— 而把悬壳断言成「缺 app-route-turbo、接口全 500」是一条会把人引去改坏 `outputFileTracingIncludes` 的误报（守卫形状由本文件「守卫要同时判…」那条结构用例钉住，「有没有真的构建过」另有 `.artifact-freshness.json` 那一档每日自证）",
  },
  {
    file: "tests/turbopack-tracing-excludes.test.ts",
    guard: "!standaloneExists",
    count: 1,
    tier: "artifact",
    why: "同上 —— 产物级探针（测试文件/变更碎片/文档计数）只在有产物时执行；没跑过 pnpm build 的检出上整块不判",
  },
  {
    file: "tests/docs-api-input-closure.test.ts",
    guard: "!productOnDisk",
    count: 1,
    tier: "artifact",
    why:
      "typedoc 的产物**不再进 git**（ISSUE #2231）⇒ 只有跑过 `pnpm run docs` 的检出才有 " +
      "`docs/api/functions/lib_db-backup_backup.createBackup.html`。它是**构建**产物，但生成它的那条" +
      "构建链是 `pnpm run docs`（typedoc），**不在** `pnpm build` 里 ⇒ 跑过 build 也不算数；平台侧" +
      "「受影响用例」那一格跑在「API 文档生成与自检」之前 ⇒ 那边也永远没有。这一条是「这个类型真的" +
      "出现在产物里」的**产物级**证据（源侧那一半 —— 文件在闭包里 + 它确实定义着那个类型 —— " +
      "不依赖产物，始终在判）",
  },
];

/**
 * 语句起始位置的条件 skip：`it.skipIf(g)(` / `describe.skip(` / `test.skipIf(g)(`。
 * ⚠️ 标识符用 `\w+` 而非白名单 `it|test|describe`，为的是认得 `test.extend` 派生的 test（`platformTest` / `dbTest`，见
 * `tests/helpers/platform-fixtures.ts`）—— 白名单会让那些 skip 站点整个漏出扫描面，表现是「一条静默不跑的用例没人登记」；放宽的代价可能把同名普通函数算成站点，那会在「登记项不陈旧」上报红。
 */
const DIRECT_SITE_RE = /^\s*\w+\.skip(?:If\((?<guard>[^)]*)\))?\(/;
/** 别名定义：`const needsPosixExec = it.skipIf(<guard>);` */
const ALIAS_DEF_RE =
  /^\s*const\s+(?<name>\w+)\s*=\s*(?:it|test)\.skipIf\((?<guard>[^)]*)\)\s*;?\s*$/;

/** 测试文件的扫描面（`tests/**` 与 `src/**` 下的 `*.test.ts(x)`）。 */
function testFiles(dir: string, found: Array<string> = []): Array<string> {
  const abs = path.join(ROOT, dir);
  if (!existsSync(abs)) {
    return found;
  }
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      testFiles(rel, found);
    } else if (/\.test\.tsx?$/.test(entry.name)) {
      found.push(rel);
    }
  }
  return found;
}

/** 一个文件里的条件 skip 站点，按守卫文本归组计数。 */
export function skipSitesIn(rel: string): Map<string, number> {
  // 先剥注释再扫：判据针对的是**代码里的 skip 站点**，而这类文件头的说明里正当会
  // 出现被扫的形状（本文件自己就是）。共享件见 `./helpers/strip-comments`（§12.18）。
  const raw = stripComments(readFileSync(path.join(ROOT, rel), "utf8"));
  const lines = raw.split(/\r?\n/);
  const byGuard = new Map<string, number>();
  /** 同文件内的别名 → 它的守卫文本。 */
  const aliases = new Map<string, string>();
  const aliasNames = new Set<string>();

  for (const line of lines) {
    const def = ALIAS_DEF_RE.exec(line);
    if (def) {
      const aliasName = def.groups?.["name"];
      const aliasGuard = def.groups?.["guard"];
      if (
        aliasName !== undefined &&
        aliasName !== "" &&
        aliasGuard !== undefined &&
        aliasGuard !== ""
      ) {
        aliases.set(aliasName, aliasGuard.trim());
        aliasNames.add(aliasName);
      }
      continue; // 定义行本身不是站点
    }
    const usedName = /^\s*(?<name>\w+)\(/.exec(line)?.groups?.["name"];
    if (usedName !== undefined && usedName !== "" && aliasNames.has(usedName)) {
      const guard = aliases.get(usedName) ?? "";
      byGuard.set(guard, (byGuard.get(guard) ?? 0) + 1);
      continue;
    }
    const direct = DIRECT_SITE_RE.exec(line);
    if (direct) {
      const guard = (direct.groups?.["guard"] ?? "skip").trim();
      byGuard.set(guard, (byGuard.get(guard) ?? 0) + 1);
    }
  }
  return byGuard;
}

/** 扫描面里所有站点的「文件 + 守卫 → 实测数量」。 */
function measuredSites(): Map<string, number> {
  const out = new Map<string, number>();
  for (const dir of ["tests", "src"]) {
    for (const rel of testFiles(dir)) {
      for (const [guard, count] of skipSitesIn(rel)) {
        const key = `${rel}#${guard}`;
        out.set(key, (out.get(key) ?? 0) + count);
      }
    }
  }
  return out;
}

function keyOf(r: Registration): string {
  return `${r.file}#${r.guard}`;
}

describe("条件性 skip 的登记表（§11.7 的「绿有两种含义」）", () => {
  const measured = measuredSites();

  it("每个站点都已登记，且数量一致", () => {
    const problems: Array<string> = [];
    const registry = new Map(REGISTERED.map((r) => [keyOf(r), r]));
    for (const [key, count] of measured) {
      const hit = registry.get(key);
      if (!hit) {
        problems.push(`未登记的 skip 站点：${key}（${count} 处）`);
      } else if (hit.count !== count) {
        problems.push(`登记数量与实测不符：${key} 记 ${hit.count} 实测 ${count}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("登记项都不许是失效的旧账（站点已消失或守卫改名）", () => {
    const stale = REGISTERED.filter((r) => !measured.has(keyOf(r))).map((r) => keyOf(r));
    expect(stale).toEqual([]);
  });

  it("每条登记都要有档位与非空理由", () => {
    const bad: Array<string> = [];
    for (const r of REGISTERED) {
      if (!TIERS.includes(r.tier)) {
        bad.push(`${keyOf(r)} 档位非法：${r.tier}`);
      }
      if (r.why.trim().length < 8) {
        bad.push(`${keyOf(r)} 理由太短或缺失`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("产物档必须存在且被点名（这块一旦消失，报数口径就变了）", () => {
    const artifact = REGISTERED.filter((r) => r.tier === "artifact");
    expect(artifact.length).toBeGreaterThan(0);
    for (const r of artifact) {
      expect(r.file, `${r.file} 的产物级探针没提 build`).toMatch(/\.ts$/);
      expect(r.why).toMatch(/build|构建/);
    }
  });

  it("判据不是空转：三种站点形状都要被扫出来", () => {
    // ① 直接条件 skip
    expect([...skipSitesIn("tests/cross-platform-launcher.test.ts").keys()]).toContain(
      'process.platform !== "win32"',
    );
    // ② 别名定义 + 调用点（定义行不算站点）
    const aliased = skipSitesIn("tests/dev-launcher-toolchain-gate.test.ts");
    expect(aliased.get('process.platform === "win32"')).toBeGreaterThan(1);
    // ③ 写在断言里的同形字符串**不能**被算成站点
    const artifactFile = skipSitesIn("tests/turbopack-tracing-excludes.test.ts");
    expect(artifactFile.get("!standaloneExists")).toBe(1);
    /* ③′ **派生 test 对象**上的 skip 站点也要被扫到。
     * `tests/helpers/platform-fixtures.ts` 给出的 `platformTest` 来自
     * `test.extend`，调用点写成 `platformTest.skipIf(...)`。标识符写成白名单
     * （只认 it/test/describe）时这一格会**整个漏出扫描面** —— 表现不是「这里红」，
     * 而是「一条静默不跑的用例没人登记」，比红更糟。这条是那个放宽的执行者。 */
    expect(skipSitesIn("src/lib/process/kill-process-tree.windows.test.ts").get("ON_WINDOWS")).toBe(
      2,
    );
    // ④ 扫描面本身不许是空的（掏空了前三条判据一起恒绿）
    expect(measured.size).toBeGreaterThanOrEqual(REGISTERED.length);
    expect(TIERS).toHaveLength(4);
  });
});
