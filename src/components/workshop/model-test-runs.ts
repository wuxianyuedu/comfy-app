import { useCallback, useEffect, useRef, useState } from "react";

import { isRecord } from "~/lib/is-record";
import { readStorageItem, removeStorageItem, writeStorageJson } from "~/lib/browser-storage";
import { tailWindow } from "~/lib/page-window";
import { isWorkshopInputType } from "~/lib/workshop/remote-model-adapter";
import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type { TaskLogEntry } from "~/lib/workshop/generation-client";
import type { SeedMode } from "~/lib/workflow/seed-mode";

import type { ModelTestResult, ModelTestUsage } from "./model-test-result";
import type { ChatParameters, ModelTestKind, ModelTestValues } from "./model-test-config";

export type ModelTestRun = {
  /** 本次**实际使用**的 seed（执行侧落库的真实值，随机 / 递增 时 ≠ 输入值；固定时相同）。 */
  actualSeed?: string | undefined;
  chatParameters?: ChatParameters | undefined;
  durationMs: number;
  endpoint?: string | undefined;
  error: string | null;
  id: string;
  /** 原生 IO 模式运行的标记；统一输入 / JSON 输入运行缺省。 */
  inputMode?: "native" | undefined;
  kind: ModelTestKind;
  mode: string;
  model: string;
  /** 原生 IO 表单的 seed 四态覆盖（ioKey → 模式）；仅原生 IO 运行记录带。 */
  nativeSeedModes?: Record<string, string> | undefined;
  /** 原生 IO 表单值（ioKey → 值）；仅原生 IO 运行记录带。 */
  nativeValues?: Record<string, unknown> | undefined;
  /** 持久化时曾因体积剥离大图 / 截断长文本，恢复后只用于摘要展示。 */
  omittedMedia?: boolean | undefined;
  /** 该次运行的实际请求行（dry-run / 上游请求）；查看该次运行时恢复。 */
  previewRows?: Array<ApiCallDebugRow> | undefined;
  referenceImages: Array<string>;
  /** 该次运行的响应读数（真实调用回来了什么）；查看该次运行时恢复。 */
  responseRows?: Array<ApiCallDebugRow> | undefined;
  result: ModelTestResult;
  /** 本次实际生效的 seed「控件后行为」四态；未显式设定（无 control_after_generate）时缺省。 */
  seedMode?: SeedMode | undefined;
  sessionKey: string;
  startedAt: number;
  status: "cancelled" | "failed" | "succeeded";
  /** 本地提交行（工作流候选带 workflowInputs 落点清单）；查看时恢复。 */
  submissionRow?: ApiCallDebugRow | null | undefined;
  /** 本地工作流任务 id；查看时恢复「大屏查看日志」入口与分节点进度。 */
  taskId?: string | null | undefined;
  /** 该次运行捕获的执行日志（工作流通道 SSE log 帧，最多 300 条）；查看时恢复。 */
  taskLogs?: Array<TaskLogEntry> | undefined;
  /** 对话测试的 Token 用量（非对话 / 上游未给时为 undefined）。 */
  usage?: ModelTestUsage | undefined;
  values: ModelTestValues;
};

export type ModelTestRunInput = Omit<ModelTestRun, "id">;

export function classifyModelTestError(error: string | null): string {
  if (error === null) {
    return "未知";
  }
  if (/取消|abort/i.test(error)) {
    return "已取消";
  }
  if (/401|403|密钥|授权|api key/i.test(error)) {
    return "鉴权失败";
  }
  if (/429|rate.?limit|额度|配额/i.test(error)) {
    return "限流或额度";
  }
  if (/超时|timeout|timed out/i.test(error)) {
    return "请求超时";
  }
  if (/连不上|fetch failed|ECONNREFUSED|ECONNRESET|网络/i.test(error)) {
    return "连接失败";
  }
  if (/500|502|503|504|上游|服务器/i.test(error)) {
    return "上游故障";
  }
  if (/请填写|不存在|BAD_REQUEST|参数/i.test(error)) {
    return "参数或配置";
  }
  return "执行失败";
}

/** 运行记录的范围（#5716）：「当前模型」只看本格；「全部模型」跨模型对比。 */
export function runsForScope(
  runs: ReadonlyArray<ModelTestRun>,
  scope: "all" | "current",
  currentSessionKey: string,
): Array<ModelTestRun> {
  return scope === "all" ? [...runs] : runs.filter((run) => run.sessionKey === currentSessionKey);
}

/* 运行记录此前只活在组件的 useState 里，关掉应用窗口再打开就全没了（ISSUE #6527）。
 * 工作流库的同类记录（`~/lib/workflow/workflow-run-store`）早已做 localStorage 写穿
 *（「整个应用窗口关掉再打开后仍能恢复」），这里跟上同一套地基：挂载时 hydrate、
 * 变更后写穿、清空落盘、按 sessionKey 保留最近 30 条、坏数据丢弃、监听 `storage`
 * 事件跨窗口同步。SSR / 隐私模式 / 配额满由 `~/lib/browser-storage` 静默降级为仅会话内。 */

const RUNS_STORAGE_KEY = "workshop:model-test-runs:v1";
const MAX_PER_SESSION = 30;
/** 单条记录写入 localStorage 前的体积预算（字符数；多留余量给同源其它键）。 */
const MAX_PERSISTED_CHARS = 1_500_000;
const MAX_PERSISTED_STRING = 16_000;
const MAX_PERSISTED_ROWS = 20;
const MAX_PERSISTED_TASK_LOGS = 80;

/** 大图 / data URL 被剥离后的占位符：恢复时过滤掉，并提示无法带回。 */
export const MODEL_TEST_OMITTED_MEDIA_TEXT = "（大图未持久化，已省略）";

type SanitizeState = { omitted: boolean };

function isDataUrlText(value: string): boolean {
  return value.startsWith("data:");
}

function sanitizePersistedString(value: string, state: SanitizeState): string {
  if (isDataUrlText(value)) {
    state.omitted = true;
    return MODEL_TEST_OMITTED_MEDIA_TEXT;
  }
  if (value.length > MAX_PERSISTED_STRING) {
    return `${value.slice(0, MAX_PERSISTED_STRING)}…（已截断）`;
  }
  return value;
}

function sanitizeTextField(value: string, state: SanitizeState): string;
function sanitizeTextField(value: unknown, state: SanitizeState): unknown;
function sanitizeTextField(value: unknown, state: SanitizeState): unknown {
  return typeof value === "string" ? sanitizePersistedString(value, state) : value;
}

function sanitizeRecord(
  record: Record<string, unknown>,
  state: SanitizeState,
): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(record)) {
    next[key] = sanitizePersistedValue(item, state);
  }
  return next;
}

function sanitizePersistedValue(value: unknown, state: SanitizeState): unknown {
  if (typeof value === "string") {
    return sanitizePersistedString(value, state);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePersistedValue(item, state));
  }
  if (isRecord(value)) {
    return sanitizeRecord(value, state);
  }
  return value;
}

function sanitizeModelTestValues(values: ModelTestValues, state: SanitizeState): ModelTestValues {
  const next: ModelTestValues = {};
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== "string") {
      continue;
    }
    const cleaned = sanitizePersistedString(value, state);
    if (isWorkshopInputType(key)) {
      next[key] = cleaned;
    } else if (key === "seed-mode") {
      next["seed-mode"] = cleaned;
    }
  }
  return next;
}

function sanitizeDebugRow(row: ApiCallDebugRow, state: SanitizeState): ApiCallDebugRow {
  return {
    ...row,
    body: sanitizePersistedValue(row.body, state),
    endpoint: sanitizeTextField(row.endpoint, state),
    excerpt: sanitizePersistedValue(row.excerpt, state),
    phase: sanitizeTextField(row.phase, state),
  };
}

function sanitizeRows(
  rows: ReadonlyArray<ApiCallDebugRow> | undefined,
  state: SanitizeState,
): Array<ApiCallDebugRow> | undefined {
  if (rows === undefined) {
    return undefined;
  }
  return tailWindow(rows, MAX_PERSISTED_ROWS).map((row) => sanitizeDebugRow(row, state));
}

function sanitizeResult(result: ModelTestResult, state: SanitizeState): ModelTestResult {
  if (result === null) {
    return null;
  }
  if (result.kind === "chat") {
    return { kind: "chat", text: sanitizeTextField(result.text, state) };
  }
  const url = sanitizeTextField(result.url, state);
  return url === MODEL_TEST_OMITTED_MEDIA_TEXT ? null : { kind: result.kind, url };
}

function sanitizeTaskLog(entry: TaskLogEntry, state: SanitizeState): TaskLogEntry {
  return {
    ...entry,
    msg: sanitizeTextField(entry.msg, state),
  };
}

function sanitizeRunForStorage(run: ModelTestRun): ModelTestRun {
  const state: SanitizeState = { omitted: run.omittedMedia === true };
  const nativeValues = isRecord(run.nativeValues)
    ? sanitizeRecord(run.nativeValues, state)
    : run.nativeValues;
  const referenceImages = run.referenceImages.map((value) => sanitizePersistedString(value, state));
  return {
    ...run,
    nativeValues,
    previewRows: sanitizeRows(run.previewRows, state),
    referenceImages,
    responseRows: sanitizeRows(run.responseRows, state),
    result: sanitizeResult(run.result, state),
    submissionRow:
      run.submissionRow === null || run.submissionRow === undefined
        ? run.submissionRow
        : sanitizeDebugRow(run.submissionRow, state),
    taskLogs: Array.isArray(run.taskLogs)
      ? tailWindow(run.taskLogs, MAX_PERSISTED_TASK_LOGS).map((entry) =>
          sanitizeTaskLog(entry, state),
        )
      : undefined,
    values: sanitizeModelTestValues(run.values, state),
    ...(state.omitted ? { omittedMedia: true } : {}),
  };
}

/** 写入前按体积预算裁剪旧记录（数组头最新）：超限时从尾部逐条去掉。 */
function compactRunsForStorage(runs: ReadonlyArray<ModelTestRun>): {
  omittedCount: number;
  omittedMediaCount: number;
  stored: Array<ModelTestRun>;
} {
  let stored = trimPerSession([...runs]).map(sanitizeRunForStorage);
  const initialCount = stored.length;
  while (stored.length > 0 && JSON.stringify(stored).length > MAX_PERSISTED_CHARS) {
    stored = stored.slice(0, -1);
  }
  const omittedMediaCount = stored.filter((run) => run.omittedMedia === true).length;
  return { omittedCount: initialCount - stored.length, omittedMediaCount, stored };
}

function stripOmittedValue(value: string): boolean {
  return value !== MODEL_TEST_OMITTED_MEDIA_TEXT;
}

function stripOmittedRecord(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([, value]) => typeof value !== "string" || stripOmittedValue(value),
    ),
  );
}

/** 落库记录的最小可信形状：只认几个承重字段，缺任一即当坏数据丢弃（不显示假记录）。 */
function isStoredModelTestRun(value: unknown): value is ModelTestRun {
  return (
    isRecord(value) &&
    typeof value["id"] === "string" &&
    typeof value["sessionKey"] === "string" &&
    typeof value["startedAt"] === "number" &&
    typeof value["durationMs"] === "number" &&
    typeof value["kind"] === "string" &&
    typeof value["status"] === "string"
  );
}

/** 从存储恢复：非数组 / 解析失败 / 坏条目一律丢弃，不回落假数据。 */
function hydrateRuns(): Array<ModelTestRun> {
  const raw = readStorageItem(RUNS_STORAGE_KEY);
  if (raw === null) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isStoredModelTestRun).map((item) => {
      const taskLogs = Array.isArray(item.taskLogs) ? item.taskLogs : undefined;
      const nativeValues =
        item.nativeValues === undefined
          ? undefined
          : isRecord(item.nativeValues)
            ? stripOmittedRecord(item.nativeValues)
            : item.nativeValues;
      const result =
        item.result !== null &&
        "url" in item.result &&
        item.result.url === MODEL_TEST_OMITTED_MEDIA_TEXT
          ? null
          : item.result;
      return {
        ...item,
        nativeValues,
        previewRows: Array.isArray(item.previewRows) ? item.previewRows : undefined,
        referenceImages: Array.isArray(item.referenceImages)
          ? item.referenceImages.filter((value) => value !== MODEL_TEST_OMITTED_MEDIA_TEXT)
          : [],
        responseRows: Array.isArray(item.responseRows) ? item.responseRows : undefined,
        result,
        taskLogs,
        values: isRecord(item.values) ? stripOmittedRecord(item.values) : {},
      };
    });
  } catch {
    return [];
  }
}

/** 按 sessionKey 各保留最近 `MAX_PER_SESSION` 条（数组头是新记录）。 */
function trimPerSession(runs: Array<ModelTestRun>): Array<ModelTestRun> {
  const counts = new Map<string, number>();
  return runs.filter((item) => {
    const count = (counts.get(item.sessionKey) ?? 0) + 1;
    counts.set(item.sessionKey, count);
    return count <= MAX_PER_SESSION;
  });
}

/** 写穿到本地存储并返回用户可见提示（写入失败 / 体积淘汰 / 大图省略）。 */
function persistRuns(next: ReadonlyArray<ModelTestRun>): string | null {
  const { omittedCount, omittedMediaCount, stored } = compactRunsForStorage(next);
  if (!writeStorageJson(RUNS_STORAGE_KEY, stored)) {
    return "运行记录未能写入本地存储（可能空间不足或浏览器已禁用），仅保留在当前窗口。";
  }
  const notices: Array<string> = [];
  if (omittedCount > 0) {
    notices.push(
      `运行记录超出本地存储体积上限，已省略较早的 ${String(omittedCount)} 条持久化记录。`,
    );
  }
  if (omittedMediaCount > 0) {
    notices.push(
      `部分运行记录的大图未持久化（已省略 data URL），恢复时无法带回；如需使用请重新选择图片。`,
    );
  }
  return notices.length > 0 ? notices.join(" ") : null;
}

/** 从 id（`<startedAt>-<序号>`）取末尾序号，用于恢复后越过已有最大值、避免新 id 撞车。 */
function sequenceOf(id: string): number {
  const matched = /-(?<seq>\d+)$/.exec(id);
  return matched?.groups?.["seq"] === undefined ? 0 : Number(matched.groups["seq"]);
}

export function useModelTestRuns() {
  const [runs, setRuns] = useState<Array<ModelTestRun>>(hydrateRuns);
  const [writeNotice, setWriteNotice] = useState<string | null>(null);
  const sequence = useRef(0);
  const runsRef = useRef(runs);

  const commitRuns = useCallback((next: Array<ModelTestRun>) => {
    runsRef.current = next;
    setRuns(next);
    setWriteNotice(persistRuns(next));
  }, []);
  const recordRun = useCallback(
    (input: ModelTestRunInput) => {
      sequence.current += 1;
      const run: ModelTestRun = {
        ...input,
        id: `${String(input.startedAt)}-${String(sequence.current)}`,
      };
      commitRuns(trimPerSession([run, ...runsRef.current]));
    },
    [commitRuns],
  );
  const clearRuns = useCallback(
    (scope: "all" | "current" = "all", currentSessionKey = "") => {
      setWriteNotice(null);
      if (scope === "all") {
        runsRef.current = [];
        setRuns([]);
        removeStorageItem(RUNS_STORAGE_KEY);
        return;
      }
      const previous = runsRef.current;
      const next = previous.filter((run) => run.sessionKey !== currentSessionKey);
      if (next.length !== previous.length) {
        commitRuns(next);
      }
    },
    [commitRuns],
  );

  /* 从恢复出来的记录里把序号计数器垫到已有最大值之后，避免重开后新生成的 id 与恢复来的撞车。
   * 只在 effect 里动 ref（不在渲染期读写），且只升不降。 */
  useEffect(() => {
    let max = 0;
    for (const run of runs) {
      max = Math.max(max, sequenceOf(run.id));
    }
    if (max > sequence.current) {
      sequence.current = max;
    }
  }, [runs]);

  /* 跨窗口同步：别的窗口写了这份记录时，本窗口按存储重新 hydrate（与 workflow-run-store 同形）。 */
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === RUNS_STORAGE_KEY) {
        const next = hydrateRuns();
        runsRef.current = next;
        setRuns(next);
        setWriteNotice(null);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const omissionNotice = runs.some((run) => run.omittedMedia === true)
    ? "部分运行记录的大图未持久化（已省略 data URL），恢复时无法带回；如需使用请重新选择图片。"
    : null;
  return { clearRuns, recordRun, runs, storageNotice: writeNotice ?? omissionNotice };
}
