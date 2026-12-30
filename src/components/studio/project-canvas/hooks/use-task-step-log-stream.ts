"use client";

/**
 * useTaskStepLogStream —— 监听单个任务的执行步骤日志流（SSE）。
 * 独立成 hook（规范 17 / 硬规则 10）：EventSource 是浏览器原生请求，视图不该 hand-manage
 * 连接/帧解析/关流。终态帧只作触发器、去向 DB 要权威结论（#733）；20s 无活动提示与连接同源一并托管。
 */
import { useEffect, useRef, useState } from "react";
import { useInterval } from "~/components/ui/use-interval";
import { isPlainRecord } from "~/lib/is-record";
import { tailWindowAppend } from "~/lib/page-window";
import { beginStaleRun } from "~/lib/stale-run";
import type { ValidationError } from "~/lib/comfyui/validation";
import { isTerminalFailureTaskStatus } from "~/lib/task-state";
import { fetchTaskStatus } from "~/lib/task-cancel-client";
import { getNodeIdByTaskId } from "../active-task";
import type { StepLogEntry } from "../step-log-cache";
import {
  appendStepLog,
  clearStepLogPanelState,
  loadStepLogPanelState,
  MAX_LOGS_PER_TASK,
  patchStepLogMeta,
  setStepLogValidationErrors,
} from "../step-log-cache";

/** `/api/tasks/[id]/stream` 的 SSE 帧的运行时形状 —— 只含本面板消费的字段。
 *  `JSON.parse` 产出 `unknown`；下面逐个收窄字段后再用。 */
type SseFrame = {
  entry?: unknown;
  error?: unknown;
  progress?: unknown;
  status?: unknown;
  type?: unknown;
  validationErrors?: unknown;
  workflowName?: unknown;
};

const STEP_LOG_LEVELS: ReadonlyArray<StepLogEntry["level"]> = [
  "info",
  "progress",
  "warn",
  "error",
  "success",
];

/* 「这个终态要不要补一条 error 日志行」的判据：失败类状态才补（见状态帧那一支）。 */
const FAILURE_STATUSES: ReadonlySet<string> = new Set(["FAILED", "ERROR", "CANCELLED"]);

function isStepLogLevel(v: unknown): v is StepLogEntry["level"] {
  return (STEP_LOG_LEVELS as ReadonlyArray<unknown>).includes(v);
}

/** `JSON.parse` 产出 `unknown`：是普通对象才按帧字段继续收窄。 */
function isSseFrame(v: unknown): v is SseFrame {
  return isPlainRecord(v);
}

function isStepLogEntry(v: unknown): v is StepLogEntry {
  if (!isPlainRecord(v)) {
    return false;
  }
  return (
    typeof v["t"] === "number" &&
    typeof v["msg"] === "string" &&
    isStepLogLevel(v["level"]) &&
    (v["client"] === undefined || typeof v["client"] === "boolean") &&
    (v["src"] === undefined || typeof v["src"] === "string")
  );
}

function isValidationError(v: unknown): v is ValidationError {
  if (!isPlainRecord(v)) {
    return false;
  }
  return (
    typeof v["nodeId"] === "string" &&
    typeof v["classType"] === "string" &&
    typeof v["field"] === "string" &&
    typeof v["message"] === "string"
  );
}

function isValidationErrorList(v: unknown): v is Array<ValidationError> {
  if (!Array.isArray(v)) {
    return false;
  }
  return v.every((item: unknown) => isValidationError(item));
}

/** 把失败原因补成一条 error 日志行（横幅之外，时间线里也看得见，#378）。
 *  纯函数 + 显式 next：去重在 updater 之外完成，避免在 setState updater 里做副作用
 *  （StrictMode 下 updater 可能被调用两次）。 */
function withFailureLogLine(
  prev: Array<StepLogEntry>,
  reason: string,
  now: number,
): Array<StepLogEntry> {
  if (!reason) {
    return prev;
  }
  const text = `✗ 生成失败：${reason}`;
  const last = prev.at(-1);
  /* 末行已是同因错误（服务端自己写过 ✗ 生成失败）→ 不重复追加。 */
  if (last?.level === "error" && typeof last.msg === "string" && last.msg.includes(reason)) {
    return prev;
  }
  return [...prev, { t: now, level: "error", msg: text, client: true }];
}

/** 把上面那条日志行同时写进（跨卸载存活的）缓存与 state。 */
function appendFailureLogLine(
  taskId: string,
  reason: string,
  setLogs: React.Dispatch<React.SetStateAction<Array<StepLogEntry>>>,
): void {
  const t = Date.now();
  appendStepLog(taskId, {
    t,
    level: "error",
    msg: `✗ 生成失败：${reason}`,
    client: true,
  });
  setLogs((prev) => withFailureLogLine(prev, reason, t));
}

function applyLogFrame(
  tid: string,
  entry: StepLogEntry,
  setLogs: React.Dispatch<React.SetStateAction<Array<StepLogEntry>>>,
): void {
  appendStepLog(tid, entry);
  setLogs((prev) => {
    if (prev.some((dup) => dup.t === entry.t && dup.msg === entry.msg)) {
      return prev;
    }
    return tailWindowAppend(prev, entry, MAX_LOGS_PER_TASK);
  });
}

type StateFrameSetters = {
  lastStatusRef: { current: string | null };
  setError: React.Dispatch<React.SetStateAction<string | null>>;
  setLogs: React.Dispatch<React.SetStateAction<Array<StepLogEntry>>>;
  setProgress: React.Dispatch<React.SetStateAction<number>>;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  setValidationErrors: React.Dispatch<React.SetStateAction<Array<ValidationError> | null>>;
};

function patchMetaFromFrame(tid: string, msg: SseFrame): void {
  if (!msg.workflowName && !msg.status) {
    return;
  }
  patchStepLogMeta(tid, {
    workflowName: typeof msg.workflowName === "string" ? msg.workflowName : undefined,
    status: typeof msg.status === "string" ? msg.status : undefined,
    nodeId: getNodeIdByTaskId(tid) ?? undefined,
  });
}

function applyStatusFromFrame(tid: string, msg: SseFrame, setters: StateFrameSetters): void {
  if (typeof msg.status !== "string" || !msg.status) {
    return;
  }
  const st = String(msg.status);
  const pct = Number(msg.progress ?? 0);
  if (setters.lastStatusRef.current !== st) {
    setters.lastStatusRef.current = st;
  }
  setters.setStatus(st);
  if (Number.isFinite(pct)) {
    setters.setProgress(pct);
  }
  if (typeof msg.error === "string") {
    setters.setError(msg.error);
  }
  if (typeof msg.error === "string" && FAILURE_STATUSES.has(st)) {
    appendFailureLogLine(tid, msg.error, setters.setLogs);
  }
}

function applyStateFrame(tid: string, msg: SseFrame, setters: StateFrameSetters): void {
  const rawValidationErrors = msg.validationErrors;
  if (isValidationErrorList(rawValidationErrors)) {
    const ves = rawValidationErrors;
    setStepLogValidationErrors(tid, ves);
    setters.setValidationErrors(ves);
  }
  applyStatusFromFrame(tid, msg, setters);
  patchMetaFromFrame(tid, msg);
}

type TerminalFrameContext = {
  fallback: string;
  guard: ReturnType<typeof beginStaleRun>;
  lastStatusRef: { current: string | null };
  msg: SseFrame;
  setError: React.Dispatch<React.SetStateAction<string | null>>;
  setLogs: React.Dispatch<React.SetStateAction<Array<StepLogEntry>>>;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  tid: string;
};

async function resolveTerminalFrame(ctx: TerminalFrameContext): Promise<void> {
  const { tid, msg, fallback, guard, lastStatusRef, setStatus, setError, setLogs } = ctx;
  const snap = await fetchTaskStatus(tid);
  if (guard.isStale()) {
    return;
  }
  const finalStatus = snap.status;
  const finalError = snap.error;
  const st = finalStatus ?? fallback;
  if (lastStatusRef.current !== st) {
    lastStatusRef.current = st;
  }
  setStatus(st);
  const reason = finalError ?? (typeof msg.error === "string" ? msg.error : null);
  if (reason === null || reason === "") {
    return;
  }
  setError(reason);
  if (isTerminalFailureTaskStatus(st)) {
    appendFailureLogLine(tid, reason, setLogs);
  }
}

export type TaskStepLogStream = {
  /** 清空当前任务的日志（连带跨卸载缓存）。 */
  clear: () => void;
  connected: boolean;
  error: string | null;
  logs: Array<StepLogEntry>;
  progress: number;
  /** 供外部（如取消任务失败回调）写入错误横幅文案。 */
  setError: (value: string | null) => void;
  status: string | null;
  validationErrors: Array<ValidationError> | null;
};

export function useTaskStepLogStream(taskId: string | null): TaskStepLogStream {
  const [logs, setLogs] = useState<Array<StepLogEntry>>([]);
  const [validationErrors, setValidationErrors] = useState<Array<ValidationError> | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  const esRef = useRef<EventSource | null>(null);
  const lastStatusRef = useRef<string | null>(null);
  // 初值 0：真实活动时间戳由各 effect（播种 / onopen / onmessage）写入，
  // 渲染期不调 Date.now()（React Compiler：useRef 初值每次渲染都会求值）。
  const lastActivityRef = useRef<number>(0);
  const loadedForRef = useRef<string | null>(null);

  // 被查看任务一变化就重新从缓存播种。
  useEffect(() => {
    if (taskId === null) {
      return;
    }
    if (loadedForRef.current !== taskId) {
      loadedForRef.current = taskId;
      const cached = loadStepLogPanelState(taskId);
      setLogs(cached?.logs ?? []);
      setValidationErrors(cached?.validationErrors ?? null);
      setStatus(null);
      setProgress(0);
      setError(null);
      lastStatusRef.current = null;
      lastActivityRef.current = Date.now();
    }
  }, [taskId]);

  // 订阅该任务的 SSE 流。
  useEffect(() => {
    if (taskId === null) {
      esRef.current?.close();
      esRef.current = null;
      // 与「无任务 → 连接已关」这一外部系统事实同步（非渲染级联）：
      // 关掉上一条 EventSource 后把连接指示复位。
      // oxlint-disable-next-line react/set-state-in-effect -- 该处同步回写状态是受控派生的刻意写法，不送入渲染循环（规范 §8 边界）
      setConnected(false);
      return;
    }
    const tid = taskId;
    /* 本轮作废守卫（ISSUE #3899）：终态帧后的异步回查在 await 之后才写
     * state —— 期间用户切到别的任务（本 effect 已清理）时，旧任务的结论
     * 不得写进新任务的面板。 */
    const guard = beginStaleRun();
    lastActivityRef.current = Date.now();

    const es = new EventSource(`/api/tasks/${tid}/stream`);
    esRef.current = es;
    setConnected(false);
    es.onopen = () => {
      setConnected(true);
      lastActivityRef.current = Date.now();
    };
    es.onmessage = (ev) => {
      try {
        if (typeof ev.data !== "string") {
          /* SSE 帧不是文本 —— 忽略 */
          return;
        }
        const parsed: unknown = JSON.parse(ev.data);
        if (!isSseFrame(parsed)) {
          return;
        }
        const msg = parsed;
        lastActivityRef.current = Date.now();
        const entry = msg.entry;
        if (msg.type === "log" && isStepLogEntry(entry)) {
          applyLogFrame(tid, entry, setLogs);
        } else if (msg.type === "state") {
          applyStateFrame(tid, msg, {
            lastStatusRef,
            setError,
            setLogs,
            setProgress,
            setStatus,
            setValidationErrors,
          });
        } else if (msg.type === "done" || msg.type === "error") {
          /* 终态帧只当触发器：向 DB 要权威结论，读不到时才退回帧内信息。 */
          const fallback = msg.type === "error" ? "FAILED" : "SUCCEEDED";
          if (typeof msg.error === "string") {
            setError(msg.error);
          }
          es.close();
          esRef.current = null;
          void resolveTerminalFrame({
            tid,
            msg,
            fallback,
            guard,
            lastStatusRef,
            setStatus,
            setError,
            setLogs,
          });
        }
      } catch {
        /* catch-ignore: SSE 帧格式错误 —— 忽略 */
      }
    };
    es.onerror = () => {
      setConnected(false);
    };

    return () => {
      guard.dispose();
      es.close();
      esRef.current = null;
    };
  }, [taskId]);

  /* 20 秒无活动的「卡住」提示：每 10s 检查一次（规范 16 §16.2.4.15）。
   * `useInterval` 把回调放 ref，所以 `status` / `setLogs` 都是新鲜的；
   * `ms: taskId ? 10000 : null` 等价于原来「没有 taskId 就不起定时器」。 */
  useInterval(
    () => {
      const idle = Date.now() - lastActivityRef.current;
      if (idle > 20_000 && status === "RUNNING") {
        const now = Date.now();
        setLogs((prev) => {
          const last = prev.at(-1);
          if (
            last &&
            typeof last.msg === "string" &&
            last.msg.includes("无新日志") &&
            now - last.t < 5000
          ) {
            return prev;
          }
          return tailWindowAppend(
            prev,
            {
              t: now,
              level: "warn",
              msg: "⏳ 已 20s 无新日志，任务可能卡住（详见后端 runner 日志）",
            },
            MAX_LOGS_PER_TASK,
          );
        });
        lastActivityRef.current = now;
      }
    },
    { ms: taskId === null ? null : 10_000, immediate: false },
  );

  const clear = () => {
    if (taskId !== null) {
      clearStepLogPanelState(taskId);
    }
    setLogs([]);
    setValidationErrors(null);
    setStatus(null);
    setProgress(0);
    setError(null);
    loadedForRef.current = null;
  };

  return {
    logs,
    validationErrors,
    status,
    progress,
    error,
    connected,
    setError,
    clear,
  };
}
