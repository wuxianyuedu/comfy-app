/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
// 库就绪探测的**非 TS**实现（scripts/*.mjs 用），判据与
// `src/lib/db-schema-ready.ts` 完全一致：读 `sqlite_master` 找哨兵表。
//
// 为什么要有一份 .mjs：dev.mjs / start.mjs / dev-launcher.mjs 是纯 Node 入口，
// 不能 import `src/lib/db-schema-ready.ts`（它 `import "server-only"` 且要过
// TS 编译）。两处判据必须同源，所以哨兵表名只在这里定义一次、由 TS 侧引用同名
// 常量，分歧会被 tests/db-push-noninteractive.test.ts 拦下。
//
// **本文件不止「表建没建」**：`probeSchemaSync` 只回答了「有没有表」，而
// 「表是不是当前这版 schema 建的那张」是另一件事（实测现场：`workflowTemplate`
// 留着历史版本删过的 `graph TEXT NOT NULL`，新建工作流直接
// `NOT NULL constraint failed`，而它一直报 ready）。`ensureSchemaCurrent` 是
// 启动链路的**唯一出口**：指纹一致就毫秒级通过，不一致就自动同步一次。
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { echoCommandLine } from "../launcher-core/command-echo.mjs";
import {
  canAutoApply,
  describeRiskyChanges,
  describeSpawnFailure,
  pendingStatements,
  preservingPlan,
  preservingSuggestions,
  pushSchema,
  riskyStatements,
} from "./db-push-core.mjs";

export const SENTINEL_TABLE = "task";

/** schema 源所在目录（相对项目根）；目录下的 `*.ts` 全部参与指纹。 */
const SCHEMA_DIR = ["src", "server", "db"];

/**
 * `file:` 前缀去掉后相对传入 root 解析（与 src/server/db.ts 同一锚点）。
 *
 * 空值兜底与 `src/server/db.ts::resolveDbPath` **同一口径**：`SKIP_ENV_VALIDATION=1`
 * 时 `DATABASE_URL` 可能是空串而不是未定义，只兜 `null`/`undefined` 会剥出一个空路径，
 * `path.resolve` 因此回到**项目根目录本身** —— 探测读的是目录（判成 `unknown`），
 * 而应用连的是默认库文件，两条锚点就此分叉。逐条写明「是不是给了一句真值」，
 * 不靠行内豁免去压 lint。
 * @param {string} root 项目根（绝对路径）
 * @param {string} [databaseUrl] 形如 `file:./db.sqlite`
 * @returns {string} 绝对路径
 */
export function resolveSqlitePath(root, databaseUrl) {
  const candidates = [databaseUrl, process.env.DATABASE_URL, "file:./db.sqlite"];
  let url = "";
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate !== "") {
      url = candidate;
      break;
    }
  }
  const raw = url.startsWith("file:") ? url.slice("file:".length) : url;
  return path.resolve(root, raw === "" ? "./db.sqlite" : raw);
}

/**
 * @param {string} root 项目根（绝对路径）
 * @param {string} [databaseUrl] 形如 `file:./db.sqlite`
 * @returns {"ready" | "missing" | "unknown"}
 */
export function probeSchemaSync(root, databaseUrl) {
  const file = resolveSqlitePath(root, databaseUrl);
  if (!fs.existsSync(file)) {
    return "unknown";
  }
  try {
    const db = new DatabaseSync(file, { readOnly: true, open: true });
    try {
      const row = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(SENTINEL_TABLE);
      return row ? "ready" : "missing";
    } finally {
      db.close();
    }
  } catch {
    return "unknown";
  }
}

/**
 * 当前 schema 源文件的指纹（31 位正整数）。
 *
 * 用途：回答「库是不是拿这一版 schema 建的」。`db:push` 成功后把指纹写进库里，
 * 启动时比对 —— 不一致就说明「代码里的 schema 已经变了，但库还没跟上」，
 * 也就是「拉了更新忘了跑 `pnpm db:push`」那一档。
 *
 * 取**内容哈希**而不是 mtime：拉取 / 切分支会改 mtime 却不一定改内容，反过来
 * 复制检出会保留内容而换掉 mtime，两种误判都很难查。压到 31 位是因为
 * `user_version` 是**有符号** 32 位整数槽；碰撞概率对这种自检提示（不是安全
 * 边界）足够低。
 *
 * 哈希**整个目录**的 `.ts` 而不是单写 `schema.ts`：将来拆文件时指纹继续成立，
 * 不会变成「改了新文件但指纹没变」。
 *
 * @param {string} root 项目根（绝对路径）
 * @returns {number | null} 读不到 schema 源时 null（判据失效，调用方跳过自检）
 */
export function schemaFingerprint(root) {
  try {
    const dir = path.join(root, ...SCHEMA_DIR);
    const files = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".ts"))
      .sort();
    if (files.length === 0) {
      return null;
    }
    const bytes = Buffer.concat(files.map((name) => fs.readFileSync(path.join(dir, name))));
    const digest = Buffer.from(crypto.hash("sha256", bytes, "hex"), "hex");
    return digest.readUInt32BE(0) & 0x7f_ff_ff_ff;
  } catch {
    return null;
  }
}

/**
 * 库里登记的 schema 指纹（`PRAGMA user_version`；0 = 从没登记过）。
 *
 * 为什么用 `user_version` 而不是新开一张表：它是 sqlite 自带的库级整数槽，
 * 为「记一个数」新增一张表本身就是一次 schema 变更（本文件要防的正是这个）。
 *
 * @param {string} root
 * @param {string} [databaseUrl]
 * @returns {number | null} 读不到（库不存在 / 被占用）时 null
 */
export function readSchemaFingerprint(root, databaseUrl) {
  const file = resolveSqlitePath(root, databaseUrl);
  if (!fs.existsSync(file)) {
    return null;
  }
  try {
    const db = new DatabaseSync(file, { readOnly: true, open: true });
    try {
      const row = db.prepare("PRAGMA user_version").get();
      return Number(row?.user_version ?? 0);
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/**
 * 登记指纹。
 *
 * @param {string} root
 * @param {string | undefined} databaseUrl
 * @param {number} value
 * @returns {boolean} 写入成功与否（库被别的进程占着写锁时会失败）
 */
export function writeSchemaFingerprint(root, databaseUrl, value) {
  const file = resolveSqlitePath(root, databaseUrl);
  if (!fs.existsSync(file)) {
    return false;
  }
  try {
    const db = new DatabaseSync(file, { open: true });
    try {
      db.exec(`PRAGMA user_version = ${Math.trunc(value)}`);
      return true;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

/**
 * 「库已经是当前这版 schema 建的那张」—— **只读、毫秒级**的统一判据。
 *
 * 它回答的是启动链路指纹闸门问的那个问题（表在 && 库里的指纹 == 源码指纹），
 * 但**不写库、不跑 drizzle**：`db:push` 的空转档与 e2e 的开跑前预检都只要这个
 * 答案（判据此前各写一份，两处的「指纹怎么比」必然分叉 —— §12.18）。
 *
 * 三种 `state` 与调用方的分工：
 *   · `synced`   —— 一致，无需任何动作；
 *   · `outdated` —— 两侧指纹都读到了但**不相等**：源码的 schema 换过而库没跟上。
 *     要判定「需不需要跑 drizzle」，只有 dry-run 能答（那是调用方的事）；
 *   · `unknown`  —— 判据失效（库不存在 / 读不到库里的指纹 / 读不到 schema 源 /
 *     库里连表都没有）→ **不阻断**：拿不到结论不等于库是旧的，与
 *     `ensureSchemaCurrent` 报 `unknown` 同一条口径。
 *
 * @param {string} root 项目根（绝对路径）
 * @param {string} [databaseUrl] 形如 `file:./db.sqlite`
 * @returns {{ state: "synced" | "outdated" | "unknown", detail: string }}
 */
export function probeSchemaFresh(root, databaseUrl) {
  const tables = probeSchemaSync(root, databaseUrl);
  if (tables !== "ready") {
    return {
      state: "unknown",
      detail: tables === "missing" ? "库里还没有表" : "读不到库（文件不存在 / 不是库）",
    };
  }
  const want = schemaFingerprint(root);
  if (want === null) {
    return { state: "unknown", detail: "读不到 schema 源文件" };
  }
  const have = readSchemaFingerprint(root, databaseUrl);
  if (have === null) {
    return { state: "unknown", detail: "读不到库里的指纹" };
  }
  /* `0` = 从没登记过（`PRAGMA user_version` 的初值，见 `readSchemaFingerprint`）。
   * 它与「登记过、但对不上」是两件事：**没有基线**时不构成「库落后了」的结论 ——
   * 与 `ensureSchemaCurrent` 对空库跳过指纹闸门同一条口径。 */
  if (have === 0) {
    return { state: "unknown", detail: "库里没登记过 schema 指纹" };
  }
  if (have === want) {
    return { state: "synced", detail: "库结构与当前 schema 一致（指纹相符）" };
  }
  /* 指纹只回答「schema 源变没变」，不回答「库要不要改」：源码改了而改的东西
   * 与表结构无关时，库其实是对的（drizzle 会说 No changes detected）。这一档
   * 刻意**不**跑 drizzle —— 那要十几秒，而绝大多数启动都不该付它。 */
  return {
    state: "outdated",
    detail: "源码的 schema 指纹与库里登记的不一致（库可能落后于源码）",
  };
}

/**
 * 库里全部 schema 对象的 DDL 摘要 —— 「push 之后库有没有真的变」的判据。
 *
 * 一次 sqlite 查询（毫秒级），替掉「再跑一次 drizzle 看它说 No changes
 * detected」那十几秒：后者多覆盖的只是「部分语句落地」这一档，而这里要挡的
 * 主要是「报了 applied、其实一点没动」（写锁 / 半途失败）。
 *
 * **导出**（原为模块私有）：`scripts/db/db-migrate.mjs` 的「迁移前后库结构变了没有」
 * 问的是同一个问题，而它是从零建库、没有「之前那份 drizzle 输出」可比 ——
 * 只有这一份摘要是两边都拿得到的锚点（§12.18：缺能力补地基，不在调用点重抄）。
 *
 * @param {string} root 项目根（绝对路径）
 * @param {string} [databaseUrl] 形如 `file:./db.sqlite`
 * @returns {string | null} 读不到库时 null
 */
export function schemaDigest(root, databaseUrl) {
  try {
    const db = new DatabaseSync(resolveSqlitePath(root, databaseUrl), {
      readOnly: true,
      open: true,
    });
    try {
      const rows = db
        .prepare(
          "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
        )
        .all();
      return crypto
        .createHash("sha256")
        .update(rows.map((r) => `${r.type}|${r.name}|${r.sql ?? ""}`).join("\n"))
        .digest("hex");
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/**
 * 启动链路的 schema 自检 + **按需自动同步** —— 本模块对启动路径的唯一出口。
 *
 * 目标形态：拉了含 schema 变更的代码之后，**不需要记得**跑 `pnpm db:push`；
 * **全新检出**（库文件都不在）同样不需要 —— 首次建表只会产生 `CREATE TABLE` /
 * `CREATE INDEX`，全在自动应用的白名单里，启动链路自己就能建起来。
 *
 * 判据用指纹闸门而不是「每次都跑一遍 drizzle」：一致时毫秒级返回，不一致时
 * 才付出一次 drizzle 启动的代价（本机约 2-3 秒，且只在 schema 真的变过之后
 * 第一次启动发生）。
 *
 * **「库里一张表都没有」不进指纹闸门**：指纹登记在 `PRAGMA user_version`，
 * 空库给不出有意义的基线。实测现场：0 张表的 `db.sqlite` 让 `/api/health` 恒
 * 返回 503，而启动器的就绪判据只认 2xx → 空等满 180s 后回收整棵树，用户看到
 * 的是「双击后卡三分钟、应用自己消失」；文档 §9.1 那条「跑 pnpm db:push」的
 * 提示出口在页面状态栏上，而页面要等就绪判定通过才会打开，于是它根本到不了
 * 用户眼前。这类情形直接进「dry-run → 白名单 → 自动应用」。
 *
 * 自动同步**不带 `--force`**：要让 drizzle 自己在「会丢数据的语句」（删列 /
 * 重建表）上停下来 —— 那种变更必须由人决定，启动链路不替用户做（无 TTY 时它
 * 报交互提示后原样退出，这里按输出判成 `stale`，由调用方讲清「该人工跑
 * `pnpm db:push`」）。这也是本模块与 `db-push.mjs`（那个刻意 `--force`）的分工。
 *
 * @param {string} root
 * @param {{ databaseUrl?: string, push?: typeof pushSchema,
 *           forward?: (chunk: string) => void,
 *           force?: boolean }} [options]
 *   `force` 为 true 时跳过 dry-run 白名单，按 `pnpm db:push` 的口径直接应用
 *   （含丢数据语句）。**只有用户在界面上明确确认过丢数据风险后才能走这一路**
 *   （状态栏「立即同步」按钮的确认弹窗），启动链路的自动同步必须用默认 false。
 * @returns {{ state: "ready" | "synced" | "missing" | "stale" | "unknown",
 *             detail?: string }}
 */
export function ensureSchemaCurrent(root, options = {}) {
  const {
    databaseUrl,
    push = pushSchema,
    forward = (chunk) => process.stdout.write(chunk),
    force = false,
  } = options;

  const tablesReady = probeSchemaSync(root, databaseUrl) === "ready";
  /** 表还没建时没有可信的指纹基线，跳过闸门；已就绪才比对指纹。 */
  let want = null;
  if (tablesReady) {
    want = schemaFingerprint(root);
    if (want === null) {
      return { state: "unknown", detail: "读不到 schema 源文件" };
    }
    const have = readSchemaFingerprint(root, databaseUrl);
    if (have === null) {
      return { state: "unknown", detail: "读不到库里的指纹" };
    }
    if (have === want) {
      return { state: "ready" };
    }

    /* 同步前讲一句：drizzle 每次 diff 要十几秒，不说清楚的话用户看到的是
     * 「启动卡住了」。 */
    forward("数据库结构与当前 schema 不一致，正在核对…\n");
  } else {
    forward("数据库里还没有表，正在按 schema 建表…\n");
  }

  /* 没同步成功时报哪一档，取决于「表在不在」：从来没建起来 → `missing`
   * （调用方据此说「跑 pnpm db:push」）；表在、结构没跟上 → `stale`
   * （那是丢数据的决定，说法完全不同）。 */
  /** @param {string} detail @returns {{ state: "stale" | "missing", detail: string }} */
  const notSynced = (detail) => ({
    /* 字面量联合必须显式钉住：不加注时 TS 会把它放宽成 `string`，与
     * `ensureSchemaCurrent` 声明的返回类型对不上（`.mjs` 同样在 tsc 扫描范围内）。 */
    state: /** @type {"stale" | "missing"} */ (tablesReady ? "stale" : "missing"),
    detail,
  });

  /* ── 用户确认后的强制同步（状态栏「立即同步」按钮）─────────────────────
   *
   * dry-run 已判过这批变更「会丢数据」，用户在确认弹窗里知情后仍要求执行 ——
   * 这就是 `pnpm db:push`（--force）的语义，只是由本链路代跑。复核判据与上面
   * 自动应用那一路**同源**（push 前后的库结构摘要对比），不另造一份。
   */
  if (force) {
    const dbFile = resolveSqlitePath(root, databaseUrl);
    const existedBefore = fs.existsSync(dbFile);
    const before = schemaDigest(root, databaseUrl);

    /* 先拿一份**不写库**的清单（ISSUE #6156）：drizzle-kit 把 falsy-0 加列误判成
     * 「无默认值」时，计划里先清表再加列 —— 清表那一步是多余的。用户确认的是
     * 「执行同步」，不是「必须丢数据」；能保数据就保，保不了再按 --force 走。 */
    const probe = push(root, { databaseUrl, force: false, forward });
    if (probe.converged) {
      /* 确认与点击之间，启动链路 / 另一个进程已经把库同步完了。 */
      if (want !== null) {
        writeSchemaFingerprint(root, databaseUrl, want);
      }
      return { state: "ready" };
    }
    const pending = pendingStatements(probe.firstOutput);
    const preserving = preservingPlan(pending);
    if (preserving !== null) {
      forward("\n这批变更可保数据收敛：跳过清表，先补列 / 建索引…\n");
      try {
        applyPreservingAlters(dbFile, preserving);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        /* 保数据这一路失败时**不**退回 force：那正是用户确认弹窗里最坏的形态
         * （清表），而这里已经证明存在保数据路径，失败原因要留给人工。 */
        return notSynced(`保数据的补列语句执行失败（未执行清表）：${message}`);
      }
    }

    const applied = push(root, {
      databaseUrl,
      force: true,
      verifyConvergence: false,
      forward,
    });
    /* 本来就没差异（点按钮与启动同步并发的窗口里另一个进程先做完了）：
     * 登记指纹、判 ready —— 用户没有需要做的事。 */
    if (applied.alreadyCurrent) {
      if (want !== null) {
        writeSchemaFingerprint(root, databaseUrl, want);
      }
      return { state: "ready" };
    }
    const after = schemaDigest(root, databaseUrl);
    if (existedBefore && after !== null && after === before) {
      /* 库没动：要么 drizzle 报了 applied 却没落地（要挡），要么并发的那份
       * 同步做完后指纹还没被本进程看到。用指纹区分，别把「已同步」报成失败。 */
      if (want !== null && readSchemaFingerprint(root, databaseUrl) === want) {
        return { state: "ready" };
      }
      return notSynced("drizzle-kit 报「已应用」，但库的结构没有变化");
    }
    if (!applied.converged || after === null) {
      return notSynced(staleReason(applied));
    }
    if (want === null) {
      want = schemaFingerprint(root);
    }
    if (want !== null) {
      writeSchemaFingerprint(root, databaseUrl, want);
    }
    return { state: "synced" };
  }

  /* 第一次**不带 `--force`**：`strict: true` 会让 drizzle 先把待执行的语句列
   * 出来、再要求确认，而无 TTY 环境里确认弹不出来、它原地退出且**库不动** ——
   * 这一次恰好就是 dry-run，那份语句列表是「能不能自动应用」的唯一依据
   * （判据见 db-push-core.mjs 的白名单：只认建表 / 建索引 / 加列）。 */
  const probe = push(root, { databaseUrl, force: false, forward });

  if (probe.converged) {
    /* 库本来就是对的，只是指纹没登记（登记失败，或上一个版本还没登记过）。
     * 不提示 —— 用户没有需要做的事。 */
    if (want !== null) {
      writeSchemaFingerprint(root, databaseUrl, want);
    }
    return { state: "ready" };
  }

  const pending = pendingStatements(probe.firstOutput);
  if (!canAutoApply(pending)) {
    if (pending.length > 0) {
      forward("\n这批变更需要人工确认，启动链路不自动执行：\n");
      for (const statement of pending) {
        forward(`  ${statement}\n`);
      }
      forward("\n");
    }
    if (pending.length === 0) {
      return notSynced("没能从 drizzle 的输出里认出待执行的语句");
    }
    /* detail 里把「哪个表哪列会丢」**完整列出**（经状态文件 → /api/schema
     * 一路透传到 toast 与确认弹窗）：用户要做「丢不丢得起」的决定，只给
     * 条数不给清单等于让人闭眼确认。控制台那侧已经有逐条原文（上面的
     * forward），detail 这侧给同一批语句的人话版。 */
    const described = describeRiskyChanges(pending);
    const listing = described.length > 0 ? `：${described.join("；")}` : "";
    /* 清表行数读数 + 保数据等价语句（#5368）：让「丢不丢得起」的决定有数字
     * 可依，并对 falsy-0 加列形态给出「跳过 delete from、单独执行 ADD」的
     * 保数据出口。两项都是读数，不改退码。 */
    const counts = rowCountsForClearedTables(root, databaseUrl, pending);
    const countSuffix = counts.length > 0 ? `（${counts.join("；")}）` : "";
    const preserving = preservingSuggestions(pending);
    const preservingSuffix =
      preserving.length > 0
        ? `。可保数据的等价语句（跳过清表、单独执行后重跑同步）：${preserving.map((p) => p.alter).join(" ")}`
        : "";
    return notSynced(
      `含「会丢数据」的语句 ${riskyStatements(pending).length} 条（删列 / 重建表）${listing}${countSuffix}，启动链路不替你做这个决定${preservingSuffix}`,
    );
  }

  /* 全是安全语句（建表 / 建索引 / 加列）—— 自动应用。仍然复核「真的落地了」：
   * 「报了 applied 但一点没动」要挡住，否则指纹会被错写成「已同步」，
   * 而库其实还是旧结构（那就回到这次要修的那个现场了）。
   *
   * 复核用 push 前后的**库结构摘要**对比（毫秒级），不再起第三轮 drizzle：
   * 每轮 drizzle 在这台机器上约 17 秒，而它多覆盖的只是「部分语句落地」。 */
  forward("\n这批变更不涉及丢数据，自动应用…\n");
  /* 复核「真的落地了」用 push 前后的库结构摘要对比。判据必须带上「库之前到底
   * 在不在」：文件本来就不存在时 `before` 是 null，而**「库还没出生」是一种可
   * 核对的初始态**——只看 `before === null` 会把「第一张表建好了」误判成
   * 「没变化」，那正好是这次要修的那一档（新检出、连库文件都没有）。 */
  const dbFile = resolveSqlitePath(root, databaseUrl);
  const existedBefore = fs.existsSync(dbFile);
  const before = schemaDigest(root, databaseUrl);
  const applied = push(root, {
    databaseUrl,
    force: true,
    verifyConvergence: false,
    forward,
  });
  const after = schemaDigest(root, databaseUrl);
  if (!applied.converged || after === null || (existedBefore && after === before)) {
    return notSynced(
      applied.converged ? "drizzle-kit 报「已应用」，但库的结构没有变化" : staleReason(applied),
    );
  }
  /* 空库这一档进来时 `want` 还没取过（闸门被跳过）—— 现在库已经建好了，
   * 取一次指纹登记上，下一次启动就走毫秒级的快路径。 */
  if (want === null) {
    want = schemaFingerprint(root);
  }
  if (want !== null) {
    writeSchemaFingerprint(root, databaseUrl, want);
  }
  return { state: "synced" };
}

/** 执行「跳过清表」的等价 ADD（ISSUE #6156）：SQLite 支持带常量默认值的
 *  NOT NULL 列直接 ADD，存量行回填默认值。失败由调用方转成 stale，**不**退 force。
 * @param {string} dbFile
 * @param {Array<{ table: string; alter: string }>} suggestions
 */
function applyPreservingAlters(dbFile, suggestions) {
  const db = new DatabaseSync(dbFile);
  try {
    for (const item of suggestions) {
      db.exec(item.alter);
    }
  } finally {
    db.close();
  }
}

/**
 * 一张表的行数读数；表不存在 / 读不到时 null（跳过这一张，best-effort 不是判据）。
 *
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} table
 * @returns {string | null}
 */
function countTableRows(db, table) {
  try {
    const row = db.prepare(`SELECT count(*) AS c FROM \`${table}\``).get();
    return row ? `${table} 当前 ${Number(row.c ?? 0)} 行` : null;
  } catch {
    /* 表不存在 / 读不到 —— 跳过这一张 */
    return null;
  }
}

/** 被 `delete from <表>` 波及的表当前行数（#5368 的「清表行数读数」）。
 *  best-effort：库读不到 / 表不存在一律跳过（读数不是判据，不改退码）。
 * @param {string} root
 * @param {string | undefined} databaseUrl
 * @param {string[]} statements
 * @returns {string[]} 形如「task 当前 34 行」的读数行 */
function rowCountsForClearedTables(root, databaseUrl, statements) {
  const tables = [];
  for (const statement of statements) {
    const m = /^delete from `?(?<table>[^`;]+)`?;?$/i.exec(statement.trim());
    const table = m?.groups?.table;
    if (table !== undefined) {
      tables.push(table);
    }
  }
  if (tables.length === 0) {
    return [];
  }
  const file = resolveSqlitePath(root, databaseUrl);
  if (!fs.existsSync(file)) {
    return [];
  }
  try {
    const db = new DatabaseSync(file, { readOnly: true, open: true });
    try {
      const out = [];
      for (const table of tables) {
        const line = countTableRows(db, table);
        if (line !== null) {
          out.push(line);
        }
      }
      return out;
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

/** 自动同步没成功的原因（给人看的一句话）。
 *  @param {ReturnType<typeof pushSchema>} result
 *  @returns {string} */
function staleReason(result) {
  if (result.invocationFailed) {
    return `起 pnpm 失败（${describeSpawnFailure(result.error)}）`;
  }
  if (result.blockedByTty) {
    return "这次的变更里有「会丢数据」的语句（删列 / 重建表），drizzle-kit 要求人工确认";
  }
  return "drizzle-kit 没能把库改到与 schema 一致";
}

/**
 * 把 `ensureSchemaCurrent` 的结果翻成给用户看的行。
 *
 * 收在这里而不是三个入口各写一份：dev / start / 启动器要讲的是同一件事，
 * 分散写必然分叉（这个仓库吃过太多次两处口径不一致的亏）。
 *
 * @param {{ state: string, detail?: string }} result
 * @returns {{ level: "info" | "warn", lines: string[] } | null} null = 无需打印
 */
export function schemaNotice(result) {
  switch (result.state) {
    case "ready": {
      return null;
    }
    case "synced": {
      return {
        level: "info",
        lines: ["数据库 schema 已自动同步到当前版本（这次改动不涉及丢数据）。"],
      };
    }
    case "missing": {
      return {
        level: "warn",
        lines: [
          "数据库表还没建，且自动建表没能完成（库文件缺失 / 不可写 / 起不了 drizzle）——真实业务页面会 500。",
          "先执行：pnpm db:push（见 docs/standards/launch-and-build.md §9.1）",
        ],
      };
    }
    case "stale": {
      return {
        level: "warn",
        lines: [
          `数据库结构与当前 schema 不一致，自动同步没能完成：${result.detail ?? "原因未知"}。`,
          "先执行：pnpm db:push（它带 --force，会自动执行「会丢数据」的语句，",
          "请先确认这次 schema 变更确实可以丢弃那些数据）",
        ],
      };
    }
    default: {
      return {
        level: "warn",
        lines: [
          `schema 自检没能完成：${result.detail ?? "原因未知"}。`,
          "必要时手动跑一次：pnpm db:push",
        ],
      };
    }
  }
}

/** 后台同步的状态文件（相对项目根）。服务端 `GET /api/schema` 读它透出给页面。
 *
 *  归 `log/current/tools/`：它的写入方是本工具链，读取者是 Next 服务端。
 *  与 `src/lib/log/log-paths.ts` 的 `SCHEMA_SYNC_STATUS_FILE` **同形**（那一份
 *  是 TS 侧的唯一出处，`db-schema-state.test.ts` 钉住两侧不漂）。 */
export const SCHEMA_SYNC_STATUS_FILE = path.join("log", "current", "tools", "schema-sync.json");

/**
 * 写同步状态（`{ phase, detail, at }`）。
 *
 * 用**文件**而不是内存：写它的是后台的 `db-sync.mjs` 子进程，读它的是另一个
 * 进程里的 Next 服务端 —— 两者唯一的交汇处就是磁盘。
 *
 * 写不进去**不算错**：最坏的后果只是页面少一条提示（同步本身照常），所以这里
 * 静默吞掉异常而不是把同步流程带崩。
 *
 * @param {string} root 项目根
 * @param {{ phase: string, detail?: string | null }} payload
 * @returns {boolean} 是否写成功
 */
export function writeSchemaSyncStatus(root, payload) {
  const file = path.join(root, SCHEMA_SYNC_STATUS_FILE);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `${JSON.stringify({ ...payload, at: new Date().toISOString() })}\n`,
      "utf8",
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * 「跳过 schema 同步」的环境变量开关（值 = "1"）。
 *
 * 同一次启动里 schema 同步**只该跑一份**：编排器（dev-launcher.mjs）自己会
 * `spawnSchemaSync`，它拉起的 dev server（dev.mjs）若再跑一次，就是两份
 * 15~30 秒的 drizzle 并发写同一个 `db.sqlite`。编排器把本变量传给子进程，
 * dev.mjs 见到即跳过。两边都从本模块 import 这个名字，不会各写各的字符串。
 */
export const SKIP_SCHEMA_SYNC_ENV = "COMFYAPP_SKIP_SCHEMA_SYNC";

/**
 * 后台起一次 schema 同步，**不等待**。
 *
 * 为什么不让调用方等：drizzle 一轮约 17 秒、同步一次 15~30 秒。此前是
 * 「先同步、再起 Next」，用户要盯着空窗等半分钟；现在「先把 Next 拉起来、
 * 同步在后台跑」，等待时间还给用户，期间页面自己会显示「正在同步」。
 *
 * 输出重定向进 `log/current/tools/schema-sync.log`（本进程通常立刻阻塞在 Next 上，转发不了
 * 子进程的输出）；真正的对外信号是状态文件。
 *
 * @param {string} root 项目根
 * @param {{ force?: boolean }} [options]
 *   `force` 为 true 时给子进程带 `--force`：跳过 dry-run 白名单直接应用
 *   （含丢数据语句）。**只给「用户已在界面确认过风险」的那条链路用**
 *   （状态栏「立即同步」→ POST /api/schema/push）；启动编排的自动同步用默认 false。
 * @returns {{ started: boolean, reason?: string }}
 */
/** 发起一次 schema 同步子进程（不等待：相位由子进程写进状态文件）。
 *  @param {string} root 项目根（scripts/ 与 db.sqlite 都按它定位）。
 *  @param {{ force?: boolean }} [options] `force` = `--force` 口径（含删列/重建表）。
 *  @returns {{ started: false, reason: string } | { started: true, child: import("node:child_process").ChildProcess }}
 *   `started: false` 时给 `reason`（执行件不在 / spawn 失败）；成功时交回 child，
 *   供 `/api/schema/push` 的并发闸等子进程退出后再放行（ISSUE #4283）。 */
export function spawnSchemaSync(root, options = {}) {
  const { force = false } = options;
  /* 脚本的实际落点在 `scripts/db/` 域目录（#3958 归家）。这里必须拼**新路径**：
   * 归家靠 `#3930 兼容垫片` 维持旧路径可用，#4111 删垫片时这里没跟上，
   * 后台同步静默 no-op（ISSUE #4144）。 */
  const script = path.join(root, "scripts", "db", "db-sync.mjs");
  if (!fs.existsSync(script)) {
    /* 生产产物里 `scripts/` 只保留运行时会读的那几个（见 build-desktop 白名单，
     * db-sync 刻意不在其中：standalone 由 standalone-runtime 首启建表），
     * 那时这里没有可跑的东西 —— 如实返回，调用方据此不提示而不是报错。 */
    return { started: false, reason: "找不到 scripts/db/db-sync.mjs" };
  }
  /** @type {"ignore" | ["ignore", number, number]} */
  let stdio = "ignore";
  try {
    const dir = path.join(root, "log", "current", "tools");
    fs.mkdirSync(dir, { recursive: true });
    const fd = fs.openSync(path.join(dir, "schema-sync.log"), "a");
    stdio = ["ignore", fd, fd];
  } catch {
    /* 日志文件开不出来就丢弃输出，不影响同步本身。 */
  }
  try {
    // 后台同步是「看不见的 15~30 秒」：先回显要跑的那条命令，出问题时至少知道
    // 谁在后台动数据库（输出落在 log/schema-sync.log，命令行则留在当前终端/编排日志）。
    echoCommandLine(process.execPath, force ? [script, "--force"] : [script]);
    const child = spawn(process.execPath, force ? [script, "--force"] : [script], {
      cwd: root,
      /* 不给 `detached`（#4005）：detached 会在 POSIX 上自建进程组，逃出 launcher
       * 的组回收——launcher 退出后它成孤儿并握着 db.sqlite 句柄（期间对该检出
       * `pnpm install` 会 EPERM 连锁失败）。留在调用方进程组里，组回收照常收得到
       * 它；`unref` 只表达「不吊住事件循环」，与「不入组」是两件事。子进程自身
       * 另有 600s 预算兜底（db-push-core 对 drizzle 的超时），最坏也不会永久残留。 */
      stdio,
    });
    child.unref();
    /* child 一并交回：/api/schema/push 的并发闸要等子进程退出才放行
     * （ISSUE #4283）——只罩 spawn 那几微秒防不住「子进程还没写下 syncing
     * 相位」的窗口。其余调用方不读这个字段，加字段不破坏既有形状。 */
    return { started: true, child };
  } catch (error) {
    return {
      started: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
