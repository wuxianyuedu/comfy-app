#!/usr/bin/env node
/* sequential-await: 脚本按步串行（命令行/进程编排），并行会打乱启动与回收顺序 */
/**
 * run-affected-tests.mjs — 把「固定清单 + 受影响用例」真正起起来的那一步
 *
 * 干什么：调 `scripts/affected-tests/affected-tests.mjs` 拿清单，然后**用 Node 直接 spawn vitest 的
 * ESM 入口**跑完它们，保住钩子原有的两个约定：一次提交只起一次 vite、
 * 钩子档单独用 `--maxWorkers=4`。
 *
 * 为什么要单独有这一层（不是随手加的包装）：清单是**位置参数**拼进命令行的，而
 * `pnpm exec <bin>` 在 Windows 上经 `.cmd` shim —— 那条链的命令行上限是 cmd.exe 的
 * **8191 字符**。实测一次改了 22 个文件的提交，清单是 10840 个字符：vitest 根本没起，
 * stdout 只有一行 GBK 乱码（「文件名或扩展名太长」），钩子的表现是「组 C 失败」
 * 而看不见任何用例名。
 * 这不是「某个用例红」，而是**门禁自己静默失效**的那一类：判据在场、跑的是 0 个用例、
 * 退出码非零但原因读不出 —— 换任何一个改动面更大的提交都会再撞一次。
 *
 * 现在的链路：`node` → `spawnSync` 起 `process.execPath` 与 vitest 入口，不经 cmd.exe，
 * 上限回到 Win32 `CreateProcess` 的 32767。同时按 `SAFE_ARGV_BUDGET` 预算**分块**：
 * 宁可多起一次 vite，也不许把用例丢掉 —— 「绿但没跑」比慢严重得多（口径同规范
 * §11.13「skip 不作为信号被任何门禁计数」那一族的反面）。
 *
 * ⚠️ **但「改动面」本身不进 argv**（ISSUE #2240）：上面那条分块讲的是
 * **vitest 那一跳**的命令行，而**改动面**那一跳早先是逐个把路径铺进 argv
 * ⇒ 改动面大到几千条时（实测 2672 条 / 172796 字符）那个子进程**根本起不来**
 * （`ENAMETOOLONG`、`status=null`）⇒ 平台「受影响用例」那一格红在
 * 「清单解析失败（退出码 信号）」，后面 22 个 stage 全 `skipped`。
 * 现在改动面走 **stdin**（`--changed-stdin`）：判决链一个字没动，换的只是载体 ——
 * 那一跳住在 `scripts/affected-tests/affected-launch-changed-list.mjs`（理由写在那份文件头）。
 *
 * 刻意**不做**的事：
 *   · 不在这里算清单 —— 收窄规则的唯一出处仍是 `affected-tests.mjs`，本文件只管启动；
 *   · 不兜「空清单」：空集会让 `vitest run` 不带位置参数跑成**全量**，那是更坏的失效，
 *     所以宁可阻断（与收口前钩子里那句 `if [ -z "$files" ]` 同一口径，只是现在有了名字）。
 *
 * ── 第二条档位：`--full`（显式全量，ISSUE #1393 签字要求的那个前置）──────────
 *
 * 上面那条「不兜空清单」讲的是**意外**的全量；而 `--full` 是**按名字**要的全量：
 * 跳过暂存区解析、不拼位置参数，由 vitest 自己收集全部用例。
 *
 * 为什么必须有这一档（不是「装个开关」）：`affected-tests.mjs` 命中公共地基
 * （`vitest.config.ts` / `tests/setup.ts` / lockfile / `tsconfig.json` / `.githooks/**`）时
 * **放弃收窄**、只跑固定清单，而这条兜底此前**没有具名出口** —— 规范 §13.5.8 把
 * 「先造一条显式的全量通道」写成了重开兜底的前置条件，缺的就是本档。有了它：
 *   · wide 话术与钩子日志能指向一条**跑得响**的命令（不再让人自己猜「全量怎么跑」）；
 *   · 它与「空参数 = 谁都没筛过」在退出码与日志上都可分辨 —— 后者仍然阻断。
 *
 * ⚠️ `--full` **不接进钩子**（钩子里只有增量档）：它是人按需要的那一档，
 * 埋进每次提交就是把钩子变成半小时的仪式。它复用同一条判决链（超时形态照样
 * 等负载回落 + `--no-file-parallelism` 隔离复跑），所以「机器太满」不会在这里变成结论。
 *
 * ── 负载自适应：超时形态的失败要**自动隔离复跑**，不再把提交拦在这里 ────────
 *
 * 现场（实测，8 核容器）：同一份代码、同一个提交，空闲时这批 67 个用例 21s 全绿；
 * 把机器压到 load≈77 时 `tests/ratchet-update-guards.test.ts` 报
 * `Test timed out in 120000ms`（`--no-file-parallelism` 隔离复跑立刻全绿）——
 * 门禁把一次**调度抖动**读成了结论，而提交被拦下了。
 *
 * 这件事在规范里**早有口径**（§13.6.4 / `base-check` 的第五态 `load-flake`），
 * 缺的是执行者：那一节写的下一动作是「隔离复跑定性」，而那一步此前**只有人能跑**
 * —— 被拦下的人得先想到 `base-check`、再手敲 `--no-file-parallelism`，才知道
 * 那是不是假红。钩子这一侧没有任何负载自适应：超时就是终局。
 *
 * 所以这里给它补上执行者，且**只补「重新测一次」这一半**（判决口径一个字不改）：
 *
 *   · 触发面窄：本块失败、**且输出带超时指纹**（`TIMEOUT_SIGNATURES`，与
 *     `base-check.mjs` 逐条同源）时才复跑。真断言红（`AssertionError`）不带指纹，
 *     一次都不复跑 —— 那正是这一档要挡的东西。
 *   · 复跑**只能更隔离，不能更松**：`--no-file-parallelism`（单进程串行）+ 同一份
 *     清单。**不抬任何预算**（§11.13 那句「看到 60s 都超时不要改成 120s」是本条的
 *     主要敌人）：抬预算会把「真挂死」的检出时间一起放大，而串行是**降负载**。
 *   · 复跑的结果**就是本块的结果** —— 判别式因此与 §13.6.4 第 2、3 步逐字对应，
 *     只是执行者从人换成了这一层。
 *
 * ── 「拿不到测量」不等于「测量结果是红的」（ISSUE #1747）──────────────────
 *
 * 上一版在这里犯过一个错，值得写在最显眼的地方：**它拿机器负载当间接判据**。
 *
 * 现场（本轮实测复现，8 核容器，机器压到 load≈300）：`rc=1`、墙钟 **1867197ms
 * （约 31 分钟）**，红的全是同一份文件 `tests/ratchet-update-guards.test.ts`
 * （`Test timed out in 30000ms` / `120000ms`），中间刷了 66 行
 * 「每核负载 37.5（阈值 1.5）—— 等它回落再复跑」，最后以「这次的红**归不到代码上**，
 * 但它也不是绿」结尾 —— **然后照样阻断**。
 *
 * 三处都是病：
 *   ① `os.loadavg()` 是**全局**读数，它分不清「机器被别人占着」与「钩子自己就是
 *      负载来源」。钩子自己就吃掉约 1.0–1.2/核，阈值 1.5 只留了一点点余量 ——
 *      共享机上必然落不下来，于是每次超时都白等一轮 5 分钟；
 *   ② 等不到就把「**拿不到测量**」读成「测量结果不好」⇒ 阻断。这就是
 *      「因为负载导致红」本身：提交的人没有任何代码可修；
 *   ③ 等待预算**逐块**计（`RETRY_BUDGET_MS` × 块数），块一多就是 31 分钟。
 *
 * 现在的判据换成**用第二遍测量的形态说话**，不再看 loadavg：
 *
 * | 情形                                             | 动作                                        |
 * | ------------------------------------------------ | ------------------------------------------- |
 * | 第一遍绿                                         | 通过（不等、不复跑）                        |
 * | 红、**不带**超时指纹（真断言红）                 | 一次都不复跑，直接阻断（这一档最该守住）    |
 * | 红、带超时指纹 ⇒ 隔离复跑                        | 绿 ⇒ 通过（负载假红）                       |
 * | 隔离复跑仍红、且**仍带**超时/worker 起不来指纹   | **测量不可信 ⇒ 记「未校验」、不阻断**       |
 * | 隔离复跑仍红、指纹已消失（真断言 / 真挂死）      | 阻断（真红）                                |
 *
 * 三条为什么这样定：
 *   · **指纹只看第二遍**：第一遍带指纹只说明「值得再测」；第二遍**也**带指纹才说明
 *     「这台机器此刻给不出可信的读数」。真挂死当然也长成超时 —— 那正是「未校验」
 *     要如实说的话：它**不是绿**，只是也没有证据判它红。所以这一档会逐条点名
 *     「哪几份文件这次没被校验过」并把复验命令写出来，**不伪造绿**。
 *   · **不再依赖 loadavg**：判据建立在「两次测量各自的形态」上，那是**这条链自己
 *     拿得到**的证据；`loadavg` 拿不到（Windows 恒 0、容器里是宿主读数）。
 *   · **等待降级成优化**：`waitForLoadToSettle` 仍然在（让机器喘口气能提高第二遍
 *     出可信读数的概率），但它的结论**不再决定退出码**；预算也收成**全局一份**。
 *   · **每一遍的结论与等待都要落账**（`rerunReport`）：收尾打「第 1 遍直接绿几块 /
 *     带指纹复跑几块 / 等待累计与整次提交那份预算 / 第 2 遍里放行、未校验、真红各几块」，
 *     而且**两条路径都打** —— 真红那次提前 `return` 也要有账，被拦下的人最需要知道的
 *     正是「这次等了多久、哪几块没被校验」。等待的秒数以前**只算不印**（`waitedMs`
 *     一直在返回里），算了不说，在读数上等价于没算。
 *
 * ⚠️ 这一档**不是放行**：真断言红一次都不复跑、照旧阻断；只有「隔离复跑之后仍然
 * 拿不到可信读数」才放行，且必须把「哪几份没校验」印在脸上。
 */

import { planSeparatedLaunches, resolveAffectedSegment } from "./affected-launch-segments.mjs";
import {
  mergeTimingLedger,
  orderByKnownDuration,
  readTimingLedger,
} from "./affected-launch-duration-order.mjs";
import { applySuspension } from "./suspended-gate-tests.mjs";
import { FIXED_STRUCTURAL_TESTS } from "./fixed-structural-tests.mjs";
/* 「受影响用例」门在 CI 里的良性 stderr 噪音屏蔽（按行判定，见文件头）：本文件只负责
 * 在起 vitest 前解析开关、在两遍 spawn 都把 `isNoiseLine` 透传下去。 */
import { isNoiseLine, resolveNoiseFilter } from "./affected-launch-noise-reporter.mjs";
/* 「改动面 ⇒ 清单」那一跳住在自己那份文件里 —— 与话术层、复跑面同一刀，理由写在那份文件头：
 * 机制层再塞第五件事就会长到读不动，而读不动的那一层失效形态是「判据恒绿」。
 * 判决链仍只有 `scripts/affected-tests/affected-tests.mjs` 那一份（ISSUE #2240：换的只是**载体**，
 * 不是筛法 —— 改动面走 stdin，不再逐个铺进 argv）。 */
import { collectList } from "./affected-launch-changed-list.mjs";
import { applyLaunchCarrier } from "./affected-launch-carrier-flags.mjs";
/* 组 C 分文件读数的**落盘布局**由账本那一侧拥有（读的一侧是格式的权威），而写这套布局的
 * 三件事现在住在 `affected-launch-junit-io.mjs`：import 而不是各抄一份文件名 —— 抄两份的
 * 漂移形态是静默的，改名那侧照常跑、这侧读不到，而「读不到」在这一格长得和「这次没有
 * 读数」一模一样。**转出**是为了既有 import 面不变（用例从本文件取那两个出口）。 */
import { junitReportArgs, writeFilesManifest } from "./affected-launch-junit-io.mjs";
import { collectFileTimings } from "../gates/precommit-timing.mjs";

export { junitReportArgs, writeFilesManifest };
/* 逐份用时的**取数**也归账本那一侧（`collectFileTimings` 是布局的唯一读者，
 * `parseJunitXml` 是解析的唯一出处）—— **转出**而不是在本层再 import 一次：那一对
 * 是**共同模块**，两处各 import 一份的代价是「这一层带着它进 graph」，而下面
 * `junitReadings` 的注里那句「读者只有一个」就不再成立。 */
export { collectFileTimings };

/* 复跑面（第 2 遍该跑哪几份）住在自己那份文件里 —— 与话术层同一刀，理由写在那份文件头：
 * 机制层再塞第五件事就会长到读不动，而读不动的那一层失效形态是「判据恒绿」。
 * 判决粒度（第 2 遍那份红按文件分开）住在隔壁那份里（`affected-launch-retry-verdict.mjs`）——
 * 取数按文件而判决按块，粗的那一份会把细的那一份的真红一起吞掉（ISSUE #2225）。 */
/* 「逐份单跑取台账读数」那一档（ISSUE #3030）—— 只产读数、不参与判决，所以出列到
 * 自己那份文件里（本层贴住 900 行硬闸，三条边界见那份文件头）。 */
import {
  ORPHAN_ISOLATED_FLAG_NOTE,
  dryRunReading,
  planOrderedChunks,
  recordBatchTiming,
  runIsolatedTiming,
} from "./affected-launch-isolated-timing.mjs";
/* 显式全量档（`--full`）那一整格 —— 与增量档几乎不共用任何东西，所以是**一条整档**
 * 而不是一段（判据一个字没搬：退出码仍由 `runChunk` 给）。 */
import { runFullSuite } from "./affected-launch-full-run.mjs";
/* 「第 2 遍认不出自己 ⇒ 有界逐文件补跑」那一段（含 `PER_FILE_RERUN_MAX` 上限）住在
 * 自己那份文件里 —— 本层贴住 900 行硬闸时按职责切出去的那一刀（ISSUE #3254）。 */
import { RETRY_BUDGET_MS } from "./affected-launch-load-retry.mjs";
/* 墙钟判点（还开不开下一遍）住在自己那份文件里：等待有预算而**跑**没有上界，负载膨胀时
 * 重试本身就成了消耗，直到那一格被平台掐掉、连「未判定」都说不出（ISSUE #2364）。 */
import { resolveWallClockMs, wallClockBudget } from "./affected-launch-wallclock.mjs";
/* 收尾那两份账与「毫秒→秒」的格式住在**话术层**：本文件是机制层（清单 / 分块 / 起进程 /
 * 判超时指纹 / 定不退不退），那三段只把已经定完的结论排成给人读的账。拆开的理由不是「长」
 * 而是 §12.6 R5 那句 —— 读不动的那一层的失效形态是「判据恒绿」，不是报错。 */
import { rerunReport, unverifiedReport } from "./affected-launch-rerun-report.mjs";
/* 日志预算那一格（reporter 选哪个）住在自己那份文件里 —— 与话术层、复跑面同一刀，
 * 理由写在那份文件头：机制层再塞第六件事就越过 900 行硬闸，而越闸的形态不是报错，
 * 是「那一层读不动了」（§12.6 R5）。判据一个字没改，换的只是它住哪儿。 */
import { announceQuiet } from "./affected-launch-log-budget.mjs";
/* quiet 档的**另一半**：那档只打点，「跑了哪些用例」得单独念一遍（同一刀拆法）。 */
import { fileListReport } from "./affected-launch-file-list.mjs";
/* 清单的**另一半**：每份用例自己花了多久（#2683 第二笔）。用时一直在 junit 里，
 * 而读它的那条链只有钩子的收尾账 —— 平台那一格没出口，于是「跑了哪些」与「那份多贵」
 * 分住在两个读者面。这里补的是一个**读数**，不碰任何判据。 */
import { fileTimingReport } from "./affected-launch-file-timing-report.mjs";
/* 「改动面归因 ⇒ 拆小建议」那一格（归因 + 排成给人读的话，纯提示、不参与任何判决）
 * 整格住进自己那份文件里：本层已经贴住 900 行硬闸，而越闸的形态不是报错，是
 * 「那一层读不动了」（§12.6 R5 / §12.13）。 */
import {
  SCOPE_ADVICE_MIN,
  collectAttribute,
  scopeAdvice,
} from "./affected-launch-scope-advice.mjs";
/* 「怎么起一次 vitest」那一层（并发怎么定、清单怎么切、入口在哪）住进自己那份文件：
 * 本层留下的是**判决链**，起进程那一层出列 —— 撞上 900 行硬闸时那条切线就是它
 * （§12.6 姊妹档 check-infra-file-size.cjs）。转出是为了既有 import 面不变。 */
import {
  planLaunches,
  resolveLaunchWorkers,
  resolveMaxWorkers,
  resolveVitestEntry,
  spawnVitest,
} from "./affected-launch-spawn.mjs";

export { planLaunches, resolveMaxWorkers, resolveVitestEntry };
/* 并发只有一个出处（ISSUE #2324）：兜底档由这里取，`resolveMaxWorkers` 自己不读核数。 */
import { resolveCiWorkers } from "../ci/ci-load.mjs";
import { existsSync } from "node:fs";
import path from "node:path";

/* 命令行长预算的唯一出处搬到 `affected-argv-budget.mjs`（spawn 也要用它，留在本文件会成环）。
 * 这里**原样转出**：既有调用方与用例的导入路径不变。 */
import { SAFE_ARGV_BUDGET } from "./affected-argv-budget.mjs";
import { runChunk } from "./run-affected-tests-parts.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

export { runChunk };
export { SAFE_ARGV_BUDGET };

async function main(/** @type {string[]} */ argv) {
  /* 旗标面与载体判决住 `affected-launch-carrier-flags.mjs`（ISSUE #2869）。 */
  const carrierCode = applyLaunchCarrier(argv);
  if (carrierCode !== null) {
    return carrierCode;
  }
  const dryRun = argv.includes("--dry-run");
  /* 把本跑的逐份用时并进入库台账（人为跑；CI 不自动写 —— 平台工作区的改动进不了库）。 */
  const updateTiming = argv.includes("--update-timing");
  /* `--isolated` 只与 `--update-timing` 连用（ISSUE #3030）：junit 的 `time` 是批跑墙钟，
   * 量纲弱于逐份单跑的读数，而「记哪一档」这件事必须跟读数一起说清。分开用没有出口。 */
  const isolatedTiming = argv.includes("--isolated");
  if (isolatedTiming && !updateTiming) {
    process.stderr.write(ORPHAN_ISOLATED_FLAG_NOTE);
  }
  /* ── 显式全量档（`--full`）───────────────────────────────────────────────
   * 这一档**不是**增量解析的兜底，是它的**反面**（判据与话术都住
   * `affected-launch-full-run.mjs`，理由见那份文件头）。返回 `null` = 本跑不是 --full。 */
  if (argv.includes("--full")) {
    return await runFullSuite({
      dryRun,
      deps: {
        applySuspension,
        resolveVitestEntry,
        resolveMaxWorkers,
        resolveCiWorkers,
        announceQuiet,
        reportFileTiming: () => {},
        runChunk,
      },
    });
  }
  const seg = resolveAffectedSegment(process.env["COMFY_AFFECTED_SEGMENT"]);
  if (seg.note) {
    process.stderr.write(`[affected-launch] ${seg.note}\n`);
  }
  if (seg.mode === "invalid") {
    process.stderr.write(
      "[affected-launch] 段开关的值没看懂 ⇒ 退 2，不猜（吞掉未知值 = 开关失效也没有读数）\n",
    );
    return 2;
  }
  /* 本进程实际要跑的那一段清单（ISSUE #2845）：
   *   · fixed —— **纯固定清单**，不经改动面：拿不到 PR 三点 diff 也照跑（固定清单是
   *     静态契约，跟「这次改了什么」无关，这正是它能独立成一格的前提）。
   *   · affected —— collectList() 的面里**剔除固定清单**后的增量面；映射后为空是合法
   *     形态（纯文档 PR），本格无对象可判，响亮地说一句后按绿收（固定那格独立在跑）。
   *   · both —— 逐字旧行为。 */
  let segFiles;
  if (seg.mode === "fixed") {
    const kept = applySuspension(
      FIXED_STRUCTURAL_TESTS.filter((f) => existsSync(f)),
      "fixed",
    );
    segFiles = kept.files;
    process.stderr.write(kept.reading);
  } else {
    const files = collectList();
    if (files.length === 0) {
      process.stderr.write(
        "[affected-launch] affected 解析没给出清单 —— 宁可阻断，" +
          "也不让 vitest 不带位置参数跑成全量\n" +
          "  （要按名字跑全量是另一档：`node scripts/affected-tests/run-affected-tests.mjs --full`）\n",
      );
      return 1;
    }
    segFiles =
      seg.mode === "affected" ? files.filter((f) => !FIXED_STRUCTURAL_TESTS.includes(f)) : files;
  }
  if (segFiles.length === 0) {
    if (seg.mode === "affected") {
      process.stderr.write(
        "[affected-launch] 受影响面映射到 0 份用例（改动都没落在任何用例的引用闭包里）" +
          "⇒ 本格无对象可判，按绿收；固定结构用例那格独立在跑，别把两格读成一格。\n",
      );
      return 0;
    }
    process.stderr.write(
      "[affected-launch] 本段清单为空 —— 阻断（空清单若放行，vitest 会不带位置参数跑成全量）\n",
    );
    return 1;
  }
  /* 重块排前 + 分开分块（固定清单先跑、受影响用例后跑，噪音收进前者的日志里；
   * 段开关下这里天然只产出该段的块）。规划那一跳住 `planOrderedChunks()` —— 它是
   * **纯规划**，与这一层的执行编排变化方向不同（本层贴住 900 行硬闸）。 */
  const planned = planOrderedChunks(segFiles, {
    order: orderByKnownDuration,
    readLedger: readTimingLedger,
    plan: planSeparatedLaunches,
    cwd: process.cwd(),
  });
  if (!planned.ok) {
    process.stderr.write(`[affected-launch] ${planned.message}\n`);
    return 1;
  }
  segFiles = planned.files;
  const chunks = planned.chunks;
  /* 同上：读数档不碰 `node_modules` —— 它要的三件事（份数 / 启动次数 / 最长一块）
   * 全是 `collectList()` 与 `planSeparatedLaunches()` 的纯计算结果。 */
  if (dryRun) {
    writeStdout(dryRunReading(segFiles, chunks));
    return 0;
  }
  const entry = resolveVitestEntry();
  /* `--update-timing --isolated`：台账要的是「这一份自己多久」，而 junit 只有批跑墙钟。
   * 编排（起进程 / 打读数 / 落盘话术）住 `affected-launch-isolated-timing.mjs` —— 那一档
   * 只产读数、不参与判决，与这一层的判决链变化方向不同（本层贴住 900 行硬闸）。 */
  if (isolatedTiming) {
    return runIsolatedTiming({
      files: segFiles,
      entry,
      spawn: spawnVitest,
      merge: mergeTimingLedger,
      cwd: process.cwd(),
      write: (text) => process.stderr.write(text),
    });
  }
  const { workers, note } = resolveLaunchWorkers(
    process.env["COMFY_PRECOMMIT_MAX_WORKERS"],
    process.env,
  );
  if (note) {
    process.stderr.write(`[affected-launch] ${note}\n`);
  }
  const quiet = announceQuiet(process.env["COMFY_AFFECTED_QUIET"], (t) => process.stderr.write(t));
  /* CI 里的良性 stderr 噪音屏蔽（`COMFY_AFFECTED_NOISE_FILTER=1`）：解析开关，把
   * `isNoiseLine` 透传给每一遍 spawn。本地不设该变量 ⇒ `enabled` 为 false，不过滤
   * （开发者排错仍要看这些日志）。判据见 `affected-launch-noise-reporter.mjs`。 */
  const noise = resolveNoiseFilter(process.env["COMFY_AFFECTED_NOISE_FILTER"]);
  if (noise.note) {
    process.stderr.write(`[affected-launch] ${noise.note}\n`);
  }
  /* 分文件耗时的落点：钩子 `export` 出来的 `$LOGD`，或平台入口 `ci-affected-tests.mjs`
   * 自己造的一份（同一份布局，随本次跑清理 —— 那一格此前拿不到 junit，复跑面每次都
   * 退回整块，ISSUE #2074）。没有它（人自己跑这一档 / 不在执行者里）就一个字都不加 ——
   * 这一档是**读数**，不是这条命令的必经部分；落不进账本目录时宁可不记，也不要往检出里写文件。
   *
   * ⚠️ 路径要**当场 resolve 并说出口**：钩子由 sh 起，`$LOGD` 在 MSYS 下可能是
   * `/tmp/…` 这种「shell 与 Windows Node 各解各的」写法。两个 Node 进程（这里与
   * 读账的 `precommit-timing.mjs`）解出的结果一致 ⇒ 读数仍对得上，但 shell 那句
   * `rm -rf "$LOGD"` 清的是它自己那一份 ⇒ 这里印出真实落点，读数在不在一眼可见，
   * 而不是「读不到 ⇒ 静默没有这一格」。`existsSync` 为假时直接不加参数（退化成
   * 今天的形状），不会写出半个读数冒充整体。 */
  const rawLogd = process.env["LOGD"] ?? "";
  const junitDir = rawLogd && existsSync(rawLogd) ? path.resolve(rawLogd) : "";
  if (junitDir) {
    writeFilesManifest(junitDir, segFiles);
    process.stderr.write(
      `[affected-launch] 分文件耗时读数落在 ${junitDir}（组 C 账本，随本次跑清理）\n`,
    );
  }
  /* 「跑了哪些用例」在 quiet 档由这里补（`--reporter=dot` 只打点，实测一跑上百份时
   * 平台日志里一个文件名都没有，只剩 `Tests N passed`；而那份清单里排在最前面的是
   * **103 份固定清单**，它们才是这次守的到底是什么）。打的是**送进 vitest 的清单**，
   * 不为它多起一次 vitest、也不改任何判据。 */
  process.stderr.write(fileListReport(segFiles, { quiet }));
  /* 改动面归因只在**面大到值得说**时才去算：它是给「拆小」用的（见 `scopeAdvice`），
   * 而面小的时候那句话没有任何信息 —— 白算一次还会让每次提交多付约 220ms。
   * 判断用**已经拿到**的清单份数（`files.length - 固定清单份数`），不额外读一次 git。 */
  const affectedCount = segFiles.filter((f) => !FIXED_STRUCTURAL_TESTS.includes(f)).length;
  const wantAdvice = affectedCount >= SCOPE_ADVICE_MIN;
  /* 建议在**起 vitest 之前**打：它讲的是「这次的代价」，而一条真断言红会把收尾段
   * 整个截断（实测踩到过）—— 真红的时候恰恰更需要看到这个数。 */
  if (wantAdvice) {
    process.stderr.write(
      scopeAdvice({
        total: segFiles.length,
        fixed: segFiles.length - affectedCount,
        affected: affectedCount,
        top: collectAttribute(),
      }),
    );
  }
  /* 等待预算**全局一份**（不是每块一份）：逐块计时块数一多就成了 5 分钟 × N
   * （实测 8 块 ⇒ 约 31 分钟，ISSUE #1747 的现场）。用一个可在多块之间共享的
   * `deadline` 表示 —— 第一块等掉的时间，后面的块不会重新拿到一份。 */
  const waitBudget = { deadline: Date.now() + RETRY_BUDGET_MS };
  /* 跑那一侧的界（`stageBudget`）：整次一份、跨块共享，也是第一遍那条 `timeout` 的唯一来源。 */
  const wallClock = resolveWallClockMs(process.env["COMFY_AFFECTED_WALL_CLOCK_MS"]);
  if (wallClock.note) {
    process.stderr.write(`[affected-launch] ${wallClock.note}\n`);
  }
  const stageBudget = wallClockBudget({ budgetMs: wallClock.budgetMs });
  /** 这一档「没拿到可信读数」的文件（未校验 ≠ 绿，结束时要点名）。 */
  const unverified = /** @type {string[]} */ ([]);
  /** 每一块一条判决记录，收尾那份账（`rerunReport`）读它。 */
  const attempts = /** @type {{outcome: string, waitedMs?: number, settled?: boolean}[]} */ ([]);
  /**
   * 从这一跑写出的 junit 里读回**逐份用时**（`fileTimingReport` 的唯一取数入口）。
   *
   * 取数走**账本那一侧的读者**（`collectFileTimings`，布局归 `precommit-timing.mjs`
   * 所有，本文件只把它的出口转出来），不自己扫目录 —— 抄一份文件名正则的漂移形态是静默的：
   * 改名那一侧照常跑、这一侧从此读不到，而「读不到」在这一格长得和「这一跑没有读数」
   * 一模一样。
   *
   * 没有落点 / 目录里一份都没写出 ⇒ 回**空数组**，那一档在报告里是「读不到」，
   * 不是「每份 0ms」（后者会让「这次没有读数」长得像「每份都秒过」）。
   *
   * @returns {{name: string, ms: number}[]}
   */
  const junitReadings = () => (junitDir ? collectFileTimings({ dir: junitDir }).files : []);
  /* 收尾两格合成一个函数，因为**两条路径都要打**：真红那次提前 return，而那一屏
   * 恰恰最需要「这次等了多久、哪几块没被校验过」（同上面 scopeAdvice 那条
   * 「真红时更该看到这个数」—— 放在 return 之后就是永不打字的死账）。 */
  const flush = () => {
    if (updateTiming && junitDir) {
      /* 记账那一格住 `affected-launch-isolated-timing.mjs` 的 `recordBatchTiming()` ——
       * 与 `--isolated` 那一档同一处，因为它们是同一件事的两个来源（量纲与记账话术
       * 必须一起改，分开写就会漂）。 */
      process.stderr.write(
        recordBatchTiming({
          readings: junitReadings(),
          cwd: process.cwd(),
          merge: mergeTimingLedger,
        }),
      );
    }
    /* 逐份用时（`fileTimingReport`）：从这一跑写出的 junit 里读回来。它必须是**收尾**
     * 那一段 —— 读数在第一遍跑完才存在，而「打了哪些用例」那张清单要早于起 vitest
     * （起之前根本没有用时）。两份放在同一屏的两端是刻意的：清单回答「跑了什么」，
     * 这里回答「各自多久」，两句都读完才算读完了这一格。 */
    process.stderr.write(fileTimingReport(segFiles, { quiet, read: junitReadings() }));
    if (unverified.length > 0) {
      process.stderr.write(unverifiedReport(unverified));
    }
    process.stderr.write(rerunReport(attempts, { budgetMs: RETRY_BUDGET_MS }));
  };
  /* 已跑完各块的实测账（份数与墙钟）：第二块起用它现算单份单价，喂给第一遍判点
   * （`gateFirstPassByWallClock`）—— 见循环里 `perFileMs` 那一段。 */
  let doneFiles = 0;
  let doneMs = 0;
  for (const [index, chunk] of chunks.entries()) {
    const tag = chunk.kind === "fixed" ? "固定清单" : "受影响用例";
    if (chunks.length > 1) {
      process.stderr.write(
        `[affected-launch] 第 ${index + 1}/${chunks.length} 块（${tag}），` +
          `${chunk.files.length} 个用例（命令行长预算 ${SAFE_ARGV_BUDGET} 字符）\n`,
      );
    }
    // 并发跟着 `resolveMaxWorkers` 走（含 `COMFY_PRECOMMIT_MAX_WORKERS` 那一档）；
    // 「超时形态 ⇒ 等待 + 隔离复跑 ⇒ 按第二遍的形态定论」的判决链在 `runChunk` 里，
    // 见其文档与文件头那节。
    /* 单份单价：**已跑完各块**的墙钟 ÷ 那些块的份数（同一条口径喂给 `runChunk` 的
     * 第一遍判点与 `affordablePerFileCount` 的补跑判点 —— 两处各算一份会漂）。
     * 第一块还没有历史 ⇒ 0 ⇒ 第一遍不拦（`gateFirstPassByWallClock` 那一段写着理由：
     * 「不知道」不等于「跑不完」）。第二块起，同一台机、同一份并发下的这份单价就是**刚测
     * 出来的事实**，用它判「剩下这几块还开不起来」才不含猜的成分。 */
    const perFileMs = doneFiles > 0 && doneMs > 0 ? Math.round(doneMs / doneFiles) : 0;
    const chunkStartedAt = Date.now();
    const code = await runChunk(chunk.files, {
      entry,
      workers,
      quiet,
      junitDir,
      chunkId: index,
      waitBudget,
      stageBudget,
      perFileMs,
      filterLine: noise.enabled ? isNoiseLine : undefined,
      onUnverified: (files) => unverified.push(...files),
      onAttempt: (record) => attempts.push(record),
    });
    /* 只记跑完的块（`code === 0`）：红的 / 没判的那些块墙钟不代表「正常单价」，混进来
     * 会把下一次估算带歪（超时形态的一遍本来就会吃满它自己的预算）。 */
    if (code === 0) {
      doneMs += Date.now() - chunkStartedAt;
      doneFiles += chunk.files.length;
    }
    if (code !== 0) {
      flush();
      return code;
    }
  }
  flush();
  return 0;
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exit(await main(scriptArgs()));
}
