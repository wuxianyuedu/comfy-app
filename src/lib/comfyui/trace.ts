/**
 * `trace.ts` — ComfyUI 原始回执通道（trace.log）
 * ===========================================================================
 *
 * 用途（ISSUE #216）：出问题时用户只看到「✗ 生成失败：未找到生成结果」这样一句
 * 结论，而**没有**任何 ComfyUI 侧的原始证据——comfy-cli 的 stdout/stderr、
 * 结构化的执行错误、/history 里到底有什么、/queue 里还剩什么，全都没落盘。
 * 没有现场就无法定位到底是「CLI 没回传 prompt_id」「history 空」还是
 * 「工作流跑完但输出被丢」。
 *
 * 因此这里开一条**独立于任务日志面板**的通道：把 ComfyUI 路径上的关键事件按
 * `组件 [taskId] 内容` 逐行追加写 `log/comfyui/comfyui-trace.log`。
 *
 * 为什么独立于 `runner-state.ts` 的 `log()`：
 *   - 任务日志要进面板，必须精简（见规范 07 §7.13/§7.14）；这里要的是**完整**，
 *     包括多行 JSON 原文与每个 stdout/stderr 原始 chunk。
 *   - 与 `app-runtime.log` 同属「追加写 + 面板可轮询」的 runtime 家族（规范 07
 *     §7.11），但更底层：COMfyUI 通信层所有原始回执，与业务操作日志解耦，便于
 *     单独归档/上传做支持。
 *   - 行格式与 `comfyui-runtime.log` 等 runtime 一致：
 *     `[YYYY-MM-DD HH:mm:ss.mmm] [级别] [子组件] 组件 [taskId] 内容`
 *     （子组件为 `cli` / `ws` / `http` / `history` / `session`，见 {@link TraceChannel}），
 *     同一文件按需再细分。
 *
 * 硬约束：
 *   - **写入失败绝不阻塞或抛出**：trace 是诊断通道，不能因为磁盘/权限把生成带崩。
 *   - **内容显式截断**：单行上限 {@link TRACE_MAX_LINE}，超出标记 `…(truncated)`，
 *     避免一个巨大 payload 把文件写成几 MB。
 *   - **路径来自 `log-paths`**（唯一事实来源），不在本文件手拼 `log/` 目录。
 */
// §18.4 三选一：本模块走第三类（纯 Node 宿主）——依赖登记在
// `tests/lib-node-only-declarations.test.ts` 的 `PURE_NODE_HOSTS`。
// 顶层值 import 只有 Node 内建 `fs` / `path`；`~/lib/log/log-paths` 是
// server-only 侧模块，因此改由**加载即 fire-and-forget 的动态 import** 填
// `traceLogPathRef`——本模块的诊断契约第一条就是「写入失败绝不阻塞业务」，
// 首启动窗口内路径未 ready 时 trace 静默 skip，与旧行为一致。纯 Node 宿主
// 侧（未来 `scripts/executor-host.mjs`）可在自己的入口调 `configureTraceLogPath`
// 显式注入路径，不依赖那条 dynamic import（那条会撞 server-only throw、
// 由 `.catch(() => undefined)` 咽下、`traceLogPathRef` 保持 null、trace 静默）。
import fs from "node:fs";
import path from "node:path";

import { isRecord } from "~/lib/is-record";
import { redactSecretShaped } from "~/lib/core/redact-secret";
import { formatLocalStamp } from "~/lib/time-format";
import { TRACE_LINE_MAX, clampText } from "~/lib/text-clamp";

/** 由动态 import 或 `configureTraceLogPath` 填充；未 ready 时 `trace()` 静默 skip。 */
let traceLogPathRef: string | null = null;

/** 显式注入 trace 落盘路径。executor host（P3 §5 第 2 期）在 boot 时调用，
 *  避免走默认的 dynamic import → 撞 server-only throw 后静默 skip 的路径。 */
export function configureTraceLogPath(p: string): void {
  traceLogPathRef = p;
}

// 加载即拉 log-paths，把「唯一的日志路径常量」填进 traceLogPathRef。
// 失败（比如纯 Node 里 server-only 抛）就咽下——本模块契约是「写不进去不阻塞业务」，
// 静默 skip 与旧行为对齐。
void import("~/lib/log/log-paths")
  .then((m) => {
    traceLogPathRef ??= m.COMFYUI_TRACE_LOG;
  })
  .catch(() => {
    /* 静默：诊断通道不得把业务带崩 */
  });

/** trace 子组件：同一 trace 文件中用来区分消息来自哪条通道。 */
export type TraceChannel = "cli" | "ws" | "http" | "history" | "session";

/**
 * 单行内容上限（字符）。JSON 原文按此截断，避免把诊断文件写成数十 MB。
 *
 * 取值来自 `~/lib/text-clamp` 的 {@link TRACE_LINE_MAX}（受**诊断文件体积**
 * 约束 —— 与「给人读的一行」的 600 是两条不同的预算，见 §16.2.4.48）。
 * 本常量保留原名，便于既有测试与调用处继续引用。
 */
export const TRACE_MAX_LINE = TRACE_LINE_MAX;

/** 本地时间戳（`YYYY-MM-DD HH:mm:ss.mmm`）—— 与 runtime 家族日志同口径，
 *  定义收在 `~/lib/time-format` 的 `formatLocalStamp`。 */
function localTimestamp(): string {
  return formatLocalStamp(new Date(), { millis: true });
}

/** 把任意值转成可读文本（对齐规范 07 §7.10：Error 取 stack，循环引用兜底）。 */
export function traceStringify(value: unknown): string {
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof Error) {
    return `${value.name}: ${value.message}\n${value.stack ?? ""}`;
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      /* 循环引用 / BigInt 等：退化为带类型的占位，避免 "[object Object]" */
      return `[unserializable ${Object.prototype.toString.call(value)}]`;
    }
  }
  if (typeof value === "symbol") {
    return Symbol.prototype.toString.call(value);
  }
  if (typeof value === "function") {
    return `[function ${value.name || "anonymous"}]`;
  }
  /* 此处 value 已是 number/boolean/bigint（其余分支均已 return）。 */
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return "";
}

/** 单行截断（保留头部，尾注原始长度 —— 诊断通道最想知道「被切了多少」）。 */
function clampLine(text: string): string {
  return clampText(text, {
    maxLength: TRACE_MAX_LINE,
    annotation: `truncated, 原始 ${text.length} 字符`,
  });
}

/* ── 异步批量写 + 按大小轮转（#4227）────────────────────────
 * 旧形态每行走一次同步 `appendFileSync`：WS 每帧、comfy-cli stdout/stderr 每个
 * chunk 都在热路径上，出图高峰的同步 IO 会阻塞事件循环（#3369 的同步 zip 冻结
 * 事件循环是同族先例）；且单文件 append-only 无轮转，长会话无界增长。
 * 现形态：行进内存队列，微任务延迟合并成一次异步 appendFile；超过单文件上限
 * 就把当前文件挪成 `.1`（只保留一代），本拍写新文件。「写入失败绝不阻塞业务」
 * 的契约不变——失败行就地丢弃，只 swallow。 */
const TRACE_ROTATE_BYTES = 16 * 1024 * 1024;
/** 轮转阈值独立成可写变量：用例经 {@linkcode configureTraceRotateBytesForTest}
 *  注入小阈值，真实轮转不必写 16MB 数据。 */
let traceRotateBytes = TRACE_ROTATE_BYTES;

/** 只给用例：注入轮转阈值（不落库、不入全局——单测自己的临时目录里验）。 */
export function configureTraceRotateBytesForTest(bytes: number): void {
  traceRotateBytes = bytes;
}
/** 队列项自带目的地：`configureTraceLogPath` 切换后，切换前排队的行仍落到
 *  它们产生时约定的文件（「覆盖生效、旧文件不追加」的契约由它兑现）。 */
let pendingEntries: Array<{ line: string; path: string }> = [];
let flushScheduled = false;
/** 串行化 flush：并发 appendFile 会乱序，链式排队保证写入顺序与产生顺序一致。 */
let flushChain: Promise<void> = Promise.resolve();

function scheduleFlush(): void {
  if (flushScheduled) {
    return;
  }
  flushScheduled = true;
  setTimeout(() => {
    flushScheduled = false;
    flushChain = flushChain.then(() => flushTraceLines()).catch(() => undefined);
  }, 0);
}

async function appendWithRotate(tracePath: string, chunk: string): Promise<void> {
  const dir = path.dirname(tracePath);
  await fs.promises.mkdir(dir, { recursive: true });
  const stat = await fs.promises.stat(tracePath).catch(() => null);
  if (stat !== null && stat.size >= traceRotateBytes) {
    // 只保留一代：旧 .1 直接被本次轮转覆盖，总量有界（≤ 2 × 上限）。
    await fs.promises.rename(tracePath, `${tracePath}.1`).catch(() => undefined);
  }
  await fs.promises.appendFile(tracePath, chunk, "utf8");
}

async function flushTraceLines(): Promise<void> {
  const batch = pendingEntries;
  pendingEntries = [];
  if (batch.length === 0) {
    return;
  }
  // 连续同目的地的行合并成一次 append（批量的意义）；跨目的地的边界处各写各的。
  // **逐组容错**（#4227 复盘）：一个坏目的地（只读盘 / 路径被占 / ENOTDIR）只丢
  // 自己那一组，不许把同批里其它目的地的行一起带走。
  let group: { chunk: string; path: string } | null = null;
  for (const entry of batch) {
    if (group !== null && group.path === entry.path) {
      group.chunk += entry.line;
      continue;
    }
    if (group !== null) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- 逐组串行是语义本身：写入顺序必须与产生顺序一致（链式 flush 只保证批间序，批内靠这里的 await）
        await appendWithRotate(group.path, group.chunk);
      } catch {
        /* catch-ignore: trace 写入失败绝不阻塞业务主流程（可能是只读盘 / 路径被占）。 */
      }
    }
    group = { chunk: entry.line, path: entry.path };
  }
  if (group !== null) {
    try {
      await appendWithRotate(group.path, group.chunk);
    } catch {
      /* catch-ignore: trace 写入失败绝不阻塞业务主流程（可能是只读盘 / 路径被占）。 */
    }
  }
}

/** 只给用例：立即排空队列（不等 0ms 定时器），返回排空后的链。 */
export async function flushTraceForTest(): Promise<void> {
  flushChain = flushChain.then(() => flushTraceLines()).catch(() => undefined);
  return flushChain;
}

/**
 * 追加写一条 trace。`taskId` 可为空（会话级事件，如协议探测/连接会话）。
 *
 * `blocked` 用于跳过循环引用对象——JSON.stringify 失败后至少不让结果为空。
 */
export function trace(
  channel: TraceChannel,
  taskId: string | null,
  message: unknown,
  meta?: Record<string, unknown>,
): void {
  try {
    // 动态 import 尚未落地 / 纯 Node 未 configure → 静默 skip。
    // 与「trace 是诊断通道、绝不因写入失败崩业务」的原契约一致。
    const tracePath = traceLogPathRef;
    if (tracePath === null) {
      return;
    }
    // 唯一脱敏实现（规范 07 §7.18.2.1）：本通道直写文件、不经 pino，
    // 因此必须在写入边界自己过一次值形状守卫，否则原始回执里的密钥（路径上的
    // Authorization / token、工作流里的 apiKey 参数）会明文落盘。
    const text = clampLine(traceStringify(redactSecretShaped(message)));
    const metaText =
      meta && Object.keys(meta).length
        ? ` ${clampLine(JSON.stringify(redactSecretShaped(meta)))}`
        : "";
    const line = `[${localTimestamp()}] [INFO] [trace] ${channel} [${taskId ?? "-"}] ${text}${metaText}\n`;
    pendingEntries.push({ line, path: tracePath });
    scheduleFlush();
  } catch {
    /* catch-ignore: trace 写入失败绝不阻塞业务主流程（可能是只读盘 / 路径被占）。 */
  }
}

/* ── 结构化回执的摘要（供任务日志面板使用，避免刷屏）────────────────────
 * 完整原文进 trace 文件，面板只给「一段就能看懂」的摘要（规范 07 §7.14：
 * 周期性/大块输出先聚合再落面板）。 */

/** ComfyUI /history 条目的关键结论，用于「有没有结果」的日志与判定。 */
export type HistoryVerdict = {
  /** `status.completed`（布尔，缺失为 undefined）。 */
  completed?: boolean;
  /** 从 `status.messages` 里取到的 execution_error 说明（有则说明是执行失败）。 */
  executionError?: string;
  /** history 里是否有本 prompt 的条目。 */
  found: boolean;
  /** 条目的 outputs 里有多少个节点带输出。 */
  outputNodeCount: number;
  /** `status.status_str`（`success` / `error` / 缺失）。 */
  statusStr?: string;
};

function nonEmptyArray(v: unknown): v is Array<unknown> {
  return Array.isArray(v) && v.length > 0;
}

/**
 * 从 /history 条目里提炼「有没有结果、为什么没有」的结论（纯函数，便于单测）。
 *
 * 只读 ComfyUI 已文档化的字段：`outputs` 与 `status.status_str`、
 * `status.completed`，以及 messages 里 type 为 execution_error 的那条
 * 所带的 exception_message。
 */
export function historyTraceSummary(
  promptId: string,
  hist: Record<string, unknown> | null | undefined,
): HistoryVerdict {
  const candidate = hist && promptId ? hist[promptId] : undefined;
  const entry = isRecord(candidate) ? candidate : undefined;
  if (!entry) {
    return { found: false, outputNodeCount: 0 };
  }
  const rawOutputs = entry.outputs;
  const outputs = isRecord(rawOutputs) ? rawOutputs : {};
  const rawStatus = entry.status;
  const status = isRecord(rawStatus) ? rawStatus : {};
  const messages = status.messages;
  let executionError: string | undefined;
  if (Array.isArray(messages)) {
    for (const msg of messages) {
      if (!Array.isArray(msg) || msg[0] !== "execution_error") {
        continue;
      }
      const payload: unknown = msg[1];
      const ex = isRecord(payload) ? (payload.exception_message ?? payload.message) : undefined;
      if (typeof ex === "string" && ex.trim()) {
        executionError = ex;
        break;
      }
    }
  }
  return {
    found: true,
    outputNodeCount: Object.keys(outputs).length,
    ...(typeof status.status_str === "string" ? { statusStr: status.status_str } : {}),
    ...(typeof status.completed === "boolean" ? { completed: status.completed } : {}),
    ...(executionError === undefined ? {} : { executionError }),
  };
}

/**
 * 从 /history 条目里收集「哪些节点产出了什么键」——失败排查最常问的一句是
 * 「跑完了，但输出去哪了」。这里列出每个带输出的节点与它输出的键名，
 * 以及是否有节点存在但 outputs 为空。
 */
export function historyOutputKeys(
  hist: Record<string, unknown> | null | undefined,
  promptId: string,
): Array<{ keys: Array<string>; nodeId: string }> {
  const candidate = hist && promptId ? hist[promptId] : undefined;
  const entry = isRecord(candidate) ? candidate : undefined;
  const outputs = entry?.outputs;
  if (typeof outputs !== "object" || outputs === null) {
    return [];
  }
  return Object.entries(outputs).map(([nodeId, v]) => ({
    nodeId,
    keys: isRecord(v) ? Object.keys(v) : [],
  }));
}

/** /queue 快照摘要（在飞 + 排队 的 prompt_id 列表），用于「任务还在跑吗」。 */
export function queueTraceSummary(qd: unknown): {
  pending: Array<string>;
  running: Array<string>;
} {
  /* ComfyUI /queue 的条目是 `[number, prompt_id, prompt, extra, outputs]` 元组；
   *  也曾出现过 `{prompt_id}` 对象形态（第三方构建），两种都认。 */
  const pick = (v: unknown): Array<string> => {
    if (!nonEmptyArray(v)) {
      return [];
    }
    const ids: Array<string> = [];
    for (const it of v) {
      if (Array.isArray(it)) {
        if (typeof it[1] === "string" && it[1]) {
          ids.push(it[1]);
        }
      } else if (it !== null && it !== undefined && typeof it === "object") {
        /* SAFETY: 类型断言已复核 */
        const id = (it as { prompt_id?: unknown }).prompt_id;
        if (typeof id === "string" && id) {
          ids.push(id);
        }
      }
    }
    return ids;
  };
  /* SAFETY: 类型断言已复核 */
  const o = (qd ?? {}) as {
    queue_pending?: unknown;
    queue_running?: unknown;
  };
  return { running: pick(o.queue_running), pending: pick(o.queue_pending) };
}
