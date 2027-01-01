// 「跑一次 `drizzle-kit push`，并**复核它真的落地了**」的单一出口。
//
// 为什么必须有复核（而不是看退出码）：`drizzle-kit push` 在无 TTY 环境
// （CI、脚本、后台启动的 dev server）遇到交互提示时报
// `Interactive prompts require a TTY terminal` 然后 **exit 0**。旧形态是
// 把 `db.sqlite` 留成 0 字节（`no such table`），新形态更隐蔽 —— 表都在、
// 只是结构漂移时，它**原样不动**，而「表数 > 0」的复核完全看不出来
// （实测现场：`workflowTemplate` 留着历史版本删过的 `graph TEXT NOT NULL`，
// 新建工作流直接 `NOT NULL constraint failed`，所有自检都说「已就绪」）。
//
// 判据只能取它自己的 diff 结果：
//   · `No changes detected` —— 库与 schema 一致（本来就是 / 第一次已应用完）；
//   · `Changes applied`     —— 这一次应用了变更；
//   · 两者都没有            —— 没走到 diff 那一步（交互被挡 / 连不上库 /
//                             命令压根没起来），**不能当成功**。
// 另有一次「跑第二次必须说 No changes detected」的收敛确认：它补的是
// 「说了 applied 但没落地」这一档。
//
// 输出一律走 `pipe` 再转发，而不是 `inherit`：既让调用方能看到进度，又必须
// 拿到文本作判据 —— `inherit` 下 stdout 是空的，判据会静默失效（比不判更糟）。
import { runPnpmSync } from "../launcher-core/shell.mjs";
import { writeStdout } from "../lib/gate.mjs";

/** 「这次跑完之后，库结构与 schema 一致」的判据（见文件头）。
 *  @param {string} output drizzle-kit 的输出（stdout 与 stderr 拼在一起）
 *  @returns {boolean} */
export function pushSettled(output) {
  return /(?:No changes detected|Changes applied)/i.test(output);
}

/** 「库结构与 schema 已经一致、无需再改」的判据。
 *  @param {string} output 同上
 *  @returns {boolean} */
export function pushConverged(output) {
  return /No changes detected/i.test(output);
}
/** 交互提示被挡下时的原话（用于把「为什么没同步」讲成人话）。
 *  @param {string} output 同上
 *  @returns {boolean} */
export function pushBlockedByTty(output) {
  return /Interactive prompts require a TTY/i.test(output);
}

/**
 * 「自动应用了也不会丢数据」的语句白名单。
 *
 * 只有这几类：建表、建索引、**加**列。凡是删表 / 删列 / 改类型 / SQLite 的
 * 重建表（`CREATE TABLE __new_x` + `DROP TABLE x` + rename），drizzle 只会给
 * 出 `DROP` / `RENAME` 这些词，一条都不在白名单里 —— 于是被判成「需要人工确认」。
 *
 * 为什么用白名单而不是黑名单：判据的失败方向必须是「不自动应用」。drizzle
 * 换了输出格式、我们漏认了某类语句时，黑名单会把它当安全语句**直接执行**，
 * 白名单只会让用户多跑一次命令。
 */
/* DROP INDEX 也在白名单（#5358）：删索引不丢用户数据（索引只是检索结构，
 * 建回来即可），与建索引对称——否则「改索引形态」这一整类合法变更没有任何
 * 机器辅助出口（自动同步与 db:push --force 都拦，文档话术与现场脱节）。
 * 清表 / 删列 / 重建表仍照旧交人工。 */
const SAFE_STATEMENT =
  /^(?:ALTER TABLE `[^`]+` ADD|CREATE TABLE\b|CREATE (?:UNIQUE )?INDEX\b|DROP INDEX\b)/i;

/**
 * 「这一行看起来是一条 SQL」—— 只收这些行。
 *
 * 不加这条会把 drizzle 随后的**报错堆栈**一起收进来（无 TTY 被挡时 stderr 就
 * 接在后面），于是白名单永远判不过、连「加一列」都同步不了：判据本身没坏，
 * 但功能整个失效。漏认的代价仍然落在安全一侧 —— 语句形态变了就收不到，
 * `canAutoApply` 判 false，交人工。
 */
const SQL_LINE = /^(?:ALTER|CREATE|DROP|INSERT|UPDATE|DELETE|PRAGMA|RENAME)\b/i;

/**
 * 从 drizzle-kit 的输出里取出「它打算执行、但还没执行」的语句。
 *
 * 输入是**被交互挡下**的那一次输出（`strict: true` 下它先列出语句再问，
 * 无 TTY 时原地退出、库不动）—— 所以这一段恰好是一份 dry-run 结果。
 *
 * 只认「about to execute」之后、下一处状态行之前的 SQL；多行语句（drizzle
 * 实际输出的 `CREATE TABLE (\n ...\n);`）会拼到 `;` 为止，避免只拿到第一行
 * 半句。拼不完整的语句直接丢弃 —— 结论仍是「不在白名单里」→ 交人工，安全方向。
 *
 * @param {string} output drizzle-kit 被挡下那一次的输出（含 stdout 与 stderr）
 * @returns {string[]} 待执行语句（认不出时为空数组）
 */
export function pendingStatements(output) {
  const lines = String(output).split("\n");
  const start = lines.findIndex((line) => /about to execute/i.test(line));
  if (start === -1) {
    return [];
  }
  const out = [];
  /** 正在拼的多行语句（空串 = 不在多行语句里）。 */
  let current = "";
  for (const line of lines.slice(start + 1)) {
    const text = line.trim();
    /* 状态行（`[✓] Changes applied` / `[i] No changes detected` /
     * 下一次 `Reading config`）是这段列表的结束标志；空行只是分隔。 */
    if (/^(?:\[|Reading config|Warning\b|No changes detected|Changes applied)/i.test(text)) {
      break;
    }
    if (current !== "") {
      if (text === "") {
        continue;
      }
      current += `\n${text}`;
      if (text.endsWith(";")) {
        out.push(current);
        current = "";
      }
      continue;
    }
    if (SQL_LINE.test(text)) {
      if (text.endsWith(";")) {
        out.push(text);
      } else {
        current = text;
      }
    }
  }
  return out;
}

/** 从 `CREATE (UNIQUE) INDEX` 语句里取索引名（drizzle 用反引号包名）。 */
const CREATE_INDEX_STATEMENT =
  /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(?<name>[^`\s(]+)`?/i;

/**
 * 归一待执行计划：同名 `CREATE (UNIQUE) INDEX` 只保留第一次出现的那条。
 *
 * drizzle-kit 0.31.11 为「ALTER 加列之后又要补外键」的表生成重建表计划时，
 * 会把该表的索引写两遍（重建一次、「新增索引」一次），第二批 `CREATE INDEX`
 * 必然撞 `already exists` 并中断整批，库永远收敛不了。调用方按归一后的计划
 * 落地，并把这些重复语句念出来（哪条重复、已安全跳过）。
 *
 * 索引名相同即视为重复：重建表里索引定义由同一份 schema 生成，保留先出现的
 * 那条即可（若改名/换定义，名字不同、两条都会保留）。
 *
 * @param {string[]} statements `pendingStatements` 的结果
 * @returns {{ statements: string[], duplicates: string[] }} 归一后的计划与跳过的重复语句
 */
export function normalizeCreateIndexes(statements) {
  const seen = new Set();
  /** @type {string[]} */
  const kept = [];
  /** @type {string[]} */
  const duplicates = [];
  for (const raw of statements) {
    const statement = raw.trim();
    const m = CREATE_INDEX_STATEMENT.exec(statement);
    const name = m?.groups?.["name"];
    if (name !== undefined) {
      if (seen.has(name)) {
        duplicates.push(statement);
        continue;
      }
      seen.add(name);
    }
    kept.push(raw);
  }
  return { statements: kept, duplicates };
}

/** 从一批待执行语句里挑出「只建缺失表、绝不碰数据和重建临时表」的子集。
 *
 * 背景：`CREATE TABLE scene / shot` 与重建 `filmShot / task` 可能
 * 被 drizzle 捆在同一批；后者要人工确认，但前者完全无破坏、本可先落地。
 * 这里只收满足全部条件的语句：
 *   1. 整条只有一句（分号只在末尾）；
 *   2. 是 `CREATE TABLE [IF NOT EXISTS] \`table\` (...);`；
 *   3. 表名不是 `__new_*`（SQLite 重建表的临时表）也不是 sqlite_ 内部表；
 *   4. 表当前不存在（已存在的跳过，重复执行幂等）。
 * 其余语句（DROP / RENAME / INSERT / ALTER / 索引）一律不碰，交回原批次。
 *
 * @param {string[]} statements `pendingStatements` 的结果
 * @param {Iterable<string>} existingTables 库里已有的表名
 * @returns {Array<{ table: string; statement: string }>} 可独立安全执行的建表语句
 */
export function independentMissingTableCreates(statements, existingTables) {
  const existing = new Set(existingTables);
  const creating = new Set();
  const out = [];
  for (const raw of statements) {
    const statement = raw.trim();
    /* 只允许末尾一个分号，防止一条记录里夹带第二条语句。 */
    if (!statement.endsWith(";") || statement.slice(0, -1).includes(";")) {
      continue;
    }
    const match = /^CREATE TABLE (?:IF NOT EXISTS )?`(?<table>[^`]+)`[\s\S]*;$/.exec(statement);
    const table = match?.groups?.["table"];
    if (table === undefined) {
      continue;
    }
    if (table.startsWith("__new_") || table.startsWith("sqlite_")) {
      continue;
    }
    if (existing.has(table) || creating.has(table)) {
      continue;
    }
    creating.add(table);
    out.push({ statement, table });
  }
  return out;
}

/** 这批语句能不能自动应用（全在白名单里，且确实有一批）。
 *  @param {string[]} statements `pendingStatements` 的结果
 *  @returns {boolean} */
export function canAutoApply(statements) {
  return statements.length > 0 && statements.every((s) => SAFE_STATEMENT.test(s));
}

/** 白名单之外的语句（给人看的原因）。
 *  @param {string[]} statements 同上
 *  @returns {string[]} */
export function riskyStatements(statements) {
  return statements.filter((s) => !SAFE_STATEMENT.test(s));
}

/** drizzle 的 `delete from <表>;`。 */
const DELETE_FROM_STATEMENT = /^delete from `?(?<table>[^`;]+)`?;?$/i;
/** drizzle 的 `ALTER TABLE <表> ADD <列> …`（取表名与「带 DEFAULT」判据）。 */
const ADD_COLUMN_STATEMENT = /^ALTER TABLE `(?<table>[^`]+)` ADD .*\bDEFAULT\b/i;

/**
 * 识别「falsy-0 加列」形态并给出**保数据等价语句**（#5368，ISSUE #5103 的
 * 根因现场）：drizzle-kit 0.31 把 `.default(0)` 的 0 当成「没有默认值」，给
 * 新列生成 `delete from <表>;` + `ALTER TABLE <表> ADD <列> … DEFAULT 0
 * NOT NULL;` —— 先清表再加列。SQLite 支持**带常量默认值**的 NOT NULL 列
 * 直接 ADD（存量行回填默认值），清表那一步是多余的：跳过 `delete from`、
 * 单独执行同一批里的 ADD 即可保数据收敛。
 *
 * 识别条件（两个都要）：同批里有 `delete from <表>`，且**同一张表**的
 * `ALTER TABLE … ADD …` 带 `DEFAULT`（不带默认值的 NOT NULL 列确实需要值，
 * 不在此列，仍交人工）。
 *
 * @param {string[]} statements `pendingStatements` 的结果
 * @returns {Array<{ table: string; alter: string }>} 可保数据的等价语句
 */
export function preservingSuggestions(statements) {
  /** @type {Map<string, string[]>} 表名 → 可保数据的 ADD 语句（同表多列时逐条保留） */
  const adds = new Map();
  for (const statement of statements) {
    const m = ADD_COLUMN_STATEMENT.exec(statement.trim());
    const table = m?.groups?.["table"];
    if (table !== undefined) {
      const list = adds.get(table) ?? [];
      list.push(statement.trim());
      adds.set(table, list);
    }
  }
  if (adds.size === 0) {
    return [];
  }
  const out = [];
  for (const statement of statements) {
    const m = DELETE_FROM_STATEMENT.exec(statement.trim());
    const table = m?.groups?.["table"];
    if (table === undefined) {
      continue;
    }
    for (const alter of adds.get(table) ?? []) {
      out.push({ table, alter });
    }
  }
  return out;
}

/**
 * 「整批都能按保数据口径收敛」的判据（ISSUE #6156）：不只是「能配对出 ADD」，
 * 还要确认**白名单之外的语句只有那些清表**，且受影响表上的每条 ADD 都带
 * DEFAULT —— 否则单独执行 ADD 之后仍会剩下一句清表，force 一样会丢数据。
 *
 * @param {string[]} statements `pendingStatements` 的结果
 * @returns {Array<{ table: string; alter: string }> | null} 可保数据执行完的
 *   等价语句；`null` = 这批变更不能只看清表那一步，仍按用户确认的 force 口径走。
 */
export function preservingPlan(statements) {
  const suggestions = preservingSuggestions(statements);
  if (suggestions.length === 0) {
    return null;
  }
  const tables = new Set(suggestions.map((item) => item.table));
  for (const statement of statements) {
    if (SAFE_STATEMENT.test(statement)) {
      continue;
    }
    const m = DELETE_FROM_STATEMENT.exec(statement.trim());
    const table = m?.groups?.["table"];
    if (table === undefined || !tables.has(table)) {
      return null;
    }
  }
  /* 同一张表上若有任何一条 ADD 不带 DEFAULT，说明还有「确实需要值」的列
   * （falsy-0 之外的形态）—— 只跳过清表补不了它，交回 force / 人工。 */
  for (const statement of statements) {
    const m = /^ALTER TABLE `(?<table>[^`]+)` ADD /i.exec(statement.trim());
    const table = m?.groups?.["table"];
    if (table !== undefined && tables.has(table) && !ADD_COLUMN_STATEMENT.test(statement.trim())) {
      return null;
    }
  }
  return suggestions;
}

/**
 * 把「会丢数据」的语句翻成人话 —— 哪张表、哪一列、丢的是什么。
 *
 * 给 `ensureSchemaCurrent` 的 stale detail 用：人要做「丢不丢得起」的决定，
 * 只报条数不报清单，等于让人闭眼确认（toast / 确认弹窗 / 启动日志共用这一句，
 * 由状态文件 → `GET /api/schema` 一路透传）。
 *
 * 只描述白名单之外的语句。认得出的给出「表.列（丢失方式）」；认不出的原样
 * 收进清单（截到 80 字符）—— **描述不出来 ≠ 不列出来**，交给人自己看。
 *
 * SQLite 的重建表在语句列表里的痕迹是 `CREATE TABLE `__new_x``（它在白名单
 * 里，不危险）+ `DROP TABLE `x``（危险）：前者先收集成「重建痕迹」，让对应的
 * `DROP TABLE` 说成「重建表（只有对不上的列会丢）」而不是「删表」；搬运 /
 * 改名中间步骤（`INSERT INTO __new_x …` / `ALTER TABLE __new_x RENAME …`）
 * 不重复列。
 *
 * @param {string[]} statements `pendingStatements` 的结果
 * @returns {string[]} 每条一句的描述（去重、保序）
 */
export function describeRiskyChanges(statements) {
  /** 被 drizzle 用 `__new_` 三件套重建的表名。@type {Set<string>} */
  const recreated = new Set();
  for (const s of statements) {
    const m = s.match(/^CREATE\s+TABLE\s+`__new_(?<table>[^`]+)`/i);
    if (m) {
      recreated.add(m.groups?.["table"] ?? "");
    }
  }
  /** @type {string[]} */
  const out = [];
  for (const raw of statements) {
    if (SAFE_STATEMENT.test(raw)) {
      continue;
    }
    const sql = raw.replace(/;+\s*$/, "");
    let desc = null;
    let m;
    if (
      (m = sql.match(/^ALTER\s+TABLE\s+`(?<table>[^`]+)`\s+DROP\s+COLUMN\s+`(?<column>[^`]+)`$/i))
    ) {
      desc = `${m.groups?.["table"] ?? ""}.${m.groups?.["column"] ?? ""}（删列，该列的数据会丢）`;
    } else if ((m = sql.match(/^DROP\s+TABLE\s+`(?<table>[^`]+)`$/i))) {
      desc = recreated.has(m.groups?.["table"] ?? "")
        ? `${m.groups?.["table"] ?? ""}（重建表，对不上的列的数据会丢）`
        : `${m.groups?.["table"] ?? ""}（删表，整张表的数据会丢）`;
    } else if ((m = sql.match(/^DELETE\s+FROM\s+`?(?<table>[\w.]+)`?$/i))) {
      /* #5103：裸 `.default(0)` 被 drizzle-kit 当「无默认值」时，新增 NOT NULL 列
       * 的计划会先 `delete from <表>;` 清空数据再加列。它不是删表，表还在、
       * 结构最终也收敛，光看 DDL 摘要发现不了 —— 必须单独说清丢的是整表数据。 */
      desc = `${m.groups?.["table"] ?? ""}（清空整张表的数据）`;
    } else if (/__new_/.test(sql)) {
      continue; /* 重建表的搬运 / 改名步骤，上面那条已经讲过 */
    }
    if (desc === null) {
      desc = `「${sql.length > 80 ? `${sql.slice(0, 77)}…` : sql}」`;
    }
    if (!out.includes(desc)) {
      out.push(desc);
    }
  }
  return out;
}

/**
 * 一次子进程「落定的结果」—— 注入点 `run` 的返回契约（ISSUE #2724）。
 *
 * 契约 = **内核实际读的那几件**（`stdout` / `stderr` / `error`；`status` 与
 * `command` / `args` 内核从不读），不是「某个具体实现的全部字段」：
 * `runPnpmSync` 的 `error` 是 `NodeJS.ErrnoException`，`spawnSettled` 的是
 * `code` 字符串 —— 两份现成实现都满足本形，注入者不再需要伪造没人读的字段。
 *
 * @typedef {{status: number | null, stdout: string, stderr: string,
 *            error: NodeJS.ErrnoException | string | null}} RunOutcome
 */

/**
 * 把一次「没起来」的原因翻成给人看的一句话 —— **唯一一份**（ISSUE #2724）。
 *
 * 此前两个消费点各自读 `error?.code ?? "UNKNOWN"`：注入者给的是**串**（如
 * `"ENOENT"`，`spawnSettled` 的形状）时 `.code` / `.message` 都是 undefined，
 * 两个 `??` 双双兜底 ⇒ 屏幕上就成了 `（UNKNOWN）：` —— 命令压根没起来的原因
 * 被丢掉（ISSUE #576 的形态）。串就用串、对象取 `.code`、都没有才 UNKNOWN。
 *
 * @param {NodeJS.ErrnoException | string | null | undefined} error
 * @returns {string}
 */
export function describeSpawnFailure(error) {
  if (!error) {
    return "UNKNOWN";
  }
  if (typeof error === "string") {
    return error;
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return error.code ?? error.message ?? "UNKNOWN";
}

/**
 * 跑一次 push 并复核收敛。
 *
 * @param {string} root 项目根（作为 drizzle-kit 的 cwd）
 * @param {{ databaseUrl?: string | undefined, force?: boolean | undefined,
 *           verifyConvergence?: boolean | undefined, timeoutMs?: number | undefined,
 *           run?: ((args: string[], opts?: {cwd?: string | undefined, env?: Record<string, string | undefined> | undefined, stdio?: "pipe" | "inherit" | "ignore", timeoutMs?: number | undefined}) => RunOutcome) | undefined,
 *           forward?: ((chunk: string) => void) | undefined }} [options]
 *   `force` 为 true 时带 `--force`（自动批准「会丢数据」的语句，`pnpm db:push`
 *   的口径）；启动链路的自动同步**必须**用 false —— 那种变更要由人决定。
 *
 *   **两条链路跑的是同一份 `drizzle.config.ts`**（这里不传 `--config`）：曾经
 *   有过一个 `config` 选项，注释指向一份「关掉 `strict` 的
 *   `drizzle.config.autosync.ts`」，而那份配置文件与调用方都不存在 —— 注释让
 *   人以为「自动应用安全变更是靠另一份配置」，实际靠的是**输出白名单**
 *   （`canAutoApply`：只认建表 / 建索引 / 加列，见本文件顶部）。死选项随本次
 *   一并删掉（§12.16 零消费），判据仍留在原处、不分叉。
 * @returns {{ converged: boolean, alreadyCurrent: boolean, invocationFailed: boolean,
 *             blockedByTty: boolean, error: NodeJS.ErrnoException | string | null,
 *             firstOutput: string, finalOutput: string }}
 */
export function pushSchema(root, options = {}) {
  const {
    databaseUrl,
    force = false,
    verifyConvergence = true,
    timeoutMs = 600_000,
    run = runPnpmSync,
    forward = (chunk) => writeStdout(chunk),
  } = options;

  const args = ["exec", "drizzle-kit", "push"];
  if (force) {
    args.push("--force");
  }
  const env =
    databaseUrl === undefined ? process.env : { ...process.env, DATABASE_URL: databaseUrl };

  const first = run(args, { cwd: root, env, stdio: "pipe", timeoutMs });
  const firstOutput = `${first.stdout}\n${first.stderr}`;
  forward(first.stdout);

  /* 命令压根没起来（PATH 上没有 pnpm）与「跑完但没落地」要分开报：前者
   * stderr 通常是空的，只报「没收敛」等于没说原因（ISSUE #576 的形态）。 */
  if (first.error) {
    return {
      converged: false,
      alreadyCurrent: false,
      invocationFailed: true,
      blockedByTty: false,
      error: first.error,
      firstOutput,
      finalOutput: firstOutput,
    };
  }

  /* 本来就没差异：不必再跑一次确认（省一轮 drizzle 启动，约 2-3 秒）。
   * 启动链路走的就是这一支 —— 指纹说「可能要同步」，diff 说「其实不用」。 */
  if (pushConverged(firstOutput)) {
    return {
      converged: true,
      alreadyCurrent: true,
      invocationFailed: false,
      blockedByTty: false,
      error: null,
      firstOutput,
      finalOutput: firstOutput,
    };
  }

  if (!pushSettled(firstOutput)) {
    /* 没走到 diff（交互被挡最常见）。再跑一次也只会得到同一句，直接定性。 */
    return {
      converged: false,
      alreadyCurrent: false,
      invocationFailed: false,
      blockedByTty: pushBlockedByTty(firstOutput),
      error: null,
      firstOutput,
      finalOutput: firstOutput,
    };
  }

  /* 说了 Changes applied 之后要验「真的落地了」（写锁 / 半途失败 / 同源库被
   * 另一个进程改回去）。默认再跑一次 diff 来看「现在一致了吗」；调用方也可以
   * 关掉它，改用自己的廉价复核（启动链路就是这么做的：比 push 前后的库结构
   * 摘要 —— 每次都再起一轮 drizzle 要十几秒，而它只覆盖「一点都没落地」）。 */
  if (!verifyConvergence) {
    return {
      converged: pushSettled(firstOutput),
      alreadyCurrent: false,
      invocationFailed: false,
      blockedByTty: false,
      error: null,
      firstOutput,
      finalOutput: firstOutput,
    };
  }

  const second = run(args, { cwd: root, env, stdio: "pipe", timeoutMs });
  const finalOutput = `${second.stdout}\n${second.stderr}`;
  forward(second.stdout);
  return {
    converged: pushConverged(finalOutput),
    alreadyCurrent: false,
    invocationFailed: Boolean(second.error),
    blockedByTty: pushBlockedByTty(finalOutput),
    error: second.error ?? null,
    firstOutput,
    finalOutput,
  };
}
