#!/usr/bin/env node
/**
 * `check-scripts-typecheck.cjs` —— **`scripts/**` 里那份「从没被 import 的脚本」的类型层执行者**
 * （ISSUE #2524 / 规范 `docs/standards/13-提交与-code-review.md` §13.5.14）。
 *
 * ## 立案现场：死代码躺在主干上，`tsc` 一个字都不报
 *
 * `scripts/ci/ci-daily-build.mjs` 里躺着两处死声明（`ARTIFACT_TIMEOUT_MS` 被 import 却从未
 * 使用、`const HERE` 定义后从未使用），`pnpm exec tsc --noEmit` 在主干上**全绿**。它们
 * 之所以现形，只是因为 ISSUE #2503 新增的 `scripts/build/publish-desktop-bundle.mjs` 里写了
 * 一行 `import { runContext } from "../ci/ci-daily-build.mjs"` —— **唯一变量是那行 import**。
 *
 * ## 根因：主配置的 include 里根本没有 `**\/*.mjs`
 *
 * `tsconfig.json` 开了 `allowJs` + `checkJs`，`include` 列的是 `**\/*.ts` / `**\/*.tsx` /
 * `**\/*.cjs` / `**\/*.js` —— **没有 `**\/*.mjs`**。于是 `.mjs` 进 program 只有一条路：
 * **被某个在场文件 import 到**。一份由 `package.json` / 钩子 / 平台直接 `node` 起来的
 * 入口脚本永远不会被 import ⇒ 它整个不在判决面上：类型错误、`noUnusedLocals` 那条
 * 「死代码」判据，全都到不了它。
 *
 * 实测（2026-10-28 本机，`tsc --noEmit --listFiles`）：磁盘上非点目录的 `.mjs` 共
 * **210** 份，program 里在场的 **169** 份 ⇒ **41 份从来不在判决面上**
 * （`scripts/**` 40 份 + `e2e/**` 1 份）。把这 41 份收进来之后当场量出 **320** 处存量红
 * （31 份文件，登记时的读数）；合并并行那批 #2585（scripts 的 84 条死代码逐条清零）之后
 * 重测 **310 处 / 29 份**，最大一类 167 处 `TS7006` 隐式 any 参数，而 `TS6133`（声明了
 * 没用到）**账上归零** —— 本单点名的那一类死代码，落地当天就没有存量了。另有一处是真故障：
 * `scripts/gates/quality-gate.mjs` 有四条 `fail(...)` 调用而那个名字在本文件从未声明
 * （`TS2304`）—— 那四条失败路径运行期抛的是 `ReferenceError`，不是它想打的那句话。
 *
 * ## 范围口径（本单要的那一句）
 *
 * **脚本档的判决面 = `tsconfig.scripts.json` 展开出来的 `**\/*.mjs` 全量**（按 TS 的 glob
 * 语义不穿以点开头的目录），**不是**「被 import 可达的那一部分」；可达性只是主
 * `tsconfig.json` 那一档的**顺带结果**，从来不是谁的决定。存量按实测**登记**（下方棘轮
 * 基线，只降不升），当场清零不在这一批 —— 理由写在基线的 `note` 与那张逐单跟进的账上。
 *
 * ## 这一档判什么
 *
 *   ① **判决面自证**（三条，缺一即判红/没结论，见 `faceProblems()`）：
 *      盘上走一遍得到的 `.mjs` 集合 ⊆ 配置展开出来的集合 ⊆ tsc 实际报回来的
 *      `--listFiles` 集合，且配置展开的集合**非空**。这一条是本案的正对因：
 *      「覆盖面比它自称的小」这件事，除了拿两套独立算法对账之外没有别的机器读法。
 *   ② **存量红只降不升**：按 `(文件, TS 码)` 记账，任一格子涨了 ⇒ 红；基线里没有的
 *      文件 / 码 ⇒ 红（**新增脚本零容忍**：新写的 `.mjs` 必须干净，不能顺手扩基线）。
 *   ③ **`--update` 只许收紧**：任何一格上涨都拒绝重写（不是「总量降了就行」——
 *      那样一份新文件的红能被另一文件的下降 smuggle 过去，与 ISSUE #2227 那一族同形）。
 *   ⑤ **「面 ⇄ 账同数」这一问的答案是「没有第二个数」**：账本里从来就只有一本账 ——
 *      `files`（`(文件, TS 码)` → 处数）、`total`（各处数之和）。`face` 曾经是这份账的
 *      第三个字段（「判了多少份」的手写副本），它漂一次就红一次「下一个无关的人」
 *      （2026-11-01 一天里同一处修了 8 次：#2939 / #2940 / #2945 / #2947 / #2952 / #2955，
 *      清一色只改那一行），中间还试过「判据自己对齐它」，结果又多出一处判定：自动对齐写回
 *      之后，`tests/scripts-typecheck-ratchet.test.ts` 判「只读不许写」，两种跑法各自
 *      自洽、互相红。现在那个字段没有了：面的份数由本判据在**每次**跑完就地从
 *      `git ls-files` 重算，它不再被写进任何文件，也就没有「另一份副本」可漂。
 *   ④ **被截断的一跑不许报绿**：实测（2026-10-28）一份 `.mjs` 里写了一行 TS 类型注解
 *      （`TS8010`）之后，**整跑只打出那一行**，其余 319 处一个字都不报 —— tsc 报完
 *      语法层的错就不做语义检查。所以「当前比基线少」有两种成因，机器必须分得开：
 *      「修好了」与「没判」。这一格红，且**拒绝按被截断的读数重写基线**（那等于
 *      把棘轮清空）。`TS6133`（声明了没用到）**刻意不算截断** —— 它就是本案要抓的
 *      那一类死代码，把它归进「没判」等于把判据最想要的读数扔掉。
 *   ⑥ **面是算出来的（现行口径，ISSUE #2984）**：`face` 不是账本字段，是这一跑的输出 ——
 *      「入库的 `.mjs` 有几份」直接由 `trackedMjs()` + `splitTrackedFace()` 现算，判据与
 *      用例读**同一次**算出来的值，没有第二份副本可对。旧口径那一格（自动对齐写回 `face`）
 *      的形态值得记一笔：写回是副作用，而用例要判「判据只读时不写」—— 于是同一条判据
 *      在两种跑法下各自自洽、互相红。字段没了，这一整类「谁跟谁对」的问题就没了对象。
 *
 * ## 判据自己不许静默降级（§11.23.3 同款）
 *
 * tsc 起不来、`typescript` 没装、输出里一行都解析不出来、`--listFiles` 是空的 ——
 * 一律 **退 2（没结论）**，而不是「读到 0 处 ⇒ 绿」。本判据要拦的病就是
 * 「覆盖面塌了而账面全绿」，它自己的失效形态必须与那**不**同。
 *
 * ## 刻意不做
 *
 *   · **不改 tsc 的严格度**：`tsconfig.scripts.json` 只写 `include`，`compilerOptions`
 *     全部 `extends` 主配置 —— 脚本档与应用档必须是同一把尺。
 *   · **不判 `.cjs` / `.js`**：那两种扩展名**本来就在**主配置 `include` 里（实测 82 份
 *     `.cjs` 全部在场且为零红），本案只补 `.mjs` 那一格。
 *   · **不在这里修存量**：320 处逐条清是另一张单（`changelog.d/` 与本单评论里都留了
 *     按文件的读数）；本批只负责「面在全仓 + 不许涨 + 当场量得出」。
 *
 * 用法：
 *   node scripts/gates/check-scripts-typecheck.cjs            # 检查（棘轮 + 判决面自证）
 *   node scripts/gates/check-scripts-typecheck.cjs --report   # 只出逐文件读数，不判失败
 *   node scripts/gates/check-scripts-typecheck.cjs --update   # 把基线收紧到当前实测（只许降；面本来就会自动对齐）
 *   node scripts/gates/check-scripts-typecheck.cjs --no-run   # 只做判决面对账，不起 tsc（量具自检用）
 *
 * 退出码：0 = 通过；1 = 阻断（新增 / 判决面漏件）；2 = 没结论（tsc 没跑起来、输出解析不出）。
 */
const path = require("node:path");
const {
  ARGS,
  BASELINE,
  CONFIG_REL,
  ROOT,
  RULE_VERSION,
  TAG,
  configFace,
  diskFace,
  faceProblems,
  grewEntries,
  parseOutput,
  readBaseline,
  runTsc,
  splitTrackedFace,
  tally,
  trackedMjs,
  trackedMjsDetailed,
  writeBaseline,
} = require("./scripts-typecheck-gate-parts.cjs");
/* 带预算的判据执行器（ISSUE #4601）：tsc / git 挂死不再无限卡住提交。 */

/* ── 基线 ───────────────────────────────────────────────────────── */

/* ── main ─────────────────────────────────────────────────────────── */

/**
 * @typedef {{args?: Set<string>, update?: boolean, report?: boolean, noRun?: boolean,
 *   runTsc?: () => ({ok: true, code: number, output: string} | {ok: false, reason: string}),
 *   readBaseline?: () => unknown, writeBaseline?: (cur: object) => void}} CheckIo
 */

/**
 * @param {CheckIo} [io] 用例注入点（`runTsc` 与基线读写）；不传就是 CLI 那一档。
 *   有了它，「上涨要红」「被截断的一跑不许写基线」「面漏件要红」这三条都能在**不动
 *   真实工作区、不付 18 秒**的前提下跑真分支 —— 与 `render-doc-placeholders.cjs`
 *   把输入输出根注入到夹具上（ISSUE #2415）是同一条口径：**判据的用例不写真仓库**。
 */
function main(io = {}) {
  const args = io.args ?? ARGS;
  const isUpdate = io.update ?? args.has("--update");
  const isReport = io.report ?? args.has("--report");
  const noRun = io.noRun ?? args.has("--no-run");
  const run = io.runTsc ?? runTsc;
  const loadBase = io.readBaseline ?? readBaseline;
  const saveBase = io.writeBaseline ?? writeBaseline;

  /** @type {typeof import("typescript")} */
  let ts;
  try {
    ts = require("typescript");
  } catch (error) {
    console.error(
      `${TAG} ✗ 取不到 typescript（判决面对账要用它自己的 glob 引擎）：${error instanceof Error ? error.message : String(error)}`,
    );
    return 2;
  }

  const cfg = configFace(ts);
  if (!cfg.ok || !("mjs" in cfg) || !Array.isArray(cfg.mjs)) {
    console.error(`${TAG} ✗ ${"reason" in cfg ? cfg.reason : "configFace 返回异常"}`);
    return 2;
  }
  const mjsList = cfg.mjs;
  /* 面记的是「**这份提交**里有多少脚本」，所以比对前先按入库清单求交
   * （ISSUE #2681：`configFace` 走磁盘 glob，平台上落进工作区的构建产物会把它顶大 1 份，
   * 而红只给「212 vs 210」两个数 —— 那份多出来的东西谁都没提交过，也就没人能据此行动）。
   * 求交只动「算不算进账/判不判它的红」这一半；「include 有没有被改窄」那条对账
   * （下面 `faceProblems` 的第①问）仍拿**未筛**的那一份 —— 它判的是配置，不是磁盘。 */
  /* ISSUE #2965：「筛不了」分两种原因 —— 「不是 git 顶层」是夹具形态（面取磁盘原值、
   * 明写没筛）；「git 命令失败」是真故障，**不许**静默折成同一档：那样平台上的
   * 「230 vs 229」红就说不出来历。真故障当场退 2（没结论），并念出 stderr 首行。 */
  const tracked = trackedMjsDetailed(ROOT);
  if (tracked.kind === "error") {
    console.error(
      `${TAG} ✗ 取入库清单失败（${tracked.reason}）—— git 故障不许折成「面 = 磁盘展开」（ISSUE #2965）`,
    );
    return 2;
  }
  const { face, untracked, filtered } = splitTrackedFace(
    mjsList,
    tracked.kind === "ok" ? tracked.files : null,
  );
  console.log(
    `${TAG} 判决面：${CONFIG_REL} 展开 ${mjsList.length} 份 .mjs（入库的 ${face.length} 份；脚本档全量，不是可达闭包）`,
  );
  if (!filtered) {
    /* 只有「这一棵树的 git 顶层不是它自己」才走到这里 —— 临时夹具那一档的形状。
     * 必须念出来：不筛 ⇒ 面 = 磁盘展开，此时「面 ⇄ 账」那条比对的口径与真仓库不同。 */
    console.log(`${TAG} （没按入库清单筛：这棵树不是它自己的 git 顶层 ⇒ 面 = 磁盘展开原值）`);
  }
  if (untracked.length) {
    console.log(
      `${TAG} 面外未入库 ${untracked.length} 份（磁盘上有、git 清单里没有 ⇒ 不进账、` +
        `它们的红也不记账，但逐景点名）：\n${untracked.map((f) => `    · ${f}`).join("\n")}`,
    );
  }

  const ran = noRun ? { ok: true, code: 0, output: "" } : run();
  if (!ran.ok) {
    console.error(`${TAG} ✗ ${"reason" in ran ? ran.reason : "tsc 运行失败"}`);
    return 2;
  }
  const parsed = noRun
    ? {
        diags: [],
        listed: mjsList.map((/** @type {string} */ f) => path.join(ROOT, f)),
        unparsed: 0,
      }
    : parseOutput("output" in ran ? ran.output : "");
  const { diags, listed } = parsed;
  if (!listed.length) {
    console.error(
      `${TAG} ✗ 输出里没有 \`--listFiles\` 那一段（解析不出在场清单）—— 面没法自证，不算绿`,
    );
    return 2;
  }

  const problems = faceProblems(
    {
      ok: true,
      mjs: mjsList,
      excludes: "excludes" in cfg && Array.isArray(cfg.excludes) ? cfg.excludes : [],
    },
    { listed },
    face,
  );
  if (problems.length) {
    console.error(`${TAG} ✗ 判决面不自证：\n  ${problems.join("\n  ")}`);
    return 1;
  }
  if (noRun) {
    console.log(`${TAG} 只做判决面对账（--no-run：没起 tsc，这一跑**不构成**「类型层过了」）`);
    return 0;
  }

  /* 未入库那份的报错**不并进账**（否则一份没人提交的产物能凭空地涨棘轮），但念出来：
   * 「不判它」与「看不见它」是两句话 —— 后者会让下一次同类污染再次无名。 */
  const untrackedSet = new Set(untracked);
  const toRel = (/** @type {string} */ f) =>
    path.isAbsolute(f) ? path.relative(ROOT, f).replaceAll("\\", "/") : f;
  const judged = diags.filter((d) => !untrackedSet.has(toRel(d.rel)));
  if (judged.length !== diags.length) {
    const offFace = new Map();
    for (const d of diags) {
      const rel = toRel(d.rel);
      if (!untrackedSet.has(rel)) {
        continue;
      }
      offFace.set(rel, (offFace.get(rel) ?? 0) + 1);
    }
    console.log(
      `${TAG} 面外读数（未入库，不记账）：${[...offFace]
        .map(([f, n]) => `${f} ${n} 处`)
        .join("、")}`,
    );
  }
  const cur = tally(judged);
  /* 语法 / 配置层的报错会让 tsc **收工**：实测（2026-10-28，拿一份带类型注解的 `.mjs`
   * 探针站在这一档上）整跑只打出一行 `TS8010`，其余 319 处**一个都不报** —— 不是它们
   * 没了，是语义检查那一跳根本没发生。少了这一格读数，「基线 320 → 当前 1」会被念成
   * 「你修好了 319 处」，而它真正的意思是「这一跑没判」。*/
  /* 只认**实测过的**两类，且严格限死在四位数段：`TS1xxx`（语法）与 `TS8xxx`
   * （JS 文件里写了 TS 语法）。两条例外都是踩出来的：
   *   · `TS18047` / `TS18048` 是 `strictNullChecks` 的**语义**报错（五位），把它们
   *     当成语法 ⇒ 一份干净的仓库会被自己判成「这一跑没判」（实测第一版就错在这里）；
   *   · `TS6133`（声明了没用到）**刻意不算截断** —— 它就是本案要抓的那一类死代码，
   *     把它归进「没判」等于把判据最想要的读数扔掉。 */
  const SYNTAX_CODE = /^(?:TS1\d{3}|TS8\d{3})$/;
  const masked = Object.entries(cur.files).flatMap(([f, codes]) =>
    Object.keys(codes)
      .filter((c) => SYNTAX_CODE.test(c))
      .map((c) => `${f} ${c}`),
  );
  console.log(
    `${TAG} 实跑：program 内 ${listed.length} 份文件，脚本档报错 ${cur.total} 处 / ${Object.keys(cur.files).length} 份文件`,
  );
  if (masked.length) {
    console.error(
      `${TAG} ✗ 这一跑里有语法 / 配置层的报错（${masked.slice(0, 5).join("、")}${masked.length > 5 ? ` 等 ${masked.length} 处` : ""}）——\n` +
        `${TAG}   tsc 报完这些就**不做语义检查**（实测），所以上面那份清单只是判决面 ${face.length} 份里的一部分，\n` +
        `${TAG}   少掉的格子是「没判」而不是「已修」。先把语法修掉再谈这一档的结论。`,
    );
  }

  if (isReport) {
    const rows = Object.entries(cur.files)
      .map(([f, codes]) => ({
        f,
        n: Object.values(codes).reduce((a, b) => a + b, 0),
        codes,
      }))
      .sort((a, b) => b.n - a.n);
    for (const r of rows) {
      const detail = Object.entries(r.codes)
        .sort((a, b) => b[1] - a[1])
        .map(([c, n]) => `${c}×${n}`)
        .join(" ");
      console.log(`  · ${String(r.n).padStart(4)}  ${r.f}  (${detail})`);
    }
    return 0;
  }

  const baseline = loadBase();
  if (baseline?.broken) {
    console.error(`${TAG} ✗ ${baseline.broken}`);
    return 2;
  }

  if (isUpdate) {
    if (masked.length) {
      console.error(
        `${TAG} ✗ 拒绝 --update：这一跑被语法 / 配置层的报错**截断**了（见上面那行），\n` +
          `${TAG}   照它重写基线等于把「没判」的那几百格当成「已修」—— 棘轮会当场被清空。\n` +
          `${TAG}   先把语法报错修掉，再 --update。`,
      );
      return 1;
    }
    const grows = baseline?.ruleVersion === RULE_VERSION ? grewEntries(cur, baseline) : [];
    if (grows.length) {
      console.error(
        `${TAG} ✗ 拒绝 --update：棘轮只许降。下面这些格子比基线**多**（不是总量比较——\n${TAG}   总量降了也可能夹带一份新文件的红，那正是要拦的方向）：\n${grows.join(
          "\n",
        )}\n${TAG}   先把它改掉，再跑 --update 把基线收紧到当前实测；确属判据变更（现为 ${TAG}   ruleVersion=${RULE_VERSION}）才先改脚本里的常数，再跑 --update。`,
      );
      return 1;
    }
    saveBase(cur);
    console.log(
      `${TAG} 基线已重写：面 ${face.length} 份 / 存量 ${cur.total} 处 / ${Object.keys(cur.files).length} 份文件`,
    );
    return 0;
  }

  if (!baseline) {
    console.error(
      `${TAG} ✗ 基线未建立 —— 当前 ${cur.total} 处。先跑 node scripts/gates/check-scripts-typecheck.cjs --update。`,
    );
    return 2;
  }

  if (baseline.ruleVersion !== RULE_VERSION) {
    console.error(
      `${TAG} ✗ 基线判据版本不一致（基线 v${baseline.ruleVersion} → 脚本 v${RULE_VERSION}）：\n` +
        `${TAG}   判据变了，旧数字不再是同一个量。请 --update（前提是新读数已审）。`,
    );
    return 1;
  }

  const grows = [];
  /** @type {Set<string>} 只收「这一跑新增」的 (文件, TS 码)：诊断列表按它过滤，
   * 存量格子的位置不刷屏（ISSUE #5483）。 */
  const growKeys = new Set();
  for (const [rel, codes] of Object.entries(cur.files)) {
    for (const [code, n] of Object.entries(codes)) {
      const base = baseline.files?.[rel]?.[code] ?? 0;
      if (n > base) {
        grows.push(`    · ${rel} ${code}: 基线 ${base} → 当前 ${n}（新增 ${n - base} 处）`);
        growKeys.add(`${rel}\u0000${code}`);
      }
    }
  }
  if (grows.length) {
    /* 失败时直接给前若干条位置（ISSUE #5483）：只报「新增 N 处」的话，读者还要
     * 再手跑一次 tsc + grep 才知道改哪一行。只展开**新增**格子的诊断，存量不刷屏；
     * 行号只在这里给人看，不进账本（tally 的键仍是 `(文件, TS 码)`）。 */
    const shown = judged.filter((d) => growKeys.has(`${toRel(d.rel)}\u0000${d.code}`)).slice(0, 20);
    const locationLines =
      shown.length === 0
        ? ""
        : `\n${TAG}   前 ${shown.length} 条诊断（共 ${judged.length} 条）：\n${shown
            .map((d) => `      ${d.raw}`)
            .join("\n")}${
            judged.length > shown.length
              ? `\n${TAG}   另有 ${judged.length - shown.length} 条未展开（--report 给逐文件计数）`
              : ""
          }`;
    console.error(
      `${TAG} ✗ 脚本档新增类型错误 / 死代码（ISSUE #2524 / 规范 §13.5.14）：\n${grows.join(
        "\n",
      )}${locationLines}\n${TAG}   这一档的面是全量 \`**/*.mjs\`，**新写的脚本零容忍**（基线里没有的格子就是新增）。\n${TAG}   修法是把它写干净（补 JSDoc 类型 / 加守卫 / 删死声明），**不许用 \`--update\`** 把\n${TAG}   新增的格子登记成「已知」；确实改不动的，请单独立单、在评审里写清理由，\n${TAG}   再由那张单决定怎么处理，而不是在这里抬账。`,
    );
    return 1;
  }

  const dropped = [];
  for (const [rel, codes] of Object.entries(baseline.files ?? {})) {
    for (const [code, base] of Object.entries(codes)) {
      const n = cur.files?.[rel]?.[code] ?? 0;
      if (n < base) {
        dropped.push(`  ${rel} ${code}: ${base} → ${n}`);
      }
    }
  }
  if (dropped.length && !masked.length) {
    console.log(
      `${TAG} 检测到 ${dropped.length} 格下降，请收紧基线：\n  ${dropped.join(
        "\n  ",
      )}\n  执行 node scripts/gates/check-scripts-typecheck.cjs --update`,
    );
  }
  if (masked.length) {
    /* 走到这里说明那些语法报错的格子**都在基线里**（否则上面的 `grows` 已经拦下了），
     * 但这一跑的清单是不可信的 —— 不许报绿。 */
    console.error(`${TAG} ✗ 有语法层报错 ⇒ 这一跑的读数不完整，判红（没判 ≠ 绿，§13.6.2）`);
    return 1;
  }

  /* 面这一格到这里就只是**读数**：份数由 `trackedMjs()` 现算（文件头第 ⑤/⑥ 条），
   * 账本里没有它的副本 ⇒ 没有「两份口径」可对，也就没有哪个方向需要人跟。
   * 干净脚本入库时一个格子都不涨（存量本来就是 0 处），这正是这一档希望发生的事。 */
  console.log(`${TAG} ✓ 判决面 ${face.length} 份 / 存量 ${cur.total} 处（基线 ${baseline.total}）`);
  return 0;
}

/* 导出给用例与聚合档（单条脚本行为不变）。 */
module.exports = {
  main,
  configFace,
  trackedMjs,
  trackedMjsDetailed,
  splitTrackedFace,
  diskFace,
  faceProblems,
  parseOutput,
  tally,
  runTsc,
  CONFIG_REL,
  BASELINE,
  RULE_VERSION,
};

if (require.main === module) {
  process.exit(main());
}
