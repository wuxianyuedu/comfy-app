#!/usr/bin/env node
/**
 * 判据 ⇄ 执行者的双向判据 —— 规范见 docs/standards/13-提交与-code-review.md §13.5.12。
 *
 * 背景（ISSUE #1451）：`scripts/gates/check-comment-language.cjs` 头部自称「提交门槛脚本，
 * 供 `.githooks/pre-commit` 与 CI 调用」、§12.4.6 也写着它在钩子里报红 —— 而
 * `grep -c comment-language .githooks/pre-commit` 一直是 0，CI 又随 ISSUE #623 删除。
 * **一条基线为 0 的硬闸一个执行者都没有，而文档说它在执行。** 这类事故比漏报更难
 * 发现：漏报只是判据不响，而「自称在跑」会让所有人以为有人在守。
 *
 * 本脚本把「有没有执行者」这件事机器化，覆盖两向：
 *
 *   ① **判定型脚本无执行者** ⇒ 红，除非显式登记在「按需召唤」台账
 *      （`scripts/gates/.gate-executor-ledger.json`，每条含「为什么不能进钩子」+「谁按需跑」）。
 *      判定型 = 源码里有 `process.exit`（会以非零退出阻断某次运行）。
 *   ② **报告型脚本自称「供 pre-commit 调用」** ⇒ 红。报告型 = 0 处 `process.exit`
 *      （只出清单不判失败），它按定义不该有判定者，那句承诺必然是假的
 *      —— `check-comment-language.cjs` 的事故就是这句话本身。
 *   ③ **台账双向拦**：登记了却其实有执行者 ⇒ 红（台账是负债，不是赦免名单）；
 *      有执行者却仍登记 ⇒ 同一条。
 *   ④ **入口级登记要验**（ISSUE #2530）：台账 `entrypoints` 里写下的「脚本 + 那串旗标」的每一形，
 *      都必须在那个执行者文件里**真找得到一行以这串旗标调起它** —— 找不到就红。
 *      它补的是 ① 的一条已知盲区：`hasExecutor()` 按 **basename** 比（刻意的：整命令逐字比会随
 *      引号与参数顺序漂），于是同一份脚本的两个入口在账上**塌成一个**，而这两档可能判的根本
 *      不是同一件事（`check-deps-freshness.mjs --staged` 只判「这次动了依赖面」，无参数那一档
 *      把整个「远端引用 / 装没装对」判一遍 —— #2385 的现场）。
 *      ⚠️ 这一层**只验人登记过的**，不自动发现「还有哪些脚本有多形没登记」：那是一台启发式机器，
 *      探针实测把转述型包装器（`ci-cp936-exit.mjs -- node 别的 --json`）数成 11 形，误报一片 ——
 *      本仓对这类机器的纪律就是不写（硬规则 24 末句）。未登记那一格由 `--report` 的计数念出来。
 *
 * **「报告档⇄判定档」是两件事，别混成一句「没有自动执行者」**：
 *   · 报告档按定义不判失败 —— 把它接进钩子 = 接一个恒 `exit(0)` 的东西（接了个寂寞）；
 *   · 判定档没有执行者 —— 判据在场、没人敲它，文档却可能说它在跑。
 * 所以本脚本只对**判定型**要求「要么有执行者、要么登记」，对报告型只拦「自称在跑」。
 *
 * 执行者的口径（**只认直接调用**，不做跨文件传递闭包推断 —— 那会把「A 调用 B、
 * B 调用 C」的间接链一路上溯，误报一片、也会随重构静默失效）：
 *   · `.githooks/pre-commit`（提交门槛）与 `.githooks/prepare-commit-msg`（提交消息门槛）
 *     —— 后者是 ISSUE #1594 起的第二个本地钩子:「合并提交必须双亲」只能在那里判
 *     （`pre-commit` 看不到本次的消息），漏了它那条判据会被判成「无执行者」。
 *   · `scripts/gates/quality-gate.mjs`（`pnpm check:all` 的编排）
 *   · `package.json` 的 `scripts`（`pnpm <名>` 入口）
 *   · `scripts/build-desktop.mjs`（打包链）
 *   · `scripts/standalone-private-inputs.mjs`（`pnpm build` 收尾，与上面同族）
 *   · `tests/**`（契约测试也是执行者：`spawnSync("node", ["scripts/x.cjs", …])`）
 *
 * 为什么把 `tests/**` 算执行者：本仓库多条判据的**唯一**执行者就是契约测试
 * （`lib-node-only-scan.mjs` 由 `tests/lib-node-only-declarations.test.ts` 跑），
 * 而它们在 C 组的固定清单里、每次提交都执行 —— 那是真的执行者，不是「文档里写着」。
 *
 * **扫描面是「事实 ∪ 名字族」，不是只有名字族**（ISSUE #1444 残活 A）：
 * 旧口径只看名字前缀，于是 `shell-gate.mjs` / `storybook-check.mjs` /
 * `shell-gate.mjs` 这几份**真在门禁链里跑**的判定型判据
 * 因名字不叫 `check-` 而不在盘点里 —— 判据自报「40 份」，真值是 44。
 * 「判据的覆盖面与它自称的不符」正是本脚本的立案现场（#1451），
 * 所以它自己的覆盖面必须由**门禁链里的事实**算出来（`gateChainScripts()`），
 * 名字前缀只作兜底（保证「新写的 `check-*` 还没接钩子」当场可见）。
 *
 * 用法：
 *   node scripts/gates/check-gate-executors.cjs            # 检查（判定型无执行者即红）
 *   node scripts/gates/check-gate-executors.cjs --report   # 只出清单，不判失败（盘点用）
 *   node scripts/gates/check-gate-executors.cjs --update   # 诊疗后重写台账（人工核对后）
 */
const fs = require("node:fs");
const path = require("node:path");
const { vanishedNote } = require("./gate-scan-read.cjs");
const { gateChainScripts } = require("./gate-chain-scripts.cjs");
const {
  PROSE_ONLY_SCRIPTS,
  REPORT_ONLY,
  UPDATE,
  allScriptNames,
  claimsPreCommit,
  entryAudit,
  executors,
  hasExecutor,
  hasExit,
  isGateScript,
  ledger,
  names,
  notGateAudit,
  onDemandByGate,
  problems,
  relByName,
  report,
  scriptsDir,
} = require("./gate-executors-parts.cjs");

/** 台账路径在入口本地声明（写回点按本文件里的 LEDGER + writeFileSync 认）。 */
const LEDGER = path.join(__dirname, ".gate-executor-ledger.json");
/** 扫描期间消失的 `tests/` 文件数（由 `executorSources` 累加，结论行打印）。 */
let vanishedTests = 0;

/* ── 执行者来源（EXECUTOR_SOURCES，清单本体在 gate-executors-parts.cjs）────── */

/* ── 主流程 ──────────────────────────────────────────────────── */

/* 扫描面自检放在最前：口径退化成读全文时，下面每一处判定都会**照常通过**
 * （多出来的那几份本来就「有执行者」），只有这一句看得见它。 */
{
  const chain = gateChainScripts();
  const leaks = PROSE_ONLY_SCRIPTS.filter((n) => isGateScript(n, chain));
  if (leaks.length > 0) {
    console.error(
      `[gate-executors] 扫描面退化了：${leaks.join("、")} 被打进判据表 ——\n` +
        '  口径是「只读门禁链的**步骤行**」（钩子的 `  run "…" <命令>`、\n' +
        "  `quality-gate.mjs` 的 `args:` 表项、`quality-gate.ps1` 的 `$Blocks`），\n" +
        "  不是「读那几份文件的全文」—— 全文会把散文里的占位符举例与被 import 的\n" +
        "  执行器一起收进来。见 §13.5.12 与 `gateChainScripts()` 的注释。\n",
    );
    process.exit(1);
  }
}

for (const name of names) {
  const src = fs.readFileSync(path.join(scriptsDir, relByName.get(name)), "utf8");
  const judge = hasExit(src);
  const referenced = hasExecutor(name, /** @type {any} */ (executors));
  const registered = Object.hasOwn(ledger.onDemand, name);

  if (judge) {
    if (referenced && registered && onDemandByGate.has(name)) {
      /* 「登记为按需召唤」+「gate 表 run:false 那一格点的就是它」= 账实相符。
       * 它不是「有执行者」的那种负债，所以走这一支而不是下面那条报红。 */
      /** @type {string[]} */ (report.judgeOrphaned).push(name);
    } else if (referenced) {
      /** @type {string[]} */ (report.judgeWithExecutor).push(name);
      // ③ 双向：有执行者却仍登记 ⇒ 台账是过期负债
      if (registered) {
        problems.push(
          `「${name}」已在台账登记为按需召唤，但它其实有执行者 —— ` +
            `台账不是赦免名单，能接进执行者就把它从台账摘掉（口径见 §13.5.12）`,
        );
      }
    } else if (registered) {
      /** @type {string[]} */ (report.judgeOrphaned).push(name);
    } else {
      /** @type {string[]} */ (report.judgeOrphaned).push(name);
      /** @type {string[]} */ (problems).push(
        `「${name}」是判定型（有 process.exit）却一个执行者都没有，也没登记台账 —— ` +
          `要么接进 .githooks/pre-commit，要么在 scripts/gates/.gate-executor-ledger.json ` +
          `登记「为什么不能进钩子」与「谁按需跑」（ISSUE #1451 的立案现场就是这一族）`,
      );
    }
  } else {
    // ② 报告型自称「供 pre-commit 调用」⇒ 红（本次事故的直接判据）
    if (claimsPreCommit(src)) {
      /** @type {string[]} */ (report.reportClaiming).push(name);
      problems.push(
        `「${name}」是报告型（0 处 process.exit，只出清单不判失败），` +
          `头部却自称「供 .githooks/pre-commit 调用」—— 它按定义不该有判定者，` +
          `这句承诺必然是假的（ISSUE #1451：文档说谎而全绿比漏报更难发现）`,
      );
    }
  }
}

/* 「还存不存在」按 `scripts/**` 判，不按判据表的 basename 判（ISSUE #5550）：
 * 判据表是**两张** —— 门禁链 ∪ 名字族那一张，与 `onDemand`（「它是判据，只是不进钩子」）那一张。
 * ⑤ 的两条判据认的就是这两张之和（不在两张里 ⇒ 要交代身份），所以这里的「存在」必须同义：
 * 只比门禁链那一张时，一份按 §13.5.12 登记为按需召唤的判据会同时落进两条相反的红
 * （⑤ 说它哪张账上都不存在、这里说它登记了却不在判据表里），而两条都在说同一件事的两半。 */
for (const key of Object.keys(ledger.onDemand)) {
  if (!allScriptNames.has(key)) {
    problems.push(
      `台账登记了「${key}」，但 scripts/ 下没有这个判据脚本 —— ` +
        `脚本改名 / 删除后要把台账条目一并摘掉`,
    );
  }
}

problems.push(...entryAudit.problems);

problems.push(...notGateAudit.problems);

/* `--update` **只增不删**（ISSUE #6740）：三块原样留在 `ledger` 里、只补待填占位、一条不删，
 * 修不了的孤儿条目当场念出来。此前它按扫描结果重建，`notGates` 那 447 条人工登记被整块抹掉。
 * 刻意内联：`ratchet-update-guards` 按 `LEDGER` + `writeFileSync` 认写回点，挪进模块就判成没有写回。 */
if (UPDATE) {
  for (const name of report.judgeOrphaned) {
    if (!Object.hasOwn(ledger.onDemand, name)) {
      /** @type {any} */ (ledger.onDemand)[name] = {
        why: "（--update 后填写：为什么不能进钩子）",
        who: "（谁按需跑）",
      };
    }
  }
  fs.writeFileSync(LEDGER, `${JSON.stringify(ledger, null, 2)}\n`);
  console.log(
    `台账已补齐：${LEDGER}（onDemand ${Object.keys(/** @type {any} */ (ledger.onDemand)).length} / entrypoints ${Object.keys(/** @type {any} */ (ledger.entrypoints)).length} / notGates ${Object.keys(/** @type {any} */ (ledger.notGates)).length} 一条不删）`,
  );
  if (problems.length > 0) {
    console.log(`⚠️ ${problems.length} 个问题需人工处理（--update 只补待填项）：`);
    for (const problem of problems.slice(0, 10)) {
      console.log(`  - ${problem}`);
    }
  }
  process.exit(0);
}

if (REPORT_ONLY) {
  console.log(
    `判据脚本 ${names.length} 份：判定型有执行者 ${report.judgeWithExecutor.length}` +
      ` / 判定型无执行者 ${report.judgeOrphaned.length}` +
      ` / 报告型自称供 pre-commit ${report.reportClaiming.length}`,
  );
  /* 入口这一层单独念，且**0 也要念出来**：它不是一张自动生成的清单，而是人逐条登记的；
   * 念成「0 形」就是明说「同一脚本的多形在账上还塌成一个」，静默才是这台判据自己的失效形态。 */
  console.log(
    `  入口级登记：${Object.keys(/** @type {any} */ (ledger.entrypoints)).length} 份脚本 / ${/** @type {any} */ (entryAudit).forms} 形` +
      `（判定型判据共 ${report.judgeWithExecutor.length + report.judgeOrphaned.length} 份按名字有主 ——` +
      ` 多形而没登记的，这一行不会自动发现，见 §13.5.12 那条「不写启发式扫描器」的口径）`,
  );
  if (report.judgeOrphaned.length > 0) {
    console.log(`  无执行者：${report.judgeOrphaned.join("、")}`);
  }
  if (report.reportClaiming.length > 0) {
    console.log(`  报告型自称在跑：${report.reportClaiming.join("、")}`);
  }
  process.exit(0);
}

if (problems.length > 0) {
  console.log(`判据执行者台账：${problems.length} 处不一致（判据脚本共 ${names.length} 份）\n`);
  for (const p of problems) {
    console.log(`  ✗ ${p}`);
  }
  console.log(
    `\n规范 §13.5.12 的口径：判定型「要么有执行者、要么登记按需召唤」，` +
      `报告型不许自称供 pre-commit 调用，台账双向拦，` +
      `而登记成入口的每一形都要在那个执行者里真找得到那行命令（#2530）。`,
  );
  process.exit(1);
}

/* 「按需召唤」念的是**台账在册条数**，不是 `judgeOrphaned` 的个数（ISSUE #5550）：
 * 后者是「有 process.exit 却没执行者」那一支，而一份按 §13.5.12 登记在 `onDemand` 的判据
 * 只要 gate 表 `run: false` 那一格点的是它（`gateArgsScripts()`），它就走「账实相符」那一支、
 * 不进 `judgeOrphaned` —— 两句话是同一件事的两半，而屏幕上这一格问的是账。
 * 用例 `tests/gate-executors.test.ts` 拿台账在册条数比这句话，比的就是这个口径。 */
console.log(
  `判据执行者台账：${names.length} 份判据脚本 —— ` +
    `判定型有执行者 ${report.judgeWithExecutor.length}、` +
    `按需召唤 ${Object.keys(/** @type {any} */ (ledger.onDemand)).length}、` +
    `入口级登记 ${Object.keys(/** @type {any} */ (ledger.entrypoints)).length} 份 ${/** @type {any} */ (entryAudit).forms} 形、` +
    `报告型自称在跑 0 ✓${vanishedNote(vanishedTests)}`,
);
