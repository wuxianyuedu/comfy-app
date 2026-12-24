/**
 * 保活模式的**拉起**（`lifecycle-launch` 的拆分件）。
 *
 * 脱离进程树拉起，等就绪只在端口上实探、判死靠限频查进程表；直连 stdio 不可得，
 * 输出重定向到按次命名的文件、由 `tailKeepAliveLog` 增量跟进。
 */

import { errorText } from "~/lib/error-message";
import fs from "node:fs";
import path from "node:path";
import { INLINE_STDERR_MAX, clampText } from "../text-clamp";
import { pruneKeepAliveLogs } from "./keepalive-logs";
import { findPidForMainPyDetailed } from "./proc-detect";
import { spawnManaged, waitForDetachMediator } from "~/lib/process/process-launch";
import { SERVICES_LOG_DIR } from "~/lib/log/log-paths";
import {
  diagnoseComfyStartupFailure,
  isKeepAliveDead,
  isPortConflictLine,
  portConflictExitDetail,
  shouldCheckKeepAliveProcess,
} from "./lifecycle-derive";
import { waitForComfyReady } from "./lifecycle-wait";
import { decodeIncremental } from "~/lib/log/utf8-incremental";
import { fireAndForget } from "~/lib/async/async-action";
import {
  COMFY_KEEPALIVE_GRACE_MS,
  COMFY_KEEPALIVE_PROCESS_CHECK_INTERVAL_MS,
  type EnsureCtx,
  type EnsureResult,
  type LaunchHost,
} from "./lifecycle-launch-types";
import { resolveAndApplyCpuLimitForKeepAlive } from "./lifecycle-launch-cpu";
import { startKeepAliveWatch } from "./lifecycle-keepalive-watch";

/**
 * 保活模式：脱离进程树拉起，等就绪只在端口上实探，判死靠限频查进程表。
 * 直连 stdio 不可得，输出重定向到按次命名的文件、由 `tailKeepAliveLog` 增量跟进。
 */
export async function launchKeepAliveMode(host: LaunchHost, ctx: EnsureCtx): Promise<EnsureResult> {
  const { note, plan, args, stdioEnv, deadline, timeoutDetail } = ctx;
  const { st, appendRuntimeLog, clearComfyStopping } = host;
  // 保活：脱离进程树。没有直连 stdio/exit，但把 stdout/stderr 重定向到
  // 按次命名的文件里，等待循环会增量跟随进 comfyui-runtime.log ——
  // 保活模式下「启动日志」面板不再空白，完整输出也留得下文件。
  const kaStamp = host.localTimestamp().replaceAll(/[: ]/g, "-");
  const kaOutLog = path.join(SERVICES_LOG_DIR, `comfyui-keepalive-${kaStamp}.out.log`);
  const kaErrLog = path.join(SERVICES_LOG_DIR, `comfyui-keepalive-${kaStamp}.err.log`);
  /* 判死时从本次的重定向日志全文里识别根因：keepAlive 没有直连 stdio，进程
   * 秒退的证据只在这两个按次命名的文件里 —— 此前判死文案是固定的「进程未
   * 出现」，而真实成因（解释器没有 pip/uv、缺依赖）就摆在同一份日志里。 */
  const diagnoseFromRedirectLogs = (): string | null => {
    const lines: Array<string> = [];
    for (const file of [kaErrLog, kaOutLog]) {
      try {
        if (!fs.existsSync(/*turbopackIgnore: true*/ file)) {
          continue;
        }
        lines.push(...fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8").split(/\r?\n/));
      } catch {
        /* catch-ignore: 读不到就当没有这一份证据，不影响判死本身 */
      }
    }
    return diagnoseComfyStartupFailure(lines);
  };

  /* 按次命名的重定向文件只建不删会一直堆积，每次新拉起顺手保留最近若干次
   * （在建本次的文件之前清，删到的必定都是历史的）。 */
  pruneKeepAliveLogs();
  const launched = spawnManaged({
    command: plan.cmd,
    args,
    cwd: plan.cwd,
    env: stdioEnv,
    mode: "keepAlive",
    redirectStdoutFile: kaOutLog,
    redirectStderrFile: kaErrLog,
  });
  if (launched.child === undefined) {
    const detail = errorText(launched.error, "启动 ComfyUI 失败");
    note(detail);
    return { ok: false, base: null, detail };
  }
  st.stopRequested = false;
  clearComfyStopping();
  appendRuntimeLog(
    `[keepAlive-spawn] cmd=${plan.cmd} args=${JSON.stringify(args)} cwd=${plan.cwd}`,
  );
  appendRuntimeLog(`[keepAlive-spawn] 完整输出重定向：${kaOutLog} 与 ${kaErrLog}`);
  /* 会话开始标记：pid 这里拿不到（真实进程是 Start-Process 的孙进程），退出
   * 监督器见到它时会知道「活了多久」，对账只关心「有没有结局」。 */
  host.markSessionStart({ pid: null, mode: "keepAlive" });
  /* 中介 powershell「立即」退出；Start-Process 参数被拒等拉起失败都发生在
   * 中介里（目标进程根本没被拉起）。等它退出并带出 stderr，失败立刻报错
   * 返回 —— 否则会跌进下面无 deadline 的端口轮询，把「启动中…」挂死。 */
  const mediator = await waitForDetachMediator(launched.child);
  if (mediator.code !== null && mediator.code !== 0) {
    const detail = errorText(
      mediator.stderr.trim() || `powershell 退出码 ${mediator.code}`,
      "启动 ComfyUI 失败（保活拉起被拒）",
    );
    note(detail);
    return { ok: false, base: null, detail };
  }

  /* CPU 档位（ISSUE #1959）：keepAlive 路径**拿不到**子进程句柄（Windows 上是
   * Start-Process 的孙进程、POSIX 上已 unref），PID 只能按 `main.py` 反查。
   * 而反查要等进程真的出现在进程表里（解释器冷启动要几秒），所以这里起一条
   * **有界重试**：查到就施加、施加完即停；始终查不到就如实说一句。
   *
   * 为什么不做成「等就绪后施加」：就绪可能要几分钟（加载大模型），而优先级
   * 越早调上越好 —— 冷启动那一段本身就是 CPU 密集型（import torch / 读权重）。 */
  fireAndForget(
    resolveAndApplyCpuLimitForKeepAlive({
      mainPy: plan.mainPy,
      mode: ctx.cpuLimitMode,
      note,
    }),
    /* 失败通道：这条链内部已把「查不到 PID」收成一行 note，落到这里的只有
     * 意料外的异常（改判据时的 bug），所以只需要让它**有**一条出口、
     * 不静默消失（硬规则 4）。 */
    (err) => {
      note(errorText(err, "CPU 档位施加链路异常（不影响启动）"));
    },
  );

  const spawnAt = Date.now();
  let everSeenProcess = false;
  let missCount = 0;
  let lastProcessCheckAt = 0;
  /* 重定向 stderr 里出现「端口被占」即置位：本次拉起的进程绑定失败已死，
   * 继续等只会被占端口的那个实例「冒领」就绪（实测现场）。 */
  /* 收进对象而不是裸 `let`：它在退出回调里跨闭包置真，`let x = false` 会被
   * TS 一路收窄成恒假（`no-unnecessary-condition`），加 `: boolean` 又撞
   * `no-inferrable-types`。 */
  const flags = { portConflict: false };
  /* 重定向文件的增量跟随游标：把新字节按行带进 comfyui-runtime.log。
   *
   * `kaCarry` 是**字符级**的残余（ISSUE #1959 的乱码根因）：按字节游标读一段
   * 区间时，区间两端完全可能落在某个中文字符的中间，而那段中文字符占 3 字节
   * —— 各自 `toString("utf-8")` 会得到两串 U+FFFD（面板上就是「乱码」）。
   * ComfyUI 的刷屏频率远高于本循环的 1s 节拍，所以这不是罕见情形。
   * 解码与留存交给 `~/lib/log/utf8-incremental`（纯函数、穷举切点验过）。 */
  const kaOffsets = { out: 0, err: 0 };
  const kaCarry: { err: Uint8Array; out: Uint8Array } = {
    out: new Uint8Array(0),
    err: new Uint8Array(0),
  };
  const tailKeepAliveLog = (file: string, key: "out" | "err") => {
    try {
      if (!fs.existsSync(file)) {
        return;
      }
      const stat = fs.statSync(file);
      if (stat.size < kaOffsets[key]) {
        kaOffsets[key] = 0;
      } // 文件被重置
      if (stat.size <= kaOffsets[key]) {
        return;
      }
      const len = stat.size - kaOffsets[key];
      const buf = Buffer.alloc(len);
      const fd = fs.openSync(file, "r");
      try {
        fs.readSync(fd, buf, 0, len, kaOffsets[key]);
      } finally {
        fs.closeSync(fd);
      }
      kaOffsets[key] = stat.size;
      /* 拼回上一轮的残余再解：切在多字节字符中间时，那个字符整个留到下一轮
       * （见文件头）。**先取新残余再切片** —— 改回 `buf.toString("utf-8")`
       * 就是把这条修复撤掉。 */
      const decoded = decodeIncremental(kaCarry[key], buf);
      kaCarry[key] = decoded.carry;
      for (const line of decoded.text.split(/\r?\n/)) {
        const trimmed = line.trimEnd();
        if (isPortConflictLine(trimmed)) {
          flags.portConflict = true;
        }
        if (trimmed.trim()) {
          appendRuntimeLog(
            `[${key}] ${clampText(trimmed, { maxLength: INLINE_STDERR_MAX, marker: "" })}`,
          );
        }
      }
    } catch {
      /* catch-ignore: 文件尚未创建 / 读取抖动：下一轮再试 */
    }
  };

  /* 保活路径不设 st.child（真实子进程不是我们能可靠持有/杀掉的——Windows
   * 上是 Start-Process 的孙进程，POSIX 上虽能拿到 pid 但已 unref）。
   * 「关闭 ComfyUI」与「进程秒退」都不再走 child 判断，只靠端口探测。 */
  const result = await waitForComfyReady({
    deadline,
    timeoutDetail,
    readyDetail: "ComfyUI 已启动并就绪（保活模式）",
    onReady: (base) => {
      note(`ComfyUI 已就绪（保活）：${base}`);
    },
    onDead: (detail) => {
      appendRuntimeLog("■ ComfyUI 保活进程已退出");
      note(detail);
    },
    earlyExit: () => {
      if (st.stopRequested === true) {
        return {
          ok: false,
          base: null,
          detail: "已手动关闭 ComfyUI，停止等待启动",
        };
      }
      /* 「端口被占」在重定向 stderr 里现身后，本次拉起的进程已经死了；
       * 再等下去，就绪判定只会被占端口的那个实例应答冒领。立即中止，
       * caller（runEnsureLaunch）据此转「等待已有实例就绪」。 */
      if (flags.portConflict) {
        return { ok: false, base: null, detail: portConflictExitDetail() };
      }
      return null;
    },
    /* 每轮先把新输出跟进日志，再做就绪探测。 */
    probe: async () => {
      tailKeepAliveLog(kaOutLog, "out");
      tailKeepAliveLog(kaErrLog, "err");
      // 端口可达即视为就绪（保活实例无法用「本进程 PID 监听端口」去锁定，
      // 用 /system_stats 实探，避免把同机另一个 ComfyUI 误认成本次拉起的）。
      return host.probeComfyUi(2000);
    },
    /* 失败兜底出口：宽限期后按限频检查进程表，**连续 2 次**都找不到运行
     * main.py 的进程才判死 —— 单次查询在冷启动高负载下可能超时误报
     * （进程其实活着），此前误报过「秒退」。 */
    isDead: async () => {
      const now = Date.now();
      if (
        !shouldCheckKeepAliveProcess({
          sinceSpawnMs: now - spawnAt,
          sinceLastCheckMs: now - lastProcessCheckAt,
          graceMs: COMFY_KEEPALIVE_GRACE_MS,
          intervalMs: COMFY_KEEPALIVE_PROCESS_CHECK_INTERVAL_MS,
        })
      ) {
        return null;
      }
      lastProcessCheckAt = now;
      /* findPidForMainPyDetailed 区分「查不到」与「查询失败」：机器忙（ComfyUI
       * 出图）时 PowerShell 进程表查询会超时，那时不应误判成「保活进程已退出」。 */
      const lookup = await findPidForMainPyDetailed(plan.mainPy);
      if (lookup.failed) {
        return null;
      }
      if (lookup.pid !== null) {
        everSeenProcess = true;
        missCount = 0;
        return null;
      }
      missCount += 1;
      if (!isKeepAliveDead(missCount)) {
        return null;
      }
      const common =
        "详见 log/services/comfyui-runtime.log；也可暂时勾选「关闭应用时连带关闭 ComfyUI」改用直连启动，获得实时日志定位问题。";
      const head = everSeenProcess
        ? "ComfyUI 启动失败：保活进程已退出。"
        : "ComfyUI 启动失败：保活拉起后进程未出现。";
      /* 识别出的根因（pip/uv 缺失、缺依赖）拼进文案：让失败直接说「该动哪个
       * 环境」，而不是只留一句「进程未出现」让人翻日志。识别不出就回落固定文案。 */
      const diag = diagnoseFromRedirectLogs();
      return diag === null ? `${head}${common}` : `${head}${diag}。${common}`;
    },
  });
  if (!result.ok) {
    note(result.detail);
    /* 端口冲突的失败带上机器可读标记：caller 不把它当终态失败，而是转
     * 「等待已有实例就绪」（占着端口的极可能就是另一个 ComfyUI）。 */
    return flags.portConflict ? { ...result, portConflict: true } : result;
  }

  /* 就绪之后起**退出监督**：保活模式没有子进程句柄（Windows 上是 Start-Process
   * 的孙进程、POSIX 上已 unref），「它什么时候没的」只能从外面看进程表 —— 没有
   * 这一条，用户能看到的只有下一次状态轮询里的「未运行」，原因一个字都没有，
   * 正是「莫名退出」这个说法的来源。
   *
   * 重新拉起前先停掉上一次的监督器，否则它会一直盯着旧会话、把新进程当成
   * 「旧的那个回来了」。 */
  startKeepAliveWatch({
    host,
    mainPy: plan.mainPy,
    configuredPort: ctx.configuredPort,
    logs: { out: kaOutLog, err: kaErrLog },
    isStopped: () => st.stopRequested === true,
    note,
  });
  return result;
}
