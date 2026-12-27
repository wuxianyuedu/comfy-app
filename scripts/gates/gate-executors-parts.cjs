/* oxlint-disable max-lines -- 存量超限脚本：去 ts-nocheck 时按逐文件行内禁用保留 */
const fs = require("node:fs");
const path = require("node:path");
const { readForScan, walkForScan } = require("./gate-scan-read.cjs");
const { gateChainScripts } = require("./gate-chain-scripts.cjs");

const ROOT = path.resolve(__dirname, "../..");
const ARGS = new Set(process.argv.slice(2));
const REPORT_ONLY = ARGS.has("--report");
const UPDATE = ARGS.has("--update");
const LEDGER = path.join(__dirname, ".gate-executor-ledger.json");
/* ── 扫描范围：`scripts/` 下的判据脚本 ─────────────────────────── */
/**
 * 「判据脚本」的识别口径 —— **两条来源取并集**，因为单靠名字认不出来。
 *
 * ① **被当判据调用的事实**（主口径）：`.githooks/pre-commit` 的 `run` 步骤、
 *    `quality-gate.mjs` 的 gate 表、`quality-gate.ps1` 的 `$Blocks` 里出现的
 *    `scripts/<x>` —— 一个脚本被门禁链按名字调起来，它就是判据，与它叫什么无关。
 * ② **名字族**（兜底）：`check-` / `tw4-` / `report-` / `lib-node-only-scan` /
 *    `render-doc-placeholders`。覆盖面靠它兜底：新写一个 `check-*.cjs` 还没接进
 *    钩子时，也当场被这条判据看见（那正是本脚本要拦的形态）。
 *
 * **为什么不能只留 ①**：那么「新写一个判定型脚本、没接钩子也没登记」就永远不会
 * 被看出来 —— 判据的扫描面本身就是「有执行者的东西」，问题却出在没有执行者的那些。
 * **为什么不能只留 ②**（改名之前的旧口径，实测翻过车）：`shell-gate.mjs` /
 * `storybook-check.mjs` / `shell-gate.mjs` 几份**真在门禁链里跑**的
 * 判定型判据，只因名字不叫 `check-` 就不在盘点里 —— 判据自报「40 份判据脚本」而真值
 * 是 44，且漏掉的恰是最容易被摘掉又没人发现的那类（`storybook-check.mjs` 连
 * `pnpm check:all` 那一档都在跑。相关记录残活 A）。
 * **这条判据的立案现场（相关记录）正是「判据的覆盖面与它自称的不符」**，所以它自己的
 * 覆盖面必须是**事实**算出来的，不是名字猜出来的。
 *
 * 为什么不按「目录里的所有 .cjs/.mjs」一刀切：`scripts/` 里还有编排器
 * （`dev.mjs` / `build-desktop.mjs` / `dev-launcher.mjs`）与 `*.ps1` 入口 ——
 * 它们不是判据，逼它们「要么进钩子要么登记」等于制造噪音，而噪音会让人整条规则
 * 都不看（同 §12.16 的教训）。用「门禁链里被按名字调起」这条事实把它们分开，
 * 比维护一份「哪些文件是判据」的手工名单可靠 —— 手工名单会随改名 / 搬目录静默失效。
 *
 * **⑤「不是判据」也要有名字**（相关记录）：此前这一节写着
 * 「一次性工具（`repair-imports.cjs` / `heal-db.cjs`）」，而 `repair-imports.cjs`
 * 实际是一整套**判定 + 改写**（跑 tsc、解析 `TS2307`、改写 import），只因它名字
 * 不叫 `check-` 又不在链上，就同时逃过 ① 与名字族兜底 —— **一份有判决能力的东西
 * 在两张账上都不存在**。那份脚本已退役（判定归 `check-unreachable-imports.cjs`，
 * 改写无人接手）。
 *
 * 修法不是「把 ① 扩到全目录」：全目录三百多份里绝大多数是模块件（`affected-tests/**`
 * 被判决链 import、`launcher-core/**` 是启动编排的实现件），逼它们各自答「我的执行者
 * 是谁」等于制造噪音 —— 而噪音会让人整条规则都不看（§12.16，也是本节第一段的理由）。
 * 扩的是**登记面**：`scripts/` 下每份 `.cjs` / `.mjs` 只要**不在**判据表里，就必须在
 * `.gate-executor-ledger.json` 的 `notGates` 里登记「它是什么 + 为什么不是判据」。
 * 那份表是**存量的一整张**（落地时 372 份逐条点过名），判定档是**增量**：登记册里
 * 没有的新文件 ⇒ 红。删文件 / 改名后留下的孤儿条目 ⇒ 也红（与 `onDemand` 同一条
 * 反向判据）。登记在上、扫描在下，两者差出来的就是「新出现又没交代身份」的那一份。
 *
 * 为什么不要求每条登记「指得出被谁用」：实测 372 份里 152 份指不出（`ci/**` 的
 * 分段模块、`ship/**` 的实现件、`affected-tests/**` 的判决链零件，它们由同目录的
 * 入口 import，而不是被门禁链或 `tests/**` 按名字调起）。把「指得出」做成硬闸
 * = 把 152 份正确的东西判红，那是**判据造出来的噪音**，而噪音会让人整条规则都不看
 * （§12.16）。所以这里只判「有没有交代身份」这一件事 —— 它是相关记录的真实缺口：
 * 一份脚本**在哪张账上都不存在**时，没有任何人会发现它。
 *
 * 不去递归子目录（`launcher-core/**` 是启动编排的实现件，不是判据；它们的执行者是
 * `dev-launcher.mjs`，另一条线）。⑤ 的登记面**是**递归的（域子目录之后顶层平铺不是事实），
 * 这就是它与 ①② 的分界：判的深度不同，扫的面可以不同。
 */
const GATE_NAME_PREFIXES = [
  "check-",
  "tw4-",
  "report-",
  "render-doc-placeholders",
  "lib-node-only-scan",
];
/**
 * 「步骤位置」口径的**反向判据**：只作散文举例 / 被 import 的脚本不算判据。
 *
 * 为什么这条要住在脚本里而不是只住用例里：口径的退化（读全文而不是读步骤行）
 * **不会**让任何别的判定变红 —— 份数从 46 涨到 49，而涨出来的三份本来就「有执行者」
 * （它们在门禁链里被别的行提到），于是 `--report` 的「无执行者」那两栏一个字都不变。
 * 实测：把 `gateChainScripts()` 第一段换成读钩子全文，用例里比总数、比名字**都不响**。
 * 所以必须在**判据自己算出来的那张表**上反查 —— 那是唯一看得见这个差异的地方。
 *
 * 名单是实测来的（散文占位符 + 被 import / 被别的步骤行提到的执行器，见
 * `tests/gate-executors.test.ts` 的同名用例）。**只作断言、不参与过滤**：
 * 真实口径是「读步骤行」，这张名单只是它的一面镜子。
 */
const PROSE_ONLY_SCRIPTS = [
  "x.cjs", // 散文里的占位符举例
  "xxx.cjs",
  "affected-tests.mjs", // 清单库（C 组的执行器，不是判据）
  "install-git-hooks.mjs", // postinstall（被注释提到）
  "run-affected-tests.mjs", // C 组的测试启动器
  "quality-gate-shared.mjs", // 被 import 的共享常量
];
/**
 * 是否属于扫描面：**被门禁链调用**（事实）或**名字在前缀族里**（兜底）。
 * @param {string} name
 * @param {Set<string>} chain
 */
// oxfmt-ignore
function isGateScript(/** @type {string} */ name, /** @type {Set<string>} */ chain) {
  if (!/\.(?:cjs|mjs)$/.test(name)) {
    return false;
  }
  if (chain.has(name)) {
    return true;
  }
  return GATE_NAME_PREFIXES.some((p) => name.startsWith(p));
}
const EXECUTOR_SOURCES = [
  ".githooks/pre-commit",
  ".githooks/prepare-commit-msg",
  // `prepare-commit-msg` 是**第二个**本地钩子（相关记录）：「合并提交必须双亲」
  // 只能在这里判 —— `pre-commit` 看不到本次的消息（`COMMIT_EDITMSG` 在那一刻仍停在
  // 上一条提交上），而 prepare-commit-msg 的 `$2`(source) 能把 `--amend` 排除在外。
  // 漏登记它 = 那份判据被判成「无执行者」、台账双向拦报成负债 —— 而被拦下的动作
  // 恰恰是「把它接回钩子」，方向正好反了。
  // `pre-push` 同理，且它填的正是这一族最难补的那一格：平台侧 squash 合并本地看不见，
  // 「合并前的固定动作」此前唯一的执行者是人的记性（规范 §13.6.2.1）。不登记它，
  // 那次接线就会被读成「文档说有人跑、实际没人跑」—— 与本文件立案的现场同形。
  ".githooks/pre-push",
  "scripts/gates/quality-gate.mjs",
  "package.json",
  "scripts/build-desktop.mjs",
  "scripts/standalone-private-inputs.mjs",
];
/**
 * `tests/**` 下的 `.test.ts(x)` 全表（执行者来源之一）。
 *
 * 枚举与读取都走 `gate-scan-read.cjs`：本判据把 `tests/` 当**扫描面**遍历，而并发用例
 * 会往里写自删探针（`.setup-cleanup-probe-*.test.tsx`）。原来的写法是
 * `fs.existsSync(dir)` + 裸 `readdirSync` + 裸 `readFileSync`，撞上那个空档会以一条
 * Node 栈崩在这里 —— 而这条判据报的是「谁的执行者没了」，崩掉时一个字都不吐。
 */
function testFiles() {
  return walkForScan(path.join(ROOT, "tests"), /\.test\.tsx?$/);
}
/**
 * 汇总所有「执行者」文本 —— 判据要回答「这个脚本名有没有被哪个执行者**调用**」。
 *
 * ⚠️ **两类来源的取证宽度不同**（这是判据自身踩过的坑）：
 *   · **命令型来源**（钩子 / `quality-gate` / `package.json` / `build-desktop` /
 *     `standalone-private-inputs`）：名字出现即算。这几个文件里提到某个
 *     `scripts/*.cjs`，几乎必然是「按这个名字调它」。
 *   · **测试型来源**（`tests/**`）：**必须同一文件里既有该脚本名、又有子进程调用
 *     API**（`execFileSync` / `spawnSync` / `execFile` / `spawn`）才算。只看名字会把
 *     「读源码文本的形态判据」误算成执行者 —— 实测过：新增
 *     `tests/tw4-canonical-ratchet.test.ts`（它 `readFileSync` 那两份脚本、断言
 *     `--check` 分支还在）之后，两个 canonical 棘轮被判成「有执行者」，于是台账
 *     双向判定把两条正当的按需召唤登记报成负债。**「读它的文本」与「跑它」是两件事。**
 * @returns {{commandText: string, testSources: Array<{rel:string,text:string}>}}
 */
function executorSources() {
  let vanishedTests = 0;
  const commandParts = [];
  for (const rel of EXECUTOR_SOURCES) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) {
      continue;
    }
    commandParts.push(fs.readFileSync(full, "utf8"));
  }
  /** 只收「真的起了子进程」的测试文件。 */
  const testSources = [];
  for (const full of testFiles()) {
    const src = readForScan(full);
    if (src === null) {
      /* 这一轮没读到那一份文件 —— 计数进结论行，不许静默（静默会让「某条判据的执行者
         只剩这一份文件」这种情况读成「没有执行者」，报出一条假红）。 */
      vanishedTests += 1;
      continue;
    }
    if (/\b(?:execFileSync|execFile|spawnSync|spawn)\s*\(/.test(src)) {
      testSources.push({
        rel: path.relative(ROOT, full).replaceAll("\\", "/"),
        text: src,
      });
    }
  }
  return { commandText: commandParts.join("\n"), testSources };
}
/**
 * 某个脚本名是否被某类执行者**调用**。
 * @param {string} name
 * @param {{commandText: string, testSources: {rel: string, text: string}[]}} sources
 * @returns {boolean}
 */
// oxfmt-ignore
function hasExecutor(/** @type {string} */ name, /** @type {{commandText:string,testSources:Array<{rel:string,text:string}>}} */ sources) {
  if (sources.commandText.includes(name)) {
    return true;
  }
  return sources.testSources.some((t) => t.text.includes(name));
}
/* ── 判定型 / 报告型 ─────────────────────────────────────────── */
/**
 * 判定型 = 源码里有 `process.exit`。这是**保守**的形态判据（不解析调用点、
 * 不判退出码是否真为 0）：「有 process.exit」说明它有能力阻断某次运行，
 * 而「报告档恒 exit(0)」那类由它自己的 `--report` 分支区分，不是本脚本的事。
 * @param {string} src
 */
// oxfmt-ignore
function hasExit(/** @type {string} */ src) {
  return /process\.exit/.test(src);
}
/**
 * 报告型是否自称「供 pre-commit 调用」—— 头部注释 / 文档里那句承诺。
 * 只在**文件头 20 行**与用户名上找：这是脚本自我介绍的位置，也让判据不受
 * 正文里「不要接 pre-commit」这种否定句的影响（那种句子不该被当成自白）。
 * @param {string} src
 */
// oxfmt-ignore
function claimsPreCommit(/** @type {string} */ src) {
  const head = src.split("\n").slice(0, 20).join("\n");
  return /供\s*`?\.githooks\/pre-commit`?/.test(head);
}
/* ── 台账 ────────────────────────────────────────────────────── */
/**
 * 运行时收窄：台账是手写 JSON，`JSON.parse` 的产物先过这道守卫再当对象读。
 *
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
/**
 * 一条入口登记的值形状：一串执行者条目，或者干脆没写（缺一栏）。
 *
 * 这里只认「是不是数组」这一层 —— 条目里的 `flags` / `judges` / `executors` 可缺，
 * 缺哪一栏由 `checkEntrypoints()` 逐条判红（那是判据，不是这里的崩溃点）。
 *
 * @param {unknown} v
 * @returns {v is Array<{flags?: string[], judges?: string, executors?: string[]}> | null | undefined}
 */
function isEntrypointEntries(v) {
  return v === null || v === undefined || Array.isArray(v);
}
/**
 * 条目字段按**可缺**声明：这份 JSON 是**入库的手写台账**，缺一栏就是一句判红的话
 * （「那一形没写它判的是什么」/「一个执行者都没写」），不是崩溃点。
 *
 * `notGates`（相关记录）是第三张表：`scripts/` 下**不是判据**的脚本，逐条写
 * 「它是什么 + 为什么不是判据」。它的存在把「哪些文件不是判据」从散文举例变成可指出的
 * 位置 —— 散文推不出判据，一句登记推得出（而且删文件 / 改名时那句会跟着失效）。
 *
 * @returns {{onDemand: Record<string, {what?: string, why?: string, who?: string}>, entrypoints: Record<string, Array<{flags?: string[], judges?: string, executors?: string[]}> | null | undefined> | null | undefined, notGates: Record<string, {what?: string, why?: string}> | null | undefined}}
 */
function readLedger() {
  if (!fs.existsSync(LEDGER)) {
    return { onDemand: {}, entrypoints: {}, notGates: {} };
  }
  /* `parsed` 是手写 JSON 的 `JSON.parse` 产物（无 schema），下面 `?? {}` 是「这份台账
   * 还没有那一半」的出口，不是多余条件。 */
  const parsed = JSON.parse(fs.readFileSync(LEDGER, "utf8"));
  /**
   * 声明 + 字面量：形状不对的条目落到「缺」上，下游那句「只有 0 形」照原样报出来。
   * @type {ReturnType<typeof readLedger>["entrypoints"]}
   */
  const entrypoints = {};
  if (isRecord(parsed.entrypoints)) {
    for (const [script, entries] of Object.entries(parsed.entrypoints)) {
      entrypoints[script] = isEntrypointEntries(entries) ? entries : undefined;
    }
  }
  /* `notGates` 的形状判据与 onDemand 同族：值必须是记录、`what` / `why` 都是非空串，
   * 否则落到「缺」上 —— 缺的那条由下面的 ⑤ 照原样报出来（不在这里崩）。 */
  /** @type {Record<string, {what: string, why: string}>} */
  const notGates = {};
  if (isRecord(parsed.notGates)) {
    for (const [script, entry] of Object.entries(parsed.notGates)) {
      if (
        isRecord(entry) &&
        typeof entry["what"] === "string" &&
        typeof entry["why"] === "string"
      ) {
        notGates[script] = { what: entry["what"], why: entry["why"] };
      }
    }
  }
  return {
    onDemand: parsed.onDemand ?? {},
    entrypoints,
    notGates,
  };
}
/**
 * 一行命令里，**属于这个脚本自己**的那串旗标。
 *
 * 为什么要切到 `--` 分隔符为止：转述型包装器（`ci-cp936-exit.mjs -- node 别的脚本 --json`）
 * 把别人的旗标写在同一行上，按整行收就会把「包装器的一种形」数成十一种（实测探针：
 * 那份包装器在 `.cnb.yml` 里被读出 11 形，而它自己只有「无旗标」与 `--no-block` 两形）。
 * 这些旗标**不是判据的输入面**，误收的后果是让入口台账去要求一堆不存在的登记。
 *
 * @param {string} line
 * @param {string} scriptName 脚本文件名（`check-deps-freshness.mjs`）
 * @returns {Set<string> | null} 这一行没调起这个脚本时 null
 */
function ownFlags(line, scriptName) {
  const at = line.indexOf(scriptName);
  if (at === -1) {
    return null;
  }
  let rest = line.slice(at + scriptName.length);
  const sep = rest.search(/(?:^|\s)--(?:\s|$)/);
  if (sep >= 0) {
    rest = rest.slice(0, sep);
  }
  return new Set([...rest.matchAll(/--[\w-]+/g)].map((m) => m[0]));
}
/**
 * 那一行是不是**调用**（而不是提到）。
 *
 * 只剔掉整行注释：判据按文本解析钩子与 YAML，而那些文件里「怎么写」的说明就在注释里
 * （`.githooks/pre-commit:175` 那句正写着本脚本的名字）。不剔，注释会冒充执行者。
 * 边界：不认块注释中间的行 —— 台账条目真写错时这一层挡不住，但挡不住的方向是
 * **报红**（找不到调用行），不是放行。
 */
// oxfmt-ignore
function isCallLine(/** @type {string} */ line) {
  const t = line.trim();
  if (t === "") {
    return false;
  }
  return !t.startsWith("#") && !t.startsWith("//") && !t.startsWith("*");
}
/**
 * 校验台账里每一个**入口**（`脚本 + 那串旗标` 的组合）是不是真有执行者。
 *
 * 为什么要有这一层（相关记录 / 立案现场相关记录）：`hasExecutor()` 按 basename 比 ——
 * 同一份脚本的两种入口在账上塌成一个，而这两档判的**不是同一件事**
 * （`--staged` 只看这次是否动了依赖面，无参数那一档把整个 ② 判一遍）。于是
 * 「账面说有主」与「主场景那一档没人跑」可以同时为真，而后者不会让任何东西红。
 *
 * 这里刻意**不做自动发现**（不扫出「还有哪些脚本有多形而没登记」）：那是一台启发式机器，
 * 探针实测会把转述型包装器数成 11 形、误报一片，而本仓对这种机器的纪律就是不写
 * （硬规则 24 末句）。这一层只判**人登记过的入口**：登记了就验，验不到就红。
 * 未登记的那一格由 `--report` 那行的计数看得见（「账上入口级登记 N 条形 M」——
 * 0 也会说出来，不静默）。
 *
 * @param {ReturnType<typeof readLedger>["entrypoints"]} entrypoints
 * @param {string[]} names 判据脚本名单（反向核对用）
 * @returns {{problems: string[], forms: number}}
 */
function checkEntrypoints(
  /** @type {Record<string, any>} */ entrypoints,
  /** @type {string[]} */ names,
) {
  const problems = [];
  const cache = new Map();
  const readLines = (/** @type {string} */ rel) => {
    if (!cache.has(rel)) {
      const src = readForScan(path.join(ROOT, rel));
      cache.set(
        rel,
        src === null ? null : src.split("\n").map((line) => ({ line, call: isCallLine(line) })),
      );
    }
    return cache.get(rel);
  };
  let forms = 0;
  for (const [script, entries] of Object.entries(entrypoints)) {
    if (!names.includes(script)) {
      problems.push(
        `入口台账登记了「${script}」，但 scripts/ 下没有这个判据脚本 —— ` +
          `改名 / 删除时把条目一起摘掉（与 onDemand 那半边同一条反向判据）`,
      );
      continue;
    }
    if (!Array.isArray(entries) || entries.length < 2) {
      problems.push(
        `「${script}」的入口登记只有 ${Array.isArray(entries) ? entries.length : 0} 形 —— ` +
          `入口这层存在的理由就是「同一脚本的几形判的不同」：一形就别登记，` +
          `按 basename 的那条判据已经覆盖它了`,
      );
      continue;
    }
    /* 口径（相关记录期望 3 选定的那一半）：**登记成「入口」的脚本必须是判定型**。
     * 理由不是风格：本仓「入口」这个词在读者面上一直指「一条会判成败的命令」
     * （`.cnb.yml` 的格表、钩子的 `run` 行、`quality-gate.mjs` 的 `args:` 表项都是那个形状），
     * 而这一层登记的语义是「这一形由这条命令执行」—— 一份 0 处 `process.exit` 的报告型脚本
     * 没有「这一形的结论」可执行，它的在册面是 §11.23 的声明索引，不是这里。
     * 两个出口里选了「补正向判据」而不是「在注释里写明不要求」：后者等于把读者面的歧义
     * 留在原地，而那条歧义正是本症状的成因。
     * 对照读数：在册这 2 份 5 形跑这条是 0 红（两份都是判定型），所以这条不需要改任何
     * 既有的 `judges` 文案 —— 台账是结论，不是缓冲区。 */
    const scriptSrc = readForScan(path.join(ROOT, "scripts", script));
    if (scriptSrc !== null && !hasExit(scriptSrc)) {
      problems.push(
        `「${script}」被登记成入口（${entries.length} 形），但它是**报告型**` +
          `（源码里 0 处 \`process.exit\`）⇒ 「这一形由谁执行」问的是一条会判成败的命令，` +
          `报告型答不了它。要登记的是它的**在册面**：§11.23 的声明索引` +
          `（check-declaration-readers.cjs），不是本台账的 entrypoints`,
      );
      continue;
    }
    /* 「同一脚本的每一形只能被认成它自己那一形」（相关记录把这条从特例推广成一般式）。
     * 排除集是「别的形点名的、而不属于本形的旗标」：
     *   · 无旗标那一形 —— `others` 就是全部被登记的旗标，退化成今天那句「不许被带旗标的行冒充」；
     *   · 带旗标那一形 —— 一行 `--staged --json` 不再同时证 `--staged` 那一形，
     *     否则**子集那一形一个执行者都没有而账面全绿**（这就是相关记录那个「塌成」换了个方向：
     *     当年收的是「无旗标 vs 带旗标」，把不变量写成了特例，带旗标形之间还开着）。
     * ⚠️ 别把它实现成「一行只能命中一形」的全局分配 —— 一条命令确实可能同时是
     * 两个**不同脚本**的执行者，那样改会把这条判据变成容易误报的那一类。 */
    /* 注记这几个 `?.` 是给规则的：`entries` 的条目数组来自手写 JSON（`readLedger()` 原样
     * 返回 `JSON.parse` 的产物），`flags` / `judges` / `executors` 三个字段可缺 —— 缺一栏
     * 正是下面三句判红要说的事。 */
    const declaredFlags = new Set(entries.flatMap((e) => (Array.isArray(e?.flags) ? e.flags : [])));
    /* 登记时就拒掉「两形旗标有包含关系（含相等）」：允许它存在，等于让「超集那一行同时证两形」
     * 是错还是有意在规范里没有答案 —— 上面那条排除也就没有拦头。
     *
     * ⚠️ **只对「两形都点了旗标」的配对成立**，这条范围不是妥协而是实测定的：本仓的
     * 「无旗标那一形」表达的是「整档、不收窄输入面」，它在集合论上是任何一形的子集 ——
     * 照字面把「任意两形 A 是 B 的子集」做成判据，在册那 2 份 5 形当场就红 2 条
     * （`--json` 包含 `(无旗标)` 与 `--staged` 包含 `(无旗标)`），而单子里明写「先跑在册的对照，
     * 期望它 0 红」⇒ 要拒的是「两个带旗标形互相冒充」那一种，不是「全档 vs 收窄」这一种。
     * 两者在下面那条排除里也各自被认成自己那一形：一行 `--json` 不会证「无旗标那一形」，
     * 反过来一行不带旗标的也不会证 `--json` 那一形。 */
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        const a = new Set(entries[i]?.flags ?? []);
        const b = new Set(entries[j]?.flags ?? []);
        if (a.size === 0 || b.size === 0) {
          continue;
        }
        const contained = (/** @type {Set<string>} */ x, /** @type {Set<string>} */ y) =>
          [...x].every((f) => y.has(f));
        const labelOf = (/** @type {Set<string>} */ s) => [...s].join(" ");
        if (a.size === b.size && contained(a, b)) {
          problems.push(
            `「${script}」的两形旗标**完全相同**（都是 ${labelOf(a)}）⇒ 它们就是同一形：` +
              `合成一条登记（executors 并起来），别在账上摆两条长得不同的假形状`,
          );
        } else if (contained(a, b) || contained(b, a)) {
          problems.push(
            `「${script}」的两形 ${labelOf(a)} 与 ${labelOf(b)} 有**包含关系** —— ` +
              `登记成两形就必须判得动两行：要么本来就是一形（合成一条），` +
              `要么给它们各配一行真的不同的命令（互不包含）`,
          );
        }
      }
    }
    for (const entry of entries) {
      forms += 1;
      const flags = entry && Array.isArray(entry.flags) ? entry.flags : [];
      const label = flags.length > 0 ? flags.join(" ") : "(无旗标)";
      const judges = entry ? entry.judges : undefined;
      if (typeof judges !== "string" || judges.trim() === "") {
        problems.push(
          `「${script}」那一形（${label}）没写「它判的是什么」—— 入口登记的全部价值` +
            `就在「这两形判的不是同一件事」那句，空着等于没登记`,
        );
      }
      const executors = entry && Array.isArray(entry.executors) ? entry.executors : [];
      if (executors.length === 0) {
        problems.push(`「${script}」那一形（${label}）一个执行者都没写`);
        continue;
      }
      for (const rel of executors) {
        const lines = readLines(rel);
        if (lines === null) {
          problems.push(
            `「${script}」那一形（${label}）写的执行者「${rel}」读不到 —— ` +
              `文件不在，那条命令也就不在`,
          );
          continue;
        }
        const others = [...declaredFlags].filter((f) => !flags.includes(f));
        /* `hit` 与 `shown` 分开（相关记录）：前者是**真执行者**的证据（那一行起得来这个
         * 脚本），后者只回「哪一行写着这串命令」。没有后者时，台账里「执行者写的是真实
         * 那一份、那一份里没有这一形的命令」这条读数只剩一句「要么改了形状、要么没人跑」
         * —— 而第三成因（这份台账最不该有的那一形：一份**恢复用的停用原文**被登记成了
         * 执行者）一个字都看不出来，读者照着前两条去查，两条都不是病因。 */
        const mineLines = lines
          .map((/** @type {{line:string,call:boolean}} */ x) => ({
            call: x.call,
            line: x.line,
            mine: ownFlags(x.line, script),
          }))
          .filter((/** @type {{mine:Set<string>|null}} */ x) => x.mine !== null)
          .map((/** @type {{call:boolean,line:string,mine:Set<string>}} */ x) => x)
          .filter(
            (/** @type {{mine:Set<string>}} */ x) =>
              flags.every((/** @type {string} */ f) => x.mine.has(f)) &&
              others.every((/** @type {string} */ f) => !x.mine.has(f)),
          );
        const shown =
          mineLines.find((/** @type {{call:boolean,line:string}} */ x) => !x.call)?.line.trim() ??
          null;
        const hit = mineLines.some((/** @type {{call:boolean}} */ x) => x.call);
        if (!hit && shown !== null) {
          problems.push(
            `「${script}」那一形（${label}）说执行者是「${rel}」，那一份里写着这串命令的行是` +
              `「${shown}」—— 但它**不是调用行**（不是真执行者）。两条出路：把这一形改成` +
              `真的会跑它的那一份，或者把那一行从「执行者」里摘掉（它只证明形状）`,
          );
          continue;
        }
        if (!hit) {
          problems.push(
            `「${script}」登记了那一形（${label}）说执行者是「${rel}」，` +
              `但那一份文件里没有一行**以这串旗标**调起它 —— ` +
              `要么那行命令改了形状（把台账跟着改），要么这一形现在其实没人跑（那就是本案）`,
          );
        }
      }
    }
  }
  return { problems, forms };
}
/**
 * ⑤ 的两条判据（相关记录），都是**双向**的：
 *
 *   ① **覆盖**：`scripts/` 下每份 `.cjs` / `.mjs`，要么在判据表里，要么在 `notGates`
 *      里有一句登记。漏的那份就是「在两张账上都不存在」的那个形态 —— 本案的现场。
 *   ② **孤儿**：登记了但文件已不存在（改名 / 删除了没摘条目）、或登记了但它其实
 *      在判据表里（「不是判据」这句话已不成立）⇒ 红。与 `onDemand` 那半边同一条
 *      反向判据：台账是账，不是赦免名单。
 *
 * 刻意**不**在这条判据里加第三种判定（「它有落点吗」）：372 份里有 152 份由同目录
 * 的入口 import、不被门禁链或用例按名字调起，判它会误报一片（理由见文件头 ⑤ 那段）。
 * 一条判据只回答一个它真答得准的问题。
 *
 * @param {Record<string, {what: string, why: string}>} notGates
 * @param {Array<[string, string]>} allScriptRels `[basename, scripts/ 下相对路径]`
 * @param {string[]} gateNames 判据表的 basename 清单
 * @param {Record<string, {why: string, who: string}>} onDemand 判据表的「按需召唤」条目
 * @returns {{problems: string[], registered: number}}
 */
// oxfmt-ignore
function auditNotGates(/** @type {Record<string, any>} */ notGates, /** @type {Array<[string,string]>} */ allScriptRels, /** @type {string[]} */ gateNames, /** @type {Record<string, any>} */ onDemand) {
  const problems = [];
  const gateSet = new Set(gateNames);
  const allNames = new Set(allScriptRels.map(([n]) => n));
  for (const [name, rel] of allScriptRels) {
    if (gateSet.has(name) || Object.hasOwn(notGates, name)) {
      continue;
    }
    /* 第三张表：判据表的 `onDemand`（「它是判据，只是不在钩子里」）。
     *
     * 没有这一句时，一份「按 §13.5.12 登记为按需召唤」的判据会同时落进两条红：
     * ⑤ 说它「哪张账上都不存在」（它不在判据表、也不该在 notGates —— 它是判定型），
     * 而反向那条说「登记了但 scripts 下没有这份判据脚本」（它确实不在判据表里）。
     * 两条都在说同一件事的两半，而中间那一格没人认。相关记录的现场就是这一形：
     * `recompute-lint.mjs` 是读数入口、按包脚本名点名（于是链上看不见它）、
     * 却有三态退码（于是 notGates 也不许收它）—— 唯一的合法落点就是 onDemand。 */
    if (Object.hasOwn(onDemand, name)) {
      continue;
    }
    problems.push(
      `「scripts/${rel}」既不在判据表里，也没在 scripts/gates/.gate-executor-ledger.json ` +
        `的 notGates 里登记「它是什么 + 为什么不是判据」—— ` +
        `散文举例推不出判据（相关记录的立案现场：一份「判定 + 改写」的脚本被一句` +
        `「一次性工具」放过了整张账）。要么接进门禁链 / 换个判据名字，要么登记。`,
    );
  }
  for (const name of Object.keys(notGates)) {
    if (gateSet.has(name)) {
      problems.push(
        `台账 notGates 登记了「${name}」，但它其实在判据表里（有执行者或名字在判据族）—— ` +
          `「不是判据」这句话已经不成立，把它从 notGates 摘掉`,
      );
      continue;
    }
    if (!allNames.has(name)) {
      problems.push(
        `台账 notGates 登记了「${name}」，但 scripts/ 下没有这个脚本 —— ` +
          `脚本改名 / 删除后要把条目一并摘掉`,
      );
    }
  }
  return { problems, registered: Object.keys(notGates).length };
}
const ledger = readLedger();
const executors = executorSources();
const scriptsDir = path.join(ROOT, "scripts");
const chainScripts = gateChainScripts();
/* 相关记录起判据归入域子目录（`gates/`、`tw4/` 等）：递归枚举 `scripts/**`。
 * 名字口径不变 —— 台账键与执行者匹配都按 basename（`includes` 子串），
 * 而 `scripts/` 下文件名全仓唯一（迁移时已核对），basename ⇒ 路径的索引足够定位。 */
// oxfmt-ignore
const gateFileRels = (function collectGateFiles(/** @type {string} */ dir, /** @type {string} */ prefix = "") {
  /** @type {Array<[string,string]>} */ const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (e.name === "__pycache__") {
        continue;
      }
      out.push(...collectGateFiles(path.join(dir, e.name), rel));
    } else if (e.isFile() && isGateScript(e.name, chainScripts)) {
      out.push([e.name, rel]);
    }
  }
  return out;
})(scriptsDir);
const relByName = new Map(gateFileRels);
const names = gateFileRels.map(([n]) => n).sort();
/** @type {string[]} */
const problems = [];
/** @type {{judgeWithExecutor:string[], judgeOrphaned:string[], reportClaiming:string[], notGatesUnregistered:string[]}} */
const report = {
  judgeWithExecutor: [],
  judgeOrphaned: [],
  reportClaiming: [],
  notGatesUnregistered: [],
};
/* ⑤ 的扫描面：`scripts/` 下**每一个** `.cjs` / `.mjs`（不含 `node_modules` 与点目录）。
 * 与上面 `gateFileRels` 的区别是「不按判据口径过滤」—— 正是没被过滤掉的那些要交代自己是谁。
 * 递归进子目录：判据归入域子目录之后（相关记录），顶层平铺不再是事实。 */
// oxfmt-ignore
const allScriptRels = (function collectAll(/** @type {string} */ dir, /** @type {string} */ prefix = "") {
  /** @type {Array<[string,string]>} */ const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (e.name === "__pycache__" || e.name === "node_modules" || e.name.startsWith(".")) {
        continue;
      }
      out.push(...collectAll(path.join(dir, e.name), rel));
    } else if (e.isFile() && /\.(?:cjs|mjs)$/.test(e.name)) {
      out.push([e.name, rel]);
    }
  }
  return out;
})(scriptsDir);
/* 「按需召唤」那一格的第二道事实来源：`quality-gate.mjs` 的 gate 表里 `run: false` 的项。
 *
 * 为什么要它（相关记录首次跑 CI 时的那条红）：`referenced` 是**基名子串**匹配，
 * 而 `hasExecutor()` 的文本面里就含 `quality-gate.mjs` 全文 —— 于是**任何**在 gate 表上
 * 露过名字的脚本都「有执行者」，哪怕它那一格写着 `run: false`（`pnpm check:all` 根本不跑它）。
 * 那句报红（「已登记按需召唤，但它其实有执行者」）在那一形上必然是误报，照着它摘登记
 * 只会把「谁按需跑它」这一行答案一起丢掉。
 *
 * 口径不变、只是把事实取准：gate 表 `run: false` 的项**不是执行者**（它按定义不进 `all`），
 * 所以登记与它并存是**正确**状态——条件是那一条的 `args` 里真点了这份脚本的路径
 * （`gateArgsScripts()`）。两边都不许空口：`run: false` 而 `args` 点不中它 ⇒ 仍按「过期负债」报红。 */
function gateArgsScripts() {
  const file = path.join(ROOT, "scripts/gates/quality-gate.mjs");
  if (!fs.existsSync(file)) {
    return new Set();
  }
  const text = fs.readFileSync(file, "utf8");
  const out = new Set();
  const start = text.indexOf("const GATES = {");
  if (start === -1) {
    return out;
  }
  const seg = text.slice(start);
  /** 每一项的表头位置，用来切出「这一项自己的文本」。 */
  const heads = [...seg.matchAll(/^ {2}(?<name>[A-Za-z0-9_]+):\s*\{/gm)].map((m) => ({
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    at: m.index ?? 0,
  }));
  for (let i = 0; i < heads.length; i += 1) {
    const body = seg.slice(heads[i]?.at ?? 0, heads[i + 1]?.at ?? seg.length);
    if (!/run:\s*false/.test(body)) {
      continue;
    }
    const args = /args:\s*\[(?<args>[^\]]*)\]/.exec(body);
    for (const m of (args?.groups?.["args"] ?? "").matchAll(/[A-Za-z0-9_./-]+\.(?:cjs|mjs)/g)) {
      out.add(m[0].split("/").pop() ?? "");
    }
  }
  return out;
}
const onDemandByGate = gateArgsScripts();
// ⑤ 的扫描面见下方 `notGateAudit`（口径在「扫描面」一节，与 ① 的分界写在注释里）。
/* 台账反向：登记了却不存在的脚本 ⇒ 红（防「改名后留下孤儿条目」）。
 *
 * 「存在」按 **`scripts/**` 下真有这份文件**判，不按判据表的 basename 判（相关记录）：
 * 这个循环紧着 ⑤ 的反向判据（同名的不在表里、也不在 `notGates` 里 ⇒ 红），两条判据要在
 * —「文件在不在」— 这**同一件事**上同义。此前它比的是 `names`（判据表），于是 ⑤ 允许
 * 一条「既不在判据表、也不在 notGates」的脚本存在（`recompute-lint.mjs` 这个读数入口就在
 * 那一格：两侧按包脚本名点名、链上看不见它、按 §13.5.12 登记为按需召唤），
 * 而这里要它**必须**在判据表里 —— 两句话只能满足一句，任何一组登记都会红其中一条。 */
const allScriptNames = new Set(allScriptRels.map(([n]) => n));
/* ④ 入口级登记（相关记录）：登记过的**每一形**都要在写明的执行者里找到那行命令。
 * 放在反向核对之后、`--update` 之前 —— 它报的每一条都指得回台账那一处。 */
const entryAudit = checkEntrypoints(
  /** @type {Record<string, any>} */ (ledger.entrypoints ?? {}),
  names,
);
/* ⑤ 「不是判据」的那张表（相关记录）：核对**登记面覆盖了没有**（全目录减去判据表）
 * 与**孤儿条目**两向。这条判据只答「每份脚本都在某张账上吗」—— 那是本案的真缺口。 */
const notGateAudit = auditNotGates(
  /** @type {Record<string, any>} */ (ledger.notGates ?? {}),
  allScriptRels,
  names,
  /** @type {Record<string, any>} */ (ledger.onDemand),
);
module.exports = {
  ROOT,
  ARGS,
  REPORT_ONLY,
  UPDATE,
  LEDGER,
  GATE_NAME_PREFIXES,
  PROSE_ONLY_SCRIPTS,
  isGateScript,
  EXECUTOR_SOURCES,
  testFiles,
  executorSources,
  hasExecutor,
  hasExit,
  claimsPreCommit,
  isRecord,
  isEntrypointEntries,
  readLedger,
  ownFlags,
  isCallLine,
  checkEntrypoints,
  auditNotGates,
  ledger,
  executors,
  scriptsDir,
  chainScripts,
  gateFileRels,
  relByName,
  names,
  problems,
  report,
  allScriptRels,
  gateArgsScripts,
  onDemandByGate,
  allScriptNames,
  entryAudit,
  notGateAudit,
};
