/**
 * doctor-core.mjs —— `pnpm doctor:env` 的**纯判定层**（ISSUE #5448）。
 *
 * 这一层只回答一个问题：**「这一次拿到的读数该报哪一态」** —— 它不碰任何 IO
 * （`scripts/doctor/doctor-checks.mjs` 负责把十一项既有入口的读数喂进来，`.mjs` 的
 * `doctor.mjs` 负责打印与退码）。分开的理由是规范 §11.1 / §11.2：判定要能被逐支钉死，
 * 而「怎么取数」那一半才需要真进程 / 真文件。
 *
 * ## 本模块不判「环境好不好」
 *
 * 环境好不好**一个字都不在这里判** —— 每一项都转调既有入口，它们的结论原样搬过来
 * （`check:toolchain` / `env-preflight` / `agent:index` / `check:deps-freshness` /
 * `db-inspect` 那一族），本模块只做两件事：
 *
 *   ① **归一**：把「各入口自己的话」翻成同一套三态（`ok` / `missing` / `unknown`）；
 *   ② **归因**：这一态该给什么可执行下一步。
 *
 * 也就是说它是**读数**，不是判据（同 `agent:index` 的口径）：不进 pre-commit、也不能
 * 被读成「跑过了就等于环境好了」。这一层如果开始自己判「文件数够不够」「版本对不对」，
 * 它就变成第二套判定 —— 那正是本仓 §12.18 反复点名的那一族。
 *
 * ## 三态为什么必须是三个（两态不够）
 *
 * `ok` / `缺` 两态会把「没量到」折进其中一边，而两种折法都坏：折进 `ok` 是假绿
 * （`agent:index` 的退 2 就是治这个的），折进 `缺` 是**指的动**（让人去修一件
 * 根本没人查过的事）。所以 `unknown` 单独一态，且它**压过** `missing`：
 * 一个连读数都拿不到的检出，它的「缺」也不可信。
 */

/**
 * 三种态（顺序即优先级：`unknown` 压 `missing` 压 `ok`）。
 *
 * @typedef {"ok" | "missing" | "unknown"} DoctorState
 */

/** 态 → 退码（与 `agent:index` 的 0/1/2 逐条对齐；CLI 取十一项的最大值）。 */
export const STATE_CODE = { ok: 0, missing: 1, unknown: 2 };

/** 态 → 人读标签（`unknown` 不许读成「没问题」，也不许读成「坏了」）。 */
export const STATE_LABEL = { ok: "ok", missing: "缺", unknown: "没量到" };

/**
 * @typedef {object} DoctorItem
 * @property {string} id 稳定标识（`--json` 的键；用例按它断言，别改名）
 * @property {string} title 人读标题
 * @property {DoctorState} state
 * @property {string} detail 一句话读数（**取自执行者原话**，不是这里编的结论）
 * @property {string[]} next 可执行下一步（`ok` 时为空）
 */

/** @param {string} state @returns {state is DoctorState} */
function isDoctorState(state) {
  return Object.hasOwn(STATE_CODE, state);
}

/**
 * 建一项读数。**只做形状归一**，不改判定 —— `state` 必须是上面三种之一，
 * 传别的一律落 `unknown`（宁可报「没量到」也不许把没见过的态当成绿）。
 *
 * @param {{ id: string, title: string, state: string, detail?: string, next?: string[] }} input
 * @returns {DoctorItem}
 */
export function item({ id, title, state, detail = "", next = [] }) {
  const known = isDoctorState(state) ? state : "unknown";
  return {
    id,
    title,
    state: known,
    detail,
    next: known === "ok" ? [] : next,
  };
}

/**
 * 十一项里**最坏的那一态** = 汇总退码。`unknown` 压过 `missing` 压过 `ok`。
 *
 * 为什么是 max 而不是「有缺就 1」：一份「`.env` 缺 + 检索 MCP 没量到」的读数，
 * 退 1 会让读的人以为「修完 .env 就好了」，而那一项连查都没查成。
 *
 * @param {Array<{state: string}>} items
 * @returns {number} 0 / 1 / 2
 */
export function combineStates(items) {
  /** @type {Record<string, number>} */
  const table = STATE_CODE;
  let code = 0;
  for (const it of items) {
    code = Math.max(code, Object.hasOwn(table, it.state) ? (table[it.state] ?? 2) : 2);
  }
  return code;
}

/**
 * 汇总计数（`--json` 与会话摘要共用同一份，别各数一遍）。
 *
 * @param {Array<{state: string}>} items
 * @returns {{ ok: number, missing: number, unknown: number, total: number }}
 */
export function countStates(items) {
  /* 三种键各一个计数。`Object.hasOwn` 之后 `key` 仍是 `string`，所以走一张显式的表：
   * 未知态记进 `unknown`（那正是「没量到」在这一层的口径）。 */
  const counts = { ok: 0, missing: 0, unknown: 0 };
  /** @type {Record<string, number>} */
  const table = counts;
  for (const it of items) {
    const key = Object.hasOwn(table, it.state) ? it.state : "unknown";
    table[key] = (table[key] ?? 0) + 1;
  }
  return { ok: counts.ok, missing: counts.missing, unknown: counts.unknown, total: items.length };
}

/**
 * 「转调回来的退出码」→ 三态。**这是十一项共用的唯一翻译表**。
 *
 * 三个入口（`check:toolchain` / `agent:index` / `check:deps-freshness`）的退码语义
 * 本身就已经是 0/1/2 = ok/红/没跑起来，所以这一层只认这三个数：**别的一律 `unknown`**
 * —— `null`（被信号打死 / 起不来）与 130 那类都不构成结论。给它们猜一个态，
 * 就是本单要消灭的那种「静默」。
 *
 * @param {number | null} code
 * @returns {DoctorState}
 */
export function stateFromExitCode(code) {
  if (code === 0) {
    return "ok";
  }
  if (code === 1) {
    return "missing";
  }
  return "unknown";
}

/**
 * 原生件 `require` 的结论 → 三态。
 *
 * 三个子态分得很细，因为**修法完全不同**：
 *   · `loaded`  —— 装好了、能加载；
 *   · `absent`  —— 模块压根不在（`ERR_MODULE_NOT_FOUND` / `MODULE_NOT_FOUND`）：
 *     依赖没装，或这个包不在这台机器上（平台限定包），出口是 `pnpm install`；
 *   · `broken`  —— 模块在，但它自己加载时炸（`index.node` 找不到 / 架构不符 /
 *     ABI 不匹配 / 被活进程锁住）。这一档**不能**靠重装解决，而硬规则 9 说的正是它。
 *
 * 注意 `broken` 在这里落 `missing`（要修），不是 `unknown`：报错是**它自己给的**，
 * 读数取到了，只是结论是坏的 —— 与「读不到」不是一回事。
 *
 * @param {string} kind 原生件加载形态；未见过的字符串落 default ⇒ `unknown`
 * @returns {DoctorState}
 */
export function stateFromNativeLoad(kind) {
  switch (kind) {
    case "loaded": {
      return "ok";
    }
    case "absent":
    case "broken": {
      /* 「不在树里」与「在但炸」都要动作（只是出口不同），所以两支落同一态。 */
      return "missing";
    }
    default: {
      /* 没见过的档一律 `unknown` —— 不许被当成绿，也不许被当成缺。 */
      return "unknown";
    }
  }
}

/**
 * 把 `checkEnvFile()` 的返回值翻成一项读数（`null` = 通过）。
 *
 * 为什么吃它的返回值而不是再判一遍 `.env`：那会把「必填项是哪些」与「空串算不算没给」
 * 判成两份口径（`env-preflight.mjs` 文件头写的就是这件事）。这里只说「它过了 / 它说了
 * 什么」，`next` 里给的是它自己给过的出口。
 *
 * @param {{ message: string } | null} problem
 * @returns {{ state: DoctorState, detail: string, next: string[] }}
 */
export function describeEnvPreflight(problem) {
  if (problem === null) {
    return { state: "ok", detail: ".env 存在且必填项非空", next: [] };
  }
  /* `message` 里已经带着它自己的可行动作（`pnpm env:init` 那一行），所以这里不再
   * 重写一份 —— 念两遍同一个出口，读者只会以为有两个。 */
  return {
    state: "missing",
    detail: firstLine(problem.message),
    next: ["pnpm env:init        # 生成 / 补齐 .env（随机密钥 + 本地 OAuth 占位值）"],
  };
}

/**
 * `probeSchemaSync()` / `probeSchemaFresh()` 的结论 → 一项读数。
 *
 * 四态要分清楚（它们**不是**「有没有表」一个问题的四个答案）：
 *   · `absent`   —— 库文件根本不存在：出口 `pnpm db:push`；
 *   · `no-tables`—— 文件在、哨兵表不在：同上；
 *   · `outdated` —— 两侧指纹都读到了但不相等：`pnpm db:push`（或直接启动，链路会自动同步）；
 *   · `synced`   —— 一致。
 * 指纹读不到（`unknown`）落 `unknown` 态 —— 那是判据失效，不是「库是旧的」，
 * 与 `probeSchemaFresh` 自己那条口径逐字一致。
 *
 * @param {{ exists: boolean, tables: string, fresh: { state: string, detail: string } }} probe
 * @returns {{ state: DoctorState, detail: string, next: string[] }}
 */
export function describeDatabase(probe) {
  if (!probe.exists) {
    return {
      state: "missing",
      detail: "db.sqlite 不存在（库文件还没建出来）",
      next: ["pnpm db:push         # 按当前 schema 建库 / 同步表结构"],
    };
  }
  if (probe.tables !== "ready") {
    return {
      state: "missing",
      detail: probe.tables === "missing" ? "库里还没有表" : "读不到库（文件存在但不是库 / 被占用）",
      next: ["pnpm db:push         # 按当前 schema 建库 / 同步表结构"],
    };
  }
  if (probe.fresh.state === "synced") {
    return { state: "ok", detail: probe.fresh.detail, next: [] };
  }
  if (probe.fresh.state === "outdated") {
    return {
      state: "missing",
      detail: probe.fresh.detail,
      next: ["pnpm db:push         # 把库同步到当前 schema（启动链路也会自动做一次）"],
    };
  }
  /* `unknown`：判据失效。**这一档不是「缺」** —— 让人去 push 一个「不知道旧不旧」的库
   * 是无根据的动作，而 `probeSchemaFresh` 的调用方也一条都不断言它是旧的。 */
  return { state: "unknown", detail: probe.fresh.detail, next: [] };
}

/**
 * `core.hooksPath` 的读数 → 一项读数（硬规则 7 的接线面）。
 *
 * 三种取值分开说：设对了 / 设成了别的（**这一档最坏**：以为有门槛，其实跑的是别人那份）/
 * 没设（新克隆的默认态）。
 *
 * @param {string | null} value `git config --local --get core.hooksPath` 的 stdout（未设 = null）
 * @returns {{ state: DoctorState, detail: string, next: string[] }}
 */
export function describeHooksPath(value) {
  const want = ".githooks";
  if (value === want) {
    return { state: "ok", detail: `core.hooksPath=${want}（提交门槛已生效）`, next: [] };
  }
  if (value === null || value === "") {
    return {
      state: "missing",
      detail: "core.hooksPath 没设 —— 本地提交全部不判，屏幕上也一个字都不说",
      next: ["node scripts/install-git-hooks.mjs   # 接回提交门槛（幂等）"],
    };
  }
  return {
    state: "missing",
    detail: `core.hooksPath=${value}（不是 ${want}）—— 跑的是别人那份钩子，本仓的判据一条都不在场`,
    next: ["node scripts/install-git-hooks.mjs   # 接回提交门槛（会改写成 .githooks）"],
  };
}

/**
 * 检索 MCP（`agent:index`）的读数 → 一项读数。它的三档 **原样转出去**（0/1/2），
 * 本函数只负责翻译成标题与下一步，一个判定都不加。
 *
 * @param {number | null} code
 * @returns {{ state: DoctorState, detail: string, next: string[] }}
 */
export function describeAgentIndex(code) {
  const state = stateFromExitCode(code);
  if (state === "ok") {
    return {
      state,
      detail: "两个检索工具（codegraph / zg）都报就绪 —— 只是导航加速，仍不替代 Grep / Read",
      next: [],
    };
  }
  if (state === "missing") {
    return {
      state,
      detail: "有工具明确报没就绪（索引没建）—— 它的空结果不能被读成「仓库里没有」",
      next: ["pnpm agent:index --init   # 就地建缺失的索引（embedding provider 仍由人选）"],
    };
  }
  return {
    state,
    detail: `没取到读数（退出码 ${code ?? "null"}）—— 这一档不是绿，也不是「索引坏了」`,
    next: ["pnpm agent:index          # 看两个工具各自的原话，再决定装 / 建"],
  };
}

/**
 * 依赖新鲜度（`check:deps-freshness`）的读数 → 一项读数。
 *
 * `code === 1` 时按数据层那两格分开说（ISSUE #2382 的同一口径）：「还没装」与
 * 「装得不对 / 基线旧了」都要动作，但出口不同 —— 前者是 `pnpm install`，后者是
 * `pnpm deps:sync`。把两者印成同一句话会把人送去核对一份本来就对得上的 lockfile。
 *
 * @param {{ code: number, installState?: string | null, remoteDrifts?: number }} result
 * @returns {{ state: DoctorState, detail: string, next: string[] }}
 */
export function describeDepsFreshness(result) {
  const state = stateFromExitCode(result.code);
  if (state === "ok") {
    return { state, detail: "本地安装自洽（远端那一层见它自己的输出）", next: [] };
  }
  if (state === "unknown") {
    return {
      state,
      detail: "判据没跑起来（拿不到 git 状态）—— 这一档不构成结论，本地安装那一层它照旧判过",
      next: ["pnpm check:deps-freshness   # 在可信的检出里重跑一次，看它自己怎么说"],
    };
  }
  if (result.installState === "no-install") {
    return {
      state,
      detail: "node_modules 里没有安装记录 —— 依赖还没装（不是「装不上」）",
      next: ["pnpm install --frozen-lockfile   # 冷装约 8 分钟"],
    };
  }
  const remote = result.remoteDrifts ?? 0;
  return {
    state,
    detail:
      remote > 0
        ? `你分叉之后远端改过依赖（${remote} 个文件）—— 你的基线是旧的那一套`
        : "本地依赖与当前检出的声明不一致（装得不对）",
    next: ["pnpm deps:sync      # 先判应用服务在不在跑，再按 lockfile 重装（硬规则 9）"],
  };
}

/**
 * 迁移文件 ⇄ 库账本的读数 → 一项读数。
 *
 * 这一格补的是「库有没有表 / 指纹对不对」之外的那一半：`drizzle/` 下有几份 `.sql`
 * 而库里 `__drizzle_migrations` 记了几条。读数是 `null` 时落 `unknown`（账本表还不存在
 * 也算这一档 —— 那说明迁移一次都没跑过，而不是「差 0 份」）。
 *
 * **push 管理的本地库不是「缺」**（与 `db-migrate.mjs` 的前置判决同一口径）：当结构指纹
 * 已与当前 schema 一致（`fresh.state === "synced"`）而账本为空 / 不存在时，这份库是
 * `pnpm db:push` 按 diff 建的，迁移账本对它本就没有意义。`db-migrate.mjs`（第 255–267 行）
 * 遇到这一形态直接 `exit 0`、不补账，所以这里**不能**反过来判「缺」再指人去 `db:migrate`
 * —— 那条命令对本机这份库永远不会写账，指过去就是一步走不通的死结（ISSUE #5448 落地时
 * 漏掉的那一档）。判定不新造：`fresh` 用的就是 `db-migrate` 自己转调的 `probeSchemaFresh`
 * 同一读数（§12.18：转调既有入口，不发明第二套判定）。账本**部分**应用（`applied` 既非
 * 0 也非 `null`）不在这一档 —— 那与 `db-migrate` 的「迁移没应用全」同一判法，仍按缺处理。
 *
 * @param {{ files: number, applied: number | null, fresh?: { state: string, detail: string } }} probe
 * @returns {{ state: DoctorState, detail: string, next: string[] }}
 */
export function describeMigrations(probe) {
  if (probe.files === 0) {
    return {
      state: "unknown",
      detail: "drizzle/ 下没有 .sql —— 本该有迁移文件，这一格判不了",
      next: [],
    };
  }
  if (probe.fresh?.state === "synced" && (probe.applied === 0 || probe.applied === null)) {
    return {
      state: "ok",
      detail: `本检出的库由 \`pnpm db:push\` 管理（drizzle/ 有 ${probe.files} 份迁移，账本为空、结构指纹已与当前 schema 一致）`,
      next: [],
    };
  }
  if (probe.applied === null) {
    return {
      state: "missing",
      detail: `drizzle/ 有 ${probe.files} 份迁移，但库里读不到迁移账本（一次都没跑过）`,
      next: ["pnpm db:migrate    # 按 drizzle/ 的版本化迁移建库（前提：drizzle/ 非空）"],
    };
  }
  if (probe.applied >= probe.files) {
    return {
      state: "ok",
      detail: `drizzle/ 有 ${probe.files} 份迁移，账本记了 ${probe.applied} 条`,
      next: [],
    };
  }
  return {
    state: "missing",
    detail: `drizzle/ 有 ${probe.files} 份迁移，账本只记了 ${probe.applied} 条`,
    next: ["pnpm db:migrate    # 把没应用的那几份补上"],
  };
}

/**
 * python-venv 的读数 → 一项读数。
 *
 * @param {{ exists: boolean, entry?: string }} probe `entry` = `.mcp.json` 里 `comfy-mcp` 指望的那个 exe
 * @returns {{ state: DoctorState, detail: string, next: string[] }}
 */
export function describePythonVenv(probe) {
  if (probe.exists) {
    return { state: "ok", detail: "python-venv/comfy-cli 已就绪", next: [] };
  }
  return {
    state: "missing",
    detail: probe.entry
      ? `python-venv/comfy-cli 不存在 —— .mcp.json 的 comfy-mcp 指向的 ${probe.entry} 也就没有`
      : "python-venv/comfy-cli 不存在",
    next: ["pnpm setup:comfy-cli-venv   # 建 venv 并装 comfy-cli（含 comfy-mcp）"],
  };
}

/**
 * `.mcp.json` 四个 server 的命令解析情况 → 一项读数。
 *
 * **不联网**：`pnpm dlx` 那两个只判「pnpm 在」（真正的包要等 MCP 宿主起它时才下载），
 * 全局工具（`codegraph` / `zg`）判 PATH，`comfy-mcp` 判那个 exe 在不在。
 *
 * 判三态的规则很直白：全都解析得到 → `ok`；有明确缺席 → `missing`（并逐条点名）；
 * 连 `.mcp.json` 都读不了 → `unknown`。
 *
 * @param {{ declared: number, resolved: string[], absent: Array<{ name: string, command: string, why: string, next: string }> }} probe
 * @returns {{ state: DoctorState, detail: string, next: string[] }}
 */
export function describeMcpServers(probe) {
  if (probe.declared === 0) {
    return { state: "unknown", detail: "读不到 .mcp.json 里的 server 声明", next: [] };
  }
  if (probe.absent.length === 0) {
    return {
      state: "ok",
      detail: `${probe.declared} 个 server 的命令都解析得到（dlx 那两个只判 pnpm 在，不联网）`,
      next: [],
    };
  }
  const names = probe.absent.map((a) => a.name).join(" / ");
  return {
    state: "missing",
    detail: `${names} 起不来 —— ${probe.absent.map((a) => `${a.name}：${a.why}`).join("；")}`,
    next: [...new Set(probe.absent.map((a) => a.next).filter((n) => n !== ""))],
  };
}

/**
 * 取一段多行提示的第一行（`env-preflight` 的 `message` 有十几行）。
 *
 * @param {string} text
 * @returns {string}
 */
export function firstLine(text) {
  const line = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== "");
  return line ?? "";
}

/**
 * 开发实例读数 → 一项读数（`pnpm dev:status` 同一份判据）。
 *
 * 三态的分法（与 `describeMcpServers` 同一条口径）：
 *   · `ok`      —— 量到了，且没有孤儿实例（有活实例也仍然是 `ok`：那是正常开发态）；
 *   · `missing` —— 量到了，存在孤儿实例（占内存 / 占端口却没人管）：出口 `pnpm dev:clean --apply`；
 *   · `unknown` —— 进程表 / 监听表没量到（探测命令没跑起来）。
 *
 * `total` 是**扫到的检出数**（含未在跑的那一份），`running` 才是**真在跑的实例数**
 * （有应用进程的那些检出）。两个数分开念：只报检出数会把「一个实例都没跑」说成
 * 「都是活会话」，这正是这张读数要治的那种自相矛盾。
 *
 * @param {{ total: number, running: number, orphans: Array<{ root: string, rssBytes: number }>, unavailable: string | null }} probe
 * @returns {{ state: DoctorState, detail: string, next: string[] }}
 */
export function describeDevInstances(probe) {
  if (probe.unavailable !== null) {
    return {
      state: "unknown",
      detail: `进程表 / 监听表没量到：${probe.unavailable}`,
      next: [],
    };
  }
  if (probe.orphans.length === 0) {
    const running = `${probe.running} 个实例在跑`;
    return {
      state: "ok",
      detail: `本机 ${probe.total} 个检出、${probe.running === 0 ? "没有实例在跑" : running}、无孤儿`,
      next: [],
    };
  }
  const mb = (/** @type {number} */ bytes) => `${(bytes / 1024 / 1024).toFixed(0)} MB`;
  const listed = probe.orphans
    .slice(0, 3)
    .map((o) => `${o.root}（${mb(o.rssBytes)}）`)
    .join(" / ");
  const more = probe.orphans.length > 3 ? ` 等 ${probe.orphans.length} 个` : "";
  return {
    state: "missing",
    detail: `发现 ${probe.orphans.length} 个孤儿开发实例：${listed}${more}`,
    next: [
      "pnpm dev:status                      # 只读清单（端口 / 内存 / 连接数）",
      "pnpm dev:clean --apply               # 收掉孤儿（动手前逐 PID 复核归属）",
    ],
  };
}
