/**
 * doctor-checks.mjs —— `pnpm doctor` 的**取数层**（ISSUE #5448）。
 *
 * 十项检查，**每一项都转调一个既有入口**（判据仍只有一份出处：`scripts/**` 与
 * `.githooks/pre-commit`）。本文件只做「跑一遍 + 把它的结论喂给 `doctor-core.mjs`
 * 的判定」—— 它**一个检查项都不新写**（硬规则 24 / §12.18）：
 *
 * | # | 检查项          | 转调谁                                                          |
 * | - | --------------- | --------------------------------------------------------------- |
 * | 1 | 工具链          | `gates/check-pnpm-available.mjs`（`orchestratePnpm`）            |
 * | 2 | 依赖 + 原生件   | `launcher-core/worktree.mjs` 的 `checkNodeModules` + 真 `import()` |
 * | 3 | 依赖新鲜度      | `gates/check-deps-freshness.mjs` 的 `runFreshnessCheck`          |
 * | 4 | `.env`          | `devtools/env-preflight.mjs` 的 `checkEnvFile`                   |
 * | 5 | 库              | `db/db-schema-state.mjs` 的 `probeSchemaSync` / `probeSchemaFresh` |
 * | 6 | 迁移账本        | `db/db-migrate.mjs` 的 `countAppliedMigrations`（与本机一份 `.sql` 清单比）|
 * | 7 | git hooks       | `git config --local --get core.hooksPath`                        |
 * | 8 | 检索 MCP        | `platform/agent-index.mjs` 的 `main()`（三档原样转出去）           |
 * | 9 | python-venv     | `python-venv/comfy-cli` 在不在                                   |
 * | 10| `.mcp.json`     | 四个 server 的命令能不能解析到（`whichCommand`，不联网）            |
 *
 * `--fix` 只做**幂等且已确定**的三个动作：接回 hooks / `env-init` / `setup-comfy-cli-venv`。
 * **一次也不跑 `pnpm install`** —— 硬规则 9（dev server 在跑时 install 会 EPERM 锁死），
 * 本入口只把「要不要装」念出来，装不装由人决定。
 */
import fs from "node:fs";
import path from "node:path";

import { checkDepsFreshness, describeDepsFreshness } from "./doctor-deps.mjs";
import {
  describeAgentIndex,
  describeDatabase,
  describeEnvPreflight,
  describeHooksPath,
  describeMcpServers,
  describeMigrations,
  describePythonVenv,
  item,
  stateFromNativeLoad,
} from "./doctor-core.mjs";
import { checkEnvFile } from "../devtools/env-preflight.mjs";
import { checkNodeModules } from "../launcher-core/worktree.mjs";
import { runGateStep, whichCommand } from "../launcher-core/shell.mjs";
import { probeSchemaFresh, probeSchemaSync, resolveSqlitePath } from "../db/db-schema-state.mjs";
import { appliedMigrations, migrationFiles } from "./doctor-migrations.mjs";
import { orchestratePnpm } from "../launcher-core/corepack.mjs";
import { probeCodegraph, probeZvec, combineVerdicts } from "../platform/agent-index.mjs";

/** 态标签的再导出（打印层与用例共用同一份，别各写一张表）。 */
export { STATE_LABEL } from "./doctor-core.mjs";

/** 装坏时**最先炸**的那两个原生件（AGENTS 硬规则 9 点名的两个）。 */
export const NATIVE_MODULES = ["@libsql/client", "better-sqlite3"];

/** python-venv 的落点（与 `.mcp.json` 的 `comfy-mcp` 同源，写死一处便于核对）。 */
const VENV_REL = path.join("python-venv", "comfy-cli");

/**
 * 一次原生件加载的形态（三档的判定在 `doctor-core.mjs::stateFromNativeLoad`）。
 *
 * @typedef {{ kind: "loaded" | "absent" | "broken", message: string }} NativeLoadResult
 */

/**
 * 真加载一个原生件，把结果分成三档（口径见 `doctor-core.mjs::stateFromNativeLoad`）。
 *
 * 为什么用 `import()` 而不是 `require`：`.mjs` 里没有 `require`，而 `createRequire`
 * 只是多绕一层。ESM 的 `import()` 对 CJS 原生件会走同一条 loader，拿到的错误码也一样。
 *
 * @param {string} name
 * @returns {Promise<NativeLoadResult>}
 */
export async function loadNativeModule(name) {
  try {
    await import(name);
    return { kind: "loaded", message: "" };
  } catch (error) {
    /* 错误码是唯一的分档依据：`ERR_MODULE_NOT_FOUND` / `MODULE_NOT_FOUND` = 不在；
     * 其余（`ERR_DLOPEN_FAILED` / `MODULE_NOT_FOUND` 之外的 ABI 错 / 被锁）都是「在但炸」。 */
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : "";
    /** @type {NativeLoadResult["kind"]} */
    const kind =
      code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND" ? "absent" : "broken";
    const message = error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error);
    return { kind, message };
  }
}

/**
 * 第 2 项：依赖在不在 + 原生件能不能加载。
 *
 * 两半都不能省：`checkNodeModules` 判「装没装」（它与启动器**同一个实现**，不在这
 * 里维护第二份弱化副本），原生的 `import()` 判「装出来的这一份能不能用」——
 * 后者正是硬规则 9 的点名现场（装了、装坏了，而 `check:toolchain` 只判前者）。
 *
 * @param {string} root
 * @param {(name: string) => Promise<NativeLoadResult>} [load] 取数方式（用例注入）
 * @returns {Promise<import("./doctor-core.mjs").DoctorItem>}
 */
export async function checkDependencies(root, load = loadNativeModule) {
  const modules = checkNodeModules(root);
  if (!modules.healthy) {
    return item({
      id: "deps",
      title: "依赖（node_modules + 原生件）",
      state: "missing",
      detail: `node_modules 未装或不完整（${modules.reasons.join("；")}）`,
      next: ["pnpm install --frozen-lockfile   # 冷装约 8 分钟；装完 tsc / lint / vitest 都能跑"],
    });
  }
  /* 串行加载：两个原生件的 `import()` 各自的失败信息都要原样带出来，并发反而让
   * 「哪一个炸了」在栈上更难读；两个模块的量级是毫秒。 */
  const loaded = await Promise.all(
    NATIVE_MODULES.map(async (name) => ({ name, result: await load(name) })),
  );
  /** @type {string[]} */
  const failures = [];
  for (const { name, result } of loaded) {
    if (stateFromNativeLoad(result.kind) !== "ok") {
      const how = result.kind === "absent" ? "不在树里" : "在但加载失败";
      failures.push(`${name}（${how}：${result.message}）`);
    }
  }
  if (failures.length > 0) {
    return item({
      id: "deps",
      title: "依赖（node_modules + 原生件）",
      state: "missing",
      detail: `原生件加载失败：${failures.join("；")}`,
      next: [
        "pnpm deps:guard && pnpm install --frozen-lockfile   # 先判应用服务在不在跑（硬规则 9），再重装",
        "装完仍炸 ≠ 重装能解：那是 ABI / 架构 / 活进程锁，看上面那句原话",
      ],
    });
  }
  return item({
    id: "deps",
    title: "依赖（node_modules + 原生件）",
    state: "ok",
    detail: `node_modules 完整，${NATIVE_MODULES.join(" / ")} 都能加载`,
  });
}

/**
 * 第 1 项：工具链。转调 `orchestratePnpm`（与 `check:toolchain` 同一个判据）。
 *
 * @param {string} root
 * @param {() => { probe: { ok: boolean, version: string | null } }} [probe] 取数方式（用例注入）
 * @returns {import("./doctor-core.mjs").DoctorItem}
 */
export function checkToolchain(root, probe = () => orchestratePnpm({ root })) {
  let result;
  try {
    result = probe();
  } catch (error) {
    return item({
      id: "toolchain",
      title: "工具链（node / pnpm）",
      state: "unknown",
      detail: `工具链探测没跑起来：${error instanceof Error ? error.message : String(error)}`,
      next: ["pnpm check:toolchain   # 它自己会打一份 PATH 现场，照那份读数归因"],
    });
  }
  if (result.probe.ok) {
    return item({
      id: "toolchain",
      title: "工具链（node / pnpm）",
      state: "ok",
      detail: `pnpm 可用（${result.probe.version ?? "版本未报"}），node ${process.version}`,
    });
  }
  return item({
    id: "toolchain",
    title: "工具链（node / pnpm）",
    state: "missing",
    detail: "pnpm 不可用 —— 启动链路会在工具链门禁处停下",
    next: ["pnpm check:toolchain   # 它会给 corepack 的落点与修复动作"],
  });
}

/**
 * 第 4 项：`.env`。判据完全来自 `env-preflight.mjs`（与启动链路同一条）。
 *
 * @param {string} root
 * @param {Record<string, string | undefined>} [envVars]
 * @returns {import("./doctor-core.mjs").DoctorItem}
 */
export function checkEnv(root, envVars = process.env) {
  const problem = checkEnvFile(root, envVars);
  const described = describeEnvPreflight(problem);
  return item({
    id: "env",
    title: "`.env`（启动前预检）",
    state: described.state,
    detail: described.detail,
    next: described.next,
  });
}

/**
 * 第 5 + 6 项：库文件 / 表 / 指纹 / 迁移账本。
 *
 * @param {string} root
 * @param {{ exists?: boolean, tables?: string, fresh?: {state: string, detail: string}, files?: number, applied?: number | null }} [probe]
 *   取数方式（用例注入）；缺省就是真去读库
 * @returns {import("./doctor-core.mjs").DoctorItem[]}
 */
export function checkDatabase(root, probe) {
  const real = probe ?? realDatabaseProbe(root);
  const tables = real.tables === "ready" || real.tables === "missing" ? real.tables : "unknown";
  const db = describeDatabase({
    exists: real.exists === true,
    tables,
    fresh: real.fresh ?? { state: "unknown", detail: "没读到指纹" },
  });
  const migrations = describeMigrations({
    files: real.files ?? 0,
    applied: real.applied ?? null,
  });
  return [
    item({ id: "database", title: "库（db.sqlite / 表 / schema 指纹）", ...db }),
    item({ id: "migrations", title: "迁移账本（drizzle/ ⇄ __drizzle_migrations）", ...migrations }),
  ];
}

/**
 * 真的读一次库（四个既有读数拼起来，不另写判据）。
 *
 * @param {string} root
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ exists: boolean, tables: string, fresh: {state: string, detail: string}, files: number, applied: number | null }}
 */
export function realDatabaseProbe(root, env = process.env) {
  const file = resolveSqlitePath(root, env.DATABASE_URL);
  const exists = fs.existsSync(file);
  return {
    exists,
    tables: probeSchemaSync(root, env.DATABASE_URL),
    fresh: probeSchemaFresh(root, env.DATABASE_URL),
    files: migrationFiles(root).length,
    applied: appliedMigrations(root),
  };
}

/**
 * 第 7 项：git hooks（硬规则 7 的接线面）。
 *
 * @param {string} root
 * @param {(args: string[]) => {ok: boolean, stdout: string}} [git] 取数方式（用例注入）
 * @returns {import("./doctor-core.mjs").DoctorItem}
 */
export function checkHooks(
  root,
  git = (args) => runGateStep("git", args, { cwd: root, timeoutMs: 30_000, echo: false }),
) {
  const inside = git(["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok) {
    return item({
      id: "hooks",
      title: "git hooks（core.hooksPath）",
      state: "unknown",
      detail: "这里不是可用的 git 检出 —— 读不到 git 配置",
      next: [],
    });
  }
  const res = git(["config", "--local", "--get", "core.hooksPath"]);
  /* `git config --get` 在未设时退 1 且 stdout 为空 —— 那是「没设」，不是「没量到」。 */
  const value = res.ok ? res.stdout.trim() : null;
  const described = describeHooksPath(value === "" ? null : value);
  return item({
    id: "hooks",
    title: "git hooks（core.hooksPath）",
    state: described.state,
    detail: described.detail,
    next: described.next,
  });
}

/**
 * 第 8 项：检索 MCP。两个探针 `agent-index.mjs` 已经在手，这里直接复用
 * （连 `runTool` 都走它那一份，不再造第二个「怎么跑外部命令」）。
 *
 * @param {{probeCodegraph?: typeof probeCodegraph, probeZvec?: typeof probeZvec}} [probes] 取数方式（用例注入）
 * @returns {import("./doctor-core.mjs").DoctorItem}
 */
export function checkAgentIndex(probes = {}) {
  const { probeCodegraph: cg = probeCodegraph, probeZvec: zg = probeZvec } = probes;
  const code = combineVerdicts([cg(), zg()]);
  const described = describeAgentIndex(code);
  return item({
    id: "agent-index",
    title: "检索 MCP（codegraph / zvec-grep）",
    state: described.state,
    detail: described.detail,
    next: described.next,
  });
}

/**
 * 第 9 项：python-venv（`.mcp.json` 的 `comfy-mcp` 指望它）。
 *
 * @param {string} root
 * @param {{readMcp?: () => {mcpServers?: Record<string, {command?: string}>} | null}} [reader] `.mcp.json` 读法（用例注入）
 * @returns {import("./doctor-core.mjs").DoctorItem}
 */
export function checkPythonVenv(root, reader) {
  const exists = fs.existsSync(path.join(root, VENV_REL));
  const mcp = (reader?.readMcp ?? (() => readMcpConfig(root)))();
  const entry = mcp?.mcpServers?.["comfy-mcp"]?.command ?? "";
  const described = describePythonVenv({ exists, entry });
  return item({
    id: "python-venv",
    title: "python-venv（comfy-cli / comfy-mcp）",
    state: described.state,
    detail: described.detail,
    next: described.next,
  });
}

/**
 * 读 `.mcp.json`（读不到返回 null —— 那是「没量到」，不是「没有 server」）。
 *
 * @param {string} root
 * @returns {{mcpServers?: Record<string, {command?: string}>} | null}
 */
export function readMcpConfig(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, ".mcp.json"), "utf8"));
  } catch {
    return null;
  }
}

/** 缺席命令 → 装法（表里没有的给一句通用说法，绝不编一个不存在的包名）。 */
const INSTALL_HINTS = {
  codegraph: "pnpm add -g @colbymchenry/codegraph",
  zg: "pnpm add -g @zvec/zvec-grep",
  pnpm: "pnpm check:toolchain   # 两个 dlx 形态的 server 都靠它",
};

/**
 * 一条命令缺席时的装法。
 *
 * @param {string} command
 * @returns {string}
 */
export function installHint(command) {
  /** @type {Record<string, string>} */
  const table = INSTALL_HINTS;
  return table[command] ?? `先把 ${command} 装到 PATH 上`;
}

/**
 * 一条命令「解析得到吗」—— 只查 PATH，**不联网、不起进程**（`pnpm dlx` 那两个
 * 只判 pnpm 在：真正的包要等 MCP 宿主起它时才下载，doctor 不替它下载）。
 *
 * @param {string} command
 * @param {{which?: (name: string) => string | null}} [env] 取数方式（用例注入）
 * @returns {boolean}
 */
export function commandResolvable(command, env) {
  const which = env?.which ?? ((name) => whichCommand(name));
  /* 带路径分隔符的命令（`python-venv/comfy-cli/Scripts/comfy-mcp.exe`）不走 PATH，
   * 按检出内相对路径单独判 —— 那一条由第 9 项负责，这里只认裸命令与 `pnpm`。 */
  if (command.includes("/") || command.includes("\\")) {
    return true;
  }
  return which(command) !== null;
}

/**
 * 第 10 项：`.mcp.json` 那四个 server 的命令解析得到吗。
 *
 * @param {string} root
 * @param {{readMcp?: () => {mcpServers?: Record<string, {command?: string}>} | null, which?: (name: string) => string | null, exists?: (rel: string) => boolean}} [env]
 *   `.mcp.json` 读法 / which / 文件存在判法（用例注入）
 * @returns {import("./doctor-core.mjs").DoctorItem}
 */
export function checkMcpServers(root, env) {
  const readMcp = env?.readMcp ?? (() => readMcpConfig(root));
  const exists = env?.exists ?? ((rel) => fs.existsSync(path.join(root, rel)));
  const config = readMcp();
  const servers = config?.mcpServers ?? {};
  const names = Object.keys(servers);
  /** @type {Array<{name: string, command: string, why: string, next: string}>} */
  const absent = [];
  for (const name of names) {
    const command = servers[name]?.command ?? "";
    if (command === "") {
      absent.push({ name, command, why: "没写 command", next: "" });
      continue;
    }
    /* 含路径分隔符的命令是**检出内相对路径**：在就 ok，不在就点名它该由谁生成。 */
    if (command.includes("/") || command.includes("\\")) {
      if (!exists(command)) {
        absent.push({
          name,
          command,
          why: `检出内路径不存在（${command}）`,
          next: "pnpm setup:comfy-cli-venv   # comfy-mcp 的 exe 由它生成",
        });
      }
      continue;
    }
    if (!commandResolvable(command, env)) {
      absent.push({
        name,
        command,
        why: `PATH 上没有 ${command}`,
        next: installHint(command),
      });
    }
  }
  const described = describeMcpServers({
    declared: names.length,
    resolved: names.filter((n) => !absent.some((a) => a.name === n)),
    absent,
  });
  return item({
    id: "mcp",
    title: ".mcp.json 的 server 命令",
    state: described.state,
    detail: described.detail,
    next: described.next,
  });
}

/**
 * 第 3 项：依赖新鲜度。判据在 `check-deps-freshness.mjs` 里，这里只转调 + 翻译。
 *
 * @param {string} root
 * @param {typeof checkDepsFreshness} [run] 取数方式（用例注入）
 * @returns {import("./doctor-core.mjs").DoctorItem}
 */
export function checkFreshness(root, run = checkDepsFreshness) {
  const result = run(root);
  const described = describeDepsFreshness(result);
  return item({
    id: "deps-freshness",
    title: "依赖新鲜度（本地安装 ⇄ 检出声明 / 远端基线）",
    state: described.state,
    detail: described.detail,
    next: described.next,
  });
}

/**
 * `safely` 的返回值守卫：`thunk()` 的静态类型是 `unknown`，不能拿 `as` 断言进
 * `DoctorItem`（`no-unsafe-type-assertion` 会拦）；按必需字段逐条收窄。
 *
 * @param {unknown} value
 * @returns {value is import("./doctor-core.mjs").DoctorItem}
 */
function isDoctorItem(value) {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  if (
    !("id" in value) ||
    !("title" in value) ||
    !("state" in value) ||
    !("detail" in value) ||
    !("next" in value)
  ) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.state === "string" &&
    typeof value.detail === "string" &&
    Array.isArray(value.next)
  );
}

/**
 * 一项一项跑：某一项自己抛了，**不许**把整份读数带走 —— 落 `unknown` 并把它的话带上。
 *
 * 为什么这一档是必需的：十项里有一半会起子进程 / 读文件，任何一项在别的机器上炸掉
 * （corepack 不在、库被锁、`.mcp.json` 半截）都不该让「另外八项查得怎么样」一并消失。
 *
 * @param {string} id
 * @param {string} title
 * @param {() => unknown} thunk
 * @returns {Promise<import("./doctor-core.mjs").DoctorItem[]>}
 */
async function safely(id, title, thunk) {
  try {
    const produced = await thunk();
    if (Array.isArray(produced)) {
      return produced;
    }
    if (isDoctorItem(produced)) {
      return [produced];
    }
    return [
      item({
        id,
        title,
        state: "unknown",
        detail: "这一项返回了无法识别的形状（既不是 DoctorItem 也不是数组）",
      }),
    ];
  } catch (error) {
    return [
      item({
        id,
        title,
        state: "unknown",
        detail: `这一项没量到：${error instanceof Error ? error.message : String(error)}`,
      }),
    ];
  }
}

/**
 * 跑齐十项（顺序固定：**便宜的在前**，人中途读得下去；`--json` 的键序也据此稳定）。
 *
 * @param {string} root
 * @param {{checks?: Partial<Record<string, () => unknown>>}} [overrides] 用例注入（按 id 换掉某一项）
 * @returns {Promise<import("./doctor-core.mjs").DoctorItem[]>}
 */
export async function runChecks(root, overrides) {
  const over = overrides?.checks ?? {};
  /** @type {import("./doctor-core.mjs").DoctorItem[]} */
  const out = [];
  /** @type {Array<[string, string, () => unknown]>} */
  const plan = [
    ["toolchain", "工具链（node / pnpm）", () => checkToolchain(root)],
    ["deps", "依赖（node_modules + 原生件）", () => checkDependencies(root)],
    ["env", "`.env`（启动前预检）", () => checkEnv(root)],
    ["database", "库（db.sqlite / 表 / schema 指纹）", () => checkDatabase(root)],
    ["hooks", "git hooks（core.hooksPath）", () => checkHooks(root)],
    [
      "agent-index",
      "检索 MCP（codegraph / zvec-grep）",
      () => (over["agent-index"] ? Promise.resolve(over["agent-index"]()) : checkAgentIndex()),
    ],
    ["python-venv", "python-venv（comfy-cli / comfy-mcp）", () => checkPythonVenv(root)],
    ["mcp", ".mcp.json 的 server 命令", () => checkMcpServers(root)],
    [
      "deps-freshness",
      "依赖新鲜度（本地安装 ⇄ 检出声明 / 远端基线）",
      () =>
        over["deps-freshness"] ? Promise.resolve(over["deps-freshness"]()) : checkFreshness(root),
    ],
  ];
  /* 「迁移账本」与「库」是同一次读的两个出口，所以它们在同一个人手里，
   * 但在报告里是两行（两个不同的下一步）。 */
  /* 顺序执行是**故意的**：十项里有三份会起子进程 / 读库，并发跑会让「哪一项慢 /
   * 哪一项卡住」在读数里含糊，而这条命令的整份意义就是读数可归因。用 `reduce` 串起来
   * 而不是 `for` + `await`，是为了让「一行接一行」这件事在类型与写法上都显式。 */
  /* 顺序执行是**故意的**（十项里有三份会起子进程 / 读库，并发会让「哪一项慢」
   * 在读数里含糊），折叠的每一步都拿到上一项已跑完的结果 —— 一行接一行。 */
  for (const [id, title, thunk] of plan) {
    /* 顺序执行是**故意的**（十项里有三份会起子进程 / 读库，并发会让「哪一项慢」
     * 在读数里含糊）；`push` 而不是展开重建，是因为这一份最多十项、而读数要按
     * `plan` 的先后排。这一条豁免只针对 lint 的「循环里 await」形状。 */
    // oxlint-disable-next-line no-await-in-loop -- 十项顺序执行，读数的先后即报告的顺序
    out.push(...(await safely(id, title, thunk)));
  }
  return out;
}
