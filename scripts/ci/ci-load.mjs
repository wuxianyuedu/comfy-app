#!/usr/bin/env node
/**
 * ci-load.mjs — 「这一跑该开几个并发」的**唯一出处**（规范 §13.5.21）。
 *
 * 为什么要有这一件：`单元测试` 与 `生产构建` 是这条流水线上唯一两档会自己起一堆
 * 子进程的 stage，而它们的并发在此之前**写死在注释里**（`--maxWorkers=4` 那一段
 * 说「宿主机 16 逻辑核」）。于是「这台机现在能不能扛」与配置里那个常数**没有任何
 * 联系** —— 节点换了、或者同一台机上多了第二条流水线（自托管节点从不限制并发数），
 * 配置照旧按 8 核铺开，现场形态是「既不推进也不报错」（`cnb-jt3-1k5071kou` 的
 * ESLint 挂 8640s 就是这么来的）。
 *
 * ── 先说清楚「runner 配置能不能控负载」的边界 ─────────────────────────
 *
 *   · **`runner.cpus` 在自托管上无效**：官方文档（build-node.html「限制」）原文
 *     「自定义 Runner 默认不开启 Docker 能力，构建脚本直接运行在宿主机上，因此
 *     `runner.cpus` 配置无效」。本仓 `.cnb.yml` 因此**刻意不声明**它 —— 写上去只会
 *     让人以为核数被控住了。
 *   · **并发数平台不给旋钮**：同一台机上挂几个 runner、每次同时跑几条流水线，
 *     都不在 `.cnb.yml` 的声明面里。`lock.cancel-in-progress` 只能掐掉**同一个 key**
 *     上的旧跑（本仓按 PR 分锁，见 §13.5.3.10），不同 PR 之间仍然会叠加。
 *
 * 所以仓库能做的不是「给平台一个负载上限」，而是**让每一档按现场核数自己收敛**：
 * 核数从环境（`CNB_CPUS`）与 `os.availableParallelism()` 里读，读不到才退默认值。
 * 这是「按事实降载」，不是「放宽判据」—— 用例、预算、覆盖率阈值一个字不动。
 *
 * ── 什么**不**在这里算 ────────────────────────────────────────────────
 *
 * `生产构建` 用的是 `next build` 自己的并发（Webpack/Turbopack worker 数），它没有
 * 一个「按核数收敛」的键；给 `NODE_OPTIONS=--max-old-space-size` 之类的旋钮改的是
 * 内存上限，不是并发 —— 那属于「换一个东西冒充」，本条刻意不做。本件只服务
 * **vitest 的 `--maxWorkers`**，第二个消费者出现时再扩，不预先造旋钮。
 */
import os from "node:os";

/**
 * 「一个 worker 至少要几核」—— **8**（规范 §13.5.21）：这一档买的是「单条流水线别把
 * 整台机占满」，承诺的是**峰值占用减半**，不是墙钟方向 —— 实测降到 2 worker 那一跑
 * 单遍就绿（`103 passed / 240.72s`），负载假红引起的第二遍复跑没了，整格反而更短
 * （#2317 落地时把它预估成「时长大约翻倍」，由 #2320 订正）。
 *
 * 为什么从 4 抬到 8：实测 `受影响用例` 一格占整条流水线 37 格合计格时的**七成**，
 * 且首跑会以负载形态假红（同一份用例隔离复跑立刻全绿 —— 见 §13.6.4 那一档）。
 * 套件里大量用例**自己再起子进程**（git / node / prettier / PowerShell），所以真实进程数
 * 远大于 worker 数：4 个 worker 在 16 逻辑核上就是「既不推进也不报错」的那种现场。
 *
 * 这条与「不许拿放宽预算冒充修好了负载」不冲突：**用例、预算、覆盖率阈值一个字不动**，
 * 这里只动并发（与 `COMFY_CI_MAX_WORKERS` 同一口径）。降负载的那一半防线仍在
 * `run-affected-tests.mjs` 的 `--no-file-parallelism` 隔离复跑。
 *
 * ── 平台分档（2026-11-06 补）────────────────────────────────────────────
 *
 * 上面那个 **8 只在「共享宿主机」上成立**：CNB 自托管节点上并行着别人的 PR 与每日档，
 * 仓库又控不住「一台机接几个 runner」（见本文件头注第 2 条），只能靠并发数给邻居留余量。
 *
 * GA 托管 runner 是**每个 job 独享一台 4 核 VM**，没有邻居要保护 —— 照抄 8 会得到
 * `ceil(4/8)=1`，等于三核空转，而原始依据（峰值占用减半）在独享机上一分都换不到。
 * 所以 GA 侧单独一档：`ceil(cores / 2)`（4 核 ⇒ 2），保住「留一半余量」的原意，
 * 与 CNB 的 8 是两套约束，不是同一常数换了张皮。
 *
 * **本地开发机是第三档（2026-11-20 补，ISSUE #4613）**：独占开发机同样没有邻居要保护，
 * 却一直在付共享宿主机那一档的钱 —— 16 核机 `ceil(16/8)=2`，449+ 文件全量墙钟明显偏长，
 * 而快跑出口（`COMFY_CI_MAX_WORKERS`）藏在配置注释里。非 CI 环境（`CNB_CPUS` /
 * `GITHUB_ACTIONS` / `CI` 三者都缺席，`isCiEnvironment()` 判）改按 `cores/2` 铺开
 * （16 核 ⇒ 8）：与 GA 同式但理由不同 —— GA 是「独享 4 核 VM 留一半」，本地是
 * 「独占整机用一半」。CNB 共享宿主机那一档（8）一个不改；人的覆盖出口
 * `COMFY_CI_MAX_WORKERS` 对三档同样优先。
 *
 * **4 worker 刻意不写进默认**：GA 托管 runner 的 4 vCPU / 16GB 只是口径，本仓没有
 * 内存读数；取数计划与待定项写在 `docs/guides/ga-migration-checklist.md` G-1，
 * 没有读数就不把 4 升成默认。
 */
export const CORES_PER_WORKER = 8;

/** GA 托管 runner 的档：每个 job 独享一台机 ⇒ 只留一半余量（4 核 ⇒ 2）。 */
export const GA_CORES_PER_WORKER = 2;

/** 本地开发机的档：独占整机 ⇒ 用一半核铺 worker（16 核 ⇒ 8，ISSUE #4613）。 */
export const LOCAL_CORES_PER_WORKER = 2;

/** 平台池与自托管都不给读数时的兜底（等于按 16 逻辑核这一档算）。 */
export const FALLBACK_CORES = 16;

/** 最少 1 个 worker（0 会让 vitest 用一个与真因无关的错收场）。 */
export const MIN_WORKERS = 1;

/**
 * 从环境里读「这台机有几个逻辑核」。
 *
 * 顺序有理由：`CNB_CPUS` 是**平台给的读数**，它比 `os.availableParallelism()` 更贴近
 * 「这一趟分到多少」—— 自托管节点上两者通常相同，但平台池 / cgroup 限额下前者才是
 * 真的可用量（`availableParallelism` 会照宿主机报）。读不到 / 不是正整数就往后落，
 * **不静默变成 0**（那会让 `planWorkers` 算出一个 0 并用一个怪结论收场）。
 *
 * @param {Record<string, string | undefined>} env
 * @returns {{cores: number, source: "CNB_CPUS" | "os" | "fallback", note: string | null}}
 */
export function resolveCores(env = process.env) {
  const raw = String(env["CNB_CPUS"] ?? "").trim();
  if (raw !== "") {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 1) {
      return { cores: parsed, source: "CNB_CPUS", note: null };
    }
    return {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      cores: os.availableParallelism?.() ?? FALLBACK_CORES,
      source: "os",
      note: `CNB_CPUS="${raw}" 不是 ≥1 的整数，改按本机读数办`,
    };
  }
  const local = os.availableParallelism();
  if (Number.isInteger(local) && local >= 1) {
    return { cores: local, source: "os", note: null };
  }
  return {
    cores: FALLBACK_CORES,
    source: "fallback",
    note: `读不到核数，按 ${FALLBACK_CORES} 逻辑核这一档办`,
  };
}

/**
 * 核数 → `--maxWorkers`。
 *
 * **不用 `Math.floor(cores / CORES_PER_WORKER)` 的余数去吃零头**：16 核算出 2 是对的，
 * 而 12 核也算 2（ceil(1.5)）—— 把一台 12 核机压成 1 个 worker 会让墙钟爆掉。
 * 所以取 `ceil`：宁可多开一个，也不让某一档慢到被读成「没跑起来」。
 * 单条流水线要更省 CPU 时用人的出口 `COMFY_CI_MAX_WORKERS`，不在公式里再加一档。
 *
 * `perWorker` 是**平台档**（8 = 共享宿主机，2 = GA 独享），默认取 CNB 那一档；
 * 调用点用 `platformCpusPerWorker()` 决定传哪一个，公式本身只有一条。
 *
 * @param {number} cores
 * @param {number} [perWorker]
 * @returns {number}
 */
export function workersForCores(cores, perWorker = CORES_PER_WORKER) {
  const n = Number.isFinite(cores) && cores >= 1 ? cores : FALLBACK_CORES;
  const ppw = Number.isFinite(perWorker) && perWorker >= 1 ? perWorker : CORES_PER_WORKER;
  return Math.max(MIN_WORKERS, Math.ceil(n / ppw));
}

/**
 * 这一跑在 GA 托管 runner 上吗（`GITHUB_ACTIONS` 由平台注入，恒为 `"true"`）。
 *
 * 只在**读环境**这一层判，不在公式里判 —— 分档是「平台给了什么条件」，
 * 不是「哪条流水线在跑」。
 *
 * @param {Record<string, string | undefined>} env
 * @returns {boolean}
 */
export function isGitHubActions(env = process.env) {
  return String(env["GITHUB_ACTIONS"] ?? "").trim() === "true";
}

/**
 * 这一跑在 CI 上吗（CNB 平台池 / 自托管 / GA 都算）。
 *
 * 判据是「CI 平台会注入的环境变量在场」：`CNB_CPUS`（CNB 平台池 / 自托管）、
 * `GITHUB_ACTIONS`（GA runner 恒为 `"true"`）、`CI`（各平台通用约定）。`CI` 显式写
 * `"false"` / `"0"` 的按「人关掉了」算，不冒充 CI。三者都缺席 ⇒ 本地开发机，
 * `platformCpusPerWorker()` 据此走 `LOCAL_CORES_PER_WORKER` 那一档（ISSUE #4613）。
 *
 * @param {Record<string, string | undefined>} env
 * @returns {boolean}
 */
export function isCiEnvironment(env = process.env) {
  if (String(env["CNB_CPUS"] ?? "").trim() !== "") {
    return true;
  }
  if (isGitHubActions(env)) {
    return true;
  }
  const ci = String(env["CI"] ?? "").trim();
  return ci !== "" && ci !== "false" && ci !== "0";
}

/**
 * 本平台「一个 worker 至少要几核」：GA 独享 ⇒ 2；本地开发机 ⇒ 2（`cores/2`，#4613）；
 * CNB 共享宿主机 ⇒ 8。
 *
 * 分档只看「平台给了什么条件」，与公式解耦：`GITHUB_ACTIONS=true` 是 GA；
 * 三个 CI 变量都缺席是本地开发机；剩下（`CNB_CPUS` 在场、或仅 `CI` 在场）按
 * 共享宿主机办 —— 与 2026-11-20 之前「非 GA 即 8」相比，只有**本地**那一侧变了。
 *
 * @param {Record<string, string | undefined>} env
 * @returns {number}
 */
export function platformCpusPerWorker(env = process.env) {
  if (isGitHubActions(env)) {
    return GA_CORES_PER_WORKER;
  }
  if (!isCiEnvironment(env)) {
    return LOCAL_CORES_PER_WORKER;
  }
  return CORES_PER_WORKER;
}

/**
 * 本地「受影响用例」启动器的默认并发上限。
 *
 * 失效形态不是用例红，是 vitest 池起不来 worker：共享机 / Windows 上多 worker 时
 * `Failed to start forks worker` / `Timeout waiting for worker to respond` 会把整批
 * 读成「未校验」。本地把默认并发收敛到 1（受控、可重复），要更快给人留了显式出口
 * `COMFY_CI_MAX_WORKERS=<n>`（同一枚旋钮，只调并发、不动任何判据）—— 显式给值就
 * 不再被本档压回去（那是人的决定，不是默认档）。
 */
export const LOCAL_AFFECTED_WORKERS = 1;

/**
 * 本档要用的 `--maxWorkers`，连「为什么是这个数」一起给出来。
 *
 * `override` 是给**人**的出口（`COMFY_CI_MAX_WORKERS`）：机器被别的东西占着时把并发
 * 压到 1 是唯一还兑现得了的动作（同 `.githooks` 的 `COMFY_PRECOMMIT_MAX_WORKERS`，
 * 那一条只调并发、不碰任何判据）。非法值按默认办并提醒，**不静默降级成 0**。
 *
 * @param {{env?: Record<string, string | undefined>}} [options]
 * @returns {{workers: number, cores: number, source: string, note: string | null}}
 */
export function resolveCiWorkers({ env = process.env } = {}) {
  const { cores, source, note } = resolveCores(env);
  const derived = workersForCores(cores, platformCpusPerWorker(env));
  const raw = String(env["COMFY_CI_MAX_WORKERS"] ?? "").trim();
  if (raw === "") {
    return { workers: derived, cores, source, note };
  }
  const override = Number(raw);
  if (!Number.isInteger(override) || override < MIN_WORKERS) {
    return {
      workers: derived,
      cores,
      source,
      note: `COMFY_CI_MAX_WORKERS="${raw}" 不是 ≥1 的整数，按默认 ${derived} 办`,
    };
  }
  return {
    workers: override,
    cores,
    source,
    note:
      `COMFY_CI_MAX_WORKERS 覆盖：--maxWorkers=${override}` +
      `（按核数应是 ${derived}；这只调并发，不动任何判据）`,
  };
}

/**
 * 「受影响用例」启动器要用的并发：本地默认收敛到 `LOCAL_AFFECTED_WORKERS`，其余照
 * `resolveCiWorkers()`（唯一出处）。显式给 `COMFY_CI_MAX_WORKERS` / `COMFY_PRECOMMIT_MAX_WORKERS`
 * 的人不被压回去 —— 默认档收紧 ≠ 拿走人的出口。
 *
 * @param {{env?: Record<string, string | undefined>}} [options]
 * @returns {{workers: number, cores: number, source: string, note: string | null}}
 */
export function resolveAffectedWorkers({ env = process.env } = {}) {
  const base = resolveCiWorkers({ env });
  const explicit = String(env["COMFY_CI_MAX_WORKERS"] ?? "").trim() !== "";
  if (isCiEnvironment(env) || explicit || base.workers <= LOCAL_AFFECTED_WORKERS) {
    return base;
  }
  return {
    ...base,
    workers: LOCAL_AFFECTED_WORKERS,
    note:
      `本地默认并发收敛到 ${LOCAL_AFFECTED_WORKERS}（原按核数应是 ${base.workers}）` +
      "：共享机 / Windows 上多 worker 的失效形态是 forks worker 起不来，整批读成「未校验」；" +
      "要更快：`COMFY_CI_MAX_WORKERS=<n>`（只调并发，不动任何判据）",
  };
}
