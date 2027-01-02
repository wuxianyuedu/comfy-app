#!/usr/bin/env node
/**
 * **幂等性 · 并发安全**的机器判据 —— 规范 08 §8.9，立案现场 ISSUE #3819 / #6069。
 *
 * ## 它为什么存在
 *
 * #3819 前后两轮审计（第一轮立 8 张单、扩面两轮立 9 张）全是**人工逐处读源码**得来的，
 * 结论写在 Issue 评论里 —— 文本，不是可执行判据。下一个读源码的人得从头再来一遍，
 * 而最容易被漏掉的恰是「同一个人在别处写对了、在这一处写漏了」那一形
 * （#6060：批量移动有 `pending` 门、批量删除没有；#6062：同类导出路径里
 * `overwrite` 那支把存在性闸整个跳过）。
 *
 * 08 §8.9 与 §8.10 当时写着「这四条**不设启发式自动扫描门禁**（会误报一片）」。那句话
 * 对 ①（CAS 条件写）与 ④（轮询令牌）成立 —— 判它们要跨语句的数据流；但对下面这四格
 * **不成立**：形态确定、成本可控、能指到行。于是把它们收成棘轮（与
 * `check-void-floats.cjs` 同构）：**只挡新增、允许下降**，基线是落地时的存量。
 *
 * ## 四档（各自判什么、当场的存量是多少）
 *
 * ### A 档 · `node:fs` 可变写（硬闸，无基线）
 *
 * 文件里 import 了 `node:fs` / `node:fs/promises` 的**可变写函数**（`writeFile*` /
 * `rename*` / `copyFile*` / `appendFile*` / `mkdir*` / `unlink*` / `rm*` / `truncate*` /
 * `chmod*` / `utimes*` / `symlink*` / `link*` / `writev*`），却在同一模块里**没有**
 * 挂一道显式的并发闸（`~/lib/async/async-mutex` 的 `AsyncMutex` / `KeyedAsyncMutex`、
 * 或 `writeFile*` 上的 `flag: "wx"` 独占创建）。
 *
 * 为什么这两件必须同框：单进程内的「先读-判断-再写」靠 mutex 串行化，跨进程的
 * 「谁先建出来」靠 `wx`（#3836 的现场：`existsSync → writeFileSync` 让 Next server 与
 * MCP 两进程各写一个随机密钥、后写覆盖先写）。**只写不读**的纯落盘（日志、产物）
 * 不需要这道闸 —— 它们各自按次命名，本来就不共享同一份内容，`wx` 也说得通。
 *
 * ### B 档 · 存在性探测 ⇄ 写之间的 await（棘轮）
 *
 * 同一个函数体里，`existsSync(…路径…)` 的结论被用作条件、而**写入发生在它之后的
 * 另一个 `await` 之后**：两道检查之间隔着事件循环，两次并发调用都会通过判断。
 * 这正是 #6062 的形状（`workflow-export-local-edit.ts` 的 `overwrite` 支）。
 * 修法：把「探测」本身折进原子动作（`wx` / `recursive: true` / `rename`），
 * 或用 `AsyncMutex` 把整段跨度串起来。
 *
 * ### C 档 · `setTimeout` 自递归重试（棘轮）
 *
 * 一个具名函数 / 模块级常量函数体内部调用了 `setTimeout`，且它的函数体里**又出现
 * 自己**（`() => poll()` / `schedule()` / `tick()`）。这是「失败 → 等一会 → 再来一次」
 * 的手写循环，08 §8.10 ① 要求**次数有界或挂在墙钟预算上**。修法：迁到
 * `~/lib/retry-policy` 的具名策略（`backoffDelayMs`）或 `~/lib/with-timeout` 的预算。
 *
 * ### D 档 · 前端动作按钮的 pending 门（棘轮）
 *
 * `src/components/**` 里 `<Button onClick={…}>` / `onConfirm={…}` 的处理器直接挂一个
 * 会发请求的标识符，而同一个调用点里**没有** `pend` / `busy` / `disabled` / `loading`
 * 之类的一字形前缀门。清单动作（批量删除、导入、重跑）的正解是 #6060 那一形：
 * 把 `pending` 传给确认弹窗、`onConfirm` 首行 `if (pending) return`。
 *
 * ## 边界（明写在案，别当成漏报）
 *
 * · **只认最常见的那个形状**。绕过它一定存在（`const w = writeFile; w(…)`、
 *   经一层薄封装、动态 import）。这一档与 `check-click-keyboard` 同一个口径：
 *   认哪些形状是白名单，不是「有没有展开」。
 * · **B / C / D 是棘轮，不是清零目标**：存量是落地时逐处人工审过的存量，
 *   `--update` 只许降不许升（新写的先按上面三节的正解改，改不动的在评审里说清楚）。
 * · **不判 ① CAS / ④ 轮询令牌**：那两条要跨语句数据流，判不准 —— 08 §8.9 那句
 *   「不设启发式门禁」对它们仍然成立。
 *
 * ## 用法
 *
 * ```bash
 * node scripts/gates/check-idempotency.cjs             # 判（进 AST 聚合档 / 钩子 D 组）
 * node scripts/gates/check-idempotency.cjs --staged    # 钩子档：输入面未触及则跳过
 * node scripts/gates/check-idempotency.cjs --report    # 只出清单、恒退 0（盘点用）
 * node scripts/gates/check-idempotency.cjs --update    # 收紧基线（须伴随下降）
 * ```
 *
 * 退出码：0 = 通过；1 = 阻断。
 */
const { scriptArgs } = require("../lib/cli.mjs");
const { writeStdout } = require("../lib/gate.mjs");

const fs = require("node:fs");

/* 识别口径与规则本体在 `idempotency-scan.cjs`（声明层），本文件只做判定链
 * （读基线 / 比数 / 点名 / 退出码）。拆法是「声明层 ⇄ 机制层」，见那份文件头。 */
const {
  BASELINE,
  RULE_VERSION,
  SCAN_ROOTS,
  classify,
  collectFiles,
  scanFor,
} = require("./idempotency-scan.cjs");

const ARGS = new Set(scriptArgs());
const UPDATE = ARGS.has("--update");
const REPORT_ONLY = ARGS.has("--report");
const STAGED = ARGS.has("--staged");
const JSON_OUT = ARGS.has("--json");

/* `--staged`（钩子用）＝ 输入面跳过，口径见 §13.5.8.2。
 * 短路点在 `require("typescript")` 之前 —— 那一步 ≈180ms，放后面就白跳过。 */
if (STAGED && !REPORT_ONLY && !UPDATE) {
  require("./gate-scan-read.cjs").skipUnlessStagedTouches({
    roots: SCAN_ROOTS,
    tag: "[idempotency]",
  });
}

/** 一份文件下各档条数之和。 */
/** @param {any} buckets */
function countOf(buckets) {
  return Object.values(buckets ?? {}).reduce((sum, list) => sum + list.length, 0);
}

function readBaseline() {
  if (!fs.existsSync(BASELINE)) {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(BASELINE, "utf8"));
  } catch (error) {
    console.error(
      `[idempotency] 基线文件损坏：${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

/** @param {Record<string, any>} files */
function writeBaseline(files) {
  const total = Object.values(files).reduce((sum, buckets) => sum + countOf(buckets), 0);
  const payload = {
    generatedAt: new Date().toISOString().slice(0, 10),
    ruleVersion: RULE_VERSION,
    note:
      "幂等/并发判据的棘轮基线（ISSUE #6069 / 规范 08 §8.9）：A 档硬闸不进基线；" +
      "B（探测⇄写之间隔着 await）/ C（setTimeout 自递归）/ D（动作按钮无 pending 门）/ " +
      "E（追加型日志，append-only 可接受、只挡新增）按文件计条数，只许降不许升。" +
      "规则版本变了必须同步抬 check-idempotency.cjs 的 RULE_VERSION。",
    total,
    files,
  };
  fs.writeFileSync(BASELINE, `${JSON.stringify(payload, null, 2)}\n`);
}

/** @param {any} [parsed] */
function main(parsed) {
  const files = collectFiles();
  /** @type {Record<string, Record<string, string[]>>} */
  const current = {};
  const aHits = [];
  let scanned = 0;
  for (const rel of files) {
    const result = scanFor(rel, parsed);
    scanned += 1;
    const buckets = classify(result);
    if (buckets.A.length > 0) {
      aHits.push(...buckets.A);
    }
    /** @type {Record<string, string[]>} */
    const ratchet = {};
    for (const key of /** @type {const} */ (["B", "C", "D", "E"])) {
      const list = buckets[key];
      if (list.length > 0) {
        ratchet[key] = list;
      }
    }
    if (Object.keys(ratchet).length > 0) {
      current[rel] = ratchet;
    }
  }

  const total = Object.values(current).reduce((sum, b) => sum + countOf(b), 0);

  if (JSON_OUT) {
    writeStdout(`${JSON.stringify({ scanned, hard: aHits, baseline: current, total }, null, 2)}\n`);
    return;
  }

  if (REPORT_ONLY) {
    console.log(
      `[idempotency] 扫描 ${scanned} 份源码：A 档（硬闸）${aHits.length} 处 · B/C/D/E 棘轮 ${total} 处 / ${Object.keys(current).length} 文件`,
    );
    for (const line of aHits) {
      console.log(`  · A  ${line}`);
    }
    for (const buckets of Object.values(current)) {
      for (const key of ["B", "C", "D", "E"]) {
        for (const line of buckets[key] ?? []) {
          console.log(`  · ${key}  ${line}`);
        }
      }
    }
    return;
  }

  const baseline = readBaseline();

  /* 判定用**条数**（`baseline.total`），档位内逐条只作证据读。 */
  if (UPDATE) {
    if (baseline?.ruleVersion === RULE_VERSION && total > baseline.total) {
      console.error(
        `[idempotency] 拒绝 --update：当前 ${total} > 基线 ${baseline.total}。棘轮只许降不许升——\n` +
          "  新增的 B/C/D 先按规范 08 §8.9② / §8.10① / §16 的正解改掉（AsyncMutex / retry-policy / pending 门），\n" +
          "  改不动的在评审里说明理由，再 --update。",
      );
      process.exit(1);
    }
    writeBaseline(current);
    console.log(
      `[idempotency] 基线已重写：B/C/D/E 共 ${total} 处 / ${Object.keys(current).length} 文件`,
    );
    return;
  }

  const problems = [];
  for (const line of aHits) {
    problems.push(`A  ${line}`);
  }

  /* **基线是可以生成的**（`--update` 就是那个入口），所以「还没建账」不构成证据，
   * 不判红。但读数必须说出来，而且要说在**判决行**上（末尾那条 `console.log` 的
   * 后半句）——「基线未建立」是这一轮最容易被读成「全绿」的信息，不能省。 */
  if (baseline && baseline.ruleVersion !== RULE_VERSION) {
    console.error(
      `[idempotency] 基线判据版本不一致（基线 v${baseline.ruleVersion} → 脚本 v${RULE_VERSION}）：\n` +
        "  判据变了，旧基线数字不再是同一个量。请按当前判据人工审过存量后 --update。",
    );
    process.exit(1);
  }
  if (baseline) {
    for (const [rel, buckets] of Object.entries(current)) {
      for (const key of ["B", "C", "D", "E"]) {
        const now = buckets[key]?.length ?? 0;
        const before = baseline.files[rel]?.[key]?.length ?? 0;
        if (now > before) {
          const evidence = (buckets[key] ?? []).map((line) => `      ${line}`).join("\n");
          problems.push(
            `  · ${rel} · ${key} 档：基线 ${before} → 当前 ${now}（新增 ${now - before} 处）\n${evidence}`,
          );
        }
      }
    }
  }

  if (problems.length > 0) {
    /* 红的那一支同样走 `console.error` 整行（理由见下面 `console.log` 那段）：
     * 每一行一句，逐条证据缩 4 格，末尾给可执行的下一动作。 */
    const hint = [
      "A 档：本进程内的读-改-写用 ~/lib/async/async-mutex 的 AsyncMutex / KeyedAsyncMutex 串起来；",
      '跨进程「谁先建出来」用 writeFile(…, { flag: "wx" }) 或 rename 原子发布。',
      "B 档：把探测折进原子动作（wx / recursive / rename），或用同一把 mutex 覆盖整段跨度。",
      "C 档：迁到 ~/lib/retry-policy 的具名策略或 ~/lib/with-timeout 的预算，或给出 stop() 入口。",
      "D 档：把 pending 传给确认弹窗、处理器首行 if (pending) return（样板见 #6060 的批量移动）。",
    ].join("");
    console.error(
      `[idempotency] 幂等/并发（规范 08 §8.9 / §8.10）—— 扫描 ${scanned} 份源码，命中 ${problems.length} 条\n` +
        `${problems.map((line) => `    · ${line}`).join("\n")}\n` +
        `  下一动作：${hint}`,
    );
    process.exit(1);
  }

  const baselineReading = baseline
    ? `基线 ${baseline.total} 处`
    : "基线未建立（先跑 --update 建账，否则只挡不住新增）";
  console.log(
    `[idempotency] OK —— 扫描 ${scanned} 份源码 · A 档硬闸命中 0 处 · B/C/D/E 棘轮 ${total} 处 · ${baselineReading}`,
  );
}

module.exports = { collectFiles, scanFor, classify, main, RULE_VERSION };

if (require.main === module) {
  main();
}
