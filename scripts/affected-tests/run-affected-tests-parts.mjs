import { excludeArgs } from "./suspended-gate-tests.mjs";
import { patchCoverageArgs } from "./affected-patch-coverage.mjs";
import { junitReportArgs, readRetrySuiteFailures } from "./affected-launch-junit-io.mjs";
import { retryScope } from "./affected-launch-retry-scope.mjs";
import { classifyFirstPass, classifyRetry } from "./affected-launch-retry-verdict.mjs";
import { rerunUnknownFiles } from "./affected-launch-per-file-rerun.mjs";
import {
  isTimeoutShaped,
  remainingWaitMs,
  waitForLoadToSettle,
} from "./affected-launch-load-retry.mjs";
import {
  firstPassLimit,
  fmtMinutes,
  gateFirstPassByWallClock,
  gateRerunByWallClock,
  remainingWallClockMs,
  rerunFileList,
  wallClockSkipReport,
} from "./affected-launch-wallclock.mjs";
import { firstPassKilledReport, fmtSec } from "./affected-launch-rerun-report.mjs";
import { reporterArgs } from "./affected-launch-log-budget.mjs";
import { spawnVitest } from "./affected-launch-spawn.mjs";
import { resolveCiWorkers } from "../ci/ci-load.mjs";

/**
 * 跑**一块**清单，返回该块的退出码。三档，各有各的结论（相关记录之后不再是两档）：
 *
 * | 退码 | 含义                                       | 谁决定怎么处理                                             |
 * | ---- | ------------------------------------------ | ---------------------------------------------------------- |
 * | `0`  | 通过，或**已确认每份都只是超时**（未校验） | 钩子放行并点名（相关记录那条口径）                           |
 * | `1`  | 有文件的失败不是调度形态（真红）           | 钩子阻断；平台那格照原值非零                               |
 * | `2`  | **未判定**：有文件拿不到自己的读数         | 钩子按「既不是绿也不是红」放行并点名；平台原样透传 ⇒ 不算绿 |
 *
 * 单独抽出来是为了让「超时形态 ⇒ 等待 + 隔离复跑 ⇒ 按第二遍的形态定论」这条判决链
 * **可以被用例整个跑一遍**（注入假的 `spawn` / 假等待即可），而不是只断源码的字面
 * 形状 —— 弱化到只断形状的话，「复跑绿的算过」与「复跑红的也算过」在文本上长得一样，
 * 那正是这一档最该拦住的方向。
 *
 * **判据建立在「两遍测量各自的形态」上，不看 `os.loadavg()`**（相关记录）：
 * 第一遍带指纹只说明「值得再测」；第二遍**也**带指纹才说明「这台机器此刻给不出可信
 * 读数」—— 那是**未校验**（放行 + 点名），不是红。真断言红一次都不复跑、照旧阻断；
 * 第二遍指纹消失（真断言 / 真挂死）也照旧阻断。
 *
 * @param {string[]} chunk 本块的用例路径
 * @param {{entry: string, workers?: number | undefined, quiet?: boolean | undefined, junitDir?: string | undefined, chunkId?: number | undefined,
 *          perFileMs?: number | undefined, exclude?: string[] | undefined, readJunit?: ((file: string) => string) | undefined,
 *          spawn?: ((entry: string, args: string[], opts?: {timeoutMs?: number | undefined, filterLine?: ((line: string) => boolean) | undefined}) => {status: number|null, output: string, timedOut?: boolean | undefined}) | undefined,
 *          settle?: (() => Promise<{settled: boolean, load: number, waitedMs: number}>) | undefined, waitBudget?: {deadline: number} | undefined,
 *          stageBudget?: {deadline: number, budgetMs: number, firstPassDeadline?: number | undefined, rerunBudgetMs?: number | undefined} | undefined, onUnverified?: ((files: string[]) => void) | undefined,
 *          onAttempt?: ((record: {outcome: string, waitedMs?: number, settled?: boolean}) => void) | undefined,
 *          filterLine?: ((line: string) => boolean) | undefined}} deps
 *   `filterLine` 是「受影响用例」门在 CI 里屏蔽良性 stderr 噪音用的（见
 *   `affected-launch-noise-reporter.mjs`）：给的话，两遍 spawn 抓到的输出在回吐前按行过它、
 *   命中即丢。本地不设 `COMFY_AFFECTED_NOISE_FILTER` 时不被传进来。
 *   `workers` **默认取自唯一出处** `ci-load.mjs`（`resolveCiWorkers().workers`）——
 *   这一层**只读它当首跑的并发**，复跑一律 `--no-file-parallelism`（降负载那一半）。
 *   以前这里默认一条本地常数 `DEFAULT_MAX_WORKERS = 4`，与 `vitest.config.ts` 的 8
 *   是同一句判断的两份副本；常数撤掉后默认值改从 `ci-load` 推导（相关记录）。
 *   `junitDir` + `chunkId` 是分文件耗时的落点（钩子里传 `$LOGD`；不给就一个字都不加，
 *   见 `junitReportArgs` 那三个被实测钉住的形状）。
 *   `quiet` 只换 reporter（日志预算，见 `affected-launch-log-budget.mjs`）——**两遍都带**
 *   同一个值，缺省 `false` = 默认 reporter（今天的形状）。
 *   `waitBudget` 是多块之间**共享**的等待截止时刻（默认单块自己一份，供调用点收成一份）。
 *   `stageBudget` 是同形状的**墙钟**截止时刻，管「还开不开下一遍 / 下一份」，也管
 *   「**第一遍自己开不开得起**」（相关记录的续，见 `gateFirstPassByWallClock`）。
 *   `perFileMs` 是单份的实测单价（调用点按「已跑完各块的墙钟 ÷ 那些块的份数」给）；
 *   不给（第一块、或还没跑过任何一块）就**不拦第一遍** —— 拿一个猜的数去拦会把正常提交
 *   挡在门口（与 `budgetAllows` 的 `probePerFileMs` 同一取向）。
 *   `onAttempt` 每块一条判决记录，只喂收尾那份账（`rerunReport`），**不参与退出码**。
 * @returns {Promise<number>}
 */
export async function runChunk(chunk, deps) {
  const spawn = deps.spawn ?? spawnVitest;
  // 每一块都往收尾那份账里记一条（`rerunReport`）；调用点不给就不记，判决本身不受影响。
  const report = deps.onAttempt ?? (() => {});
  const {
    entry,
    workers = resolveCiWorkers().workers,
    junitDir,
    chunkId = 0,
    /* quiet **必须在块内可见**（两遍都要带上同一个 reporter）：只在 `main` 里改第一遍
     * 的话，复跑那一遍会退回默认 reporter，而它恰恰是打印量最大的那一遍
     * （同一批用例在更差的条件下再跑一次，失败明细翻倍）。 */
    quiet = false,
    /* 单份的实测单价（见上面 `@param` 里那一段）。缺省 0 = 还没有单价 ⇒ 第一遍不拦。 */
    perFileMs = 0,
    /* CI 里的良性 stderr 噪音屏蔽（`COMFY_AFFECTED_NOISE_FILTER=1` ⇒ `isNoiseLine`）：
     * 透传给两遍 spawn，在 `spawnVitest` 回吐前按行滤掉噪音（见
     * `affected-launch-noise-reporter.mjs`）。本地不设该变量 ⇒ undefined，不过滤。 */
    filterLine = undefined,
    exclude = [], // 全量档的停用台账（相关记录）：清单由 vitest 收集 ⇒ 只能走 `--exclude`
  } = deps;
  /* reporter：平台那一格 quiet（日志预算），本地默认**一个字都不加** —— 见
   * `affected-launch-log-budget.mjs` 的头注（那一段记着 102400 字节的截断现场）。 */
  const reporters = reporterArgs(quiet);
  /* 首跑墙钟：下一遍开不开得起只能由刚跑完的这一遍说话（常数界在机器空时过严、
   * 机器满时过松，相关记录）。 */
  /* 界也要落在**第一遍之前**（相关记录的续，2026-10-30 的现场）：上面那几格都只
   * 划在「还开不开下一遍」，前提是「第一遍总会跑完」。改动面大到一个量级时那个前提就
   * 失效了 —— 实测 `cnb-l0u-1k66agmv9`（既有 PR）首跑并发 1、808 份吃了 54 分钟被平台
   * 掐断，而 `STAGE_WALL_CLOCK_MS` 一次都没生效过（它的判点在那之后）。那一跑里连一个
   * 用例名都没留下（`--reporter=dot` 在第一份跑完之前只往同一行打点，平台保留的是尾部）。
   *
   * 单价从**已跑完的块**取（`deps.perFileMs`，调用点按「实测墙钟 ÷ 已跑份数」给）——
   * 拿不到就不拦：「不知道」不等于「跑不完」，拿一个猜的数去拦会把正常提交挡在门口。
   * 拦下来是**没判**（退 2），不是红也不是绿（§13.6.2）。 */
  const firstGate = gateFirstPassByWallClock({
    budget: deps.stageBudget,
    files: chunk.length,
    perFileMs,
  });
  if (!firstGate.ok) {
    process.stderr.write(firstGate.note);
    report({ outcome: "budget-skipped" });
    return 2;
  }
  /* 第一遍的**上界**：拿剩余预算当 `timeout`，掐断之后由下面那条「没跑完」出口说话。
   * 这一条与上面那个份数判点是**两件事**、各自成立：
   *   · 份数判点答「按实测单价，这一遍合不进来吗」—— 有单价时才说话（第二块起）；
   *   · 这一条答「就算估错了，也不许把整格跑成零读数」—— 第一块起就有，且不需要单价。
   * 两者都落在「没判」这一档（退 2），不是红也不是绿（§13.6.2）。 */
  const firstPassTimeoutMs = remainingWallClockMs(deps.stageBudget);
  /* 这一遍**真正拿到手**的上界。收尾余量与下界都归 `firstPassLimit()` 一处算，掐断那一屏
   * 念的就是这同一个值 —— 此前两处各算一遍，念出来的数比真实掐点还大。 */
  const firstPassLimitMs = firstPassLimit(firstPassTimeoutMs);
  /* 第三参数 `firstPassOptions` 带的是第一遍的 `timeout`（真实现见 `spawnVitest` 的
   * `options.timeoutMs`）。它单独一个变量，是为了让**实参数组本身**仍留在
   * `spawn(entry, [ … ])` 那个形状里 —— `tests/affected-launch/（按 describe 组拆分的多份）` 按那个形状
   * 提取「传给 vitest 的实参」，把 options 折进数组里会让那条判据静默取不到调用点。 */
  const firstPassBase = firstPassLimitMs === null ? undefined : { timeoutMs: firstPassLimitMs };
  /* 噪音屏蔽（`COMFY_AFFECTED_NOISE_FILTER=1`）：把 `filterLine` 透传给首遍 spawn 的第三
   * 参数。它落在 `spawn(entry, [ … ])` 的实参数组**之后**，不改那个数组的形状
   * （`tests/affected-launch/（按 describe 组拆分的多份）` 按那个形状提取「传给 vitest 的实参」）。 */
  const firstPassOptions = filterLine ? { ...firstPassBase, filterLine } : firstPassBase;
  const firstPassStartedAt = Date.now();
  const res = spawn(
    entry,
    [
      "run",
      ...reporters,
      ...junitReportArgs(junitDir, chunkId, 1, {
        withDefaultReporter: reporters.length === 0,
      }),
      `--maxWorkers=${workers}`,
      ...patchCoverageArgs(chunkId, 1),
      ...excludeArgs(exclude),
      ...chunk,
    ],
    firstPassOptions,
  );
  /* 被自己那一刀掐断（而不是被平台掐）：这是一份**可读**的收场，而不是空屏。 */
  if (res.timedOut) {
    process.stderr.write(
      firstPassKilledReport({ files: chunk.length, fmtMinutes, limitMs: firstPassLimitMs }),
    );
    report({ outcome: "budget-killed" });
    return 2;
  }
  // 界要落在哪一侧只能由刚跑完的这一遍说话（常数界在机器空时过严、机器满时过松）。
  const firstPassMs = Date.now() - firstPassStartedAt;
  if (res.status === 0) {
    report({ outcome: "first-green" });
    return 0;
  }

  /* 第 1 遍那个红是什么形态，三档各配一个退码（判据与话术住在
   * `affected-launch-retry-verdict.mjs` 的 `classifyFirstPass` —— 与第 2 遍那份
   * `classifyRetry` 是同一件事的两个时机）。 */
  const firstPass = classifyFirstPass(res);
  process.stderr.write(
    firstPass.kind === "red"
      ? `${firstPass.note}  （入口 ${entry}，本块 ${chunk.length} 个用例，命令行约 ${chunk.join(" ").length} 字符）\n`
      : firstPass.note,
  );
  if (firstPass.kind === "launch-failed") {
    report({ outcome: "launch-failed" });
    return 2;
  }
  if (firstPass.kind === "red") {
    report({ outcome: "red-no-fingerprint" });
    return firstPass.code;
  }

  /* 复跑面由 `retryScope` 给（只跑第 1 遍里失败的那几份）：这一格**只改跑多少份**，
   * 旗标 / 预算 / 结论档位一律照旧，而三条退回形态都是「宁可多跑」那一边。算在等待
   * **之前**：墙钟判点要点名的正是「没拿到第二次测量的那几份」（相关记录那条口径）。 */
  const scope = retryScope({ chunk, junitDir, chunkId, read: deps.readJunit });
  /* 界只划在「要不要再开一遍」—— 已开跑的那一遍永远让它跑完（中途 kill 会连一份可能
   * 已经出来的读数一起丢掉）。不够就是**未判定**退 2：连第二次测量都没发生，不许听得
   * 像「确认过了」—— 那才是未校验（退 0）。相关记录。 */
  /* 界落在哪一侧：`estimateSerialRerunMs` 估的是「**整块**在串行条件下重测」，而实际
   * 要跑的往往只是失败的那几份 —— 两者差一个量级（实测：整块 16.1 分钟 ⇒ ×2 = 32.4 分钟，
   * 而失败的那**一份**隔离跑 0.4 秒）。买不起整块时先去量一份，别连一次真实测量都不发生
   * 就宣布「拿不到结论」（`budgetAllows` 的 `probeFiles` 那一段记着这次读数）。 */
  const gate = gateRerunByWallClock({
    budget: deps.stageBudget,
    firstPassMs,
    retryFiles: scope.files.length,
  });
  if (gate.note !== "") {
    process.stderr.write(gate.note);
  }
  if (!gate.ok) {
    process.stderr.write(wallClockSkipReport({ ...gate, files: scope.files }));
    report({ outcome: "budget-skipped" });
    return 2;
  }
  /* 等待**只是优化**：让机器喘口气能提高第二遍出可信读数的概率，但它的结论
   * **不再决定退出码**（相关记录—— 逐块等 5 分钟且最后仍拦下提交，是病）。
   * 预算由调用点给（多块共享一份 deadline）；不给就单块自己一份。 */
  const settle =
    deps.settle ?? (() => waitForLoadToSettle({ budgetMs: remainingWaitMs(deps.waitBudget) }));
  const settled = await settle();
  /* 「等了多久」要说出口，而不是只说「在等」：它是**唯一**能区分
   * 「机器空了，所以第二遍与第一遍不同条件」与「一点没等，第二遍和第一遍同条件」的读数
   * —— 后者的复跑只证伪了「真断言红」，并没有排除负载。放在这里（而不只在收尾账里）
   * 是因为被拦下的那次往往只剩这一屏（同 §13.5.8.2 那条「真红时恰恰更该看到这个数」）。 */
  process.stderr.write(
    settled.waitedMs === 0
      ? `[affected-launch] 没等（第一读数就已回落：每核 ${settled.load.toFixed(2)}）` +
          " ⇒ 第二遍与第一遍几乎是同一条件，它只能证伪「真断言红」，不能证明负载已散\n"
      : `[affected-launch] 等了 ${fmtSec(settled.waitedMs)}${
          settled.settled ? `（每核负载回落到 ${settled.load.toFixed(2)}）` : " 没等到回落"
        } —— 起第 2 遍：${scope.why}、--no-file-parallelism\n`,
  );
  /* 走「先量一份」那一支时，第 2 遍只跑它买得起的那几份，且**按读数挑**（`rerunFileList`
   * → `probeFiles`）：不是 `scope.files` 里排在前面的几份 —— 那是清单顺序，与「哪一份最
   * 可能量出结论」无关（相关记录）。剩下的文件照旧走下面那条逐文件补跑（同一份判据
   * `affordablePerFileCount` 算份数）—— 两条路的分工是「一份一个退出码」对「多份一次
   * 启动」，结论档位一模一样。 */
  const retryFiles = rerunFileList({
    gate,
    files: scope.files,
    readSuites: () => readRetrySuiteFailures({ junitDir, chunkId, read: deps.readJunit }),
    isTimeout: isTimeoutShaped,
  });
  const retry = spawn(
    entry,
    [
      "run",
      ...reporters,
      ...junitReportArgs(junitDir, chunkId, 2, {
        withDefaultReporter: reporters.length === 0,
      }),
      "--no-file-parallelism",
      ...patchCoverageArgs(chunkId, 2),
      ...retryFiles,
    ],
    filterLine ? { filterLine } : undefined,
  );
  if (retry.status === 0) {
    process.stderr.write(
      "[affected-launch] **第 2 遍**全绿 ⇒ 刚才那次是**负载假红**（这一步不构成放行依据，\n" +
        "  是同一批用例在更隔离的条件下重测的结果）。提交继续，\n" +
        "  但建议在提交说明里点名这次是负载假红（降负载的杠杆是并发，不是预算）。\n",
    );
    report({
      outcome: "rerun-green",
      waitedMs: settled.waitedMs,
      settled: settled.settled,
    });
    return 0;
  }
  /* 串行仍红、**不再整块复跑**（第三次只会把钩子变长，不改变结论）。这时要问的是
   * 「这一遍的读数能不能**按文件**分开」，而不是「整块输出里还有没有指纹」——
   * 后者是块级口径，它把「A 超时 + B 真断言红」整块读成「只是超时形态」并退 0，
   * 于是 B 那次真红没有任何一格会看见（相关记录：判定粒度比取数粒度粗，
   * 粗的那一份就把细的那一份吞了，而吞掉表现为 success）。三档结论：
   *   · 任一份文件的失败文本**不带**指纹 ⇒ 真红，阻断并点名那几份；
   *   · 每一份都带指纹 ⇒ **未校验**：放行 + 逐条点名（沿用相关记录那条口径）；
   *   · 有文件在第 2 遍的读数里认不出自己 ⇒ 先**有界逐文件复跑**把粒度拿回来
   *     （一份一个退出码，那份退出码就是它的结论，不需要再解析块）；拿不回来就是
   *     **未判定**，退 2 —— 它既不是绿也不是红，但**不许**冒充「整块只是超时形态」。 */
  const readSuites = readRetrySuiteFailures({
    junitDir,
    chunkId,
    read: deps.readJunit,
  });
  let verdict = classifyRetry({ files: retryFiles, readSuites });
  /* 第 2 遍只量了一部分（`probe` 那一支）⇒ 剩下的文件既没跑过也没被确认过，它们按
   * 「认不出自己」走下面那条逐文件补跑，**不许**因为「不在这一遍的名单里」而消失。 */
  if (retryFiles.length < scope.files.length) {
    const measured = new Set(retryFiles);
    const extraUnknown = scope.files.filter((f) => !measured.has(f));
    verdict.unknown = [...extraUnknown, ...verdict.unknown];
    if (verdict.hardFail.length === 0) {
      verdict.kind = "unattributed";
    }
  }
  /* 第 2 遍的读数认不出自己 ⇒ 有界逐文件补跑（这一格住 `affected-launch-per-file-rerun.mjs`：
   * 900 行硬闸的自然切面，相关记录—— 判决链、退码与话术一个字没搬）。 */
  const rerun = rerunUnknownFiles({
    verdict,
    spawn,
    entry,
    stageBudget: deps.stageBudget,
  });
  verdict.timedOut = rerun.timedOut;
  verdict.hardFail = rerun.hardFail;
  verdict.unknown = rerun.unknown;
  if (rerun.kind === "hard-fail" || rerun.kind === "unattributed" || rerun.kind === "unverified") {
    verdict.kind = rerun.kind;
  }

  if (verdict.kind === "unattributed") {
    process.stderr.write(
      `[affected-launch] ⚠ 第 2 遍仍红，而有 ${verdict.unknown.length} 份文件` +
        `**拿不到自己的读数**（超过逐文件补跑的上限，或补跑也没落上读数）。\n` +
        `  这一档不叫「未校验」：未校验是「确认每份都只是超时」，而这里是**分不出**。\n` +
        `  ⇒ 本组退 2（构成结论，但不是绿，也不是红）。点名：\n${verdict.unknown
          .map((f) => `    · ${f}\n`)
          .join("")}  下一动作：把那几份单独跑一次定性（串行、同一份清单，规范 §13.6.4 那条）；\n` +
        `  **不要**抬 testTimeout，也**不要** --no-verify。\n`,
    );
    report({
      outcome: "rerun-unattributed",
      waitedMs: settled.waitedMs,
      settled: settled.settled,
    });
    return 2;
  }

  if (verdict.kind === "unverified") {
    process.stderr.write(
      `[affected-launch] **第 2 遍仍然只是超时形态**（连单进程串行都排不上）——\n` +
        `  这一遍给不出可信读数，所以这批用例本次记为**未校验**：\n` +
        `    · 它**不是绿**：没有证据说它通过；\n` +
        `    · 它**也不是红**：失败的是调度，没有任何一条断言报错。\n` +
        `  提交继续，但「哪些文件没被校验过」会在本组末尾逐条点名。\n` +
        `  ⚠️ 这一档**不许**当成「已通过」写进提交说明；它等价于「这次没测」。\n${
          settled.settled
            ? ""
            : `  （等待没等到回落：每核负载 ${settled.load.toFixed(2)} —— 这是**优化**没兑现，\n` +
              "    不改变上面的结论。）\n"
        }  **不要**抬 testTimeout，也**不要** --no-verify。\n`,
    );
    /* 点名的范围必须是**这次真的没拿到可信读数的那些**，而不是整块：整块那份名单会把
     * 第一遍已经绿过的文件也写成「未校验」，而下一个人据此重跑时会在不存在的地方找问题。
     * 按文件分档之后这份名单比原来更准：逐文件补跑里自己通过的那些不在里面。 */
    deps.onUnverified?.(verdict.timedOut);
    report({
      outcome: "rerun-unverified",
      waitedMs: settled.waitedMs,
      settled: settled.settled,
    });
    return 0;
  }
  process.stderr.write(
    `[affected-launch] **第 2 遍**里有文件的失败**不是**调度形态 ⇒ 这不是负载假红，按真红处置。\n` +
      `  同块里确实还有超时的那 ${verdict.timedOut.length} 份，它们不替这几份挡：\n${verdict.hardFail
        .map((f) => `    · ${f}\n`)
        .join("")}  用 \`node scripts/gates/base-check.mjs <这条>\` 复算归属（你的 / 别线的），\n` +
      `  再决定修代码还是登记 —— 不要抬 testTimeout。\n`,
  );
  report({
    outcome: "real-red",
    waitedMs: settled.waitedMs,
    settled: settled.settled,
  });
  return retry.status ?? 1;
}
