#!/usr/bin/env node
// @ts-nocheck -- 提交门槛脚本：`@ts-nocheck` 的台账双向对账（供 .githooks/pre-commit 的 D0 调用）
/**
 * `@ts-nocheck` 的**逐份台账** ⇄ 源码事实 的双向判据（ISSUE #5445 / 规范 §13.5.14）。
 *
 * ── 它补的是哪一格 ────────────────────────────────────────────────
 *
 * `scripts/**` + `tests/**` 里有一批脚本以 `// @ts-nocheck` 开头，把整份文件从**类型
 * 判决面**上摘掉。`check-scripts-typecheck.cjs`（§13.5.14.1）知道这件事存在，但它管的是
 * 「还剩多少条 tsc 红」；`@ts-nocheck` 让一份文件**一条红都不会产生**，于是它在那个
 * 读数里根本不可见。
 *
 * 于是本仓的棘轮口径在这里漏了一格：别的判据都是「新增 = 零容忍」（死导出、函数长度、
 * 文件长度、格式、注释语言……），而 `@ts-nocheck` 是唯一一条**新增即豁免、且由写它的
 * 人自己决定**的通道 —— 写一行、整个文件从今天起不在类型面上，不红、不计数、不需要理由。
 * 实测（立案时）：103 份，其中 97 份写了理由、**6 份光秃**，而两者在判据眼里没有区别。
 *
 * ── 判什么（三向，缺一即红）──────────────────────────────────────
 *
 *   ① **清单外新增**：源码里有 `@ts-nocheck`、台账里没有它 ⇒ 红。
 *      豁免不许「写一行就生效」，必须先回答「这份为什么可以不在类型面上」。
 *   ② **台账里的条目已不在源码里** ⇒ 红。这是**双向拦**的另一半：只写「不许新增」时，
 *      收敛掉一份却把条目留着，这张表就失去了记账能力（同 `check-eslint-exemptions.cjs`
 *      判「陈旧豁免」、`check-dead-exports.cjs` 的双向拦那条理由）。
 *   ③ **逐条必须带理由**：台账每条的 `reason` 不得为空、不得少于 `MIN_REASON_CHARS` 字。
 *      「历史遗留」「暂不处理」这类不算理由（本节末有一段把它们点名）。
 *
 * ── 为什么台账里**不写行数** ──────────────────────────────────────
 *
 * 数的份是**读数**不是**数据**：它由 `parseNocheck` 每次现算，写进台账就是第二份会漂的
 * 副本（§13.5.14.1 的 `face` 字段 2026-11-01 一天被 8 个人各改一次，就是因为它是副本）。
 * 台账只记**判断**：这份文件是「判据执行者 / 一次性工具 / 纯 Node 宿主」里的哪一类，
 * 以及它凭什么现在还不能进类型面。份数由判据自己念。
 *
 * ── 为什么与 `check-scripts-typecheck.cjs` 的基线**不合并** ──────
 *
 * 那条管「还剩多少条 tsc 红」，本条管「谁有权不进类型面」。共用一份台账只会让两个数
 * 互相污染：修好一条红会不会把豁免额度腾给别人、降一份豁免要不要同时降一处红 ——
 * 这些都不是同一件事，合在一起就没有一个读者能回答。
 *
 * ── 判据自己不许静默降级（§11.23.3 同款）────────────────────────
 *
 * 台账读不出 / 不是合法 JSON / 缺 `files` / 扫描面一份都没扫到 / 某条理由为空 ——
 * 一律退 1 或 2（「没结论」），**不**退 0。本判据要拦的病就是「覆盖面塌了而账面全绿」，
 * 它自己的失效形态必须与那不同。
 *
 * 用法：
 *   node scripts/gates/check-ts-nocheck-ledger.cjs            # 检查（台账与源码双向对账）
 *   node scripts/gates/check-ts-nocheck-ledger.cjs --report   # 只念读数，不参与退码
 *   node scripts/gates/check-ts-nocheck-ledger.cjs --update   # 把本次新增的**有理由**条目收进台账
 *   --staged（钩子用）只判本次暂存面带来的新增 / 删除，口径见 §13.5.8.2
 * 退出码：0 台账与事实相符 / 1 有违规（双向任一方向、或缺理由）/ 2 没结论（读不到输入）
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { readStagedPaths } = require("./gate-scan-read.cjs");
/* 仓库根可以被 `--root` 指到另一棵树（ISSUE #5560：`pnpm ship` 的阶段 0 在合并态上
 * 复算这一条 —— #5548 的现场就是「本地这棵树绿、平台合并态红」）。解析只有一份实现。 */
const { resolveGateRoot } = require("./gate-root.cjs");
const { resolveRepoRoot } = require("../lib/git-dir.mjs");

const TAG = "[ts-nocheck-ledger]";
const ROOT = resolveGateRoot(process.argv.slice(2), path.resolve(__dirname, "../..")).root;
const ARGS = new Set(process.argv.slice(2));
const REPORT_ONLY = ARGS.has("--report");
const UPDATE = ARGS.has("--update");
const STAGED = ARGS.has("--staged");
const LEDGER_REL = "scripts/gates/.ts-nocheck-baseline.json";
const LEDGER = path.join(ROOT, LEDGER_REL);

/**
 * 扫描面：两个根，逐条点名。
 *
 * 为什么不是「全仓」：这条指令在**应用代码**里从来不该出现（应用档是硬闸、红了当场修、
 * 没有账），真实存量只在脚本与用例这两个根上。把面扩到 `src/**` 只会让「零容忍」那条
 * 口径变成一句空话 —— 那里本来就该一份都没有，判据不扩也已经恒真。
 */
const SCAN_ROOTS = ["scripts", "tests"];

/**
 * **本判据自己的落点**（相对仓库根）。它必须从扫描面里剔掉：判据被拷进临时夹具时，
 * 那一份自己就带着 `@ts-nocheck`，而它绝没有资格进台账（台账登记的是**被豁免的业务
 * 脚本**，不是判据自身）—— 不剔的话每一次夹具跑都会多出一份「清单外新增」，
 * 与「这条判据自己是不是干净」根本不是一件事（`check-infra-file-size.cjs` 的
 * `SCAN_LABEL` 同一条口径：判据不该把自己的落点算成对象）。
 */
const SELF_FILES = new Set([
  "scripts/gates/check-ts-nocheck-ledger.cjs",
  /* 判据的同目录依赖：它由 `copyGateDeps()` 自动带进夹具，同样带着 `@ts-nocheck`。
   * 它不是「被豁免的业务脚本」，是被测对象的一部分 —— 与本判据自己同一条口径。 */
  "scripts/gates/gate-scan-read.cjs",
  /* `--root` 的解析（ISSUE #5560）：判据被指到别的树上时同样要读它，而它是 `.cjs`、
   * 同样随 `copyGateDeps()` 进夹具 —— 与本判据自己同一条口径。 */
  "scripts/gates/gate-root.cjs",
]);

/** 理由的下限：短到「历史遗留」这种词都过不去。 */
const MIN_REASON_CHARS = 12;

/**
 * 不算理由的说法（逐条小写、命中即判红）。它们说的是「这件事还没有答案」，
 * 而这一格要的正是答案 —— 一份文件凭什么可以不进类型判决面。
 */
const PLACEHOLDER_REASONS = new Set([
  "历史遗留",
  "暂不处理",
  "待补充",
  "以后再说",
  "暂时保留",
  "沿用之前",
  "照旧",
  "todo",
  "tbd",
  "n/a",
  "无",
  "略",
]);

/** `@ts-nocheck` 的识别：行首（允许缩进与块注释的 ` * ` 前缀）。 */
const NOCHECK_RE = /^\s*(?:\/\/|\/\*|\*)?\s*@ts-nocheck\b(?!-)/;

/**
 * 失败形态（「没结论」那一档）收在这里：`main()` 一旦发现输入读不出就往这里塞一句，
 * 收尾统一退 2。做成模块级数组而不是逐处 return，是因为**每个扫描根都要被判到**，
 * 中途 return 会让另一根一行都不扫。
 */
const fatal = [];

/**
 * 递归列出扫描根下的 `.cjs` / `.mjs` / `.ts` / `.tsx` / `.js`。
 * 不穿以点开头的目录（`.next` / `.git` 一族），与 TS glob 的语义一致。
 *
 * @param {string} absDir
 * @param {string[]} out 收集相对路径（`a/b.ts` 形状）
 */
function walk(absDir, out) {
  /* 扫描根本身不在 ⇒ **不是故障**：它表示这一份检出不带那一侧（临时夹具常见），
   * 而「那一侧一份都没有」这件事由总份数为 0 那一格统一判「没结论」。
   * 反过来把「根缺了」念成故障，会让夹具里的每一次跑都退 2，红的原因指不到真问题
   * （同 `tests/helpers/gate-repo.ts` 那条「夹具依赖」的教训）—— 根**在**但读不出才是故障。 */
  if (!fs.existsSync(absDir)) {
    return;
  }
  let entries;
  try {
    entries = fs.readdirSync(absDir, { withFileTypes: true });
  } catch (error) {
    fatal.push(`读不到目录 ${path.relative(ROOT, absDir)}：${String(error).split("\n")[0]}`);
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") {
        continue;
      }
      walk(abs, out);
      continue;
    }
    if (!/\.(?:cjs|mjs|js|ts|tsx)$/.test(entry.name)) {
      continue;
    }
    const rel = path.relative(ROOT, abs).replaceAll("\\", "/");
    if (SELF_FILES.has(rel)) {
      continue;
    }
    out.push(rel);
  }
}

/**
 * 一份文件是不是带 `@ts-nocheck`，带的有没有理由。
 *
 * 理由的写法是**同一行**的 `-- <原因>`（全仓 97 份存量都是这个形状，读的人一眼能看出
 * 「这行为什么在这儿」）。不认「文档法」「另起一行」是刻意的：豁免必须写在**它生效的
 * 那一行旁边**，否则读代码的人得先知道有个台账文件才找得到理由。
 *
 * @param {string} text 文件正文
 * @returns {{hit: boolean, reason: string}}
 */
function parseNocheck(text) {
  for (const line of text.split(/\r?\n/)) {
    if (!NOCHECK_RE.test(line)) {
      continue;
    }
    /* `// @ts-nocheck -- 说明` / `/* @ts-nocheck -- 说明 *\/` 两种收尾都认。 */
    const rest = line.replace(NOCHECK_RE, "").replace(/\*\/\s*$/, "");
    const m = /--\s*(?<reason>.*)$/.exec(rest);
    return { hit: true, reason: (m?.groups?.reason ?? "").trim() };
  }
  return { hit: false, reason: "" };
}

/**
 * 理由算不算「答过了」。
 * @param {string} reason
 * @returns {string | null} 不合格的原因（合格 ⇒ null）
 */
function reasonDefect(reason) {
  if (reason === "") {
    return "光秃（同一行没有 `-- <理由>`）";
  }
  if ([...reason].length < MIN_REASON_CHARS) {
    return `过短（${[...reason].length} 字 < ${MIN_REASON_CHARS} 字）`;
  }
  /* 占位词表**整句命中**才算：豁免理由里常有正当的否定句（「不在 Next 的模块图上」
   * 「没有 import 消费方」），拿 `includes` 判会把它们误杀 —— 而误报一次，人就去删判据。
   * 整句命中的形状只有一种：这条理由**就是**一句「以后再说」。
   * 只判长度那一档对纯 ASCII 让路：`scripts/build/*` 那批紧挨着「会被
   * `next-code-frame` 渲染到」的构建期模块（文件头要求纯 ASCII），英文一句
   * `build-time script: runs outside the Next module graph` 已经是完整回答，
   * 拿中文字数去卡它只会逼人写更长（§12.4.6 那条 ASCII 例外的同一条理由）。 */
  const bare = reason.replace(/[\s。.．,，:：;；]+$/u, "");
  if (PLACEHOLDER_REASONS.has(bare.toLowerCase())) {
    return `是占位说法（「${bare}」不算理由）`;
  }
  return null;
}

/** 全景扫描：扫描根下每一份带 `@ts-nocheck` 的文件 → 它那一行的理由。 */
function scanSources() {
  /** @type {string[]} */
  const files = [];
  for (const root of SCAN_ROOTS) {
    walk(path.join(ROOT, root), files);
  }
  /** @type {Map<string, string>} */
  const found = new Map();
  for (const rel of files) {
    let text;
    try {
      text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    } catch (error) {
      fatal.push(`读不到 ${rel}：${String(error).split("\n")[0]}`);
      continue;
    }
    const { hit, reason } = parseNocheck(text);
    if (hit) {
      found.set(rel, reason);
    }
  }
  return { found, scanned: files.length };
}

/**
 * 读台账。**解析失灵一律进 fatal**：读成空表会让「清单外新增」把每一份都报一遍
 * （噪音），而读成「台账为空」又会被读成「没有豁免」—— 两种都不是事实。
 *
 * @returns {{entries: Map<string, {reason: string, kind?: string}>} | null}
 */
function readLedger() {
  if (!fs.existsSync(LEDGER)) {
    fatal.push(`台账不存在：${LEDGER_REL} —— 本判据的对象就是它（这一格此前一个执行者都没有）`);
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(LEDGER, "utf8"));
  } catch (error) {
    fatal.push(`台账不是合法 JSON：${String(error).split("\n")[0]}`);
    return null;
  }
  const files = parsed?.files;
  if (!Array.isArray(files) || files.length === 0) {
    fatal.push("台账里没有 files（空表 = 把豁免额度清空，不是「存量已经清零」）");
    return null;
  }
  /** @type {Map<string, {reason: string, kind?: string}>} */
  const entries = new Map();
  for (const [i, one] of files.entries()) {
    if (!one || typeof one.path !== "string" || one.path === "") {
      fatal.push(`台账第 ${i + 1} 条缺 path`);
      continue;
    }
    if (entries.has(one.path)) {
      fatal.push(`台账里 ${one.path} 出现了两次（一条豁免只该有一条记载）`);
      continue;
    }
    entries.set(one.path, {
      reason: typeof one.reason === "string" ? one.reason : "",
      kind: typeof one.kind === "string" ? one.kind : undefined,
    });
  }
  return { entries };
}

/**
 * 纯判决（不碰文件系统，供用例直接把三件输入喂进来）。
 *
 * @param {{found: Map<string, string>, ledger: Map<string, {reason: string, kind?: string}>}} input
 * @returns {{added: string[], stale: string[], reasonless: {path: string, why: string}[]}}
 *   `added` 清单外新增、`stale` 台账里有事实里没有、`reasonless` 命中理由判据的那批
 */
function judge({ found, ledger }) {
  const added = [...found.keys()].filter((p) => !ledger.has(p)).sort();
  const stale = [...ledger.keys()].filter((p) => !found.has(p)).sort();
  /** @type {{path: string, why: string}[]} */
  const reasonless = [];
  for (const [p, reason] of found) {
    const why = reasonDefect(reason);
    if (why) {
      reasonless.push({ path: p, why });
    }
  }
  for (const [p, entry] of ledger) {
    /* 台账条目本身也要有理由：源码里那份可能已经删了理由，而台账还留着旧的那份 ——
     * 两边都判，才不会被「改台账」绕过去。 */
    const why = reasonDefect(entry.reason);
    if (why && found.has(p)) {
      reasonless.push({ path: p, why: `台账条目${why}` });
    }
  }
  reasonless.sort((a, b) => a.path.localeCompare(b.path));
  return { added, stale, reasonless };
}

/**
 * `--staged` 的输入面收窄：只看本次暂存面碰过的文件，避免「别人的存量」把这次提交拦下。
 *
 * 判的仍然是**两个方向**，只是把「新增 / 陈旧」的消息面收窄 —— 收窄的只有**说哪一句**，
 * 不收窄判据本身：暂存面里删掉一份带 `@ts-nocheck` 的文件，它的台账条目仍要一起收敛。
 *
 * @param {{added: string[], stale: string[], reasonless: {path: string, why: string}[]}} verdict
 * @param {string[] | null} staged
 */
function narrowToStaged(verdict, staged) {
  if (staged === null) {
    return verdict;
  }
  const touched = new Set(staged);
  return {
    added: verdict.added.filter((p) => touched.has(p)),
    /* 陈旧那一向在 `--staged` 下**照样全量判**：删掉源码的提交不带台账一起收敛，
     * 这张表从那一刻起就在说假话，而它不会再有任何一次机会被发现。 */
    stale: verdict.stale,
    reasonless: verdict.reasonless.filter((r) => touched.has(r.path)),
  };
}

/**
 * `--update`：把「有理由的新增」收进台账。
 *
 * 刻意**只做加法**：陈旧条目的清理是判断（那一份是删了、还是改名了），
 * 让脚本自己删就是「手改一下就把额度腾出来」的另一条通道 —— 红着，人来改。
 *
 * @param {Map<string, string>} found
 * @param {Map<string, {reason: string, kind?: string}>} ledger
 * @returns {number} 退出码
 */
function update(found, ledger) {
  let grew = 0;
  /* 「拒绝登记」不许退 0：`--update` 退 0 的语义是「额度已收到」，而光秃的那几份
   * 一份也没进账 —— 它长得像绿、读起来像绿，只有读者会以为这件事处理完了
   * （§13.6.4 的「没拿到结论不等于通过」同一条理由）。 */
  let refused = 0;
  for (const [p, reason] of found) {
    if (ledger.has(p)) {
      continue;
    }
    if (reasonDefect(reason)) {
      console.error(
        `${TAG} 拒绝登记 ${p}：${reasonDefect(reason)} —— 先把理由写在同一行再 --update。`,
      );
      refused += 1;
      continue;
    }
    ledger.set(p, { reason, kind: "未分类" });
    grew += 1;
  }
  if (grew === 0 && refused === 0) {
    console.log(`${TAG} --update 没有可登记的新增（台账一个字节都没变）。`);
    return 0;
  }
  if (grew === 0) {
    console.error(`${TAG} ✗ ${refused} 份新增被拒绝登记（理由不合格），台账一个字节都没变。`);
    return 1;
  }
  const original = JSON.parse(fs.readFileSync(LEDGER, "utf8"));
  const next = {
    ...original,
    files: [...ledger.entries()]
      .map(([p, e]) => ({ path: p, kind: e.kind ?? "未分类", reason: e.reason }))
      .sort((a, b) => a.path.localeCompare(b.path)),
  };
  fs.writeFileSync(LEDGER, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  console.log(
    `${TAG} --update 登记了 ${grew} 份新增豁免（只做加法：陈旧条目仍要人清）` +
      `${refused > 0 ? `；另有 ${refused} 份因理由不合格被拒绝` : ""}。`,
  );
  return refused > 0 ? 1 : 0;
}

/**
 * 台账条目的源文件**不在这一棵树上**时不算「陈旧豁免」（ISSUE #6069）。
 *
 * 现场：台账里登记一份新判据的豁免，本地这棵树上源码在、判得绿；而 `pnpm ship`
 * 阶段 0 的合并态复算（`ship-merge-state.mjs`）把台账从合并树取出来、**铺在基线树
 * 上跑判据** —— 基线侧还没有那两份新文件，于是判据报「陈旧豁免」，人回本地怎么跑
 * 都复现不出来（实测：本地 `✓ 109 条`，合并态快照 `✗ 2 条陈旧`）。
 *
 * 判决口径不变（「台账说有、源码里没有」在**完整的一棵树上**仍然是红）：区分两件事
 * 要看那个路径**在 git 里存不存在**，而不是看它在扫描面里有没有被扫到。
 *
 * - `git ls-files --error-unmatch <path>`：这一棵树**认这份路径**（在被跟踪的面上）；
 * - 它不在**索引/HEAD**里 = 这份文件还没随这棵树来 ⇒ 条目的「源码侧」缺席，不是条目陈旧。
 *
 * 用 git 而不是 `fs.existsSync`：合并态快照里 `fs` 看到的是「铺出来的那一层」，
 * 而这里要问的是「这棵树本身认不认这份路径」。仓库外 / 非 git 目录（临时夹具）里
 * `git` 会失败 —— 那一支回落成老口径（照判陈旧），因为夹具里没有「另一棵树」这个概念。
 *
 * @param {string} rel 仓库根相对路径
 * @returns {boolean} true = 这份路径在这一轮的对象树上缺席（不是台账陈旧）
 */
/**
 * 这棵树**自带版控身份**吗（`git rev-parse --show-toplevel` 答得出来）。
 *
 * 为什么不用 `fs.existsSync(path.join(root, ".git"))`：那是硬拼 `.git` 路径，而
 * `scripts/lib/git-dir.mjs` 正是为「`.git` 可能是文件、可能被 `GIT_DIR` 挪走」立的
 * 唯一实现（它的文件头记着三条各自实现的来历）—— `check-git-dir-literal-scan` 就是
 * 用来拦这种硬拼的。这里问「在不在检出里」，交给那份实现回答。
 *
 * 结果缓存一次：这份判据每轮要给每条陈旧条目问一遍，而 `git rev-parse` 是子进程。
 *
 * @param {string} root
 * @returns {boolean}
 */
let gitCheckoutCache = /** @type {boolean | null} */ (null);
function isGitCheckout(root) {
  if (gitCheckoutCache === null) {
    gitCheckoutCache = resolveRepoRoot(root) !== null;
  }
  return gitCheckoutCache;
}

function absentInTree(rel) {
  /* 夹具与「没有版本控制的一棵树」里没有「另一棵树」这个概念：`.git` 不在就直接回落
   * 老口径（照判陈旧）。不加这一句的话，`check-ts-nocheck-ledger.cjs` 自己的临时仓库
   * 用例会全部退化成「`git` 一律 exit 128 ⇒ 每条都当成缺席 ⇒ 陈旧永不报」——
   * 那是把一条判据悄悄关掉，而不是修一个归因。 */
  if (!isGitCheckout(ROOT)) {
    return false;
  }
  /* 先看这一轮的对象树上**认不认**这份路径（索引里有没有它）。 */
  const tracked = spawnSync(
    "git",
    ["-c", "core.quotePath=false", "ls-files", "--error-unmatch", "--", rel],
    {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  /* `git` 起不来 / 不是仓库（128 之类）：没有「另一棵树」可问 ⇒ 回落老口径。 */
  if (tracked.error || (tracked.status !== 0 && tracked.status !== 1)) {
    return false;
  }
  if (tracked.status !== 0) {
    /* 索引里也没有它 ⇒ 这份路径在这棵树上压根不存在。 */
    return true;
  }
  /* 索引里有它、**工作树里却没有** = 这一轮真的把它删了（`git rm` / 手动删掉没 add）⇒
   * 那是**陈旧**，不是缺席。判据是 `git ls-files --cached --error-unmatch`（索引里
   * 到底有没有那份）**加上**磁盘事实（`fs`）：两者都指向「这里确实没有它的内容」才叫
   * 陈旧。
   *
   * 为什么要 `--cached`：`git ls-files --error-unmatch` 的默认列是**并集**（索引 ∪
   * 工作树）—— 一个 `git add` 过的文件被删掉之后它照样报 exit 0，拿它单独判会把
   * 「真的删了」读成「还没进来」（实测：那条用例在本机就是这么绿的）。 */
  const cached = spawnSync(
    "git",
    ["-c", "core.quotePath=false", "ls-files", "--cached", "--error-unmatch", "--", rel],
    {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  if (cached.status !== 0) {
    return true;
  }
  return fs.existsSync(path.join(ROOT, rel));
}

/** 打印与退码。 */
function report(verdict, scanned, ledgerCount) {
  /* 陈旧那一向先在「这一轮对象树上缺席」这一格上收窄（见 `absentInTree` 的注释）。 */
  const staleByAbsence = verdict.stale.filter((p) => absentInTree(p));
  const current = { ...verdict, stale: verdict.stale.filter((p) => !absentInTree(p)) };
  const absenceReading =
    staleByAbsence.length > 0
      ? ` · ${staleByAbsence.length} 条条目的源文件不在这棵树上（合并态快照 / 稀疏检出，不算陈旧）`
      : "";
  console.log(
    `${TAG} 扫描 ${SCAN_ROOTS.join(" + ")}：${scanned} 份文件 · 带 @ts-nocheck ${current.total} 份 · 台账 ${ledgerCount} 条${absenceReading}`,
  );
  if (REPORT_ONLY) {
    console.log(`${TAG} （--report：只念读数，不参与退码）`);
    for (const p of current.added) {
      console.log(`${TAG}   + ${p}`);
    }
    for (const p of current.stale) {
      console.log(`${TAG}   - ${p}`);
    }
    for (const r of current.reasonless) {
      console.log(`${TAG}   ? ${r.path}：${r.why}`);
    }
    return 0;
  }
  if (current.added.length > 0) {
    console.error(
      `${TAG} ✗ ${current.added.length} 份**清单外新增**的 @ts-nocheck：豁免不许「写一行就生效」。`,
    );
    for (const p of current.added) {
      console.error(`${TAG}   · ${p}`);
    }
    console.error(
      `${TAG} 出口两条：把这一份真的纳入类型面（删掉那行 / 补上类型），` +
        `或在 ${LEDGER_REL} 加一条并写清它凭什么还进不了 —— 后者要先答「它属于哪一类、退出条件是什么」。`,
    );
  }
  if (current.stale.length > 0) {
    console.error(`${TAG} ✗ ${current.stale.length} 条**陈旧豁免**：台账说有，源码里已经没有了。`);
    for (const p of current.stale) {
      console.error(`${TAG}   · ${p}`);
    }
    console.error(
      `${TAG} 出口：从 ${LEDGER_REL} 把上面这些删掉。收紧一份却把条目留着，` +
        `这张表就开始说假话 —— 而它此后不会再有任何一次机会被发现。`,
    );
  }
  if (current.reasonless.length > 0) {
    console.error(`${TAG} ✗ ${current.reasonless.length} 份豁免没有可读的理由：`);
    for (const r of current.reasonless) {
      console.error(`${TAG}   · ${r.path}：${r.why}`);
    }
    console.error(
      `${TAG} 出口：把理由写在**生效的那一行**上（\`// @ts-nocheck -- <原因>\`），` +
        `并同步 ${LEDGER_REL} 的 reason。「历史遗留」不是理由，它说的是这件事还没有答案。`,
    );
  }
  if (current.added.length + current.stale.length + current.reasonless.length === 0) {
    console.log(`${TAG} ✓ 台账与事实相符（${current.total} 份豁免都还在承重、都有理由）。`);
    return 0;
  }
  return 1;
}

function main() {
  const ledger = readLedger();
  const { found, scanned } = scanSources();
  if (scanned === 0) {
    fatal.push(`扫描面 ${SCAN_ROOTS.join(" + ")} 一份文件都没扫到 —— 这一跑不构成判决`);
  }
  if (fatal.length > 0 || !ledger) {
    console.error(`${TAG} ✗ 没结论（这一跑不构成「台账是干净的」）：`);
    for (const line of fatal) {
      console.error(`${TAG}   · ${line}`);
    }
    return 2;
  }
  const verdict = judge({ found, ledger: ledger.entries });
  if (UPDATE) {
    /* `--update` 先看「新增有没有理由」：光秃的不许被登进来（登记一份光秃条目
     * 就是把「这一格不需要回答」写进账本）。 */
    return update(found, ledger.entries);
  }
  const staged = STAGED ? readStagedPaths(ROOT) : null;
  const narrowed = narrowToStaged(verdict, staged);
  return report({ ...narrowed, total: found.size }, scanned, ledger.entries.size);
}

module.exports = {
  judge,
  narrowToStaged,
  parseNocheck,
  reasonDefect,
};

if (require.main === module) {
  process.exitCode = main();
}
