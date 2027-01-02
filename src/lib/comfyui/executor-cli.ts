/**
 * `executor-cli.ts` — comfy-cli 执行路径（**两种格式统一**）
 * ===========================================================================
 *
 * comfy-cli 提交路径。本模块提供：
 *   - {@link cliProcs}          正在运行的 comfy-cli 子进程表（供取消）
 *   - {@link executeViaComfyCli} 工作流提交 + stdout 事件收割
 *   - {@link applyRawOverrides}  把 canvas 的 workflowInputs 注入 raw json
 *
 * **两种格式都经 comfy-cli**（`comfy run --workflow` 两种都吃：API 格式是它的
 * 默认输入，UI-format 由它自动做权威的 UI→API 转换并展开子图）：
 *   - RAW 原件：注入画布覆盖 → 剔除无后端实现的纯 UI 控制节点 → 交 cli；
 *   - API 图  ：剔除 bypass / 静音 / 纯前端节点并穿透连线（见 execution-graph）
 *               → 交 cli **直接提交**。
 * 统一的好处是提交、校验错误、日志口径只有一套（此前 API 走 postPrompt，
 * 同一份工作流换个格式就有不同的报错文案）。
 *
 * 成功/失败统一走 executor-finalize 的收口。
 *
 * @module comfyui/executor-cli — comfy-cli 执行路径（**两种格式统一**）
 */
// §18.4 三选一：本模块走第三类（纯 Node 宿主），依赖登记在
// `tests/lib-node-only-declarations.test.ts` 的 `PURE_NODE_HOSTS`。
// 三条 server-only 侧静态值 import（logger / taskRepository / resolveComfyBase）
// 全改成 lazy：logger 走**加载即 fire-and-forget + module-level ref + 静默
// skip**（诊断通道），taskRepository / resolveComfyBase 在 `executeViaComfyCli`
// 顶部一次性 resolve、下游 closure 沿用原名（关键路径，拿不到 → reject）。
// Node 内建 child_process / fs / path 值 import 保留（本模块 spawn comfy-cli
// 子进程 + 读写临时工作流文件）。
// ⚠️ 传递闭包：`./client` 与 `../core/repository` 各自仍静态引 server-only 侧
// （logger → app-runtime-log → server-only throw、repository 直接 server-only），
// 登记进 PURE_NODE_HOSTS 是「标方向 + 消化 unguarded」，不是「本模块已能在纯
// Node 里加载」——那要等 client / repository / app-runtime-log 各自拆完。
import { errorText } from "~/lib/error-message";
import { sqliteAwareErrorText } from "~/lib/sqlite/sqlite-error";
import { getSettingsSync } from "../app-settings/app-settings.server";
import { fireAndForget } from "~/lib/async/async-action";
import { tailWindow } from "~/lib/page-window";
import { spawn, type ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { comfyCliInterpreter, comfyCliMissingHint } from "./comfy-cli-python";
import { state, log, appendRawCli, isCancellingHere } from "./runner-state";
import type { Job } from "./runner-state";
import { complete, fail, failTimeout } from "./executor-finalize";
import {
  createCliEnvelopeParser,
  createCliFinisher,
  createCliStderrSink,
  type CliEnvelopeParser,
  type EnvelopeParserDeps,
  type StderrSink,
} from "./executor-cli-stream";
import { trace } from "./trace";
import { COMFYUI_DEFAULT_PORT, LOOPBACK_HOST } from "../endpoints";
import {
  cliWarn,
  killCliTree,
  progressPersistWarned,
  registerCliProc,
  resolveBaseFn,
  resolveTaskRepo,
  unregisterCliProc,
  type TaskRepoForCli,
} from "./executor-cli-deps";
import { buildComfyCliRunArgs, cliWatchdogMs, sanitizeOutputNodeIds } from "./executor-cli-args";
import { prepareCliWorkflow } from "./executor-cli-workflow";

/** 一次执行的进程内进度：看门狗 / 收口 / 进程事件三者共享同一份状态。 */
type CliRunState = { promptId: string | null; settled: boolean };

function parseComfyTarget(base: string): { host: string; port: number } {
  let host = LOOPBACK_HOST;
  let port = COMFYUI_DEFAULT_PORT;
  try {
    const u = new URL(base);
    host = u.hostname === "localhost" ? LOOPBACK_HOST : u.hostname;
    port = Number.parseInt(u.port) || COMFYUI_DEFAULT_PORT;
  } catch {
    /* catch-ignore: keep defaults */
  }
  return { host, port };
}
/* 提前检查 Python 解释器是否存在，避免把原始 ENOENT 抛给用户。
 * 判据用**文件**而不是环境变量（§1.5 / §7.6 的取向：环境开关会撒谎，文件内容
 * 不会）——`pnpm-lock.yaml` 是产物护栏明令不许随包的形状
 * （`check-standalone-contents.cjs` 的「门禁锁文件」），所以它只在真检出里在。
 * **不能**拿 `scripts/dev-launcher.mjs` 当判据：那份是运行期脚本，随桌包载荷一起出去。 */
async function ensureCliPython(taskId: string, py: string): Promise<boolean> {
  try {
    await fs.access(py, fs.constants.F_OK);
    return true;
  } catch {
    const inCheckout = await fs
      .access(path.join(process.cwd(), "pnpm-lock.yaml"), fs.constants.F_OK)
      .then(() => true)
      .catch(() => false);
    const hint = comfyCliMissingHint({ inCheckout });
    log(taskId, "error", `未找到 comfy-cli Python 解释器：${py}\n${hint}`);
    fireAndForget(fail(taskId, "", `未找到 comfy-cli Python 解释器：${py}`), (e) => {
      cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `fail(${taskId}) 缺解释器收口异常`)}`);
    });
    return false;
  }
}
function logCliLaunch(params: {
  args: Array<string>;
  host: string;
  isRaw: boolean;
  port: number;
  py: string;
  taskId: string;
  tmpFile: string;
}): void {
  const { args, host, isRaw, port, py, taskId, tmpFile } = params;
  /* 把真实的 comfy-cli 命令打进日志：用户（以及支持现场）能直接从日志面板
   * 复现这次调用，不必去翻 devtools。 */
  log(
    taskId,
    "info",
    `comfy-cli 执行${isRaw ? " raw 工作流（UI→API 转换）" : " API 工作流"}（${host}:${port}）`,
  );
  /* 客户端标识不再随提交下发（见 buildComfyCliRunArgs 的注释）；
   * ComfyUI 侧对账用的 client_id 由 comfy-cli 在 `queued` 事件里回报，
   * executor-cli-stream 的提交成功日志行会把它带出来。 */
  // 打完整解释器路径而不是裸 `python.exe`：这一行的用途是「照着复现这次调用」，
  // 而解释器落在哪（设置项 / 项目根 venv）正是复现时最容易搞错的一件事。
  log(taskId, "info", `  ${py} ${args.join(" ")}`);
  /* 把完整命令行写进 trace，便于在支持现场原样复现。 */
  trace("cli", taskId, "启动 comfy-cli", {
    bin: py,
    args,
    host,
    port,
    workflowFile: tmpFile,
  });
  /* 起进程前显式打一行：让用户在（可能很慢的）Python 启动之前先看到
   * "→ 启动" 标记。没有这行时，raw 提交后的首条日志是
   * "comfy-cli 执行 raw 工作流" 加一段长静默，看起来和卡死没有区别。 */
  log(
    taskId,
    "info",
    isRaw
      ? `→ 启动 comfy-cli 进程（raw UI-format → API 转换）`
      : `→ 启动 comfy-cli 进程（API 图直接提交）`,
  );
}
/* `PYTHONUNBUFFERED=1`：非 TTY 的管道上 python 的 stdout 是**块缓冲**，事件会
 * 成批迟到。实测后果不是「不好看」而是两条真缺陷——`prompt_id` 与 progress
 * 要到收尾才落库，于是进度条整轮停在 0%，而这行 `RUNNING` 且 `promptId` 为空
 * 的记录一度落在两条 sweeper 的判据之外。打开行缓冲让事件实时到，回收侧的
 * 「两轮观察」才有可信的时间窗。
 * 两个编码项是给 **Python 自己**的，不是给我们这侧的 stream 解码：
 * 中文 Windows 的 ANSI 代码页是 GBK/CP936，Python 在非 ASCII locale 下默认
 * `sys.stdout` 与 `open()` 都跟着 locale 走。实测两种坏法：
 *   · stdout 按 GBK 编码 → 我们 `child.stdout.setEncoding("utf-8")` 解出乱码，
 *     `[comfy-cli 原始]` 行与 prompt 中文进日志就是坏的；
 *   · 更狠的一条：**`PYTHONIOENCODING=utf-8` 修不了它** —— `open()` 仍按 GBK 读，
 *     读我们写出的 UTF-8 工作流文件（含中文 prompt）直接 `UnicodeDecodeError`、
 *     exit=1 任务失败。只有 `PYTHONUTF8=1`（UTF-8 模式）能让 stdio 与 `open()`
 *     两边都锁 UTF-8。
 * 两个都给：`PYTHONUTF8` 管全局（含文件读），`PYTHONIOENCODING` 再显式钉死 stdio，
 * 与 `lifecycle-launch.ts` 给 ComfyUI 本体那一份同形（那里为 emoji 崩溃立的口径）。
 * 判据见 `tests/comfy-cli-python-utf8.test.ts`。 */
function buildCliSpawnEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DO_NOT_TRACK: "1",
    COMFY_CLI_NO_TELEMETRY: "1",
    PYTHONUNBUFFERED: "1",
    PYTHONUTF8: "1",
    PYTHONIOENCODING: "utf8",
  };
}

function armCliWatchdog(params: {
  child: ChildProcess;
  runState: CliRunState;
  taskId: string;
  timeoutMs: number | undefined;
}): ReturnType<typeof setTimeout> {
  const { child, runState, taskId, timeoutMs } = params;
  return setTimeout(() => {
    if (runState.settled) {
      return;
    }
    /* 取消路径已经接管这个任务：杀进程与终态都归取消收口，
     * 看门狗不再把同一轮判成「执行超时」抢写 FAILED。这里不落 settled，
     * 让随之而来的 close 事件走「已随取消退出」的收口。 */
    if (isCancellingHere(taskId)) {
      return;
    }
    runState.settled = true;
    killCliTree(taskId, child);
    unregisterCliProc(taskId);
    fireAndForget(
      failTimeout(taskId, runState.promptId ?? "", "comfy-cli 执行超时（看门狗）"),
      (e) => {
        cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `failTimeout(${taskId}) 看门狗收口异常`)}`);
      },
    );
  }, cliWatchdogMs(timeoutMs));
}

function createPromptIdHandler(params: {
  promptToTask: Map<string, string>;
  runState: CliRunState;
  taskId: string;
  taskRepository: TaskRepoForCli;
}): EnvelopeParserDeps["onPromptId"] {
  const { promptToTask, runState, taskId, taskRepository } = params;
  return (id: string) => {
    runState.promptId = id;
    promptToTask.set(id, taskId);
    /* 记 promptId 同样是「只在非终态行生效」的 compare-and-set：comfy-cli
     *  回传 prompt_id 之前，reaper 完全可能已按「QUEUED 超时 + 无 promptId」
     *  判过终态。此时若把行标回 RUNNING，终态就被改写、SSE 已关的流不会
     *  重开，用户看到的是永远「生成中…」。更新失败即说明本任务不再归我们，
     *  后续流程照旧由 reaper 的对账负责。 */
    void taskRepository
      .markRunning(taskId, id)
      .then((updated) => {
        if (!updated) {
          log(taskId, "warn", "任务已由其它路径收口，忽略本次 prompt_id 回传（不再改写终态）");
        }
      })
      .catch((markError: unknown) => {
        /* 落库失败要看得见：上面 updated=false 是 CAS 让位
         * （业务性，已 warn）；这里接的是 promise **拒绝**——SQLite busy 等
         * 真故障会让行停在 QUEUED/promptId=null，reaper 的「QUEUED 超时且无
         * promptId」规则可能把正在执行的任务误判孤儿。低频事件，逐条留痕。 */
        log(
          taskId,
          "warn",
          `markRunning 落库失败（状态推进受阻）：${sqliteAwareErrorText(markError, "markRunning 落库")}`,
        );
      });
  };
}

function createProgressHandler(params: {
  taskId: string;
  taskRepository: TaskRepoForCli;
}): EnvelopeParserDeps["onProgress"] {
  const { taskId, taskRepository } = params;
  return (
    progress: number,
    node?: {
      classType?: string;
      id: string;
      label?: string;
      max: number;
      value: number;
    },
  ) => {
    /* 进度同样落库（P3 §5 ADR §13-3C D1/D3）：SSE 已单源化走 DB，cli 路径
     *  的进度事件此前只发进程内 emitter——host 模式下界面全程 0% 的根因。
     *  CAS 语义在 updateProgress 内部（终态行不再改写），这里 fire-and-forget，
     *  形态对齐上方 onPromptId 的 markRunning 调用。 */
    void taskRepository.updateProgress(taskId, progress, node).catch((progressError: unknown) => {
      /* 进度落库失败要看得见：进度事件高频，只记每个任务的
       * 第一次失败防刷屏；持续失败时界面进度静默停在旧值，这条 warn 是唯一线索。 */
      if (!progressPersistWarned.has(taskId)) {
        progressPersistWarned.add(taskId);
        if (progressPersistWarned.size > 500) {
          progressPersistWarned.clear();
        }
        log(
          taskId,
          "warn",
          `进度落库失败（界面进度将停在旧值）：${sqliteAwareErrorText(progressError, "进度落库")}`,
        );
      }
    });
  };
}

function attachCliProcessExitHandlers(params: {
  child: ChildProcess;
  guard: ReturnType<typeof setTimeout>;
  runState: CliRunState;
  stderrSink: StderrSink;
  stdoutParser: CliEnvelopeParser;
  taskId: string;
}): void {
  const { child, guard, runState, stderrSink, stdoutParser, taskId } = params;
  child.on("close", (code) => {
    clearTimeout(guard);
    unregisterCliProc(taskId);
    if (runState.settled) {
      return;
    }
    runState.settled = true;
    /* 用户取消杀掉的退出不是故障：退出码非 0 且无 envelope 正是
     * 「被 killProcessTree 收走」的必然形态，不能据此把行写成 FAILED——终态由
     * 取消路径落 CANCELLED。这里只留一行 info 说明退出去向，原文照常由取消
     * 路径的 persistRawCli 落库。 */
    if (isCancellingHere(taskId)) {
      log(taskId, "info", `comfy-cli 已随取消退出（code=${code}），终态由取消路径写入`);
      return;
    }
    const noisy = stderrSink.noisyWarningLines();
    if (noisy > 0) {
      log(
        taskId,
        "warn",
        `[comfy-cli stderr] 另有 ${noisy} 行 Python Deprecation/Syntax 警告（第三方库噪声，与执行结果无关）已省略`,
      );
    }
    const tail = tailWindow(stderrSink.raw().trim().split("\n"), 12).join("\n");
    /* 未收到 envelope 的退出是「结果丢失」的头号嫌疑路径：完整 stderr +
     * 未消费的 stdout 尾部一次性落 trace（面板仍是精简的 12 行）。 */
    trace("cli", taskId, `进程退出 code=${code}（未收到 envelope）`, {
      stderr: stderrSink.raw(),
      stdoutLeftover: stdoutParser.leftover(),
      promptId: runState.promptId,
    });
    log(taskId, "error", `comfy-cli 进程已退出（code=${code}），未收到 envelope 事件`);
    fireAndForget(
      fail(
        taskId,
        runState.promptId ?? "",
        `comfy-cli 异常退出（code=${code}）\n${tail || "(无 stderr)"}`,
      ),
      (e) => {
        cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `fail(${taskId}) 进程退出收口异常`)}`);
      },
    );
  });

  child.on("error", (err) => {
    if (runState.settled) {
      return;
    }
    runState.settled = true;
    clearTimeout(guard);
    unregisterCliProc(taskId);
    trace("cli", taskId, "进程启动失败", { error: err });
    log(taskId, "error", errorText(err, "comfy-cli 启动失败"));
    fireAndForget(
      fail(taskId, runState.promptId ?? "", errorText(err, "comfy-cli 启动失败")),
      (e) => {
        cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `fail(${taskId}) 启动失败收口异常`)}`);
      },
    );
  });
}

export async function executeViaComfyCli(job: Job) {
  // 关键路径依赖在函数入口 resolve 成同名局部（`taskRepository` /
  // `resolveComfyBase`）；下游 closure 沿用旧名，call site 一字不动。
  // 拿不到（未注入 + 纯 Node dynamic import 撞 server-only）→ 本函数直接
  // reject，让 scheduler / enqueue 感知，符合 P3 迁移的启动契约。
  const taskRepository = await resolveTaskRepo();
  const resolveComfyBase = await resolveBaseFn();
  const s = state();
  const { taskId, rawJson } = job;
  /* RAW 原件走 UI→API 转换；没有 rawJson 就是 API 图，直接提交。 */
  const isRaw = rawJson !== null && rawJson !== undefined;
  /* RAW 路径的入口行：让用户在日志面板上直接看出「任务正由哪条路径处理」。
   * 加这行之前，提交后要等第一条 stdout JSON 事件（常在 5–30s 之后，
   * Python venv 启动完）才会安静结束 —— 面板上看不出是在跑还是卡住。 */
  log(
    taskId,
    "info",
    isRaw
      ? `→ executeViaComfyCli 入口（RAW UI-format，由 comfy-cli 做 UI→API 转换）`
      : `→ executeViaComfyCli 入口（API 图，由 comfy-cli 直接提交）`,
  );
  /* 工作流名入日志：执行日志要能自包含地回答「这次跑的是哪个工作流」——
   * 面板标题是客户端从运行登记表拼的，落库的日志行才是可回放/可导出的
   * 现场。入队方（generate 路由 / 工坊运行编排）都带得上；旧任务缺省时
   * 如实显示「未知」。 */
  log(taskId, "info", `工作流：${job.workflowName ?? "（未知）"}`);
  const base = await resolveComfyBase();
  const { host, port } = parseComfyTarget(base);
  log(taskId, "info", `ComfyUI 目标：${host}:${port}（${base}）`);

  const prepared = await prepareCliWorkflow(job, taskId, isRaw);
  if (prepared === null) {
    return;
  }
  const { patched, tmpFile } = prepared;

  const py = comfyCliInterpreter(getSettingsSync().comfyCliPython);
  const outputNodeIds = sanitizeOutputNodeIds(job.outputNodeIds);
  const args = buildComfyCliRunArgs({
    host,
    outputNodeIds,
    port,
    timeoutMs: job.timeoutMs,
    workflowFile: tmpFile,
  });
  if (outputNodeIds !== undefined) {
    /* 部分执行（comfy-cli v1.24.0）：只跑这些输出节点及其依赖子图 —— 调试时把
     * 大工作流拆成「只跑可疑输出分支」，快速二分故障在上游还是某条输出链路。 */
    log(
      taskId,
      "info",
      `部分执行：只跑输出节点 ${outputNodeIds.join("、")} 及其依赖子图（--output-node-ids）`,
    );
  }

  if (!(await ensureCliPython(taskId, py))) {
    return;
  }

  logCliLaunch({ args, host, isRaw, port, py, taskId, tmpFile });

  const runState: CliRunState = { promptId: null, settled: false };
  const child = spawn(/*turbopackIgnore: true*/ py, args, {
    cwd: process.cwd(),
    env: buildCliSpawnEnv(),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  registerCliProc(taskId, child);
  log(taskId, "info", `comfy-cli 进程已启动（pid=${child.pid ?? "?"}，等待 stdout…）`);
  trace("cli", taskId, `进程已启动 pid=${child.pid ?? "?"}`);

  const guard = armCliWatchdog({ child, runState, taskId, timeoutMs: job.timeoutMs });

  /* stdout / stderr 的流解析与 envelope 收口都收在 executor-cli-stream.ts：
   * 这些回调此前是内联闭包（合计约 240 行），捕获 promptId / patched /
   * settled，只能起真进程验证。 */
  const finish = createCliFinisher({
    taskId,
    log,
    patched,
    complete: (id, pid) => {
      fireAndForget(complete(id, pid), (e) => {
        cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `complete(${id}) 收口异常`)}`);
      });
    },
    fail: (id, pid, detail, ves) => {
      fireAndForget(fail(id, pid, detail, ves), (e) => {
        cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `fail(${id}) 收口异常`)}`);
      });
    },
    settle: () => {
      if (runState.settled) {
        return false;
      }
      runState.settled = true;
      clearTimeout(guard);
      unregisterCliProc(taskId);
      /* 临时工作流文件的生命周期到收口为止：comfy-cli 启动时读入，
       * 之后不再需要——所有收口路径（complete/fail/看门狗/进程退出）都汇聚到
       * 这一个 settle。best-effort：Windows 上句柄未放时会 EBUSY，残留交给
       * reaper 的 pruneTempWorkflowFiles 兜底。 */
      void fs.rm(tmpFile, { force: true }).catch(() => undefined);
      return true;
    },
    promptId: () => runState.promptId,
  });

  child.stdout.setEncoding("utf8");
  const stdoutParser = createCliEnvelopeParser({
    taskId,
    log,
    rawCli: appendRawCli,
    patched,
    finish,
    onPromptId: createPromptIdHandler({
      promptToTask: s.promptToTask,
      runState,
      taskId,
      taskRepository,
    }),
    onProgress: createProgressHandler({ taskId, taskRepository }),
  });
  child.stdout.on("data", stdoutParser.sink);

  // 实时透传 stderr：Python 的 traceback 一出现就进面板，而不是只在 close() 时汇总。
  // 行数上限 60（真实 traceback 一般 < 40 行）；click/Python 的
  // DeprecationWarning 噪声不占额度、计数后由 close 汇总，避免把真正的
  // 错误堆栈挤出面板。单行截断放宽到 400 字符（traceback 的路径很长）。
  // stderrSink.raw() 始终完整累积，close 时的 tail 汇总不受行数上限影响。
  const stderrSink = createCliStderrSink({ taskId, log, rawCli: appendRawCli });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", stderrSink.sink);

  attachCliProcessExitHandlers({ child, guard, runState, stderrSink, stdoutParser, taskId });
}

/* #6444 拆件：依赖接缝 / 参数 / 工作流准备三份原样再导出，
 * `~/lib/comfyui/executor-cli` 的导入面零改动。 */
export { applyRawOverrides } from "./raw-overrides";
export { buildComfyCliRunArgs, sanitizeOutputNodeIds } from "./executor-cli-args";
export {
  cliProcs,
  configureExecutorCli,
  loadRealTaskRepo,
  pruneTempWorkflowFiles,
  TEMP_WORKFLOW_MAX_AGE_MS,
} from "./executor-cli-deps";
export type {
  ExecutorCliDeps,
  LoggerLike,
  ResolveComfyBaseFn,
  TaskRepoForCli,
} from "./executor-cli-deps";
