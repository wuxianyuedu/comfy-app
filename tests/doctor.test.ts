/**
 * `pnpm doctor:env` —— 开发期环境健康的汇总读数（ISSUE #5448 / #5899）。
 *
 * 这份用例钉的是**判定层**（`scripts/doctor/doctor-core.mjs`）与**取数层**里那条
 * 最容易静默的翻译（`stateFromNativeLoad` / `describeMcpServers` / `runChecks` 的
 * 异常兜底）—— 三态 × 九项如果只有「ok 时是对的」，那么本单要治的那种静默会以
 * 另一种形式回来：`没量到` 被折成 `ok`（假绿）或折成 `缺`（指的动）。
 *
 * 分层按 §11.1 / §11.2：判定是纯函数（逐支钉死），取数层的 IO 一律注入假读数 ——
 * 这份用例**不真去读 `.env` / 库 / git**，也不起任何外部命令。
 */
import { describe, expect, test, vi } from "vitest";

import {
  combineStates,
  countStates,
  describeAgentIndex,
  describeDatabase,
  describeDepsFreshness,
  describeDevInstances,
  describeEnvPreflight,
  describeHooksPath,
  describeMcpServers,
  describeMigrations,
  describePythonVenv,
  item,
  STATE_CODE,
  stateFromExitCode,
  stateFromNativeLoad,
} from "../scripts/doctor/doctor-core.mjs";
import {
  checkDatabase,
  checkDependencies,
  checkEnv,
  checkHooks,
  checkMcpServers,
  checkToolchain,
  runChecks,
} from "../scripts/doctor/doctor-checks.mjs";
import {
  DEV_INSTANCES_ID,
  DEV_INSTANCES_TITLE,
  checkDevInstances,
} from "../scripts/doctor/doctor-instances.mjs";
import { EXTRA_FIX_ACTIONS, main, migrationFixState } from "../scripts/doctor/doctor.mjs";
import { runPnpmSync } from "../scripts/launcher-core/shell.mjs";

/**
 * 一条检出读数的完整形状（开发实例项只看 `pids` 有没有值 = 在不在跑，别的字段照实填齐）。
 * @param {string} root @param {number[]} pids
 * @returns {import("../scripts/launcher-core/dev-instances.mjs").InstanceReading}
 */
function devInstance(root: string, pids: Array<number>) {
  return {
    root,
    branch: null,
    commit: null,
    appPort: null,
    registered: true,
    ownerAlive: pids.length > 0,
    orphan: false,
    stale: false,
    startedAt: "",
    heartbeatAgeMs: null,
    pids,
    processes: [],
    rssBytes: 0,
    connections: null,
    notes: [],
  };
}

/** `JSON.parse` 返回 any；先落 unknown 再用守卫收窄，避免 no-unsafe-* 一片。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

describe("三态归一（`item` / `combineStates` / `countStates`）", () => {
  test("没见过的态一律落 unknown —— 不许被当成绿，也不许被当成缺", () => {
    expect(item({ id: "x", title: "t", state: "weird" }).state).toBe("unknown");
    expect(item({ id: "x", title: "t", state: "OK" }).state).toBe("unknown");
  });

  test("`ok` 时把 `next` 清空：好的一项不该给下一步", () => {
    expect(item({ id: "x", title: "t", state: "ok", next: ["多余"] }).next).toEqual([]);
  });

  test("汇总取最坏值：没量到压过缺压过 ok", () => {
    expect(combineStates([{ state: "ok" }, { state: "missing" }])).toBe(1);
    expect(combineStates([{ state: "missing" }, { state: "unknown" }])).toBe(2);
    expect(combineStates([{ state: "ok" }, { state: "ok" }])).toBe(0);
    /* 空集是 0，但九项永远非空 —— 这里钉的是「别把空集当成 2」。 */
    expect(combineStates([])).toBe(0);
  });

  test("退码表与 `agent:index` 逐条对齐（0/1/2）", () => {
    expect(STATE_CODE).toEqual({ ok: 0, missing: 1, unknown: 2 });
  });

  test("计数把未知态记进 unknown（不是漏掉）", () => {
    expect(countStates([{ state: "ok" }, { state: "weird" }])).toEqual({
      ok: 1,
      missing: 0,
      unknown: 1,
      total: 2,
    });
  });
});

describe("退码 → 三态的唯一翻译表", () => {
  test.for([
    [0, "ok"],
    [1, "missing"],
    [2, "unknown"],
    /* `null`（被信号打死 / 起不来）与别的码都不构成结论 —— 这一支最容易写成 `ok`。 */
    [null, "unknown"],
    [130, "unknown"],
  ] as const)("退出码 %s → %s", ([code, state]) => {
    expect(stateFromExitCode(code)).toBe(state);
  });
});

describe("原生件加载 → 三态（硬规则 9 点名的两个）", () => {
  test("加载成功是 ok", () => {
    expect(stateFromNativeLoad("loaded")).toBe("ok");
  });

  test("「不在树里」与「在但炸」都要动作，但**不是**没量到（报错是它自己给的）", () => {
    expect(stateFromNativeLoad("absent")).toBe("missing");
    expect(stateFromNativeLoad("broken")).toBe("missing");
    expect(stateFromNativeLoad("weird")).toBe("unknown");
  });
});

describe("`.env` 预检的翻译（判据仍在 env-preflight.mjs）", () => {
  test("通过 ⇒ ok、无下一步", () => {
    expect(describeEnvPreflight(null)).toEqual({
      state: "ok",
      detail: ".env 存在且必填项非空",
      next: [],
    });
  });

  test("不通过 ⇒ 缺，念它自己的第一行并给 env:init（不重写一份话术）", () => {
    const described = describeEnvPreflight({
      message: "\n\n找不到 /repo/.env —— 应用启动时必须读它。\n可行动作…",
    });
    expect(described.state).toBe("missing");
    expect(described.detail).toContain("找不到");
    expect(described.next.join(" ")).toContain("pnpm env:init");
  });
});

describe("库与迁移账本", () => {
  test("库文件不存在 ⇒ 缺，出口 db:push", () => {
    const r = describeDatabase({
      exists: false,
      tables: "unknown",
      fresh: { state: "unknown", detail: "" },
    });
    expect(r.state).toBe("missing");
    expect(r.next.join(" ")).toContain("pnpm db:push");
  });

  test("指纹一致 ⇒ ok", () => {
    const r = describeDatabase({
      exists: true,
      tables: "ready",
      fresh: { state: "synced", detail: "指纹相符" },
    });
    expect(r.state).toBe("ok");
  });

  test("指纹不一致 ⇒ 缺（库落后于源码）", () => {
    const r = describeDatabase({
      exists: true,
      tables: "ready",
      fresh: { state: "outdated", detail: "指纹不一致" },
    });
    expect(r.state).toBe("missing");
    expect(r.next.join(" ")).toContain("pnpm db:push");
  });

  test("判据失效（读不到指纹）⇒ **没量到**，不给 db:push —— 让人去 push 一个「不知道旧不旧」的库是无根据的动作", () => {
    const r = describeDatabase({
      exists: true,
      tables: "ready",
      fresh: { state: "unknown", detail: "库里没登记过 schema 指纹" },
    });
    expect(r.state).toBe("unknown");
    expect(r.next).toEqual([]);
  });

  test("账本读数三态：都记过 = ok / 一条没跑 = 缺 / 读不到账本 = 缺", () => {
    expect(describeMigrations({ files: 18, applied: 18 }).state).toBe("ok");
    expect(describeMigrations({ files: 18, applied: 3 }).state).toBe("missing");
    expect(describeMigrations({ files: 18, applied: null }).state).toBe("missing");
  });

  test("`drizzle/` 里没有迁移文件 ⇒ 没量到（这一格判不了，不冒充缺）", () => {
    expect(describeMigrations({ files: 0, applied: null }).state).toBe("unknown");
  });

  test("push 管理的本地库（指纹 synced + 账本空 / 不存在）⇒ ok，不指人去 db:migrate", () => {
    const synced = { state: "synced", detail: "指纹相符" };
    // 账本表在、0 行：本机实测形态（db:push 建库后跑过一次 db:migrate 撞表留空账本）。
    expect(describeMigrations({ files: 21, applied: 0, fresh: synced }).state).toBe("ok");
    // 账本表压根没建过：纯 db:push 建库，doctor-migrations 读成 null。
    expect(describeMigrations({ files: 21, applied: null, fresh: synced }).state).toBe("ok");
    // 不给下一步（不能再把人指向那条永远不会写账的 db:migrate）。
    expect(describeMigrations({ files: 21, applied: 0, fresh: synced }).next).toEqual([]);
  });

  test("指纹 synced 但账本只应用了一部分 ⇒ 仍按缺（与 db-migrate「迁移没应用全」同一判法）", () => {
    const synced = { state: "synced", detail: "指纹相符" };
    const r = describeMigrations({ files: 21, applied: 3, fresh: synced });
    expect(r.state).toBe("missing");
    expect(r.next.join(" ")).toContain("pnpm db:migrate");
  });

  test("指纹不相符（outdated）时账本空仍按缺 —— push 管理那一档只在 synced 上成立", () => {
    const outdated = { state: "outdated", detail: "指纹不一致" };
    expect(describeMigrations({ files: 21, applied: 0, fresh: outdated }).state).toBe("missing");
  });

  test("checkDatabase：指纹 synced + 账本 0 ⇒ 库与迁移账本两项都 ok（本机那份 push 库的形态）", () => {
    const items = checkDatabase("/repo", {
      exists: true,
      tables: "ready",
      fresh: { state: "synced", detail: "指纹相符" },
      files: 21,
      applied: 0,
    });
    expect(items.map((i: { id: string }) => i.id)).toEqual(["database", "migrations"]);
    expect(items[0]?.state).toBe("ok");
    expect(items[1]?.state).toBe("ok");
    expect(items[1]?.next).toEqual([]);
  });

  test("取数层把「库不存在」与「账本读不到」分成两行两个下一步", () => {
    const items = checkDatabase("/repo", {
      exists: false,
      tables: "unknown",
      fresh: { state: "unknown", detail: "" },
      files: 18,
      applied: null,
    });
    expect(items.map((i: { id: string }) => i.id)).toEqual(["database", "migrations"]);
    expect(items[0]?.next.join(" ")).toContain("db:push");
    expect(items[1]?.next.join(" ")).toContain("db:migrate");
  });
});

describe("git hooks（硬规则 7 的接线面）", () => {
  test("指对了 ⇒ ok", () => {
    expect(describeHooksPath(".githooks").state).toBe("ok");
  });

  test("没设 ⇒ 缺（新克隆的默认态）", () => {
    expect(describeHooksPath(null).state).toBe("missing");
    expect(describeHooksPath("").state).toBe("missing");
  });

  test("设成了别的 ⇒ 缺，且话术点出「跑的是别人那份」", () => {
    const r = describeHooksPath("../other/.githooks");
    expect(r.state).toBe("missing");
    expect(r.detail).toContain("别人那份");
  });

  test("取数层：不在 git 检出里 ⇒ 没量到（不是缺）", () => {
    const it = checkHooks("/repo", () => ({ ok: false, stdout: "" }));
    expect(it.state).toBe("unknown");
  });

  test("取数层：`git config --get` 未设（退 1、stdout 空）⇒ 缺 —— 与「没量到」分开", () => {
    const it = checkHooks("/repo", (args: Array<string>) =>
      args.includes("--get") ? { ok: false, stdout: "" } : { ok: true, stdout: "true" },
    );
    expect(it.state).toBe("missing");
  });
});

describe("检索 MCP（`agent:index` 的三档原样转出去）", () => {
  test.for([
    [0, "ok"],
    [1, "missing"],
    [2, "unknown"],
    [null, "unknown"],
  ] as const)("它的退出码 %s → %s", ([code, state]) => {
    expect(describeAgentIndex(code).state).toBe(state);
  });

  test("它报没就绪时给 --init 出口，并明说「空结果 ≠ 仓库里没有」", () => {
    const r = describeAgentIndex(1);
    expect(r.detail).toContain("仓库里没有");
    expect(r.next.join(" ")).toContain("--init");
  });
});

describe("依赖新鲜度（与 check:deps-freshness 同一条判据）", () => {
  test("0 ⇒ ok", () => {
    expect(describeDepsFreshness({ code: 0 }).state).toBe("ok");
  });

  test("「还没装」与「装得不对」都落缺，但下一步不同", () => {
    expect(describeDepsFreshness({ code: 1, installState: "no-install" }).next.join(" ")).toContain(
      "pnpm install",
    );
    expect(describeDepsFreshness({ code: 1, installState: "drift" }).next.join(" ")).toContain(
      "pnpm deps:sync",
    );
  });

  test("2（拿不到 git 状态）⇒ 没量到，不冒充缺", () => {
    expect(describeDepsFreshness({ code: 2 }).state).toBe("unknown");
  });
});

describe("python-venv 与 .mcp.json", () => {
  test("venv 在 ⇒ ok；不在 ⇒ 缺并点名它生成 comfy-mcp 的 exe", () => {
    expect(describePythonVenv({ exists: true }).state).toBe("ok");
    const r = describePythonVenv({ exists: false, entry: "python-venv/x.exe" });
    expect(r.state).toBe("missing");
    expect(r.next.join(" ")).toContain("setup:comfy-cli-venv");
  });

  test("四个 server 都解析得到 ⇒ ok", () => {
    const r = describeMcpServers({ declared: 4, resolved: ["a", "b", "c", "d"], absent: [] });
    expect(r.state).toBe("ok");
  });

  test("有缺席 ⇒ 缺，逐条点名（不折成「全坏了」）", () => {
    const r = describeMcpServers({
      declared: 4,
      resolved: ["a", "b"],
      absent: [
        { name: "codegraph", command: "codegraph", why: "PATH 上没有", next: "pnpm add -g x" },
        { name: "zvec-grep", command: "zg", why: "PATH 上没有", next: "pnpm add -g y" },
      ],
    });
    expect(r.state).toBe("missing");
    expect(r.detail).toContain("codegraph");
    expect(r.detail).toContain("zvec-grep");
    expect(r.next).toHaveLength(2);
  });

  test("读不到 .mcp.json ⇒ 没量到（不是「没有 server」）", () => {
    expect(describeMcpServers({ declared: 0, resolved: [], absent: [] }).state).toBe("unknown");
  });

  test("取数层：dlx 形态只判 pnpm 在、检出内路径按文件存在判、不联网", () => {
    const it = checkMcpServers("/repo", {
      readMcp: () => ({
        mcpServers: {
          codegraph: { command: "codegraph" },
          context7: { command: "pnpm" },
          "comfy-mcp": { command: "python-venv/comfy-cli/Scripts/comfy-mcp.exe" },
        },
      }),
      /* 只有 `pnpm` 在 PATH 上 —— comfy-mcp 那个 exe 缺席、codegraph 缺席。 */
      which: (name: string) => (name === "pnpm" ? "/usr/bin/pnpm" : null),
      exists: () => false,
    });
    expect(it.state).toBe("missing");
    expect(it.detail).toContain("codegraph");
    expect(it.detail).toContain("comfy-mcp");
    /* pnpm 在 ⇒ context7 不算缺席。 */
    expect(it.detail).not.toContain("context7");
  });
});

describe("开发实例：检出数 ⇄ 在跑实例数分开念", () => {
  test("有检出但没有实例在跑 ⇒ 不许念成「都是活会话」", () => {
    const it = describeDevInstances({ total: 1, running: 0, orphans: [], unavailable: null });
    expect(it.state).toBe("ok");
    expect(it.detail).toContain("本机 1 个检出");
    expect(it.detail).toContain("没有实例在跑");
    expect(it.detail).not.toContain("都是活会话");
  });

  test("有实例在跑 ⇒ 念出在跑的那个数，而不是检出数", () => {
    const it = describeDevInstances({ total: 3, running: 2, orphans: [], unavailable: null });
    expect(it.state).toBe("ok");
    expect(it.detail).toContain("本机 3 个检出");
    expect(it.detail).toContain("2 个实例在跑");
    expect(it.detail).toContain("无孤儿");
  });

  test("取数层把「在跑」按进程数判（pids 为空的检出不算在跑）", async () => {
    const it = await checkDevInstances("/repo", () =>
      Promise.resolve({
        instances: [devInstance("/a", []), devInstance("/b", [4242])],
        processes: [],
        generatedAt: 1,
      }),
    );
    expect(it.id).toBe(DEV_INSTANCES_ID);
    expect(it.title).toBe(DEV_INSTANCES_TITLE);
    expect(it.state).toBe("ok");
    expect(it.detail).toContain("本机 2 个检出");
    expect(it.detail).toContain("1 个实例在跑");
  });

  test("一个检出都没有 ⇒ 念「0 个检出」且不出现「都是活会话」", async () => {
    const it = await checkDevInstances("/repo", () =>
      Promise.resolve({ instances: [], processes: [], generatedAt: 1 }),
    );
    expect(it.state).toBe("ok");
    expect(it.detail).toContain("本机 0 个检出");
    expect(it.detail).not.toContain("都是活会话");
  });
});

describe("取数层：单项失败不许带走整份读数", () => {
  test("`runChecks` 里某一项抛了 ⇒ 那一项落没量到，其余照旧在", async () => {
    const items = await runChecks("/repo", {
      checks: {
        "agent-index": () => {
          throw new Error("探针自己炸了");
        },
      },
    });
    const agent = items.find((i: { id: string }) => i.id === "agent-index");
    expect(agent?.state).toBe("unknown");
    expect(agent?.detail).toContain("探针自己炸了");
    /* 别的项还在（这里不钉它们的态 —— 那是环境，不是判据）。 */
    expect(items.length).toBeGreaterThan(1);
  });

  test("工具链探测抛错 ⇒ 没量到而不是缺", () => {
    const it = checkToolchain("/repo", () => {
      throw new Error("corepack 不在");
    });
    expect(it.state).toBe("unknown");
  });

  test("依赖取数层：node_modules 不完整时 ⇒ 缺，出口是 install（这一支不依赖真装过）", async () => {
    /* 取一个肯定没有 `node_modules` 的根：`checkNodeModules` 是既有判据（与启动器同一个
     * 实现），这里只断言它「不完整 ⇒ 缺 + 出口是 install」，原生件那一支根本走不到。 */
    const it = await checkDependencies("/definitely/not/a/checkout");
    expect(it.id).toBe("deps");
    expect(it.state).toBe("missing");
    expect(it.next.join(" ")).toContain("pnpm install");
  });
});

describe("pnpm 命令入口：内建 doctor 不得截获项目体检（#5899）", () => {
  test("`pnpm doctor:env --help` 真实进入项目 CLI；`doctor` 保留为显式 run 别名", () => {
    const root = process.cwd();
    const direct = runPnpmSync(["doctor:env", "--help"], { cwd: root, timeoutMs: 60_000 });
    expect(direct.error).toBeNull();
    expect(direct.status).toBe(0);
    expect(direct.stdout).toContain("pnpm doctor:env            只读体检（默认）");
    expect(direct.stdout).toContain("退出码：0 = 全 ok");

    const explicitAlias = runPnpmSync(["run", "doctor", "--help"], {
      cwd: root,
      timeoutMs: 60_000,
    });
    expect(explicitAlias.error).toBeNull();
    expect(explicitAlias.status).toBe(0);
    expect(explicitAlias.stdout).toContain("pnpm doctor:env            只读体检（默认）");
  });

  test("`--json` 的 stdout 只有一份可解析 JSON（#6272）", () => {
    const got = runPnpmSync(["--silent", "doctor:env", "--json"], {
      cwd: process.cwd(),
      timeoutMs: 120_000,
    });
    expect(got.error).toBeNull();
    /* 体检可能因本机环境退 1（缺项）；这里只钉 stdout 形态，不断言环境全绿。 */
    const parsed: unknown = JSON.parse(got.stdout);
    if (!isRecord(parsed)) {
      throw new Error("doctor --json 的 stdout 不是 JSON 对象");
    }
    const doc = parsed;
    expect(typeof doc["code"]).toBe("number");
    expect(typeof doc["counts"]).toBe("object");
    expect(Array.isArray(doc["items"])).toBe(true);
    expect(got.stdout).not.toContain(">>>");
  });
});

describe("`checkEnv` 只翻译 env-preflight 的结论", () => {
  test("空 `.env` 目录里必填项为空 ⇒ 缺（判据是 env-preflight 自己那条）", () => {
    const it = checkEnv("/definitely/not/a/checkout", {});
    expect(it.state).toBe("missing");
    expect(it.next.join(" ")).toContain("pnpm env:init");
  });

  test("`SKIP_ENV_VALIDATION` 下与 src/env.js 同口径 ⇒ ok", () => {
    const it = checkEnv("/definitely/not/a/checkout", { SKIP_ENV_VALIDATION: "1" });
    expect(it.state).toBe("ok");
  });
});

describe("显式修复扩展（#6279）", () => {
  test("迁移账本读不到 ⇒ 不自动执行 db:migrate", () => {
    const state = migrationFixState("/definitely/not/a/checkout", {
      ...process.env,
      COMFY_DB_MIGRATIONS_DIR: "/definitely/not/a/checkout/drizzle",
      DATABASE_URL: "file:/definitely/not/a/checkout/db.sqlite",
    });
    expect(state.skip).toBe(true);
    expect(state.note).toContain("不自动执行");
  });

  test("`--fix-index --dry-run` 只打印命令，不跑动作", async () => {
    const writes: Array<string> = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown): boolean => {
      writes.push(String(chunk));
      return true;
    });
    try {
      const code = await main(["--fix-index", "--dry-run"], {
        checks: () => Promise.resolve([]),
      });
      expect(code).toBe(0);
      expect(writes.join("")).toContain("pnpm agent:index --init");
      expect(writes.join("")).not.toContain("--fix：建检索索引");
    } finally {
      spy.mockRestore();
    }
  });

  test("`--dry-run` 不带任何修复旗标 ⇒ 用法错退 2", async () => {
    const code = await main(["--dry-run"], { checks: () => Promise.resolve([]) });
    expect(code).toBe(2);
  });

  test("扩展动作的 flag / command 与默认 --fix 分离", () => {
    expect(EXTRA_FIX_ACTIONS.map((a) => a.flag)).toEqual(["--fix-index", "--fix-db"]);
    expect(EXTRA_FIX_ACTIONS.find((a) => a.id === "db")?.command).toBe("pnpm db:migrate");
    expect(EXTRA_FIX_ACTIONS.every((a) => a.command.startsWith("pnpm "))).toBe(true);
  });
});
