#!/usr/bin/env node
// @ts-nocheck -- bundle size budget（供 pnpm build 收尾与 pnpm check:bundle 调用）
/**
 * bundle size budget —— 规范见 docs/standards/13-提交与-code-review.md §13.5.4。
 *
 * 立案现场（ISSUE #1781，从 #1777「性能优化」清单里分出来的真缺口）：
 * 清单原文写的是「在 CI 里加 bundle size budget」。**方向对，但本仓没有 CI**
 * （`.cnb.yml` 随 ISSUE #623 删除，`tests/no-platform-ci-config.test.ts` 守着它不许回来）
 * —— 于是这条判据的落点不是「阈值定多少」，而是「挂在哪、谁来跑」。
 *
 * 本仓选定的形态是 **B + C**：
 *   · **B（按需档）**：`pnpm check:bundle` —— 明确入口，不进每次提交；
 *   · **C（产物层兜底）**：挂在 `pnpm build` 收尾 —— 构建已经发生，不额外买成本。
 * 形态的完整论证（含「为什么不进 pre-commit」）见 §13.5.4。
 *
 * ── 判定依据：总量（gzip / 文件数），逐文件账只作诊断 ──────────────────
 *
 * **判定只看两个总量（gzip / 文件数）**，不比逐文件账 —— 三个结构量都量、都打，
 * 但只有这两个参与判定：**gzip 才是「用户要下载多少」**，raw 是磁盘/内存形态，
 * 存在「raw 涨、gzip 不涨」的形态（往文件末尾塞可压缩的重复内容），判红只会制造误报。
 *
 * 判定的理由是一条实测（ISSUE #1781 的第二轮）：
 *
 * Turbopack 的 chunk 名是**内容哈希**，源码不变则名不变 —— 同环境连续两次构建、
 * 乃至 `rm -rf .next` 后的全冷构建，215 个 chunk 的文件名与 sha256 **全部一致**。
 * 所以「同内容换名」在本仓**从未被观测到**：名字不是易抖的旁支信息，它就是内容本身。
 *
 * 于是逐文件对账的唯一效果是**在基线过期时产出一串无法复核的行**：源码动过之后，
 * 旧名字既不在新产物里、又没有留下可对照的内容，读者拿到的「新增 N 个 / 变大 M 个」
 * 既推不出「谁真的变大了」，也推不出「哪个是换名」。而**总量那一档仍然是对的**
 * —— 它给的才是判据该说的话：「涨了 1074 字节」。
 *
 * 逐文件账**没有删**，但它降级为**诊断输出**（`--report` 与判红时的提示）：用
 * `sha256` 把两侧对齐，能对上的是「同一份内容换名」（不算变化），对不上的才是
 * 「新增内容」或「真变大」。判定不由它下。
 *
 * ── **开发期状态（2026-10-29 业主口径，ISSUE #2634）**：两条总量判据**暂撤** ──────
 *
 * `TOTALS_ENFORCED = false` ⇒ gzip 总量与 chunk 文件数**照量、照打、不参与判定**，
 * 退 0 但**明写「这一格今天没判」**（不许被读成「已在预算内」）。为什么是这两条、
 * 为什么不是判据本体被删：
 *
 *   · 触发点是每日档那笔 `+17.4 KB / +1 chunk`（基线 `dd8d4647` 其后 35 次主干提交）。
 *     按 §13.5.4「不是你的账，立案，别替别人签」，没有人有那 35 笔的 before/after 与
 *     「为什么值这个体积」，所以**没人签**；而不签的代价是 `每日生产构建` 恒红，
 *     把 `每日单元测试` / `每日全量E2E` / `每日 ESLint 零警告` / `每日浏览器安装`
 *     四格一起拖成 `skipped` —— 一条**预算**判据在吃掉三张**新鲜度**账（ISSUE #2114 那一族）。
 *   · 开发期客户端体积本来就在来回涨，这一格的信号价值此刻低于它挡掉的证据价值。
 *     所以撤的是**执行**，不是**量具**：读数、逐文件指纹诊断、归因（「其后 N 次提交」）
 *     一句都没少打，将来签账的人拿到的还是同一份现场。
 *   · **`--update` 的棘轮一条没动**（只许下降，抬高要 `--allow-increase`）。基线仍停在
 *     `224 / 2196.3 KB` —— 于是恢复判据那一天，开发期累计的涨幅会一次性摆在同一个
 *     对照物前面，不会被「边涨边重记基线」抹平。这一条是这次暂撤不变成隐性豁免的关键。
 *
 * **恢复条件**：出正式版前把 `TOTALS_ENFORCED` 改回 `true`（恢复之前可以先用
 * `--enforce-totals` 跑一次自查，看那一版会不会红、红在哪几笔）。登记在三处：
 * 本文件的运行读数、规范 §13.5.4、以及单子（恢复那张与 #2634 各自的名字写在下面）。
 *
 * ⚠️ 别把这次暂撤读成「预算闸可以按人临时关」：关的是**这一档判据的执行**，
 * 而它每次运行都自报「今天没判」——降档必须被说出来（§13.5.25 同一条纪律）。
 *
 * ⚠️ 但「新增内容」这个桶**不能单独打印**（ISSUE #2141）：老块内容涨几十字节就会换哈希，
 * 于是它同时是「新增」与「消失」两条 —— 只报前一半时，一笔 44 B 的小改在屏幕上长得像
 * 新增了 30 KB。两份输出（判红那一档与 `--update` / `--report` 那一档）都走 `deltaLines()`，
 * 必须把**消失合计与并排净差**一起给出来。
 *
 * ── 测量口径（ISSUE 第 2 问那四条，逐条有实测答案）────────────────────
 *
 * 1. **测哪个数**：`.next/static/chunks` 下所有 client chunk 的 **gzip 后字节数之和**，
 *    外加 **raw 总量**与**文件数**。ISSUE 给的另一候选（`app-build-manifest.json` 的每路由
 *    chunk 集合）在**当前 Next 版本上已经不存在** —— `.next/` 下根本没有这个文件，最接近的
 *    `build-manifest.json` 也已空心化（`pages` 只剩一条空 `/_app`）。所以「按路由量」
 *    当前没有数据源，口径没得选。
 * 2. **抖动怎么判**：**不用判** —— 实测同环境三次构建（热 / 热 / 冷，含 `rm -rf .next`）
 *    逐字节一致（含文件名）。基线是**实测初值**，不是估的；它不抖，所以不需要抖动缓冲。
 * 3. **放哪个基准**：与 `scripts/.file-size-baseline.json` 那批棘轮同构 —— 独立一份
 *    `scripts/gates/.bundle-budget-baseline.json`，**只存 raw / gzip / 文件数三个结构量**
 *    （逐文件内容指纹不进基线：那会让基线体积随 chunk 数线性膨胀，而判定并不读它）。
 * 4. **新依赖怎么算**：预算是**棘轮**（只许降不许升）。加一个大依赖会当场红，这是想要的
 *    （正是防劣化）；例外流程是**在 PR 里贴 before/after 两档读数 + 说明为什么值这个体积**，
 *    然后 `--update --allow-increase` 抬高基线 —— 见 §13.5.4 的例外流程那一节。
 *    **签的是谁带进来这批字节的那个人**（ISSUE #2149）：口径原本是「评审确认后」，
 *    而「确认后」在实践里等于「等一个不知道这账是自己的路过」—— 六天内四笔账（#1988 /
 *    #2082 / #2132 / #2149）没有一笔是造成它的那条 PR 认的，全挂在主干上等下一次构建。
 *    带它合入的那条 PR 同批认，是因为**只有那里同时有**这三样：为什么加了客户端字节、
 *    before/after、以及「压回去」这条路还来不来得及。判据不因此多写一个启发式扫描器
 *    （§12.18 / 硬规则 24）—— 它只把「该谁」写在红话里。
 *
 * ── 与 `pnpm analyze` 的分工 ─────────────────────────────────────
 *
 * 那份走 Next 16 内置的 **Turbopack 分析器**（`next analyze`，#2538 起；曾用挂在
 * webpack 上的 `@next/bundle-analyzer`，已删）生成可视化报告给人看 ——「有人看才有用」。
 * 本判据是**机器判定档**，量的是默认构建链（Turbopack）的产物。两者如今**同链**，
 * 但分工不混：分析器回答「字节在哪儿、谁贡献的」，本判据回答「超没超、棘轮放不放」。
 *
 * 用法：
 *   node scripts/gates/check-bundle-budget.cjs            # 检查（棘轮：只许降不许升）
 *   node scripts/gates/check-bundle-budget.cjs --update   # 由造成这批字节的那条 PR 认账后重写基线
 *                                                   #   （须伴随下降，除非带 --allow-increase + 理由）
 *   node scripts/gates/check-bundle-budget.cjs --report   # 只出清单，不判失败（盘点用）
 *   node scripts/gates/check-bundle-budget.cjs --enforce-totals
 *                                                 #   无视开发期暂撤，按现行判据硬档跑一次
 *                                                 #   （出正式版恢复前的自查口）
 *   node scripts/gates/check-bundle-budget.cjs --summary
 *                                                 #   ISSUE #5391：把读数写进 CI 摘要（不判定、不改基线）
 *                                                 #   含「启动关键 chunk 分组」；有 $GITHUB_STEP_SUMMARY
 *                                                 #   就追加一段，没有只打日志（本地 / CNB）。挂每日档，
 *                                                 #   不进 PR 红灯（口径同 #4876 / #2634）
 */
const fs = require("node:fs");
const path = require("node:path");
const { writeSummary } = require("./bundle-summary.cjs");
const {
  ALLOW_INCREASE,
  BASELINE,
  CHUNKS_DIR,
  ENFORCE_TOTALS,
  MIN_CHUNKS,
  REPORT_ONLY,
  REV_SHAPE,
  ROOT,
  SUMMARY,
  TOTALS_ENFORCED,
  UPDATE,
  baselineRevState,
  commitsSinceBaseline,
  commitsSinceDateTouchingSource,
  delta,
  deltaLines,
  diagnose,
  headIsMergeCommit,
  headRev,
  kb,
  measure,
  readBaseline,
  trunkReachableRev,
  writeBaseline,
} = require("./bundle-budget-parts.cjs");

function main() {
  if (!fs.existsSync(CHUNKS_DIR)) {
    /* 产物不存在 ⇒ **跳过并不报错**（同 check-standalone-contents.cjs）。本判据守的是
     * 构建结果，不是构建本身；`.next` 都没构建过时给红会把「没构建」读成「体积超标」。 */
    console.log(
      "[bundle-budget] 跳过：.next/static/chunks 不存在（还没跑过 next build）—— " +
        "本判据守的是构建结果，不是构建本身。",
    );
    return 0;
  }

  const now = measure();
  if (now.files < MIN_CHUNKS) {
    console.error(
      `[bundle-budget] ✗ 测量面退化：.next/static/chunks 只有 ${now.files} 个 .js，` +
        `低于下限 ${MIN_CHUNKS} —— 我们量错目录了（或构建形态变了），给绿灯等于一条恒绿的判据。`,
    );
    return 1;
  }

  const base = readBaseline();
  const fmt = (m) => `文件数 ${m.files} · raw ${kb(m.raw)} · gzip ${kb(m.gzip)}`;
  const line = `[bundle-budget] 当前：${fmt(now)}`;

  /* --summary 是读数档：只写 CI 摘要 + 打日志，不判定、不改基线，恒退 0。
   * 产物不存在时上面已跳过（那种形态连总量都量不到，摘要也无意义）。 */
  if (SUMMARY) {
    writeSummary({
      deps: { measure, readBaseline, kb, delta, totalsEnforced: Boolean(TOTALS_ENFORCED) },
    });
    return 0;
  }

  if (REPORT_ONLY) {
    console.log(line);
    console.log(
      base
        ? `  基线：${fmt(base.metric)}（生成于 ${base.generatedAt}）`
        : "  基线：不存在（先跑 --update 落一份实测初值）",
    );
    const d = base ? diagnose(now, base) : null;
    if (d && (d.renamed.length || d.added.length || d.grown.length || d.gone.length)) {
      console.log("  与基线的差异（按内容指纹对齐，诊断用、不参与判定）：");
      if (d.renamed.length) {
        console.log(
          `    · 同内容换名 ${d.renamed.length} 个（不计变化）：${d.renamed
            .slice(0, 3)
            .map(([a, b]) => `${a} → ${b}`)
            .join("、")}${d.renamed.length > 3 ? " 等" : ""}`,
        );
      }
      for (const deltaLine of deltaLines(d, 3, "    ")) {
        console.log(deltaLine);
      }
      if (d.grown.length) {
        console.log(`    · 同名且变大 ${d.grown.length} 个`);
      }
    } else if (base && !d) {
      console.log("  （基线是旧格式、没有逐文件指纹：判定不受影响，只影响这段诊断）");
    }
    console.log("[bundle-budget] --report 模式：只出清单，不判失败 ✓");
    return 0;
  }

  if (UPDATE) {
    /* 修订号取不到时**不许写基线**（ISSUE #1988 的现场）。
     *
     * 失效形态是静默的：`headRev()` 在非 git 检出里返回 `null`，写出来的基线
     * 于是 `baselineRev: null` —— 判据不再报错，但那条归因**永久失效**，而它正是
     * 判红时唯一能把「涨的这点是不是那几次改动换来的」说清楚的东西（见
     * `commitsSinceBaseline` 的说明）。本仓 master 上就躺着一份这样的基线
     * （生成于 2026-10-15，修订号 `b6c3c353`，而那个提交在检出里根本不存在），
     * 此后每一跑 CI 都只报「基线修订号：取不到」—— 一条看起来在守、实际什么都没守的账。
     *
     * 所以把「写不下去」提前成一条当场能看见的拒绝：--update 只在真 git 检出里跑。 */
    if (headRev() === null) {
      console.error(
        "[bundle-budget] 拒绝写入基线：取不到当前修订号（不在 git 检出里 / git 不可用）。\n" +
          "  基线的 baselineRev 是判红时唯一能把上涨归因到「哪几次改动」的东西，" +
          "写成 null 等于把这笔账静默掏空。请在完整 git 检出里重跑 --update。",
      );
      return 1;
    }
    const before = base?.metric;
    const grew = before && now.gzip > before.gzip;
    const moreFiles = before && now.files > before.files;
    /* 拒涨：与 check-overlay-z.cjs 那批棘轮同口径 ——
     * 「--update 只许降」。例外流程必须显式带 --allow-increase，逼出一个
     * 「有人在 PR 里认过账」的动作，而不是让 --update 默默把预算抬高。
     * 触发面过去写的是「加依赖」（ISSUE #1781 那一版想到的只有它），而六天内实到的四笔
     * **没有一笔是新依赖**，全是「给客户端加一份运行时 schema」那类代码增量 ——
     * 那句话让所有人（包括造出这笔增量的人）都不觉得这条流程是自己的。 */
    if (before && (grew || moreFiles) && !ALLOW_INCREASE) {
      console.error(
        `[bundle-budget] 拒绝抬高基线：gzip ${kb(before.gzip)} → ${kb(now.gzip)}、` +
          `文件数 ${before.files} → ${now.files}（棘轮只许下降）。\n` +
          "  这批体积若是你想要的（新依赖，或给客户端加了一份运行时 schema），" +
          "请在**造成它的那条 PR** 里贴 before/after 两档读数 + 说明为什么值这个体积，" +
          "带 --allow-increase 重跑（规范 §13.5.4 的例外流程）。",
      );
      return 1;
    }
    /* 写盘前先校验形状：`--update` 落下去的必须是 40 位十六进制。只判「不是 null」不够 ——
     * 读那一侧要拿它 `git cat-file -e` 去认「基线之后源码动过几次」，写成短哈希 / ref
     * 这类形态在那边同样是查不到，只是把失效挪到了下一步。 */
    const anchor = trunkReachableRev();
    const rev = anchor ?? headRev();
    if (!REV_SHAPE.test(String(rev))) {
      console.error(
        "[bundle-budget] 拒绝写入基线：取不到可用的当前修订号（不在 git 检出里 / git 不可用）。\n" +
          "  基线的 baselineRev 是判红时唯一能把上涨归因到「哪几次改动」的东西，" +
          "写成 null（或别的形态）等于把这笔账静默掏空。请在完整 git 检出里重跑 --update。",
      );
      return 1;
    }
    writeBaseline(now, undefined, rev);
    /* 用的是哪一枚锚点必须打出来：两种锚点的**失效方向不同**（主干那枚一直数得出，
     * HEAD 那枚在 squash 合入后不可达、只能改走日期通道），不写出来就只能事后猜。 */
    console.log(
      `[bundle-budget] 基线锚点 baselineRev=${String(rev).slice(0, 8)} —— ${
        anchor
          ? "取的是主干可达的那一枚（merge-base HEAD origin/master），squash 合入后仍数得出「其后动过几次」"
          : "本检出问不到 origin/master，退回 HEAD —— 这一枚在 squash 合入后多半不可达，届时判红改走 generatedAt 那条第二归因（ISSUE #2082）"
      }`,
    );
    console.log(
      `[bundle-budget] 基线已更新（${path.relative(ROOT, BASELINE)}）：${
        before ? `gzip ${kb(before.gzip)} → ${kb(now.gzip)}、文件数 ${before.files} → ` : ""
      }${now.files}${ALLOW_INCREASE && before ? "（--allow-increase：已认过账）" : ""}`,
    );
    return 0;
  }

  if (!base) {
    console.error(
      "[bundle-budget] 基线文件缺失：先执行 node scripts/gates/check-bundle-budget.cjs --update",
    );
    return 1;
  }

  /* 判定只看**总量**（gzip / 文件数），逐文件那一档**不判**（见文件头「判定依据」）。 */
  const problems = [];
  if (now.gzip > base.metric.gzip) {
    problems.push(
      `gzip 总量上升：${kb(base.metric.gzip)} → ${kb(now.gzip)}（${delta(now.gzip - base.metric.gzip)}）`,
    );
  }
  /* raw 与 gzip 的关系：**gzip 才是「用户要下载多少」**，raw 是磁盘/内存形态。
   * 只判 gzip —— 实测存在「raw 涨、gzip 不涨」的形态（往末尾塞可压缩的重复内容），
   * 那一档不是用户可感知的劣化，判红只会制造误报。raw 仍然量、仍然打，作诊断信息。 */
  if (now.files > base.metric.files) {
    problems.push(
      `chunk 文件数上升：${base.metric.files} → ${now.files}（+${now.files - base.metric.files}）`,
    );
  }

  console.log(line);
  console.log(`  基线：${fmt(base.metric)}（生成于 ${base.generatedAt}）`);

  if (problems.length) {
    /* 撤档那一档的**判决行**走 stdout，读数与归因留在 stderr（诊断本色）。
     * 这条分界不是排版：退 0 的判据在很多消费者那里只转述 stdout
     * （`quality-gate.mjs` 的绿档、`tests/helpers/gate-repo.ts` 的夹具都是这个形状），
     * 「今天没判」这句话要是只落 stderr，就会被读成「它绿了，所以没什么可看的」——
     * 那是本次暂撤最坏的失效形态（硬规则 27：效应不许只转述自己的 stdout）。 */
    if (!ENFORCE_TOTALS) {
      console.log(
        "[bundle-budget] 两条总量判据处于**开发期暂撤**状态（业主口径 2026-10-29，ISSUE #2634）" +
          "—— 下面那些涨幅是读数，**这一格今天没判**。",
      );
    }
    console.error(
      ENFORCE_TOTALS
        ? `[bundle-budget] 违规（阻断）：\n  ${problems.join("\n  ")}`
        : `[bundle-budget] 读数（不参与判定）：\n  ${problems.join("\n  ")}`,
    );
    /* 归因先说：判红那一刻读者最该知道的是「这个读数取自哪一版源码」。
     * 缺了它，「涨了 493 字节」的第一反应必然落在「是不是抖动 / 是不是量错了」上，
     * 而不是「这是不是基线之后那几次改动换来的」—— 而后者才是下一步该回答的问题。
     * 修订号取不到 / 不可达时**说清是哪一档**：不拿猜测顶替，也不把两档混成一句
     * 「取不到」—— 两档的下一步不同（§12.13.3 留给下一个按行数记账的棘轮的第二条）。 */
    const state = baselineRevState(base.baselineRev);
    if (state.kind === "missing") {
      console.error(
        "  基线修订号：取不到（旧格式基线 / 不在 git 检出里）——\n" +
          "    无法判断这批读数与基线之间源码动过几次，先看下面逐文件诊断，或重跑一次 --update。",
      );
    } else if (state.kind === "stale") {
      /* 「记了、但那个提交在本检出里不存在」与「没记」是两档（ISSUE #1988）：
       * 后者的下一步是重记一次；前者是**基线过期**，重记之前必须先分清涨的这点体积
       * 该不该认 —— 这正是 §13.5.4 例外流程的第一步，反过来做就是把劣化记账放行。
       *
       * 话术在这里订正一处（ISSUE #2082）：旧那句把原因写成「基线过期 / 浅克隆」，而本仓
       * 的常态是前者 —— PR 走 squash 合并，那枚分支提交在合入后不再有 ref 指向，
       * `git gc` 之后在任何主干检出上都查不到。它与浅克隆无关，且**每一次判红都必然落到
       * 这一档**（master 上那份 `0a618c1c` 就是这么来的）。所以这里不再停在
       * 「无法判断」，改走 `generatedAt` 那条第二归因通道。 */
      const byDate = commitsSinceDateTouchingSource(base.generatedAt);
      const staleHead =
        `  基线修订号：${String(base.baselineRev).slice(0, 8)} 在本检出里不可达` +
        "（基线过期 —— 本仓常态是 squash 合入后那枚分支提交不再有 ref 指向，浅克隆是另一种）——\n";
      console.error(
        byDate
          ? `${
              staleHead
            }    改按基线日期 ${base.generatedAt} 归因：src/ 侧其后有 ${byDate.count} 次主干提交${
              byDate.recent.length
                ? `（${byDate.recent.map((r) => `${r.rev} ${r.title}`).join("；")}）`
                : ""
            }。\n${
              byDate.count > 0
                ? "    ⇒ 这批读数取自基线之后的源码，涨幅可能正是那几次改动换来的。" +
                  "**别直接 --update 重记**：先按下面逐文件诊断分清「涨了」与「换了名」，" +
                  "确认这点体积该不该认账；确认之后再带 --allow-increase 重记基线（§13.5.4 例外流程）。"
                : "    ⇒ src/ 侧其后一次提交都没有，那么这笔上涨**不是**基线之后的源码换来的。" +
                  "**别直接 --update 重记**：先看下面逐文件诊断（§13.5.4 例外流程）。"
            }`
          : `${
              staleHead
            }    基线日期那条也量不到（没有 generatedAt / 日期形状不合法 / git 不可用），` +
              `所以这批读数与基线之间源码动过几次**判断不了**。` +
              `**别直接 --update 重记**：先按下面逐文件诊断分清「涨了」与「换了名」（§13.5.4 例外流程）。`,
      );
    } else {
      const since = commitsSinceBaseline(state.rev);
      if (since === null) {
        console.error(
          "  基线修订号：取不到 ——\n" +
            "    无法判断这批读数与基线之间源码动过几次，先看下面逐文件诊断，或重跑一次 --update。",
        );
      } else if (since > 0) {
        console.error(
          `  基线修订号：${String(base.baselineRev).slice(0, 8)}（其后本检出上有 ${since} 次提交）——\n` +
            "    这批读数取自**基线之后的源码**，涨幅可能正是那几次改动换来的：" +
            "先分清「它是不是想要的」再决定压回去还是认账（§13.5.4 例外流程）。",
        );
      } else if (headIsMergeCommit() === true) {
        /* 合并提交：`baselineRev` 恰是 HEAD 这件事在合并里**没有解释力**（见
         * `headIsMergeCommit` 的说明）。别把两档混成「取自未提交的改动」那一句。
         * 措辞**不重复**「就是本检出的 HEAD」这半句：文件头已经写明归因是「相对 HEAD」
         * 量的，这里要说的是它为什么推不出结论，而不是再念一遍前提。 */
        console.error(
          `  基线修订号：${String(base.baselineRev).slice(0, 8)}（就是本检出的 HEAD，而 HEAD 是合并提交）——\n` +
            "    记的是**合并前某一侧**的读数，而产物是合并后源码的输出，两者本就不可比。" +
            "别拿这一档判「谁涨了」：先在合并后的完整产物链上重跑一次 --update，" +
            "读数与归因同时才可信（§13.5.4 例外流程）。",
        );
      } else if (headIsMergeCommit() === null) {
        console.error(
          "  基线修订号：取不到 ——\n" +
            "    判断不出本检出的 HEAD 是不是合并提交，先看下面逐文件诊断，或重跑一次 --update。",
        );
      } else {
        console.error(
          `  基线修订号：${String(base.baselineRev).slice(0, 8)}（就是本检出的 HEAD）——\n` +
            "    基线取自同一版源码，那么这次上涨来自**未提交的改动**。",
        );
      }
    }
    const d = diagnose(now, base);
    if (d) {
      /* 诊断是**给人看的**、不参与判定：比的是内容指纹，名字换了不算变化。 */
      const lines = [];
      lines.push(...deltaLines(d, 5));
      if (d.renamed.length) {
        lines.push(
          `  同内容换名 ${d.renamed.length} 个（不计变化）：${d.renamed
            .slice(0, 3)
            .map(([a, b]) => `${a} → ${b}`)
            .join("、")}${d.renamed.length > 3 ? " 等" : ""}`,
        );
      }
      if (d.grown.length) {
        lines.push(`  同名且变大 ${d.grown.length} 个，增幅最大的 5 个：`);
        for (const [name, before, after] of [...d.grown]
          .sort((left, right) => right[2] - right[1] - (left[2] - left[1]))
          .slice(0, 5)) {
          lines.push(`    · ${name}（gzip ${kb(before)} → ${kb(after)}）`);
        }
      }
      if (lines.length) {
        console.error(lines.join("\n"));
      }
    } else {
      console.error(
        "  （基线里没有逐文件指纹 —— 它是本轮之前生成的旧格式；判定不受影响，只影响这段诊断。\n" +
          "   需要它就在确认过账之后跑一次 --update。）",
      );
    }
    console.error(
      "  规范见 docs/standards/13-提交与-code-review.md §13.5.4；\n" +
        "  这是预算、不是禁令：**谁把这批客户端字节带进来的谁签** —— 在造成它的那条 PR 里贴" +
        " before/after 两档读数 + 一句为什么值这个体积，同批带 --allow-increase 重跑 --update；" +
        "否则先把它压回去。\n" +
        "  ⚠️ 认账之前先分清这笔**是不是你的**（上面那句「其后 N 次提交」就是来自证的）：" +
        "那些提交都已进主干、且没有一笔在你这条线上 ⇒ 这不是你的账，立案，别替别人签" +
        "（§13.5.4「不是你的账」那一档）。\n" +
        "  要一份平台的独立读数（不改本地账）用单跑口 `api_trigger_build`，见 §13.5.23；" +
        "认账那一次 --update 读的是本地产物。",
    );
    if (!ENFORCE_TOTALS) {
      /* 收尾这几句是本单的**判点**：撤档不许被读成通过（§13.5.25 那条「降档永远要被念出来」），
       * 也不许被读成「以后也不用管了」——恢复条件与「基线没动」这两件必须在同一次输出里。
       * 走 stdout 的理由见上面那段（退 0 的档，只转述 stdout 的消费者也得看见）。 */
      console.log(
        "[bundle-budget] 这不是「已在预算内」（那句 ✓ 今天不会出现是有意的）。\n" +
          "  恢复：出正式版前把 scripts/gates/check-bundle-budget.cjs 的 `TOTALS_ENFORCED` 改回 true；\n" +
          "  恢复前想先看一眼会红在哪几笔：`node scripts/gates/check-bundle-budget.cjs --enforce-totals`。\n" +
          "  基线那一份账一条没动 —— 恢复那一天，开发期累计的涨幅会一次性摆在同一个对照物前面，\n" +
          "  不会被「边涨边重记基线」抹平。",
      );
      return 0;
    }
    return 1;
  }

  console.log("[bundle-budget] ✓ 在预算内（棘轮只许下降，未收紧只提示）");
  return 0;
}

/* 既可被 `node scripts/gates/check-bundle-budget.cjs` 直接跑，也可被 bundle-summary.cjs
 * import 工具函数（量具只有一份，摘要与判定共用同一把尺 —— §12.12 不造孪生）。 */
if (require.main === module) {
  process.exit(main());
}

module.exports = { measure, readBaseline, kb, delta, BASELINE, CHUNKS_DIR };
