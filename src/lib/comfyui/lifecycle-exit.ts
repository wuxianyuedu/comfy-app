/* ── 「ComfyUI 为什么退出了」的判据与监督 ──────────────────────────────
 *
 * 用户的原始诉求：「comfyui 是由什么退出的需要能在日志中体现出来，有时候莫名
 * 就退出了」。此前能看到的只有一句 `ComfyUI 进程退出（code=null）`，而且：
 *
 *   1. **只记 `code`，丢了 `signal`** —— 「被 SIGKILL 强杀」与「自己 exit 1」
 *      是完全不同的两件事（前者是外部动作：任务管理器 / Job Object / OOM；
 *      后者是它自己的异常），日志里却长得一模一样；
 *   2. **保活模式压根没有退出事件** —— 进程是 `Start-Process` 的孙进程（Windows）
 *      或已 `unref`（POSIX），拿不到句柄，于是「它什么时候没的」根本不知道，
 *      只能等下一次状态轮询发现「不在了」；
 *   3. **不区分「用户点的关闭」与「自己挂了」** —— `stopRequested` 只喂给启动
 *      等待循环，不喂给退出回调。
 *
 * 本模块补前两条的判据与监督（第 3 条由调用方把 `stopRequested` 传进来）：
 *   · `describeComfyExit(facts)` —— 纯判决表，把 code / signal / 上下文翻成
 *     「一句话结论 + 结构化行 + 可行动作」；
 *   · `startComfyExitWatcher(deps)` —— 保活模式的外部监督：轮询进程表，进程消失
 *     即回调（依赖注入，可在测试里直接把时钟与进程表当参数喂）。
 *
 * 为什么监督放在**应用侧**而不是进程侧：保活模式的进程故意脱离进程树（应用退出
 * 后它还要活着），所以只能从外面看。代价是「应用也一起死了」那一档看不到 ——
 * 那由 `log/services/comfyui-last-exit.json` 的**跨会话对账**兜（见 lifecycle.ts）。
 */

/** 一次 ComfyUI 会话的退出事实。 */
// §18.4 三选一：本模块走第三类（P3 迁移第 1 期·lib 层地基批）——只依赖
// Node 内建 `fs` + `./proc-detect` 的 type-only import，登记进
// `tests/lib-node-only-declarations.test.ts` 的 `PURE_NODE_HOSTS`。
import fs from "node:fs";
import { formatDurationMs } from "~/lib/time-format";
import type { PidLookup } from "./proc-detect";

export type ComfyExitFacts = {
  /** 退出码（`exit` / `close` 事件的第一个参数）。 */
  code: number | null;
  /** 会话模式 —— 决定「拿不到退出码」这句话该怎么讲。
   *  `studio` 是 Drizzle Studio（它复用同一套退出原语，见 lifecycle-wait）。 */
  mode: "keepAlive" | "bound" | "cli" | "studio";
  /** 已知 pid（保活模式由监督器记住）。 */
  pid: number | null;
  /** 终止信号（第二个参数）。**Windows 上绝大多数情况是 null** —— Node 在
   *  Windows 只在少数路径能报出信号，被 `taskkill /F` 杀掉就是 null。 */
  signal: string | null;
  /** 用户点了「关闭 ComfyUI」（与「自己挂了」分开讲）。 */
  stopRequested: boolean;
  /** 进程存活时长（毫秒）；未知为 null。 */
  uptimeMs: number | null;
};

export type ComfyExitReport = {
  /** 值得额外做的动作（null = 不需要）。 */
  advice: string | null;
  /** 结构化明细（key=value，便于事后 grep 与贴给别人看）。 */
  detail: string;
  /** 一句话结论（进 `[exit]` 行与会话横幅）。 */
  reason: string;
};

/** 时长 → `1h02m` / `3m20s` / `42s`（日志里读着顺即可，不做精度承诺）。
 *  档位定义在 `~/lib/time-format`（同一件事只有一处），这里只补本模块的话术：
 *  拿不到时长就明说「未知」，不写 `0s` —— 那会被读成「起来就死了」。 */
export function formatUptime(ms: number | null): string {
  return formatDurationMs(ms) ?? "未知";
}

/** 判断「被信号杀掉」时，最值得提醒用户去查的那几种。 */
const SIGNAL_ADVICE: Record<string, string> = {
  SIGKILL:
    "SIGKILL 是外部动作、不给进程留遗言：常见于任务管理器结束进程、Windows 上编排器/Job Object 关闭时的连带杀树、或系统内存不足被 OOM 杀手挑中。",
  SIGTERM: "SIGTERM 是请求退出：常见于关机/注销、或外部脚本调用 kill。",
  SIGINT: "SIGINT 来自 Ctrl+C：通常是有人在跑它的窗口里按了中断。",
};

/** 非零退出码那一行的「下一步看什么」——按会话模式分。
 *
 * ComfyUI 是 Python 进程、Studio 是纯 Node 包：把「显存不足」念给 Studio 听，
 * 会让人去查一个它根本没有的方向（ISSUE #2435）。 */
function nonZeroExitAdvice(mode: ComfyExitFacts["mode"]): string {
  const lead = "看它崩溃前的最后几行输出（本文件上方与本行附近）：";
  if (mode === "studio") {
    return `${lead}drizzle.config.ts 解析失败、数据库连接串不可用、端口已被占用都会以非零码退出。`;
  }
  return `${lead}Python 侧异常、缺依赖、显存不足都会以非零码退出。`;
}

/**
 * 把退出事实翻成「为什么退出」。
 *
 * 判据顺序有意如此：`stopRequested` 最先（那是我们自己发起的），信号其次
 * （外部动作，最需要说清），最后才是退出码。**两者都有时以信号为准** ——
 * 被信号杀掉的进程，退出码是派生物，不是原因。
 */
export function describeComfyExit(facts: ComfyExitFacts): ComfyExitReport {
  const tail =
    `pid=${facts.pid ?? "未知"} 存活=${formatUptime(facts.uptimeMs)}` +
    ` code=${facts.code ?? "null"} signal=${facts.signal ?? "null"} 模式=${facts.mode}`;

  if (facts.stopRequested) {
    return {
      reason: "用户主动关闭",
      detail: tail,
      advice: null,
    };
  }

  if (facts.signal !== null) {
    return {
      reason: `被信号终止（${facts.signal}）`,
      detail: tail,
      advice:
        SIGNAL_ADVICE[facts.signal] ??
        `进程被信号 ${facts.signal} 终止 —— 它自己不会发这个信号，通常是外部动作。`,
    };
  }

  if (facts.code === 0) {
    return {
      reason: "正常收工（exit 0）",
      detail: tail,
      advice:
        "退出码 0 说明它自己认为跑完了。若你并没有关它，留意是不是被别的入口（另一个实例 / 脚本）接管或顶掉了。",
    };
  }

  if (facts.code !== null) {
    return {
      reason: `异常退出（exit ${facts.code}）`,
      detail: tail,
      advice: nonZeroExitAdvice(facts.mode),
    };
  }

  /* 保活模式拿不到退出码（进程不是我们的子进程）——如实说清，别编一个原因。 */
  return {
    reason: "进程消失（保活模式拿不到退出码）",
    detail: tail,
    advice:
      "保活模式的进程故意脱离进程树，应用只能从外面看到它不在了。要看退出码请改用「关闭应用时连带关闭 ComfyUI」（bound 模式，直连 stdio 与退出事件）。",
  };
}

/* ── 保活模式的退出监督 ─────────────────────────────────────────────── */

export type ComfyExitWatcherDeps = {
  clearTimer?: (handle: ReturnType<typeof setInterval>) => void;
  /** 查「跑着 main.py 的进程」的 pid；区分「真的查不到」(`failed=false`) 与
   *  「查询本身失败」(`failed=true`，如 PowerShell 超时)。后者证据不足，
   *  监督器不得当作「进程消失」。 */
  findPid: () => Promise<PidLookup>;
  /** 轮询间隔（默认 10s：这是「事后发现」，不需要启动期那种 2s 密度）。 */
  intervalMs?: number;
  /** 用户是否已请求关闭（主动关就不报「莫名退出」）。 */
  isStopped: () => boolean;
  /** 连续多少次查不到才判死（默认 2，与启动期同口径 —— 单次查询在冷启动高负载
   *  下可能超时误报）。 */
  missThreshold?: number;
  /** 注入时钟（测试用）。 */
  now?: () => number;
  /** 确定退出时回调一次（之后监督器自停）。 */
  onExit: (facts: { pid: number | null; uptimeMs: number | null }) => void;
  /** 便宜先导信号（ISSUE #4197）：实例「此刻活着」的毫秒级判据（配置端口上的
   *  HTTP 探测）。提供时每拍**先问它**：应答 = 实例必然活着，本拍直接记「已见」、
   *  **不再起 PowerShell 进程表查询**——那是每 10s 一路 WMI 枚举的常驻开销，
   *  实例在跑多久就扫多久。不应答 ≠ 死了（可能在加载 / 端口偏移 / 瞬时抖动）、
   *  未提供或本信号抛错 → 照旧走 {@link ComfyExitWatcherDeps.findPid} 确认，
   *  判死判据（连续 missThreshold 拍）不变。便宜拍不刷新 `seenPid`（它只证明
   *  「活着」，证明不了「是哪个 pid」）——退出报告里的 pid 仍来自进程表事实。 */
  probeAlive?: () => Promise<boolean>;
  /** 定时器工厂（测试传入可控实现）。 */
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
};

/**
 * 轮询进程表，发现「跑着 main.py 的进程」消失时报一次退出。
 *
 * 保活模式没有子进程句柄（见文件头第 2 条），这是**唯一**能拿到退出时刻的途径。
 * 它回答的是「什么时候没的、活了多久」，拿不到退出码 —— 那件事由
 * `describeComfyExit` 如实讲明，而不是编一个 code。
 *
 * @returns `{ stop }`：宿主在「用户主动关」或「重新拉起」时必须调用，否则监督器
 *   会把下一次拉起当成「上一次还在跑」。
 */
export function startComfyExitWatcher(deps: ComfyExitWatcherDeps): {
  stop: () => void;
} {
  const interval = deps.intervalMs ?? 10_000;
  const now = deps.now ?? Date.now;
  const missThreshold = deps.missThreshold ?? 2;
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const clearTimer =
    deps.clearTimer ??
    ((h) => {
      clearInterval(h);
    });

  let stopped = false;
  let startedAt: number | null = null;
  let seenPid: number | null = null;
  let missCount = 0;
  /* 句柄收在一个可变对象里：`stop` 的闭包要用它，而赋值发生在 `tick` 定义之后
   * （`setTimer` 的回调引 `tick`，先定义 tick 才不会踩 TDZ）。 */
  const timer: { handle?: ReturnType<typeof setTimer> } = {};

  const stop = () => {
    if (stopped) {
      return;
    }
    stopped = true;
    if (timer.handle !== undefined) {
      clearTimer(timer.handle);
    }
  };

  const tick = async () => {
    if (stopped) {
      return;
    }
    /* 主动关闭：监督器的职责到此为止，不报「莫名退出」（那条退出记录由关闭
     * 路径自己落）。 */
    if (deps.isStopped()) {
      stop();
      return;
    }
    /* 便宜先导信号（ISSUE #4197）：端口应答 = 实例必然活着，本拍到此为止——
     * 省掉那一拍 PowerShell 进程表枚举。不应答 / 抛错都不下结论，落到下面的
     * 进程表确认（判死判据不变：连续 missThreshold 拍查不到）。 */
    if (deps.probeAlive !== undefined) {
      let cheapAlive: boolean;
      try {
        cheapAlive = await deps.probeAlive();
      } catch {
        cheapAlive = false;
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
      if (stopped) {
        return;
      }
      if (cheapAlive) {
        missCount = 0;
        startedAt ??= now();
        return;
      }
    }

    const lookup = await deps.findPid().catch(() => ({ pid: null, failed: true }));
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
    if (stopped) {
      return;
    }

    /* 查询失败（PowerShell 超时 / 命令起不来）：证据不足，**不能**当作「进程消失」。
     * findPidForMainPyDetailed 把「真的查不到」与「查询本身失败」分开；机器忙
     * （ComfyUI 出图）时进程表查询经常超时，把失败误判成死亡会让用户看到假的
     * 「进程消失」（保活进程其实还活着）。这一轮既不计入 miss、也不复位已见标记。 */
    if (lookup.failed) {
      return;
    }

    if (lookup.pid === null) {
      /* 还没第一次见到它 → 可能是「拉起失败」而不是「退出」：那种情况启动等待
       * 循环会自己报错，这里不抢答。 */
      if (startedAt === null) {
        return;
      }
      missCount += 1;
      if (missCount < missThreshold) {
        return;
      }
      stop();
      deps.onExit({
        pid: seenPid,
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
        uptimeMs: startedAt === null ? null : now() - startedAt,
      });
      return;
    }

    seenPid = lookup.pid;
    missCount = 0;
    startedAt ??= now();
  };

  timer.handle = setTimer(() => {
    // tick 里同步调用 `deps.isStopped()`、`deps.onExit()` 与异步 `findPid()`；
    // 任何一处抛都会让 `void tick()` 变 unhandledRejection。本模块刻意保持
    // 「纯逻辑 + 依赖注入」、不引 logger，兜底就留在回调里：监督器自己炸不能
    // 反过来拖住主循环或让定时器停下。真故障由 caller 注入的 deps 各自的
    // 日志路径去暴露（`findPid` 已经在自己内部 `.catch(() => null)`）。
    // 用 `void` 前缀：`.catch` 返回 Promise，不显式丢弃会撞 check-react-updater-purity
    // 的启发式（本地 setTimer 变量名走 `/^set[A-Z]/` 判 setter，见 scripts 里的排除清单）。
    void tick().catch(() => {
      /* 见上；此处必须留一句 catch，否则 unhandledRejection 会污染 Node 全局。 */
    });
  }, interval);
  /* 监督器不该成为「进程退不出去」的原因（Node 里未 unref 的 interval 会吊住
   * 事件循环）。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if (typeof timer.handle === "object" && timer.handle !== null && "unref" in timer.handle) {
    /* SAFETY: 类型断言已复核 */
    (timer.handle as { unref: () => void }).unref();
  }

  return { stop };
}

/** 一次会话的落盘标记（`log/services/comfyui-last-session.json`）。 */
export type ComfySessionMark = {
  /** 退出记录；null = **有开始没结束**。 */
  exited: { at: string; reason: string } | null;
  mode: ComfyExitFacts["mode"];
  pid: number | null;
  /** 会话开始时刻（ISO）。 */
  startedAt: string;
};

/**
 * 对账：上一次会话是不是「有开始没结束」。
 *
 * 这是**应用自己也一起没了**那一档的唯一出口 —— 编排器退出时 Windows 的
 * Job Object 会连带静默杀树、强制关机、任务管理器结束进程，这些情况下没有任何
 * 活着的进程能写日志，只能在下一次启动时对照上一次的标记反推。
 *
 * @returns 该提醒的一句话；一切正常（没有标记 / 上次有始有终）返回 null
 */
export function describeStaleSession(
  mark: ComfySessionMark | null,
  /** 这次启动时 ComfyUI 是否还活着 —— 保活模式下用它区分「正常移交」与「真没了」。 */
  comfyUp = false,
): string | null {
  /* `mark?.exited !== null` 同时覆盖「没有标记」（undefined ≠ null）与「已结束」
   * 两种该闭嘴的情况。 */
  if (mark?.exited !== null) {
    return null;
  }
  /* 保活模式：ComfyUI 本来就要跨过应用退出活着，正常关应用时也不会有人给它补
   * `exited` —— 于是「有开始没结束」是**常态**，与「应用/系统先没了」在这条判据
   * 上无法区分。只有当上次那个实例**现在确实不在了**才说明它是真没了，那才值得
   * 提示；还活着 = 保活移交，闭嘴（否则每次重启都会误报一次「强制关机 / 任务
   * 管理器结束进程」）。 */
  if (mark.mode === "keepAlive" && comfyUp) {
    return null;
  }
  return (
    `上一次 ComfyUI 会话（pid=${mark.pid ?? "未知"}，${mark.mode} 模式）` +
    `开始于 ${mark.startedAt}，却没有退出记录 —— 说明应用或系统在它之前就结束了` +
    "（编排器退出时的连带杀树、强制关机、任务管理器结束进程都会这样）。"
  );
}

/** 尾读窗口：崩溃轨迹（Python traceback / OOM / CUDA 报错）都在最后几屏里，
 * 只读文件尾、不把整个会话日志读进内存（ISSUE #4395——保活日志单会话内无上限，
 * 长会话可达数十 MB，整文件 readFileSync 会在崩溃处理路径上长阻塞 + 内存冲高）。 */
const TAIL_WINDOW_BYTES = 256 * 1024;

/**
 * 读文件末尾 N 行（按行裁剪），用于把保活进程崩溃前的输出带进面板。
 *
 * 保活模式拿不到退出码 / 信号，但 ComfyUI 自己的 stdout / stderr 被重定向到了
 * 按次命名的文件（见 lifecycle-launch 的 `comfyui-keepalive-*.{out,err}.log`），
 * 真正的崩溃轨迹就在那里 —— 监督器只轮询进程表、看不到原因，这里把尾部直接
 * 带进 runtime 日志，用户不必翻文件。
 *
 * 解码容错：Windows 走壳的 CLI 中介（`app.exe --spawn-detached`）时文件是子进程的
 * 原始字节（通常 UTF-8）；个别回退路径（powershell `Start-Process`）会是 UTF-16LE。
 * 只读尾部窗口（ISSUE #4395）：窗口从文件头开始时保留原 BOM 判据；从中间开始时
 * 按零字节占比启发式判宽字符（奇数长先丢首字节，可能是切在字符中间）。
 */
function readTailLines(filePath: string, maxLines = 40, maxLineLen = 600): Array<string> {
  try {
    if (!fs.existsSync(filePath)) {
      return [];
    }
    const stat = fs.statSync(filePath);
    const start = Math.max(0, stat.size - TAIL_WINDOW_BYTES);
    const buf = Buffer.alloc(Math.min(stat.size, TAIL_WINDOW_BYTES));
    const fd = fs.openSync(filePath, "r");
    try {
      fs.readSync(fd, buf, 0, buf.length, start);
    } finally {
      fs.closeSync(fd);
    }
    const fromStart = start === 0;
    const text = (() => {
      if (fromStart && buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
        return buf.subarray(2).toString("utf16le");
      }
      if (!fromStart) {
        const body = buf.length % 2 === 1 ? buf.subarray(1) : buf;
        let zeros = 0;
        for (const byte of body) {
          if (byte === 0) {
            zeros += 1;
          }
        }
        if (body.length >= 2 && zeros >= body.length / 4) {
          return body.toString("utf16le");
        }
      }
      return buf.toString("utf8");
    })();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    return lines
      .slice(-maxLines)
      .map((l) => (l.length > maxLineLen ? `${l.slice(0, maxLineLen)}…` : l));
  } catch {
    return [];
  }
}

/**
 * 保活模式「进程消失了」的落盘：判据 + 横幅 + `[exit]` 两行 + 崩溃尾部。
 *
 * 单独抽出来是因为它与 bound 的退出回调**长得像但不等价**：这里 code / signal
 * 都拿不到（进程不是我们的子进程），能给的只有「什么时候没的、活了多久」。
 * 把「拿不到就说拿不到」写在同一个出口里，免得下一处顺手编一个 `code=0`。
 * 但崩溃前的真实输出在重定向文件里，一并带进面板（见 `keepAliveLogs`）。
 */
export function reportKeepAliveExit(opts: {
  appendRuntimeLog: (line: string) => void;
  facts: { pid: number | null; uptimeMs: number | null };
  /** 本次会话保活拉起时重定向到的 stdout / stderr 文件；传入则把其末尾带进
   *  `[exit][out]` / `[exit][err]`，让崩溃原因直接出现在面板里（不必翻文件）。 */
  keepAliveLogs?: { err?: string | undefined; out?: string | undefined } | undefined;
  log: (msg: string) => void;
  stopRequested: boolean;
}): ComfyExitReport {
  const report = describeComfyExit({
    code: null,
    signal: null,
    stopRequested: opts.stopRequested,
    pid: opts.facts.pid,
    uptimeMs: opts.facts.uptimeMs,
    mode: "keepAlive",
  });
  opts.appendRuntimeLog(`■ ComfyUI 保活进程已退出：${report.reason}`);
  opts.appendRuntimeLog(`[exit] ${report.reason}（${report.detail}）`);
  if (report.advice !== null) {
    opts.appendRuntimeLog(`[exit] ↩ ${report.advice}`);
  }
  /* 保活模式拿不到退出码，但崩溃前的真实输出在重定向文件里 —— 进程消失时把
   * 尾部直接带进面板，用户不必再去翻 `comfyui-keepalive-*.log`。 */
  const tailFiles: Array<[string, string | undefined]> = [
    ["err", opts.keepAliveLogs?.err],
    ["out", opts.keepAliveLogs?.out],
  ];
  let headerWritten = false;
  for (const [kind, file] of tailFiles) {
    if (file === undefined) {
      continue;
    }
    const tail = readTailLines(file);
    if (tail.length === 0) {
      continue;
    }
    if (!headerWritten) {
      opts.appendRuntimeLog(
        "[exit] ComfyUI 最后输出（崩溃 / 退出原因通常在此；完整内容见对应的 comfyui-keepalive-*.log）：",
      );
      headerWritten = true;
    }
    for (const line of tail) {
      opts.appendRuntimeLog(`[exit][${kind}] ${line}`);
    }
  }
  opts.log(`ComfyUI 保活进程已退出：${report.reason}`);
  return report;
}
